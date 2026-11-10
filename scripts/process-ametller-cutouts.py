#!/usr/bin/env python3
"""Resumable BiRefNet Lite catalogue worker. Stages images for visual review only.

Publishing is a separate step and requires a reviewed batch manifest.
Originals plus native alpha masks reconstruct the full-resolution master.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import shutil
import time
from urllib.request import urlopen

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from lib.ametller_cutout_model import create_session, digest

parser = argparse.ArgumentParser()
parser.add_argument('snapshot')
parser.add_argument('--output', required=True)
parser.add_argument('--model', default='/private/tmp/quefalta-birefnet-models/models/birefnet-general-lite/birefnet-general-lite.onnx')
parser.add_argument('--cache', default='/private/tmp/quefalta-birefnet-coreml-fixed')
parser.add_argument('--backend', choices=['coreml', 'cpu', 'cuda', 'directml'], default='cpu')
parser.add_argument('--device', type=int, default=0)
parser.add_argument('--batch-size', type=int, default=24)
parser.add_argument('--limit', type=int)
args = parser.parse_args()
root = Path(args.output).resolve()
for child in ('items', 'batches', 'sheets', 'publications'):
    (root / child).mkdir(parents=True, exist_ok=True)
snapshot = json.loads(Path(args.snapshot).read_text(encoding='utf8'))
rows = sorted([row for row in snapshot if not row.get('illustration_url') and row.get('thumbnail')],
              key=lambda row: (not (row['published'] and row['available']), row['id']))
if args.limit:
    rows = rows[:args.limit]
if not 1 <= args.batch_size <= 32:
    raise ValueError('Batch size must be between 1 and 32')
(root / 'catalog.json').write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + '\n', encoding='utf8')


def save(path, value):
    temporary = path.with_suffix('.json.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    temporary.replace(path)


def download(row):
    if not row['id'].isdigit() or not row['thumbnail'].startswith('https://www.ametllerorigen.com/on/demandware.static/'):
        return {**row, 'state': 'failed_download', 'error': 'Unsupported identity/source'}
    folder = root / 'items' / row['id']
    folder.mkdir(exist_ok=True)
    record = folder / 'result.json'
    if record.exists():
        previous = json.loads(record.read_text(encoding='utf8'))
        source = root / previous.get('source_file', 'missing')
        if previous.get('thumbnail') == row['thumbnail'] and source.is_file() and digest(source) == previous.get('source_sha256'):
            if previous.get('state') == 'processed':
                image = root / previous['output_file']
                mask = root / previous['mask_file']
                if image.is_file() and mask.is_file() and digest(image) == previous['output_sha256'] and digest(mask) == previous['mask_sha256']:
                    return previous
            return {**previous, **row, 'state': 'downloaded'}
    try:
        for attempt in range(3):
            try:
                with urlopen(row['thumbnail'], timeout=30) as response:
                    data = response.read(25 * 1024 * 1024 + 1)
                if len(data) > 25 * 1024 * 1024:
                    raise ValueError('Image exceeds 25 MiB')
                with Image.open(io.BytesIO(data)) as image:
                    image.load()
                    extension = {'JPEG': 'jpg', 'PNG': 'png', 'WEBP': 'webp'}[image.format]
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(attempt + 1)
        source = folder / f'original.{extension}'
        source.write_bytes(data)
        result = {**row, 'state': 'downloaded', 'source_file': str(source.relative_to(root)), 'source_sha256': digest(source)}
    except Exception as error:
        result = {**row, 'state': 'failed_download', 'error': f'{type(error).__name__}: {error}'}
    save(record, result)
    return result


font_path = Path('/System/Library/Fonts/Supplemental/Arial.ttf')
font = ImageFont.truetype(str(font_path), 15) if font_path.exists() else ImageFont.load_default(size=15)


def contact_sheet(batch, path):
    width, height = 380, 260
    canvas = Image.new('RGB', (width * 4, height * ((len(batch) + 3) // 4)), 'white')
    draw = ImageDraw.Draw(canvas)
    for index, result in enumerate(batch):
        x, y = (index % 4) * width, (index // 4) * height
        draw.text((x + 6, y + 4), f"{result['id']} · {result['display_name'][:42]}", fill='black', font=font)
        draw.text((x + 6, y + 23), result['state'], fill='red' if result['state'] != 'processed' else '#555555', font=font)
        for panel, field in enumerate(('source_file', 'output_file')):
            if not result.get(field):
                continue
            image = Image.open(root / result[field]).convert('RGBA')
            image.thumbnail((178, 198), Image.Resampling.LANCZOS)
            background = Image.new('RGBA', (184, 210), (255, 255, 255, 255) if panel == 0 else (39, 46, 58, 255))
            background.alpha_composite(image, ((184 - image.width) // 2, (210 - image.height) // 2))
            canvas.paste(background.convert('RGB'), (x + 4 + panel * 188, y + 47))
    canvas.save(path)


print(json.dumps({'pending': len(rows), 'backend': args.backend, 'output': str(root)}), flush=True)
model_hash = digest(args.model)
session = None
results = []
with ThreadPoolExecutor(max_workers=4) as pool:
    futures = {row['id']: pool.submit(download, row) for row in rows}
    for index, row in enumerate(rows):
        result = futures[row['id']].result()
        folder = root / 'items' / row['id']
        if result['state'] == 'downloaded':
            try:
                if shutil.disk_usage(root).free < 4 * 1024**3:
                    raise RuntimeError('Less than 4 GiB free; preserve staged files and free disk space')
                if session is None:
                    print('Loading model', flush=True)
                    session = create_session(args.model, args.cache, args.backend, args.device)
                    print('Model loaded', flush=True)
                source = Image.open(root / result['source_file']).convert('RGBA').convert('RGB')
                started = time.perf_counter()
                mask = session.predict(source)[0].convert('L')
                seconds = time.perf_counter() - started
                if mask.size != source.size or mask.getextrema() != (0, 255):
                    raise ValueError('Mask does not contain both exterior and visible product')
                master = source.convert('RGBA')
                master.putalpha(mask)
                if not np.array_equal(np.asarray(master)[:, :, :3], np.asarray(source)):
                    raise ValueError('RGB changed')
                mask_path = folder / 'alpha.png'
                mask.save(mask_path, optimize=True)
                if not np.array_equal(np.asarray(Image.open(mask_path)), np.asarray(mask)):
                    raise ValueError('Stored mask changed')
                published = master.copy()
                output = folder / 'pantry.png'
                if max(published.size) > 1200:
                    published.thumbnail((1200, 1200), Image.Resampling.LANCZOS)
                for maximum in (1200, 1000, 800):
                    if max(published.size) > maximum:
                        published.thumbnail((maximum, maximum), Image.Resampling.LANCZOS)
                    published.save(output, optimize=True)
                    if output.stat().st_size <= 3 * 1024 * 1024:
                        break
                if output.stat().st_size > 3 * 1024 * 1024:
                    raise ValueError('Derivative exceeds Storage limit')
                checked = Image.open(output).convert('RGBA')
                if not np.array_equal(np.asarray(checked), np.asarray(published)):
                    raise ValueError('Stored derivative changed')
                hist = mask.histogram()
                transparent = sum(hist[:16]) / (source.width * source.height)
                warnings = ['unusual_foreground_area'] if not .01 <= transparent <= .98 else []
                result.update(state='processed', model='birefnet-general-lite', backend=args.backend,
                              model_sha256=model_hash, master_rgb_unchanged=True,
                              source_size=list(source.size), output_size=list(checked.size),
                              resized=checked.size != source.size, transparent_fraction=transparent,
                              mask_file=str(mask_path.relative_to(root)), mask_sha256=digest(mask_path),
                              output_file=str(output.relative_to(root)), output_sha256=digest(output),
                              output_bytes=output.stat().st_size, inference_seconds=round(seconds, 3), warnings=warnings)
            except Exception as error:
                result.update(state='failed_processing', error=f'{type(error).__name__}: {error}')
            save(folder / 'result.json', result)
        results.append(result)
        print(json.dumps({'done': index + 1, 'total': len(rows), 'id': row['id'], 'state': result['state'], 'seconds': result.get('inference_seconds'), 'error': result.get('error')}), flush=True)
        if (index + 1) % args.batch_size == 0 or index + 1 == len(rows):
            batch_index = index // args.batch_size + 1
            batch = results[-((index % args.batch_size) + 1):]
            batch_path = root / 'batches' / f'{batch_index:04}.json'
            # A reviewer writes approved_ids only after opening the sheet.
            prior = json.loads(batch_path.read_text(encoding='utf8')) if batch_path.exists() else {}
            sheet = root / 'sheets' / f'{batch_index:04}.png'
            contact_sheet(batch, sheet)
            save(batch_path, {'batch': batch_index, 'sheet': str(sheet.relative_to(root)), 'products': batch,
                             'approved_ids': prior.get('approved_ids', [])})
            save(root / 'progress.json', {'updated_at': datetime.now(timezone.utc).isoformat(), 'done': index + 1,
                                         'total': len(rows), 'last_batch': batch_index,
                                         'processed': sum(item['state'] == 'processed' for item in results),
                                         'failed': sum(item['state'].startswith('failed') for item in results)})
print('Processing complete; publishing still requires visual review.', flush=True)
