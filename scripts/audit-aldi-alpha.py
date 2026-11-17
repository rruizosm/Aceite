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


def without_asset_suffix(source):
    url = urlsplit(source)
    for suffix in (" ID", "%20ID"):
        if url.path.endswith(suffix):
            return urlunsplit(url._replace(path=url.path.removesuffix(suffix)))
    return None


def audit(row):
    result = {"id": row["id"], "thumbnail": row.get("thumbnail"),
              "previous_illustration_url": row.get("illustration_url")}
    try:
        source = row.get("thumbnail")
        url = candidate(source)
        result["candidate_url"] = url
        fallback_source = without_asset_suffix(source)
        candidates = {url, candidate(source, bounded=True)}
        if fallback_source:
            candidates.update((candidate(fallback_source), candidate(fallback_source, bounded=True)))
        previous = row.get("illustration_url")
        if previous in candidates:
            return dict(result, candidate_url=previous, status="already_linked")
        if previous:
            # Preserve manually curated cutouts; replace only URLs made by this job.
            old = urlsplit(previous)
            if not (old.netloc == "s7g10.scene7.com"
                    and old.path.startswith("/is/image/aldinord/")
                    and dict(parse_qsl(old.query)).get("fmt") == "webp-alpha"):
                return dict(result, status="preserved_custom")
        bounded = False
        failures = 0
        while True:
            try:
                with urlopen(Request(url, headers={"User-Agent": "QueFalta-image-audit/1.0"}), timeout=30) as response:
                    data = response.read(20 * 1024 * 1024 + 1)
                break
            except HTTPError as error:
                with error:
                    detail = error.read(1024).strip().lower() if error.code == 403 else b""
                if detail == b"unable to find image":
                    if not fallback_source:
                        return dict(result, status="source_missing", error="HTTP 403: Unable to find image")
                    source, fallback_source = fallback_source, None
                    bounded = False
                elif b"illegal image size" in detail and not bounded:
                    bounded = True
                else:
                    failures += 1
                    if failures == 3:
                        raise
                    time.sleep(failures)
                    continue
                url = candidate(source, bounded=bounded)
                result["candidate_url"] = url
                failures = 0
            except Exception:
                failures += 1
                if failures == 3:
                    raise
                time.sleep(failures)
        if len(data) > 20 * 1024 * 1024:
            raise ValueError("image_too_large")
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
