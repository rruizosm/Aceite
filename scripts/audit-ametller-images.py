#!/usr/bin/env python3
"""Read-only audit of original Ametller catalogue images (requires Pillow).

Usage: python audit-ametller-images.py snapshot.json report.json
The snapshot contains id, display_name, thumbnail, published and available.
Downloads are discarded after decoding; no image or database is modified.
"""
import concurrent.futures
from collections import Counter
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import sys
import time
from urllib.parse import quote, urlsplit, urlunsplit
from urllib.request import Request, urlopen

from PIL import Image


def audit(row):
    result = {key: row.get(key) for key in ["id", "display_name", "thumbnail", "published", "available"]}
    source = row.get("thumbnail")
    if not source:
        return dict(result, status="no_image")
    try:
        url = urlsplit(source)
        if url.scheme != "https" or url.netloc != "www.ametllerorigen.com":
            return dict(result, status="unsupported_source")
        path = quote(url.path, safe="/%:@!$&'()*+,;=-._~")
        source = urlunsplit((url.scheme, url.netloc, path, url.query, ""))
        for attempt in range(3):
            try:
                with urlopen(Request(source, headers={"User-Agent": "QueFalta-image-audit/1.0"}), timeout=30) as response:
                    data = response.read(25 * 1024 * 1024 + 1)
                if len(data) > 25 * 1024 * 1024:
                    raise ValueError("image_too_large")
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(attempt + 1)
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            result.update(format=image.format, mode=image.mode, width=image.width, height=image.height,
                          bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
            if "A" not in image.getbands() and "transparency" not in image.info:
                return dict(result, status="opaque", reason="no_alpha_channel")
            alpha = image.convert("RGBA").getchannel("A")
            minimum, maximum = alpha.getextrema()
            result["alpha_extrema"] = [minimum, maximum]
            if minimum == 255:
                return dict(result, status="opaque", reason="alpha_fully_opaque")
            if maximum == 0:
                return dict(result, status="empty_image")
            hist = alpha.histogram()
            result["transparent_fraction"] = round(sum(hist[:255]) / (image.width * image.height), 8)
            result["clear_fraction"] = round(sum(hist[:16]) / (image.width * image.height), 8)
            border = alpha.crop((0, 0, image.width, 1)).tobytes()
            border += alpha.crop((0, image.height - 1, image.width, image.height)).tobytes()
            border += alpha.crop((0, 0, 1, image.height)).tobytes()
            border += alpha.crop((image.width - 1, 0, image.width, image.height)).tobytes()
            result["transparent_border_fraction"] = round(sum(value < 255 for value in border) / len(border), 8)
            margin = max(2, round(min(image.width, image.height) * .01))
            if image.width > margin * 2 and image.height > margin * 2:
                core = alpha.crop((margin, margin, image.width - margin, image.height - margin))
                result["core_alpha_extrema"] = list(core.getextrema())
                if core.getextrema()[0] == 255:
                    return dict(result, status="border_alpha_only", reason="All pixels beyond the outer 1% frame are opaque.")
            status = "transparent" if min(border) < 16 and result["clear_fraction"] >= .001 else "partial_transparency"
            return dict(result, status=status)
    except Exception as error:
        return dict(result, status="error", error=f"{type(error).__name__}: {error}")


if __name__ == "__main__":
    rows = json.loads(Path(sys.argv[1]).read_text())
    prior = {}
    if "--resume" in sys.argv[3:]:
        prior = {row["id"]: row for row in json.loads(Path(sys.argv[2]).read_text())["results"]
                 if row["status"] in ("opaque", "no_image")}
    reused = [prior[row["id"]] for row in rows if row["id"] in prior and prior[row["id"]]["thumbnail"] == row.get("thumbnail")]
    reused_ids = {row["id"] for row in reused}
    pending = [row for row in rows if row["id"] not in reused_ids]
    results = list(reused)
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for result in pool.map(audit, pending):
            results.append(result)
            if len(results) % 100 == 0:
                print(f"[ametller alpha] {len(results)}/{len(rows)}", file=sys.stderr, flush=True)
    results.sort(key=lambda row: row["id"])
    active = [row for row in results if row["published"] and row["available"]]
    report = {"created_at": datetime.now(timezone.utc).isoformat(), "store": "ametller",
              "method": "Original primary images downloaded and decoded; alpha extrema and exterior alpha inspected. No image or database edits.",
              "total": len(results), "reused": len(reused), "counts": dict(Counter(row["status"] for row in results)),
              "active_total": len(active), "active_counts": dict(Counter(row["status"] for row in active)),
              "formats": dict(Counter(row.get("format") for row in results if row.get("format"))),
              "results": results}
    Path(sys.argv[2]).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({key: value for key, value in report.items() if key != "results"}, ensure_ascii=False))
    if report["counts"].get("error"):
        sys.exit(1)
