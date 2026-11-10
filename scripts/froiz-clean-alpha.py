#!/usr/bin/env python3
"""Remove only faint exterior alpha noise and add clear margin (explicitly authorized)."""
import argparse
import hashlib
import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]


def save_json(path, data):
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n')
    temporary.replace(path)


BATCH = (ROOT / os.environ['FROIZ_BATCH_DIR']).resolve()
if BATCH.parent != ROOT / 'assets/product-cutouts':
    raise ValueError('Unexpected batch directory')
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--id', required=True)
parser.add_argument('--apply', action='store_true')
args = parser.parse_args()
product_id = args.id
manifest = json.loads((BATCH / 'manifest.json').read_text())
if product_id not in {str(p['id']) for p in manifest['products']}:
    raise ValueError('Unknown ID')
receipt_path = BATCH / 'receipts' / f'{product_id}.json'
receipt = json.loads(receipt_path.read_text())
if receipt.get('visual_review_accepted') or (BATCH / 'publications' / f'{product_id}.json').exists():
    raise ValueError('Never modify accepted or published products')
if receipt.get('postprocessing'):
    print(json.dumps({'id': product_id, 'already_processed': True}))
    raise SystemExit(0)
master = BATCH / 'images' / f'{product_id}.png'
digest = lambda data: hashlib.sha256(data).hexdigest()
original_bytes = master.read_bytes()
native_hash = digest(original_bytes)
assert native_hash == receipt['output_sha256']
assert digest(Path(receipt['native_output_path']).read_bytes()) == native_hash
with Image.open(master) as source:
    assert source.mode == 'RGBA'
    original = source.copy()
alpha = original.getchannel('A')
bbox = alpha.point(lambda value: 255 if value >= 8 else 0).getbbox()
assert bbox is not None
guard = (max(0, bbox[0] - 8), max(0, bbox[1] - 8),
         min(original.width, bbox[2] + 8), min(original.height, bbox[3] + 8))
pixels = bytearray(original.tobytes())
removed = 0
for y in range(original.height):
    for x in range(original.width):
        index = (y * original.width + x) * 4 + 3
        value = pixels[index]
        if 0 < value <= 7 and not (guard[0] <= x < guard[2] and guard[1] <= y < guard[3]):
            pixels[index] = 0
            removed += 1
clean = Image.frombytes('RGBA', original.size, bytes(pixels))
clean_bbox = clean.getchannel('A').getbbox()
left, top, right, bottom = clean_bbox
pad_x = max(0, math.ceil((.05 * clean.width - min(left, clean.width - right)) / .9))
pad_y = max(0, math.ceil((.05 * clean.height - min(top, clean.height - bottom)) / .9))
output = Image.new('RGBA', (clean.width + 2 * pad_x, clean.height + 2 * pad_y))
output.paste(clean, (pad_x, pad_y))
final_bbox = output.getchannel('A').getbbox()
assert min(final_bbox[0], output.width - final_bbox[2]) >= .05 * output.width
assert min(final_bbox[1], output.height - final_bbox[3]) >= .05 * output.height
# Check all source RGB values and every retained alpha, without resampling.
before = original.tobytes()
after = output.crop((pad_x, pad_y, pad_x + original.width, pad_y + original.height)).tobytes()
assert before[0::4] == after[0::4] and before[1::4] == after[1::4] and before[2::4] == after[2::4]
assert after == bytes(pixels)
report = {'id': product_id, 'method': 'exterior_alpha_le_7_outside_bbox_ge_8_plus_8px_guard_and_clear_padding',
          'authorization': 'User explicitly authorized exterior alpha cleanup and transparent margin in chat on 2026-11-07',
          'native_output_sha256': native_hash, 'protected_rectangle': guard,
          'removed_faint_exterior_pixels': removed, 'padding_xy': [pad_x, pad_y],
          'before_dimensions': original.size, 'after_dimensions': output.size,
          'before_alpha_bbox': alpha.getbbox(), 'after_alpha_bbox': final_bbox,
          'all_original_rgb_preserved': True, 'all_protected_rgba_preserved': True,
          'min_five_percent_clear_margin': True, 'applied': args.apply,
          'created_at': datetime.now(timezone.utc).isoformat()}
if args.apply:
    archive = BATCH / 'attempts' / f'{product_id}-before-alpha-cleanup-{native_hash[:12]}'
    archive.mkdir(exist_ok=False)
    (archive / 'image.png').write_bytes(original_bytes)
    (archive / 'receipt.json').write_text(receipt_path.read_text())
    temporary = master.with_suffix('.cleaning.png')
    output.save(temporary)
    with Image.open(temporary) as check:
        assert check.mode == 'RGBA' and check.size == output.size and check.tobytes() == output.tobytes()
    report['output_sha256'] = digest(temporary.read_bytes())
    folder = BATCH / 'alpha-cleanup'
    folder.mkdir(exist_ok=True)
    report_path = folder / f'{product_id}.json'
    save_json(report_path, report)
    temporary.replace(master)
    receipt.update(output_sha256=report['output_sha256'], native_output_sha256=native_hash,
                   dimensions=output.size, bytes=master.stat().st_size,
                   alpha_extrema=output.getchannel('A').getextrema(), alpha_bbox=final_bbox,
                   transparent_fraction=output.getchannel('A').histogram()[0] / (output.width * output.height),
                   postprocessing={'report_file': str(report_path.relative_to(BATCH)), **report},
                   visual_review_accepted=False, status='generated_pending_visual_review',
                   visual_review='Exterior alpha cleanup authorized; visual review pending')
    save_json(receipt_path, receipt)
    claim_path = BATCH / 'claims' / f'{product_id}.json'
    if claim_path.exists():
        claim = json.loads(claim_path.read_text())
        if claim.get('state') == 'failed':
            claim['recovered_error'] = claim.pop('error', None)
            claim['recovered_at'] = report['created_at']
        claim['state'] = 'recorded'
        claim.update(output_sha256=receipt['output_sha256'], native_output_sha256=native_hash,
                     postprocessed_at=report['created_at'])
        save_json(claim_path, claim)
print(json.dumps(report))
