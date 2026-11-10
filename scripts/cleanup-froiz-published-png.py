#!/usr/bin/env python3
"""Remove only reviewed PNG copies with audited publications; dry-run by default."""
import argparse
import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BATCH = (ROOT / os.environ['FROIZ_BATCH_DIR']).resolve()
if BATCH.parent != ROOT / 'assets/product-cutouts':
    raise ValueError('Unexpected batch directory')
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--apply', action='store_true')
args = parser.parse_args()
read = lambda path: json.loads(path.read_text())
sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()


def save(path, data):
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(data, indent=2) + '\n')
    temporary.replace(path)


audit = read(BATCH / 'publication-audit.json')
verified = {str(entry['id']): entry for entry in audit['products']}
storage = {str(entry['id']): entry for entry in read(BATCH / 'storage-manifest.json')['products']}
assert audit['verified'] == len(verified)
plan_path = BATCH / 'png-cleanup-plan.json'
plan = read(plan_path) if plan_path.exists() else {'files': []}
planned = {str(entry['id']): entry for entry in plan['files']}
old_ids = set(planned)
for product_id, verification in verified.items():
    assert product_id.isdigit()
    receipt = read(BATCH / 'receipts' / f'{product_id}.json')
    publication = read(BATCH / 'publications' / f'{product_id}.json')
    derivative = storage[product_id]
    assert receipt['visual_review_accepted'] and receipt['valid_alpha']
    assert publication['verified_sha256'] and publication['verified_http']
    assert verification['url'] == publication['url']
    assert verification['sha256'] == publication['sha256'] == derivative['sha256']
    assert receipt['output_sha256'] == publication['master_sha256'] == derivative['master_sha256']
    assert derivative['file'] == f'storage/{product_id}.webp'
    assert sha(BATCH / derivative['file']) == derivative['sha256']
    master = BATCH / 'images' / f'{product_id}.png'
    if master.exists():
        assert master.resolve().parent == BATCH / 'images'
        assert sha(master) == receipt['output_sha256']
        planned[product_id] = {'id': product_id, 'file': f'images/{product_id}.png',
                               'bytes': master.stat().st_size, 'sha256': receipt['output_sha256']}
    else:
        assert product_id in old_ids and planned[product_id]['sha256'] == receipt['output_sha256']
# Validate the entire accumulated plan before deleting anything, including on resume.
for product_id, entry in planned.items():
    assert product_id in verified and entry['file'] == f'images/{product_id}.png'
    master = BATCH / entry['file']
    if master.exists():
        assert sha(master) == entry['sha256']
existing = [entry for entry in planned.values() if (BATCH / entry['file']).exists()]
summary = {'apply': args.apply, 'newly_planned': len(set(planned) - old_ids),
           'png_to_remove': len(existing), 'bytes_to_free': sum(entry['bytes'] for entry in existing)}
if args.apply:
    plan.update(scope='Only audited published PNG copies in this batch images/ directory',
                authorized_by='Existing Froiz publication workflow; exterior cleanup authorized separately',
                at=datetime.now(timezone.utc).isoformat(), files=list(planned.values()))
    save(plan_path, plan)
    for entry in existing:
        master = BATCH / entry['file']
        assert sha(master) == entry['sha256']
        master.unlink()
    assert all(not (BATCH / entry['file']).exists() for entry in planned.values())
    save(BATCH / 'png-cleanup-report.json', {
        'removed': len(planned), 'freed_bytes': sum(entry['bytes'] for entry in planned.values()),
        'completed_at': datetime.now(timezone.utc).isoformat(), 'scope': plan['scope'],
        'retained_webp': len(verified), 'retained_rejected_png': len(list((BATCH / 'images').glob('*.png'))),
        'supabase_changed': False, 'plan': 'png-cleanup-plan.json'})
print(json.dumps(summary))
