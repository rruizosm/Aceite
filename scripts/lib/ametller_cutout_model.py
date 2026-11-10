"""The approved BiRefNet Lite weights, with explicit zero Conv padding for CoreML.

Workaround: https://github.com/microsoft/onnxruntime/issues/33574
The original checkpoint is never changed. Initializers are checked byte-for-byte.
"""
import hashlib
import json
from pathlib import Path

import onnx
import onnxruntime as ort
from rembg.sessions.birefnet_general_lite import BiRefNetSessionGeneralLite


def digest(path):
    with open(path, 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def prepare_model(source, cache):
    source, cache = Path(source), Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    target = cache / 'birefnet-lite-explicit-pads.onnx'
    receipt = cache / 'model.json'
    original_sha = digest(source)
    if receipt.exists() and target.exists():
        checked = json.loads(receipt.read_text())
        if checked['source_sha256'] == original_sha and checked['patched_sha256'] == digest(target):
            return target
    model = onnx.load(str(source))
    original_weights = [item.SerializeToString() for item in model.graph.initializer]
    changed = []
    weights = {item.name: item for item in model.graph.initializer}
    for node in model.graph.node:
        if node.op_type != 'Conv' or node.domain not in ('', 'ai.onnx'):
            continue
        attributes = {item.name: item for item in node.attribute}
        if 'pads' in attributes:
            continue
        mode = attributes.get('auto_pad')
        if mode is not None and mode.s not in (b'', b'NOTSET', b'VALID'):
            continue
        weight = weights.get(node.input[1])
        dimensions = len(weight.dims) - 2 if weight is not None else 2
        if dimensions != 2:
            raise ValueError('Unexpected convolution dimensionality')
        if mode is not None:
            node.attribute.remove(mode)
        node.attribute.append(onnx.helper.make_attribute('pads', [0, 0, 0, 0]))
        changed.append(node.name)
    if [item.SerializeToString() for item in model.graph.initializer] != original_weights:
        raise ValueError('Weights changed')
    onnx.checker.check_model(model)
    onnx.save(model, str(target))
    receipt.write_text(json.dumps({'source_sha256': original_sha, 'patched_sha256': digest(target),
                                   'weights_unchanged': True, 'explicit_zero_padding_nodes': changed}, indent=2) + '\n')
    return target


def create_session(source, cache, backend='coreml', device_id=0):
    target = prepare_model(source, cache) if backend == 'coreml' else Path(source)

    class LocalBiRefNet(BiRefNetSessionGeneralLite):
        @classmethod
        def download_models(cls, *args, **kwargs):
            return str(target)

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    providers = ['CPUExecutionProvider']
    if backend == 'directml':
        if 'DmlExecutionProvider' not in ort.get_available_providers():
            raise RuntimeError('DirectML is unavailable; install onnxruntime-directml on Windows')
        options.enable_mem_pattern = False
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        providers.insert(0, ('DmlExecutionProvider', {'device_id': str(device_id)}))
    if backend == 'cuda':
        if 'CUDAExecutionProvider' not in ort.get_available_providers():
            raise RuntimeError('CUDA is unavailable; refusing a silent CPU fallback')
        providers.insert(0, 'CUDAExecutionProvider')
    if backend == 'coreml':
        providers.insert(0, ('CoreMLExecutionProvider', {
            'ModelFormat': 'MLProgram', 'MLComputeUnits': 'CPUAndGPU',
            'RequireStaticInputShapes': '1', 'ModelCacheDirectory': str(Path(cache) / 'compiled'),
        }))
    session = LocalBiRefNet('birefnet-general-lite', options, providers=providers)
    if backend == 'cuda' and 'CUDAExecutionProvider' not in session.inner_session.get_providers():
        raise RuntimeError('CUDA did not load; refusing a silent CPU fallback')
    if backend == 'directml' and 'DmlExecutionProvider' not in session.inner_session.get_providers():
        raise RuntimeError('DirectML did not load; refusing a silent CPU fallback')
    return session
