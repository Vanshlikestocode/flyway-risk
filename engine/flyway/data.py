"""Counties, flyways, detections and poultry density as tidy tables.

Every detection is placed in a county (FIPS) and dated by the day it became known:
NVSL "Date Detected" for wild birds, "Confirmed Diagnosis" for flocks and herds.
"""

from __future__ import annotations

import json
import re
import unicodedata
from functools import cache
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
STORE = ROOT / "store"  # small processed tables that are committed (weather history, county table)

# USFWS Migratory Bird Program administrative flyways, by state.
FLYWAY_STATES = {
    "Atlantic": "CT DE FL GA ME MD MA NH NJ NY NC PA RI SC VT VA WV",
    "Mississippi": "AL AR IL IN IA KY LA MI MN MS MO OH TN WI",
    "Central": "KS NE ND OK SD TX MT WY CO NM",
    "Pacific": "AK AZ CA ID NV OR UT WA HI MT WY CO NM",
}
# MT, WY, CO and NM are split at the Continental Divide. shortcut: one longitude per state approximates the
# divide at county-centroid resolution; upgrade to the USFWS polygon layer if a county on the line matters.
DIVIDE_LON = {"MT": -112.4, "WY": -109.6, "CO": -106.3, "NM": -107.9}

STATE_ABBR = {
    "Alabama": "AL", "Alaska": "AK", "Arizona": "AZ", "Arkansas": "AR", "California": "CA", "Colorado": "CO",
    "Connecticut": "CT", "Delaware": "DE", "District of Columbia": "DC", "Florida": "FL", "Georgia": "GA",
    "Hawaii": "HI", "Idaho": "ID", "Illinois": "IL", "Indiana": "IN", "Iowa": "IA", "Kansas": "KS",
    "Kentucky": "KY", "Louisiana": "LA", "Maine": "ME", "Maryland": "MD", "Massachusetts": "MA", "Michigan": "MI",
    "Minnesota": "MN", "Mississippi": "MS", "Missouri": "MO", "Montana": "MT", "Nebraska": "NE", "Nevada": "NV",
    "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC",
    "North Dakota": "ND", "Ohio": "OH", "Oklahoma": "OK", "Oregon": "OR", "Pennsylvania": "PA",
    "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", "Tennessee": "TN", "Texas": "TX",
    "Utah": "UT", "Vermont": "VT", "Virginia": "VA", "Washington": "WA", "West Virginia": "WV",
    "Wisconsin": "WI", "Wyoming": "WY", "DC": "DC",
}


def _decode_topo(topo: dict) -> list[np.ndarray]:
    """Quantized, delta-encoded TopoJSON arcs -> absolute lon/lat arrays."""
    sx, sy = topo["transform"]["scale"]
    tx, ty = topo["transform"]["translate"]
    out = []
    for arc in topo["arcs"]:
        a = np.cumsum(np.asarray(arc, dtype=float), axis=0)
        out.append(np.column_stack([a[:, 0] * sx + tx, a[:, 1] * sy + ty]))
    return out


def _ring(arcs: list[np.ndarray], idx: list[int]) -> np.ndarray:
    pts = [arcs[i] if i >= 0 else arcs[~i][::-1] for i in idx]
    return np.concatenate(pts)


def _area_centroid(ring: np.ndarray) -> tuple[float, float, float]:
    x, y = ring[:, 0], ring[:, 1]
    cross = x * np.roll(y, -1) - np.roll(x, -1) * y
    a = cross.sum() / 2
    if abs(a) < 1e-12:
        return 0.0, float(x.mean()), float(y.mean())
    return a, float(((x + np.roll(x, -1)) * cross).sum() / (6 * a)), float(((y + np.roll(y, -1)) * cross).sum() / (6 * a))


def flyway_of(state: str, lon: float) -> str:
    if state in DIVIDE_LON:
        return "Pacific" if lon < DIVIDE_LON[state] else "Central"
    for fw, states in FLYWAY_STATES.items():
        if state in states.split():
            return fw
    return "Atlantic"  # DC


def norm(name: str) -> str:
    s = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().lower()
    s = s.replace("saint ", "st ").replace("st. ", "st ").replace("ste. ", "ste ")
    s = re.sub(r"\b(county|parish|borough|census area|city and borough|municipality)\b", "", s)
    return re.sub(r"[^a-z]", "", s)


@cache
def counties() -> pd.DataFrame:
    """One row per county: fips, name, state, lon/lat centroid, area (km2), flyway."""
    topo = json.loads((RAW / "counties-10m.json").read_text())
    arcs = _decode_topo(topo)
    states = {g["id"]: g["properties"]["name"] for g in topo["objects"]["states"]["geometries"]}
    rows = []
    for g in topo["objects"]["counties"]["geometries"]:
        polys = g["arcs"] if g["type"] == "MultiPolygon" else [g["arcs"]]
        parts = [_area_centroid(_ring(arcs, p[0])) for p in polys]
        a = sum(abs(p[0]) for p in parts) or 1
        lon = sum(abs(p[0]) * p[1] for p in parts) / a
        lat = sum(abs(p[0]) * p[2] for p in parts) / a
        st = STATE_ABBR.get(states.get(g["id"][:2], ""), "")
        if not st:
            continue  # territories
        km2 = a * (111.32**2) * np.cos(np.radians(lat))
        rows.append((g["id"], g["properties"]["name"], st, lon, lat, km2))
    df = pd.DataFrame(rows, columns=["fips", "name", "state", "lon", "lat", "km2"])
    df["flyway"] = [flyway_of(s, lo) for s, lo in zip(df.state, df.lon)]
    return df.sort_values("fips").reset_index(drop=True)


# APHIS spellings and changed county-equivalents that plain normalisation cannot match
ALIASES = {
    ("AK", "anchorage"): "02020", ("AK", "matanuskasusitna"): "02170", ("AK", "valdezcordova"): "02261",
    ("AK", "chugach"): "02261", ("AK", "copperriver"): "02261", ("AK", "kenaipeninsula"): "02122",
    ("AK", "kusilvak"): "02270", ("AK", "wadehampton"): "02270", ("AK", "petersburg"): "02195",
    ("AK", "aleutianswest"): "02016", ("AK", "aleutianseast"): "02013", ("AK", "juneau"): "02110",
    ("AK", "sitka"): "02220", ("AK", "wrangell"): "02275", ("AK", "yakutat"): "02282", ("AK", "skagway"): "02230",
    ("AK", "haines"): "02100", ("AK", "ketchikangateway"): "02130", ("AK", "fairbanksnorthstar"): "02090",
    ("AK", "northslope"): "02185", ("AK", "northwestarctic"): "02188", ("AK", "nome"): "02180",
    ("AK", "bethel"): "02050", ("AK", "dillingham"): "02070", ("AK", "bristolbay"): "02060",
    ("AK", "lakeandpeninsula"): "02164", ("AK", "kodiakisland"): "02150", ("AK", "southeastfairbanks"): "02240",
    ("AK", "yukonkoyukuk"): "02290", ("AK", "denali"): "02068", ("AK", "hoonahangoon"): "02105",
    ("AK", "princeofwaleshyder"): "02198",
    ("SD", "oglalalakota"): "46102", ("SD", "shannon"): "46102",
    ("NM", "donaana"): "35013", ("LA", "lasalle"): "22059", ("IN", "lagrange"): "18087", ("IN", "laporte"): "18091",
    ("IL", "lasalle"): "17099", ("IL", "dekalb"): "17037", ("IL", "dupage"): "17043", ("IN", "dekalb"): "18033",
    ("MO", "stlouiscity"): "29510", ("MD", "baltimorecity"): "24510", ("VA", "richmondcity"): "51760",
    ("VA", "virginiabeach"): "51810", ("VA", "virginiabeachcity"): "51810", ("VA", "chesapeake"): "51550",
    ("VA", "chesapeakecity"): "51550", ("VA", "suffolk"): "51800", ("VA", "suffolkcity"): "51800",
    ("VA", "norfolk"): "51710", ("VA", "norfolkcity"): "51710", ("VA", "hampton"): "51650", ("VA", "hamptoncity"): "51650",
    ("VA", "newportnews"): "51700", ("VA", "newportnewscity"): "51700", ("VA", "portsmouth"): "51740",
    ("VA", "portsmouthcity"): "51740", ("VA", "alexandria"): "51510", ("VA", "alexandriacity"): "51510",
    ("VA", "harrisonburg"): "51660", ("VA", "harrisonburgcity"): "51660", ("VA", "lynchburgcity"): "51680",
    ("VA", "poquoson"): "51735", ("VA", "poquosoncity"): "51735", ("VA", "williamsburgcity"): "51830",
    ("NV", "carsoncity"): "32510", ("KS", "pottawattamie"): "20149", ("LA", "jeffersondavispari"): "22053", ("DC", "districtofcolumbia"): "11001", ("DC", "washington"): "11001",
    # Connecticut's 2022 planning regions -> the old counties they mostly cover
    ("CT", "capitol"): "09003", ("CT", "greaterbridgeport"): "09001", ("CT", "lowercttrivervalley"): "09007",
    ("CT", "naugatuckvalley"): "09009", ("CT", "northeasternconnecticut"): "09015", ("CT", "northwesthills"): "09005",
    ("CT", "southcentralconnecticut"): "09009", ("CT", "southeasternconnecticut"): "09011", ("CT", "westernconnecticut"): "09001",
}


@cache
def _lookup() -> dict[tuple[str, str], str]:
    c = counties()
    d: dict[tuple[str, str], str] = {}
    for f, n, s in zip(c.fips, c.name, c.state):
        d.setdefault((s, norm(n)), f)
        if f[2] == "5" and s == "VA":  # independent cities: also answer to "<name> city"
            d.setdefault((s, norm(n) + "city"), f)
    d.update(ALIASES)
    return d


def to_fips(state_name: str, county: str) -> str | None:
    st = STATE_ABBR.get(str(state_name).strip())
    if not st:
        return None
    lk = _lookup()
    key = norm(county)
    return lk.get((st, key)) or lk.get((st, key.removesuffix("city")))


def _parse_date(s: pd.Series) -> pd.Series:
    return pd.to_datetime(s.astype(str).str.slice(0, 10).str.strip(), errors="coerce", format="mixed")


@cache
def detections() -> pd.DataFrame:
    """All county-located detections: date (day known), fips, kind in {wild, poultry}, birds (flocks only)."""
    w = pd.read_csv(RAW / "wild_birds.csv")
    w = pd.DataFrame({
        "date": _parse_date(w["Date Detected"]),
        "fips": [to_fips(s, c) for s, c in zip(w.State, w.County)],
        "kind": "wild",
        "birds": 0.0,
        "label": w["Bird Species"].astype(str),
    })
    p = pd.read_csv(RAW / "poultry.csv")
    birds = pd.to_numeric(p["Birds Affected (Table)"].astype(str).str.replace(",", ""), errors="coerce").fillna(0)
    p = pd.DataFrame({
        "date": _parse_date(p["Confirmed Diagnosis"]),
        "fips": [to_fips(s, c) for s, c in zip(p.State, p["County Name"])],
        "kind": "poultry",
        "birds": birds,
        "label": p.Production.astype(str),
    })
    df = pd.concat([w, p], ignore_index=True)
    df.attrs["unmatched"] = int(df.fips.isna().sum())
    df.attrs["total"] = len(df)
    return df.dropna(subset=["date", "fips"]).sort_values("date").reset_index(drop=True)


@cache
def livestock() -> pd.DataFrame:
    """Dairy and other livestock herds: APHIS publishes these by state only."""
    d = pd.read_csv(RAW / "livestock.csv")
    return pd.DataFrame({"date": _parse_date(d["Confirmed Diagnosis"]), "state": d.State.map(STATE_ABBR)}).dropna()


@cache
def poultry_density() -> pd.DataFrame:
    """2022 Census of Agriculture: poultry and egg sales (USD) and farm count per county.

    shortcut: sales value stands in for bird inventory (the inventory table is only in a 465 MB bulk file);
    withheld (D) counties stay NaN with a flag, which the model handles natively.
    """
    x = pd.ExcelFile(RAW / "agcensus2022.xlsx")
    farms = pd.read_excel(x, "Farms", usecols=["FIPS", "y22_M001_valueNumeric"])
    econ = pd.read_excel(x, "Economics", usecols=["FIPS", "y22_M006_valueNumeric", "y22_M018_valueNumeric", "y22_M018_valueText"])
    df = farms.merge(econ, on="FIPS")
    df = df[df.FIPS > 1000]
    total = df.y22_M006_valueNumeric * df.y22_M001_valueNumeric
    return pd.DataFrame({
        "fips": df.FIPS.astype(int).astype(str).str.zfill(5),
        "farms": df.y22_M001_valueNumeric,
        "poultry_usd": total * df.y22_M018_valueNumeric / 100,
        "poultry_withheld": df.y22_M018_valueText.astype(str).str.contains("D").astype(int),
    })


def summary() -> dict:
    d = detections()
    return {"rows": d.attrs["total"], "unmatched": d.attrs["unmatched"], "by_kind": d.kind.value_counts().to_dict(),
            "first": str(d.date.min().date()), "last": str(d.date.max().date()), "counties": int(d.fips.nunique())}


if __name__ == "__main__":
    print(summary())
