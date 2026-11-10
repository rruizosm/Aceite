#!/usr/bin/env python3
"""Read catalogue rows from stdin; inspect official WebP bytes, never edit pixels.

Requires Pillow (scripts/requirements-aldi-images.txt). Outputs one JSON receipt.
"""
import concurrent.futures
import hashlib
import io
import json
import sys
import time
from urllib.parse import parse_qsl, quote, urlencode, urlsplit, urlunsplit
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from PIL import Image


def candidate(source, bounded=False):
    url = urlsplit(source or "")
    if (url.scheme != "https" or url.netloc != "s7g10.scene7.com"
            or not url.path.startswith("/is/image/aldinord/")):
        raise ValueError("unsupported_source")
    query = dict(parse_qsl(url.query))
    query.update(bfc="on", wid="1440", fmt="webp-alpha")
    if bounded:
        query.update(hei="1440", fit="constrain")
    path = quote(url.path, safe="/%:@!$&'()*+,;=-._~")
    return urlunsplit((url.scheme, url.netloc, path, urlencode(query), ""))


def audit(row):
    result = {"id": row["id"], "thumbnail": row.get("thumbnail"),
              "previous_illustration_url": row.get("illustration_url")}
    try:
        url = candidate(row.get("thumbnail"))
        result["candidate_url"] = url
        previous = row.get("illustration_url")
        if previous in (url, candidate(row.get("thumbnail"), bounded=True)):
            return dict(result, candidate_url=previous, status="already_linked")
        if previous:
            # Preserve manually curated cutouts; replace only URLs made by this job.
            old = urlsplit(previous)
            if not (old.netloc == "s7g10.scene7.com"
                    and old.path.startswith("/is/image/aldinord/")
                    and dict(parse_qsl(old.query)).get("fmt") == "webp-alpha"):
                return dict(result, status="preserved_custom")
        for attempt in range(3):
            try:
                with urlopen(Request(url, headers={"User-Agent": "QueFalta-image-audit/1.0"}), timeout=30) as response:
                    data = response.read(20 * 1024 * 1024 + 1)
                if len(data) > 20 * 1024 * 1024:
                    raise ValueError("image_too_large")
                break
            except HTTPError as error:
                if (error.code == 403 and b"illegal image size" in error.read(1024).lower()
                        and attempt < 2 and url != candidate(row.get("thumbnail"), bounded=True)):
                    url = candidate(row.get("thumbnail"), bounded=True)
                    result["candidate_url"] = url
                    continue
                if attempt == 2:
                    raise
                time.sleep(attempt + 1)
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(attempt + 1)
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            if image.format != "WEBP":
                raise ValueError("unexpected_format")
            result.update(width=image.width, height=image.height,
                          sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))
            if "A" not in image.getbands():
                return dict(result, status="opaque")
            alpha = image.getchannel("A")
            histogram = alpha.histogram()
            count = image.width * image.height
            transparent = sum(histogram[:16])
            visible = sum(histogram[16:])
            border = list(alpha.crop((0, 0, image.width, 1)).get_flattened_data())
            border += list(alpha.crop((0, image.height - 1, image.width, image.height)).get_flattened_data())
            border += list(alpha.crop((0, 0, 1, image.height)).get_flattened_data())
            border += list(alpha.crop((image.width - 1, 0, image.width, image.height)).get_flattened_data())
            border_fraction = sum(value < 16 for value in border) / len(border)
            result.update(transparent_fraction=round(transparent / count, 6),
                          transparent_border_fraction=round(border_fraction, 6),
                          alpha_extrema=alpha.getextrema())
            # Demand real exterior transparency and visible product content.
            status = "transparent" if transparent / count >= .001 and border_fraction >= .01 and visible else "opaque"
            return dict(result, status=status)
    except ValueError as error:
        return dict(result, status="rejected", error=str(error))
    except Exception as error:
        return dict(result, status="error", error=f"{type(error).__name__}: {error}")


if __name__ == "__main__":
    rows = json.load(sys.stdin)
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for result in pool.map(audit, rows):
            results.append(result)
            if len(results) % 100 == 0:
                print(f"[aldi alpha] {len(results)}/{len(rows)}", file=sys.stderr, flush=True)
    print(json.dumps(results, ensure_ascii=False))
