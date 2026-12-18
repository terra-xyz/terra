#!/usr/bin/env python3
"""Build the small static Copernicus GLO-30 terrain pilot for Terra.

This is deliberately a *pilot* pipeline, not global preprocessing. It downloads
two 1-degree Copernicus DEM GLO-30 Public cloud-optimized GeoTIFF tiles (AWS
Open Data, no key), downsamples each to a compact 256x256 int16 metre grid and
writes `public/terrain/pilot/index.json` plus `*.bin` heightmaps.

The output is for interactive preview only: the source is a Digital Surface
Model (~30 m), not bare-earth and not survey data. Full global coverage uses
the keyless quantized-mesh provider; this pilot is the zero-network fallback.

Usage (from terra-web/):
  python3 scripts/build-terrain-pilot.py
Optional cached source tiles: pass `--cache /tmp/copernicus` with TIFFs named
`cop_N03_E011.tif` / `cop_N47_E008.tif`.
"""
from __future__ import annotations

import hashlib
import json
import math
import sys
import urllib.request
from pathlib import Path

try:
    import numpy as np
    from PIL import Image
except Exception as exc:  # pragma: no cover - developer tooling only
    sys.exit(f"Pillow + numpy are required: {exc}")

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "terrain" / "pilot"
CACHE = Path("/tmp/opencode")

TILES = [
    {
        "id": "yaounde",
        "name": "Yaoundé, Cameroon",
        "tile": "N03_00_E011_00",
        "tile_lat": 3,
        "tile_lon": 11,
        "center": [11.5021, 3.848],
        "source_file": "cop_N03_E011.tif",
        "url": "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N03_00_E011_00_DEM/Copernicus_DSM_COG_10_N03_00_E011_00_DEM.tif",
    },
    {
        "id": "zurich",
        "name": "Zurich, Switzerland",
        "tile": "N47_00_E008_00",
        "tile_lat": 47,
        "tile_lon": 8,
        "center": [8.5417, 47.3769],
        "source_file": "cop_N47_E008.tif",
        "url": "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N47_00_E008_00_DEM/Copernicus_DSM_COG_10_N47_00_E008_00_DEM.tif",
    },
]

GRID = 256
ATTRIBUTION = (
    "Copernicus DEM GLO-30 Public © DLR e.V. and © Airbus Defence and Space GmbH, "
    "provided under COPERNICUS by the European Union and ESA"
)
LICENCE = "Copernicus DEM Licence — free use with attribution; see Copernicus DEM product licence"


def fetch_tile(entry: dict) -> Path:
    cached = CACHE / entry["source_file"]
    if cached.exists() and cached.stat().st_size > 1_000_000:
        return cached
    cached.parent.mkdir(parents=True, exist_ok=True)
    print(f"fetching {entry['tile']} -> {cached}")
    req = urllib.request.Request(entry["url"], headers={"User-Agent": "TerraPilotTerrain/1.0"})
    with urllib.request.urlopen(req, timeout=240) as response, cached.open("wb") as out:
        while chunk := response.read(1024 * 1024):
            out.write(chunk)
    return cached


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    entries = []
    for spec in TILES:
        source = fetch_tile(spec)
        image = Image.open(source)
        if image.mode != "F":
            image = image.convert("F")
        width, height = image.size
        # PIL bilinear downsampling keeps the regional relief without shipping
        # a 40 MB GeoTIFF per city. Heights are rounded to metres (int16).
        resized = image.resize((GRID, GRID), Image.Resampling.BILINEAR)
        heights = np.asarray(resized, dtype=np.float32)
        quantized = np.clip(np.rint(heights), -32768, 32767).astype("<i2")
        out_file = f"{spec['id']}.bin"
        (OUT / out_file).write_bytes(quantized.tobytes())
        digest = hashlib.sha256(quantized.tobytes()).hexdigest()
        west = float(spec["tile_lon"])
        south = float(spec["tile_lat"])
        entry = {
            "id": spec["id"],
            "name": spec["name"],
            "file": out_file,
            "width": GRID,
            "height": GRID,
            "bounds": [west, south, west + 1.0, south + 1.0],
            "center": spec["center"],
            "centerHeightM": round(
                float(heights[
                    min(GRID - 1, max(0, int((south + 1.0 - spec["center"][1]) * GRID))),
                    min(GRID - 1, max(0, int((spec["center"][0] - west) * GRID))),
                ]),
                1,
            ),
            "minHeightM": round(float(heights.min()), 1),
            "maxHeightM": round(float(heights.max()), 1),
            "meanHeightM": round(float(heights.mean()), 1),
            "source": f"Copernicus DEM GLO-30 Public {spec['tile']}",
            "sha256": digest,
            "bytes": len(quantized.tobytes()),
        }
        entries.append(entry)
        print(f"{spec['id']}: {heights.min():.1f}..{heights.max():.1f} m, {entry['bytes']} bytes")

    manifest = {
        "schema": 1,
        "modelType": "DSM",
        "source": "Copernicus DEM GLO-30 Public (2021 release, 1 arc-second ≈ 30 m)",
        "licence": LICENCE,
        "attribution": ATTRIBUTION,
        "resolutionNote": "Downsampled to 256×256 for zero-network pilot preview; not survey data.",
        "grid": GRID,
        "encoding": "int16 little-endian metres, row-major north to south, west to east",
        "tiles": entries,
    }
    (OUT / "index.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"wrote {OUT / 'index.json'}")


if __name__ == "__main__":
    main()
