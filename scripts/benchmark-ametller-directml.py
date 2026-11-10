#!/usr/bin/env python3
"""Portable Windows DirectML benchmark on the five approved Ametller images.

No database credentials, uploads, or changes to the five published assets.
"""
import argparse
import hashlib
import json
from pathlib import Path
import statistics
import time

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFont
from rembg.sessions.birefnet_general_lite import BiRefNetSessionGeneralLite
from lib.ametller_cutout_model import create_session, digest

parser = argparse.ArgumentParser()
parser.add_argument('--data', default='data')
parser.add_argument('--output', default='results')
parser.add_argument('--device', type=int, default=0)
args = parser.parse_args()
folder, output = Path(args.data), Path(args.output)
output.mkdir(exist_ok=True, parents=True)
manifest = json.loads((folder / 'manifest.json').read_text(encoding='utf8'))
report = {'model': 'birefnet-general-lite', 'requested_provider': 'DmlExecutionProvider',
          'device_id': args.device, 'available_providers': ort.get_available_providers(),
          'uploaded': False, 'database_modified': False}
try:
    if 'DmlExecutionProvider' not in ort.get_available_providers():
        raise RuntimeError('DirectML is not installed. Run probar-rx6700xt.cmd in the isolated environment.')
    model = BiRefNetSessionGeneralLite.download_models()
    if digest(model) != manifest['model_sha256']:
        raise ValueError('Model weights differ from the approved trial')
    started = time.perf_counter()
    session = create_session(model, str(output / 'cache'), 'directml', args.device)
    report['load_seconds'] = round(time.perf_counter() - started, 3)
    report['active_providers'] = session.inner_session.get_providers()
    first = Image.open(folder / manifest['products'][0]['source_file']).convert('RGBA').convert('RGB')
    started = time.perf_counter()
    session.predict(first)
    report['warmup_seconds'] = round(time.perf_counter() - started, 3)
    results, previews = [], []
    for product in manifest['products']:
        original_path = folder / product['source_file']
        if digest(original_path) != product['source_sha256']:
            raise ValueError(f"Original changed: {product['id']}")
        source = Image.open(original_path).convert('RGBA').convert('RGB')
        reference_path = folder / product['reference_mask']
        if digest(reference_path) != product['reference_mask_sha256']:
            raise ValueError('Reference mask changed')
        reference = np.asarray(Image.open(reference_path)) >= 128
        started = time.perf_counter()
        mask = session.predict(source)[0].convert('L')
        seconds = time.perf_counter() - started
        actual = np.asarray(mask) >= 128
        union = np.logical_or(reference, actual).sum()
        iou = float(np.logical_and(reference, actual).sum() / union) if union else 0
        cutout = source.convert('RGBA')
        cutout.putalpha(mask)
        if not np.array_equal(np.asarray(source), np.asarray(cutout)[:, :, :3]):
            raise ValueError('RGB changed')
        mask.save(output / f"{product['id']}-alpha.png")
        derivative = cutout.copy()
        derivative.thumbnail((1200, 1200), Image.Resampling.LANCZOS)
        derivative.save(output / f"{product['id']}-preview.png", optimize=True)
        result = {'id': product['id'], 'name': product['display_name'], 'inference_seconds': round(seconds, 3),
                  'iou_approved_cpu_mask': round(iou, 6), 'rgb_unchanged': True,
                  'alpha_extrema': mask.getextrema(), 'mask_sha256': digest(output / f"{product['id']}-alpha.png")}
        results.append(result)
        previews.append((source, derivative))
        print(json.dumps(result, ensure_ascii=False), flush=True)
    report['results'] = results
    report['median_inference_seconds'] = round(statistics.median(row['inference_seconds'] for row in results), 3)
    report['pending_products'] = manifest['pending_products']
    report['estimated_inference_only_hours'] = round(manifest['pending_products'] * report['median_inference_seconds'] / 3600, 2)
    report['mask_comparison_passed'] = all(row['iou_approved_cpu_mask'] >= .985 for row in results)
    canvas = Image.new('RGB', (1550, 650), 'white')
    draw = ImageDraw.Draw(canvas)
    for column, ((source, cutout), product) in enumerate(zip(previews, manifest['products'])):
        draw.text((column * 310 + 10, 10), product['id'], fill='black')
        for row, image in enumerate((source, cutout)):
            image = image.convert('RGBA'); image.thumbnail((286, 286), Image.Resampling.LANCZOS)
            background = Image.new('RGBA', (310, 310), (255, 255, 255, 255) if row == 0 else (39, 46, 58, 255))
            background.alpha_composite(image, ((310-image.width)//2, (310-image.height)//2))
            canvas.paste(background.convert('RGB'), (column*310, 30 + row*310))
    canvas.save(output / 'comparison.png')
    if not report['mask_comparison_passed']:
        raise ValueError('GPU masks differ from the approved trial; review before processing the catalogue')
except Exception as error:
    report['error'] = f'{type(error).__name__}: {error}'
    raise
finally:
    (output / 'benchmark.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    print(json.dumps(report, ensure_ascii=False), flush=True)
