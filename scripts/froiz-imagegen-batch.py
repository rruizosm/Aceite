#!/usr/bin/env python3
"""Durable local ImageGen batch bookkeeping; never edits pixels or publishes."""
import argparse
import concurrent.futures
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parents[1]
BATCH = (ROOT / os.environ.get('FROIZ_BATCH_DIR', 'assets/product-cutouts/froiz-20261104-imagegen-500')).resolve()
if BATCH.parent != ROOT / 'assets/product-cutouts':
    raise ValueError('Batch must be inside assets/product-cutouts')
BASELINE = {'1000', '10003', '10013', '10015', '10030'}


def read(path):
    return json.loads(path.read_text())


def write(path, data):
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n')
    tmp.replace(path)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def prompt(row):
    return (f'Use case: background-extraction. Asset: Froiz catalog product photograph. '
            f'Edit target: supplied official photograph of {row["display_name"]} '
            f'(catalog ID {row["id"]}). Remove ONLY the exterior background, exterior cast '
            'shadows and any presentation board or serving surface. Retain the actual '
            'product and its complete packaging, all pieces, exact relative arrangement, '
            'shape, proportions, original perspective, lighting, photographic texture, '
            'colors, logos, brand lettering, printed text and quantities as faithfully '
            'as possible. Preserve white product and white printed surfaces opaque. '
            'Preserve glass reflections and liquid tint. Output true transparent RGBA '
            'outside the silhouette and in genuine gaps. Keep the WHOLE product inside '
            'the canvas with at least 5 percent clear transparent margin on every side, '
            'including caps and bases. No cropping. No added objects, styling, '
            'illustration, redesign, invented text, watermark or painted checkerboard.')


def initialize(snapshot):
    target = BATCH / 'manifest.json'
    if target.exists():
        print('Existing manifest preserved')
        return
    audit = read(pathlib.Path(snapshot))
    baseline = read(ROOT / 'assets/product-cutouts/froiz-20261104-imagegen-5/manifest.json')
    seen = {x['url'] for x in baseline}
    rows = []
    for row in sorted(audit['results'], key=lambda x: int(x['id'])):
        source = row.get('unframed', {})
        url = source.get('audited_url')
        if (row['id'] in BASELINE or not row.get('published') or not row.get('available')
                or source.get('status') != 'opaque' or not url or url in seen):
            continue
        seen.add(url)
        rows.append({**row, 'source_url': url, 'source_sha256_at_audit': source['sha256']})
        if len(rows) == 500:
            break
    if len(rows) != 500:
        raise ValueError('Not enough distinct eligible images')
    for folder in ['sources', 'images', 'prompts', 'receipts', 'attempts']:
        (BATCH / folder).mkdir(parents=True, exist_ok=True)
    for row in rows:
        (BATCH / 'prompts' / f'{row["id"]}.txt').write_text(prompt(row) + '\n')
    write(target, {'store': 'froiz', 'target': 500, 'created_at': datetime.now(timezone.utc).isoformat(),
                   'method': 'built-in image_gen__imagegen, one edit per product, transparent_background=true',
                   'scope': 'local generation and review only; no database or Storage writes',
                   'excluded_baseline_ids': sorted(BASELINE),
                   'baseline_sha256': {x['id']: sha(ROOT / x['output']) for x in baseline},
                   'audit_sha256': sha(pathlib.Path(snapshot)), 'products': rows})
    print('Selected 500 distinct active products, excluding the five existing outputs')


def download(count):
    from PIL import Image
    manifest = read(BATCH / 'manifest.json')
    def fetch(row):
        destination = BATCH / 'sources' / f'{row["id"]}.webp'
        if not destination.exists():
            temporary = destination.with_suffix('.download')
            subprocess.run(['/usr/bin/curl', '-fLsS', '--retry', '2', '--max-time', '75',
                            '-H', 'Accept: image/webp', row['source_url'], '-o', str(temporary)], check=True)
            with Image.open(temporary) as im:
                im.load()
            temporary.replace(destination)
        with Image.open(destination) as im:
            dimensions = im.size
        return {'id': row['id'], 'sha256': sha(destination), 'size': dimensions,
                'bytes': destination.stat().st_size, 'matches_audit': sha(destination) == row['source_sha256_at_audit']}
    results = []
    rows = manifest['products'][:count] if count else manifest['products']
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as executor:
        futures = {executor.submit(fetch, row): row for row in rows}
        for future in concurrent.futures.as_completed(futures):
            try:
                results.append(future.result())
            except Exception as error:
                results.append({'id': futures[future]['id'], 'error': str(error)})
    write(BATCH / 'sources-verification.json', results)
    print(json.dumps({'downloaded': sum('error' not in r for r in results),
                      'errors': [r for r in results if 'error' in r]}))


def next_jobs(count):
    jobs = []
    for row in read(BATCH / 'manifest.json')['products']:
        if (BATCH / 'receipts' / f'{row["id"]}.json').exists():
            continue
        claim = BATCH / 'claims' / f'{row["id"]}.json'
        if claim.exists():
            continue
        source = BATCH / 'sources' / f'{row["id"]}.webp'
        if not source.exists():
            continue
        jobs.append({'id': row['id'], 'name': row['display_name'], 'source': str(source),
                     'prompt': (BATCH / 'prompts' / f'{row["id"]}.txt').read_text().strip()})
        if len(jobs) == count:
            break
    print(json.dumps(jobs, ensure_ascii=False))


def claim_job(product_id):
    if (BATCH / 'generation-hold.json').exists():
        raise ValueError('Batch generation on hold pending source reconciliation')
    rows = {str(r['id']): r for r in read(BATCH / 'manifest.json')['products']}
    if product_id not in rows or (BATCH / 'receipts' / f'{product_id}.json').exists():
        raise ValueError('Unknown or already recorded product')
    source = BATCH / 'sources' / f'{product_id}.webp'
    assert sha(source) == rows[product_id]['source_sha256_at_audit']
    folder = BATCH / 'claims'
    folder.mkdir(exist_ok=True)
    # Exclusive creation prevents two sessions generating the same selected ID.
    with (folder / f'{product_id}.json').open('x') as file:
        json.dump({'id': product_id, 'state': 'running', 'source_sha256': sha(source),
                   'started_at': datetime.now(timezone.utc).isoformat()}, file, indent=2)
    print(json.dumps({'id': product_id, 'claimed': True}))


def fail_job(product_id, note):
    if not product_id.isdigit():
        raise ValueError('Invalid product ID')
    path = BATCH / 'claims' / f'{product_id}.json'
    claim = read(path)
    write(path, {**claim, 'state': 'failed', 'error': note,
                 'failed_at': datetime.now(timezone.utc).isoformat()})
    print(json.dumps({'id': product_id, 'state': 'failed'}))


def record(product_id, native, review, revision=False, prompt_file=None):
    from PIL import Image
    rows = {r['id']: r for r in read(BATCH / 'manifest.json')['products']}
    receipt_path = BATCH / 'receipts' / f'{product_id}.json'
    if product_id not in rows or (receipt_path.exists() and not revision):
        raise ValueError('Unknown or already recorded product')
    source = BATCH / 'sources' / f'{product_id}.webp'
    native = pathlib.Path(native).resolve()
    expected_root = pathlib.Path.home() / '.codex/generated_images'
    if expected_root not in native.parents:
        raise ValueError('Expected native ImageGen output')
    destination = BATCH / 'images' / f'{product_id}.png'
    previous = None
    if revision:
        previous = read(receipt_path)
        if previous['status'] != 'needs_revision' or not prompt_file:
            raise ValueError('Revision requires rejected prior result and exact new prompt file')
        revision_prompt = (BATCH / prompt_file).resolve()
        if BATCH not in revision_prompt.parents or not revision_prompt.read_text().strip():
            raise ValueError('Invalid revision prompt')
        archive = BATCH / 'attempts' / f'{product_id}-{previous["output_sha256"][:12]}'
        archive.mkdir(exist_ok=False)
        shutil.copy2(destination, archive / 'image.png')
        shutil.copy2(receipt_path, archive / 'receipt.json')
    if destination.exists() and not revision:
        raise ValueError('Do not overwrite prior output')
    shutil.copy2(native, destination)
    with Image.open(destination) as im:
        if im.mode != 'RGBA':
            raise ValueError('Missing RGBA')
        alpha = im.getchannel('A'); histogram = alpha.histogram()
        extrema = alpha.getextrema()
        valid = extrema[0] == 0 and extrema[1] >= 250 and histogram[0] > 0
        receipt = {'id': product_id, 'name': rows[product_id]['display_name'],
                   'tool': 'image_gen__imagegen', 'transparent_background': True,
                   'source_url': rows[product_id]['source_url'], 'source_sha256': sha(source),
                   'native_output_path': str(native), 'output_sha256': sha(destination),
                   'bytes': destination.stat().st_size, 'dimensions': im.size,
                   'alpha_extrema': alpha.getextrema(), 'alpha_bbox': alpha.getbbox(),
                   'transparent_fraction': histogram[0] / (im.width * im.height),
                   'valid_alpha': valid, 'prompt_file': prompt_file or f'prompts/{product_id}.txt',
                   'visual_review': review, 'visual_review_accepted': False,
                   'status': 'generated_pending_visual_review',
                   'recorded_at': datetime.now(timezone.utc).isoformat()}
    if previous:
        receipt['prior_output_sha256'] = previous['output_sha256']
    write(receipt_path, receipt)
    claim = BATCH / 'claims' / f'{product_id}.json'
    if claim.exists():
        write(claim, {**read(claim), 'state': 'recorded', 'output_sha256': receipt['output_sha256'],
                      'recorded_at': receipt['recorded_at']})
    print(json.dumps(receipt, ensure_ascii=False))


def status():
    from PIL import Image
    manifest = read(BATCH / 'manifest.json')
    receipts = [read(f) for f in sorted((BATCH / 'receipts').glob('*.json'))]
    errors = []
    cleanup_path = BATCH / 'png-cleanup-report.json'
    cleaned = {}
    storage = {}
    if cleanup_path.exists():
        cleaned = {r['id']: r for r in read(BATCH / 'png-cleanup-plan.json')['files']}
        storage = {r['id']: r for r in read(BATCH / 'storage-manifest.json')['products']}
    for r in receipts:
        r = read(BATCH / 'receipts' / f'{r["id"]}.json')
        file = BATCH / 'images' / f'{r["id"]}.png'
        if not file.exists() and r['id'] in cleaned:
            derivative = storage.get(r['id'], {})
            retained = BATCH / derivative.get('file', 'missing-webp')
            if (cleaned[r['id']]['sha256'] != r['output_sha256']
                    or derivative.get('master_sha256') != r['output_sha256']
                    or not retained.is_file() or sha(retained) != derivative.get('sha256')):
                errors.append(f'Invalid retained derivative after cleanup: {r["id"]}')
            continue
        with Image.open(file) as im:
            extrema = im.getchannel('A').getextrema() if im.mode == 'RGBA' else (255, 255)
            if im.mode != 'RGBA' or extrema[0] != 0 or extrema[1] < 250:
                errors.append(f'Invalid alpha: {r["id"]}')
        current_hash = sha(file)
        if current_hash != r['output_sha256']:
            # Cleanup may have atomically replaced this master during the scan.
            r = read(BATCH / 'receipts' / f'{r["id"]}.json')
        native_hash = r.get('native_output_sha256', r['output_sha256'])
        native = pathlib.Path(r['native_output_path'])
        if not native.is_file() and r.get('postprocessing'):
            native = BATCH / 'attempts' / f'{r["id"]}-before-alpha-cleanup-{native_hash[:12]}' / 'image.png'
        if current_hash != r['output_sha256'] or not native.is_file() or sha(native) != native_hash:
            errors.append(f'Native copy hash mismatch: {r["id"]}')
        if r.get('postprocessing'):
            report = read(BATCH / r['postprocessing']['report_file'])
            if (report['output_sha256'] != r['output_sha256']
                    or report['native_output_sha256'] != r['native_output_sha256']
                    or not report['all_original_rgb_preserved']
                    or not report['all_protected_rgba_preserved']
                    or not report['min_five_percent_clear_margin']):
                errors.append(f'Invalid alpha cleanup report: {r["id"]}')
    for product_id, expected in manifest['baseline_sha256'].items():
        file = ROOT / 'assets/product-cutouts/froiz-20261104-imagegen-5' / f'{product_id}-imagegen.png'
        if sha(file) != expected:
            errors.append(f'Baseline modified: {product_id}')
    out = {'target': manifest['target'], 'generated': len(receipts),
           'accepted': sum(r.get('visual_review_accepted') is True for r in receipts),
           'pending_generation': manifest['target'] - len(receipts), 'errors': errors,
           'needs_revision': sum(r.get('status') == 'needs_revision' for r in receipts),
           'published': len(list((BATCH / 'publications').glob('*.json'))),
           'local_png_removed': len(cleaned),
           'updated_at': datetime.now(timezone.utc).isoformat()}
    claims = [read(file) for file in (BATCH / 'claims').glob('*.json')]
    out['generation_in_flight'] = [c['id'] for c in claims if c['state'] == 'running'
                                  and not (BATCH / 'receipts' / f'{c["id"]}.json').exists()]
    out['generation_failed_claims'] = [c['id'] for c in claims if c['state'] == 'failed']
    write(BATCH / 'status.json', out)
    print(json.dumps(out))
    if errors:
        raise SystemExit(1)


def review(product_id, note, accepted):
    path = BATCH / 'receipts' / f'{product_id}.json'
    receipt = read(path)
    if not note or note == 'Pending visual review':
        raise ValueError('An explicit visual assessment is required')
    if accepted and not receipt['valid_alpha']:
        raise ValueError('Cannot accept invalid alpha')
    if (accepted and (BATCH / 'alpha-cleanup-required.json').exists()
            and not (BATCH / 'publications' / f'{product_id}.json').exists()
            and not receipt.get('postprocessing')):
        raise ValueError('Wait for authorized alpha cleanup before accepting this product')
    receipt.update(visual_review=note, visual_review_accepted=accepted,
                   status='accepted_local' if accepted else 'needs_revision',
                   reviewed_at=datetime.now(timezone.utc).isoformat())
    write(path, receipt)
    print(json.dumps({'id': product_id, 'accepted': accepted}))


def qa(offset, count, pending=False):
    """Render verification previews only; native source/output files stay unchanged."""
    from PIL import Image, ImageDraw
    products = read(BATCH / 'manifest.json')['products']
    if pending:
        products = [row for row in products
                    if (BATCH / 'receipts' / f'{row["id"]}.json').exists()
                    and not read(BATCH / 'receipts' / f'{row["id"]}.json')['visual_review_accepted']
                    and (not (BATCH / 'alpha-cleanup-required.json').exists()
                         or read(BATCH / 'receipts' / f'{row["id"]}.json').get('postprocessing'))][offset:offset + count]
    else:
        products = products[offset:offset + count]
    if not products:
        print(json.dumps({'ids': [], 'path': None}))
        return
    canvas = Image.new('RGB', (1080, 260 * len(products)), '#d9dee5')
    draw = ImageDraw.Draw(canvas)
    for index, row in enumerate(products):
        product_id = row['id']
        for column, (folder, suffix, color) in enumerate([
                ('sources', 'webp', '#ffffff'), ('images', 'png', '#f5f5f5'),
                ('images', 'png', '#222831')]):
            tile = Image.new('RGBA', (360, 260), color)
            file = BATCH / folder / f'{product_id}.{suffix}'
            if file.exists():
                with Image.open(file) as im:
                    thumb = im.convert('RGBA'); thumb.thumbnail((332, 220))
                    tile.alpha_composite(thumb, ((360 - thumb.width) // 2, 30 + (220 - thumb.height) // 2))
            canvas.paste(tile.convert('RGB'), (360 * column, 260 * index))
            draw.text((360 * column + 8, 260 * index + 8),
                      f'{product_id} | {"original" if column == 0 else "ImageGen + " + color}', fill='#808080')
    (BATCH / 'qa').mkdir(exist_ok=True)
    filename = (f'pending-{products[0]["id"]}-{products[-1]["id"]}.png' if pending
                else f'review-{offset:03}-{offset + count:03}.png')
    destination = BATCH / 'qa' / filename
    canvas.save(destination)
    if pending:
        print(json.dumps({'ids': [row['id'] for row in products], 'path': str(destination)}))
    else:
        print(destination)


def sources_qa(offset, count):
    from PIL import Image, ImageDraw
    rows = read(BATCH / 'manifest.json')['products'][offset:offset + count]
    canvas = Image.new('RGB', (1200, 280 * ((len(rows) + 3) // 4)), '#f2f4f7')
    draw = ImageDraw.Draw(canvas)
    for index, row in enumerate(rows):
        left, top = 300 * (index % 4), 280 * (index // 4)
        with Image.open(BATCH / 'sources' / f'{row["id"]}.webp') as im:
            thumb = im.convert('RGBA'); thumb.thumbnail((280, 235))
            canvas.paste(thumb, (left + (300 - thumb.width) // 2, top + 38 + (235 - thumb.height) // 2), thumb)
        draw.text((left + 8, top + 6), f'{row["id"]} | {row["display_name"][:38]}', fill='#222831')
    (BATCH / 'qa').mkdir(exist_ok=True)
    destination = BATCH / 'qa' / f'sources-{offset:03}-{offset + count:03}.png'
    canvas.save(destination)
    print(destination)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['init', 'download', 'next', 'claim', 'fail', 'record', 'review', 'qa', 'qa-pending', 'sources-qa', 'status'])
    parser.add_argument('--snapshot', default='/private/tmp/quefalta-froiz-alpha-audit.json')
    parser.add_argument('--count', type=int, default=0)
    parser.add_argument('--offset', type=int, default=0)
    parser.add_argument('--id')
    parser.add_argument('--native')
    parser.add_argument('--review', default='Pending visual review')
    parser.add_argument('--accept', action='store_true')
    parser.add_argument('--revision', action='store_true')
    parser.add_argument('--prompt-file')
    args = parser.parse_args()
    if args.action == 'init': initialize(args.snapshot)
    elif args.action == 'download': download(args.count)
    elif args.action == 'next': next_jobs(args.count or 4)
    elif args.action == 'claim': claim_job(args.id)
    elif args.action == 'fail': fail_job(args.id, args.review)
    elif args.action == 'record': record(args.id, args.native, args.review, args.revision, args.prompt_file)
    elif args.action == 'review': review(args.id, args.review, args.accept)
    elif args.action == 'qa': qa(args.offset, args.count or 8)
    elif args.action == 'qa-pending': qa(args.offset, args.count or 12, True)
    elif args.action == 'sources-qa': sources_qa(args.offset, args.count or 32)
    else: status()
