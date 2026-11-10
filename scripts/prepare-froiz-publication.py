#!/usr/bin/env python3
"""Encode reviewed native cutouts for Storage; never remove backgrounds or edit masters."""
import hashlib
import json
import os
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
BATCH = (ROOT / os.environ.get('FROIZ_BATCH_DIR', 'assets/product-cutouts/froiz-20261104-imagegen-500')).resolve()
if BATCH.parent != ROOT / 'assets/product-cutouts':
    raise ValueError('Unexpected batch directory')
sha = lambda data: hashlib.sha256(data).hexdigest()
manifest = json.loads((BATCH / 'manifest.json').read_text())
target = manifest['target']
assert isinstance(target, int) and 0 < target <= 500 and len(manifest['products']) == target
destination = BATCH / 'storage'
destination.mkdir(exist_ok=True)
entries = []
allow_partial = '--allow-partial' in sys.argv
cleaned = {}
previous = {}
if (BATCH / 'png-cleanup-report.json').exists():
    cleaned = {p['id']: p for p in json.loads((BATCH / 'png-cleanup-plan.json').read_text())['files']}
    previous = {p['id']: p for p in json.loads((BATCH / 'storage-manifest.json').read_text())['products']}
for product in manifest['products']:
    product_id = product['id']
    receipt_path = BATCH / 'receipts' / f'{product_id}.json'
    if not receipt_path.exists() and allow_partial:
        continue
    receipt = json.loads(receipt_path.read_text())
    if allow_partial and not receipt['visual_review_accepted']:
        continue
    master = BATCH / 'images' / f'{product_id}.png'
    assert receipt['visual_review_accepted'] and receipt['valid_alpha']
    if ((BATCH / 'alpha-cleanup-required.json').exists()
            and not (BATCH / 'publications' / f'{product_id}.json').exists()):
        assert receipt.get('postprocessing'), f'Cleanup not complete: {product_id}'
        assert receipt['postprocessing']['report_file'] == f'alpha-cleanup/{product_id}.json'
        cleanup = json.loads((BATCH / receipt['postprocessing']['report_file']).read_text())
        assert cleanup['output_sha256'] == receipt['output_sha256']
        assert cleanup['native_output_sha256'] == receipt['native_output_sha256']
        assert cleanup['all_original_rgb_preserved'] and cleanup['all_protected_rgba_preserved']
        assert cleanup['min_five_percent_clear_margin']
    if not master.exists() and product_id in cleaned:
        entry = previous[product_id]
        publication = json.loads((BATCH / 'publications' / f'{product_id}.json').read_text())
        assert cleaned[product_id]['sha256'] == receipt['output_sha256'] == entry['master_sha256']
        assert publication['verified_sha256'] and publication['sha256'] == entry['sha256']
        assert entry['file'] == f'storage/{product_id}.webp'
        assert sha((BATCH / entry['file']).read_bytes()) == entry['sha256']
        entries.append(entry)
        continue
    assert sha(master.read_bytes()) == receipt['output_sha256']
    with Image.open(master) as source:
        assert source.mode == 'RGBA'
        image = source.copy()
    image.thumbnail((768, 768), Image.Resampling.LANCZOS)
    output = destination / f'{product_id}.webp'
    image.save(output, 'WEBP', lossless=True, exact=True, method=6)
    data = output.read_bytes()
    with Image.open(output) as check:
        decoded = check.convert('RGBA')
        assert decoded.size == image.size
        assert decoded.tobytes() == image.tobytes()
        assert decoded.getchannel('A').getextrema()[0] == 0
        assert decoded.getchannel('A').getextrema()[1] >= 250
    assert 0 < len(data) <= 3145728
    entries.append({'id': product_id, 'name': product['display_name'],
                    'thumbnail': product['thumbnail'], 'source_url': product['source_url'],
                    'source_sha256': receipt['source_sha256'], 'master_sha256': receipt['output_sha256'],
                    'file': f'storage/{product_id}.webp', 'sha256': sha(data),
                    'bytes': len(data), 'dimensions': image.size,
                    'encoding': ('lossless WebP RGBA; max 768 px; authorized exterior alpha cleanup; native archived'
                                 if receipt.get('postprocessing') else
                                 'lossless WebP RGBA; max 768 px; unchanged native PNG retained')})
    if len(entries) % 50 == 0:
        print(json.dumps({'prepared': len(entries)}), flush=True)
assert len(entries) == len({entry['id'] for entry in entries})
assert 0 < len(entries) <= target if allow_partial else len(entries) == target
report = {'bucket': 'product-illustrations', 'table': 'froiz_products',
          'column': 'illustration_url', 'products': entries,
          'total_bytes': sum(entry['bytes'] for entry in entries)}
(BATCH / 'storage-manifest.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'prepared': len(entries), 'total_bytes': report['total_bytes']}))
