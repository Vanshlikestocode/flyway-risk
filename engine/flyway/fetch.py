"""Download the public inputs into data/raw (small files; total about 13 MB).

  python -m flyway.fetch            # detections only (weekly refresh)
  python -m flyway.fetch --static   # also county shapes and the 2022 poultry census (once)
"""

from __future__ import annotations

import argparse
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
TABLEAU = "https://publicdashboards.dl.usda.gov/t/MRP_PUB/views"

DETECTIONS = {
    # APHIS wild-bird table (the CSV the APHIS page itself loads)
    "wild_birds.csv": "https://www.aphis.usda.gov/sites/default/files/hpai-wild-birds.csv",
    # the "ExportToCsv" sheet of APHIS's public poultry and livestock dashboards
    "poultry.csv": f"{TABLEAU}/VS_Avian_HPAIConfirmedDetections2022/ExportToCsv.csv",
    "livestock.csv": f"{TABLEAU}/VS_Cattle_HPAIConfirmedDetections2024/ExportToCsv.csv",
}
STATIC = {
    "counties-10m.json": "https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/counties-10m.json",
    "countries-50m.json": "https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json",
    "agcensus2022.xlsx": "https://www.nass.usda.gov/sites/default/files/publications/agcensus/2022/Online_Resources/"
    "Ag_Census_Web_Maps/Data_download/NASSAgCensusDownload2022_175maps_Links.xlsx",
}


def get(url: str, dest: Path, min_bytes: int = 1000) -> int:
    for attempt in range(4):
        try:
            r = requests.get(url, timeout=120)  # default client header; APHIS refuses some custom ones
            r.raise_for_status()
            if len(r.content) < min_bytes:
                raise ValueError(f"{url}: only {len(r.content)} bytes")
            tmp = dest.with_suffix(dest.suffix + ".part")
            tmp.write_bytes(r.content)
            tmp.replace(dest)  # never leave a half-written file in place of a good one
            return len(r.content)
        except (requests.RequestException, ValueError):
            if attempt == 3:
                raise
            time.sleep(5 * (attempt + 1))
    return 0


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--static", action="store_true")
    a = ap.parse_args()
    RAW.mkdir(parents=True, exist_ok=True)
    files = {**DETECTIONS, **(STATIC if a.static else {})}
    for name, url in files.items():
        n = get(url, RAW / name, min_bytes=50_000 if name != "livestock.csv" else 10_000)
        print(f"{name}: {n / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
