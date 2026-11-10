#!/usr/bin/env python3
"""Five local BiRefNet trials. No uploads or database writes.

Requires rembg[cpu]==2.0.86 and Pillow==12.3.0. Set U2NET_HOME to a model cache.
Run with the sample folder; --download-only prepares the original contact sheet.
"""
import hashlib
import io
import json
from pathlib import Path
import sys
import time
from urllib.request import urlopen

import numpy as np
from PIL import Image, ImageDraw, ImageFont

folder = Path(sys.argv[1])
manifest = json.loads((folder / "manifest.json").read_text())
model = sys.argv[sys.argv.index('--model') + 1] if '--model' in sys.argv else 'birefnet-general'
if model not in ('birefnet-general', 'birefnet-general-lite'):
    raise ValueError('Unsupported trial model')
suffix = 'birefnet-lite' if model.endswith('-lite') else 'birefnet'
manifest['model'] = model
if manifest["store"] != "ametller" or len(manifest["products"]) != 5:
    raise ValueError("Only the five Ametller samples are allowed")
sources = []
for product in manifest["products"]:
    if not product["thumbnail"].startswith("https://www.ametllerorigen.com/on/demandware.static/"):
        raise ValueError("Unexpected image source")
    source_path = folder / product.get("source_file", "missing")
    if not source_path.is_file():
        with urlopen(product["thumbnail"], timeout=30) as response:
            data = response.read(25 * 1024 * 1024 + 1)
        if len(data) > 25 * 1024 * 1024:
            raise ValueError("Image too large")
        with Image.open(io.BytesIO(data)) as image:
            extension = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}[image.format]
        source_path = folder / f"{product['id']}-original.{extension}"
        source_path.write_bytes(data)
        product["source_file"] = source_path.name
        product["source_sha256"] = hashlib.sha256(data).hexdigest()
    if hashlib.sha256(source_path.read_bytes()).hexdigest() != product["source_sha256"]:
        raise ValueError("Original image changed")
    sources.append(Image.open(source_path).convert("RGBA").convert("RGB"))
(folder / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")

font_path = Path("/System/Library/Fonts/Supplemental/Arial.ttf")
font = ImageFont.truetype(str(font_path), 19) if font_path.exists() else ImageFont.load_default(size=19)


def sheet(images, output, row_names):
    cell, side, header = 310, 145, 65
    canvas = Image.new("RGB", (side + cell * 5, header + cell * len(images)), "white")
    draw = ImageDraw.Draw(canvas)
    for column, product in enumerate(manifest["products"]):
        draw.text((side + column * cell + 10, 18), f"{product['id']} · {product['role']}", fill="black", font=font)
    for row, pictures in enumerate(images):
        draw.text((10, header + row * cell + 130), row_names[row], fill="black", font=font)
        for column, image in enumerate(pictures):
            background = Image.new("RGBA", (cell, cell), (255, 255, 255, 255))
            if row == 1:
                grid = ImageDraw.Draw(background)
                for y in range(0, cell, 15):
                    for x in range(0, cell, 15):
                        grid.rectangle((x, y, x + 14, y + 14), fill=(211, 211, 211, 255) if (x // 15 + y // 15) % 2 else (240, 240, 240, 255))
            elif row == 2:
                background.paste((39, 46, 58, 255), (0, 0, cell, cell))
            thumbnail = image.convert("RGBA")
            thumbnail.thumbnail((cell - 24, cell - 24), Image.Resampling.LANCZOS)
            background.alpha_composite(thumbnail, ((cell - thumbnail.width) // 2, (cell - thumbnail.height) // 2))
            canvas.paste(background.convert("RGB"), (side + column * cell, header + row * cell))
    canvas.save(folder / output)


if "--download-only" in sys.argv[2:]:
    sheet([sources], "originals.png", ["Original"])
    print(folder / "originals.png")
    sys.exit(0)

from rembg import new_session

start = time.perf_counter()
session = new_session(model, providers=["CPUExecutionProvider"])
load_seconds = time.perf_counter() - start
results, cutouts = [], []
for product, source in zip(manifest["products"], sources):
    start = time.perf_counter()
    # Predict only a mask; do not composite against black, estimate foreground
    # colours, regenerate labels, or change any original RGB values.
    mask = session.predict(source)[0].convert("L")
    elapsed = time.perf_counter() - start
    if mask.size != source.size:
        raise ValueError("Mask resolution changed")
    result = source.convert("RGBA")
    result.putalpha(mask)
    output = folder / f"{product['id']}-{suffix}.png"
    result.save(output, optimize=True)
    decoded = Image.open(output).convert("RGBA")
    original_rgb = np.asarray(source)
    actual = np.asarray(decoded)
    if not np.array_equal(original_rgb, actual[:, :, :3]):
        raise ValueError("RGB was modified")
    if decoded.size != source.size or mask.getextrema() != (0, 255):
        raise ValueError("Invalid size/alpha")
    histogram = mask.histogram()
    results.append({"id": product["id"], "display_name": product["display_name"],
                    "file": output.name, "width": source.width, "height": source.height,
                    "rgb_unchanged": True, "alpha_extrema": mask.getextrema(),
                    "transparent_fraction": sum(histogram[:16]) / (source.width * source.height),
                    "inference_seconds": round(elapsed, 3),
                    "source_sha256": product["source_sha256"],
                    "output_sha256": hashlib.sha256(output.read_bytes()).hexdigest()})
    cutouts.append(decoded)
    print(json.dumps(results[-1], ensure_ascii=False), flush=True)
sheet([sources, cutouts, cutouts], f"comparison-{suffix}.png", ["Original", "Sin fondo", "Fondo oscuro"])
receipt = {"model": model, "rembg": "2.0.86", "backend": "CPUExecutionProvider",
           "session_load_seconds": round(load_seconds, 3), "results": results,
           "database_modified": False, "uploaded": False, "visual_review": "pending"}
(folder / f"verification-{suffix}.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n")
