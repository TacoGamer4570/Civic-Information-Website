#!/usr/bin/env python3
"""Presidential results for 2000-2020 for every state file in data/redistricting/,
next to the 2024 results the main build already puts there.

  2020         precinct results (The New York Times, The Upshot's 2020 precinct map),
               split to blocks by voting-age population, the same way as 2024.
               Counties the Times left out (absentee votes reported countywide,
               missing maps...) are filled in from the official county totals, as below.
  2000-2016    official county totals (MIT Election Data and Science Lab), spread
               over each county's blocks with a proportional swing of the 2024
               block estimates: every block's 2024 Democratic votes are multiplied
               by the same factor (county Democratic total / county 2024 estimate),
               and the same for Republican votes, so the county totals come out
               exact and the pattern inside the county follows 2024.

For county-based years only the two factors per county are stored (the page
rebuilds each block's votes from the 2024 estimate); 2020 is stored like 2024,
as precinct results plus each block's precinct.

Usage (inputs are cached in --cache):
    python3 tools/redistricting/elections.py [ST ...]
"""
import argparse
import base64
import collections
import csv
import json
import os
import pickle
import sys
import urllib.request
import zlib

import numpy as np
import shapely
from pyproj import Transformer

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(ROOT, "data", "redistricting")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_data import STATES  # noqa: E402  (projection per state)

MEDSL_URL = "https://raw.githubusercontent.com/MEDSL/county-returns/master/countypres_2000-2016.csv"
C2020_URL = "https://raw.githubusercontent.com/tonmcg/US_County_Level_Election_Results_08-24/master/2020_US_County_Level_Presidential_Results.csv"
NYT2020_URL = "https://int.nyt.com/newsgraphics/elections/map-data/2020/national/precincts-with-results.geojson.gz"

CANDIDATES = {
    "2000": ("Gore", "Bush"), "2004": ("Kerry", "Bush"), "2008": ("Obama", "McCain"),
    "2012": ("Obama", "Romney"), "2016": ("Clinton", "Trump"), "2020": ("Biden", "Trump"),
}
# Result units that don't match one 2020 census county: their votes and those
# counties' are pooled, and every county in the group gets the pooled factors.
#   Kansas City, MO reports apart from the four counties it lies in;
#   Kalawao County, HI reports with Maui; Bedford city, VA joined Bedford County
#   in 2013; Broomfield County, CO was carved out of four counties in 2001.
GROUPS = [
    {"29095", "29047", "29165", "29037", "36000"},
    {"15005", "15009"},
    {"51019", "51515"},
    {"08014", "08001", "08013", "08059", "08123"},
]
# 2020 counties whose precinct estimate is this far from the official total get the county fill
FILL_TOL = 0.03

TYPES = {"u8": "u1", "u16": "<u2", "u32": "<u4", "i32": "<i4", "f32": "<f4", "d32": "<i4"}


def log(*a):
    print(*a, flush=True)


def unpack(t, b64):
    a = np.frombuffer(zlib.decompress(base64.b64decode(b64)), dtype=TYPES[t]).copy()
    return np.cumsum(a).astype(np.int64) if t == "d32" else a


def pack(arr):
    return base64.b64encode(zlib.compress(np.ascontiguousarray(arr).tobytes(), 9)).decode()


def fetch(url, path):
    if not os.path.exists(path):
        log("  downloading", url)
        urllib.request.urlretrieve(url, path + ".part")
        os.rename(path + ".part", path)
    return path


def county_results(cache):
    """{year: {county code: (dem, rep)}} for 2000-2020."""
    out = collections.defaultdict(lambda: collections.defaultdict(lambda: [0, 0]))
    for r in csv.DictReader(open(fetch(MEDSL_URL, os.path.join(cache, "medsl_county_2000-2016.csv")))):
        if r["FIPS"] in ("", "NA") or r["party"] not in ("democrat", "republican"):
            continue
        v = r["candidatevotes"]
        v = int(float(v)) if v not in ("", "NA") else 0
        out[r["year"]][str(int(float(r["FIPS"]))).zfill(5)][0 if r["party"] == "democrat" else 1] += v
    for r in csv.DictReader(open(fetch(C2020_URL, os.path.join(cache, "county_2020.csv")))):
        out["2020"][r["county_fips"].zfill(5)] = [int(r["votes_dem"]), int(r["votes_gop"])]
    return out


def split_2020(cache):
    """One pickle per state of [(GEOID, dem, rep, WKB)], from the national 2020 GeoJSON."""
    d = os.path.join(cache, "nyt2020")
    if os.path.isdir(d) and os.listdir(d):
        return d
    import gzip
    import ijson
    src = fetch(NYT2020_URL, os.path.join(cache, "nyt2020.geojson.gz"))
    by = collections.defaultdict(list)
    with gzip.open(src, "rb") as f:
        for feat in ijson.items(f, "features.item", use_float=True):
            p = feat["properties"]
            g = shapely.geometry.shape(feat["geometry"]) if feat.get("geometry") else None
            by[p["GEOID"][:2]].append((p["GEOID"], int(p.get("votes_dem") or 0), int(p.get("votes_rep") or 0),
                                       shapely.to_wkb(g) if g is not None else None))
    os.makedirs(d, exist_ok=True)
    for k, rows in by.items():
        pickle.dump(rows, open(os.path.join(d, k + ".pkl"), "wb"))
    return d


def in_state(code, st2):
    """Is this result unit in the state? (Kansas City's 36000 is Missouri's, not New York's.)"""
    return st2 == "29" if code == "36000" else code[:2] == st2


def groups_for(codes):
    """county code -> group id (a code's own id when it's in no group)."""
    gid = {}
    for i, g in enumerate(GROUPS):
        for c in g:
            gid[c] = "g%d" % i
    return lambda c: gid.get(c, c)


def county_factors(year_res, fips, cnty, bdem, brep, weight, gof, label):
    """Per county index: (fD, fR) so that base votes * factor add up to each county
    (or group) total."""
    nc = len(fips)
    want = collections.defaultdict(lambda: [0.0, 0.0])
    for code, (d, r) in year_res.items():
        if in_state(code, fips[0][:2]):
            w = want[gof(code)]
            w[0] += d; w[1] += r
    have = collections.defaultdict(lambda: [0.0, 0.0, 0.0])
    cd = np.bincount(cnty, bdem, nc); cr = np.bincount(cnty, brep, nc); cw = np.bincount(cnty, weight, nc)
    for c in range(nc):
        h = have[gof(fips[c])]
        h[0] += cd[c]; h[1] += cr[c]; h[2] += cw[c]
    f = np.zeros((nc, 2))
    flat = np.zeros(nc, bool)  # factor is per unit of weight (no 2024 votes of that party to scale)
    missing = []
    for c in range(nc):
        g = gof(fips[c])
        if g not in want:
            missing.append(fips[c]); continue
        wd, wr = want[g]; hd, hr, hw = have[g]
        f[c] = [wd / hd if hd > 0 else 0, wr / hr if hr > 0 else 0]
        if (hd <= 0 and wd > 0) or (hr <= 0 and wr > 0):
            flat[c] = True
            f[c] = [wd / hw if hw > 0 else 0, wr / hw if hw > 0 else 0]
    if missing:
        log(f"    {label}: no results for counties {missing}; they use the state's factors")
        sd = sum(w[0] for w in want.values()); sr = sum(w[1] for w in want.values())
        for c in range(nc):
            if fips[c] in missing:
                f[c] = [sd / bdem.sum(), sr / brep.sum()]
    extra = [k for k in want if not any(gof(x) == k for x in fips)]
    if extra:
        log(f"    {label}: results with no county in the state data: {extra}")
    return f, flat


def precinct_2020(rows, lon, lat, weight, cnty):
    """Blocks matched to 2020 precincts by their interior point."""
    geoms = [shapely.from_wkb(w) if w else shapely.Polygon() for _, _, _, w in rows]
    geoms = [g if g.is_valid else shapely.make_valid(g) for g in geoms]
    tree = shapely.STRtree(geoms)
    pts = shapely.points(lon, lat)
    pi, gi = tree.query(pts, predicate="within")
    prec = np.full(len(lon), -1, np.int64)
    prec[pi[::-1]] = gi[::-1]  # (first match wins)
    pdem = np.array([r[1] for r in rows], float); prep = np.array([r[2] for r in rows], float)
    wsum = np.bincount(prec[prec >= 0], weight[prec >= 0], len(rows))
    # precincts with no block (or no weight): votes to the block nearest the precinct
    lost = np.flatnonzero((wsum <= 0) & (pdem + prep > 0))
    btree = shapely.STRtree(pts)
    extra = collections.defaultdict(lambda: [0.0, 0.0])
    for p in lost:
        if geoms[p].is_empty:
            continue
        b = int(btree.nearest(geoms[p].representative_point()))
        extra[b][0] += pdem[p]; extra[b][1] += prep[p]
    # renumber precincts in block order so the array compresses well
    order, newid = [], {}
    for p in prec:
        if p >= 0 and p not in newid:
            newid[p] = len(order); order.append(p)
    prec2 = np.array([newid[p] if p >= 0 else -1 for p in prec], np.int64)
    pd2 = pdem[order]; pr2 = prep[order]
    w2 = np.bincount(prec2[prec2 >= 0], weight[prec2 >= 0], len(order))
    bd = np.zeros(len(lon)); br = np.zeros(len(lon))
    m = prec2 >= 0
    f = np.where(w2[prec2[m]] > 0, weight[m] / np.maximum(w2[prec2[m]], 1e-12), 0)
    bd[m] = pd2[prec2[m]] * f; br[m] = pr2[prec2[m]] * f
    xb = sorted(extra)
    for b in xb:
        bd[b] += extra[b][0]; br[b] += extra[b][1]
    return prec2, pd2, pr2, xb, [extra[b][0] for b in xb], [extra[b][1] for b in xb], bd, br, pdem.sum(), prep.sum()


def patch_state(path, res, d2020):
    text = open(path, encoding="utf-8").read()
    head, rest = text.split("\n", 1)
    st = os.path.basename(path)[:2].upper()
    marker = ")." + st + " = "
    i = rest.index(marker) + len(marker)
    data = json.loads(rest[i:rest.rstrip().rindex(";")])
    A = {k: unpack(*v) for k, v in data["arrays"].items() if k in ("county", "precinct", "weight", "x", "y")}
    n = data["n"]
    fips = [c["fips"] for c in data["counties"]]
    cnty = A["county"].astype(np.int64)
    weight = A["weight"].astype(float)
    # 2024 block votes, exactly as the page computes them
    P = data["precincts"]
    pd24 = np.array(P["dem"], float); pr24 = np.array(P["rep"], float)
    prec = A["precinct"].astype(np.int64)
    ws = np.bincount(prec, weight, len(pd24))
    f = np.where(ws[prec] > 0, weight / np.maximum(ws[prec], 1e-12), 0)
    bdem = pd24[prec] * f; brep = pr24[prec] * f
    x = data.get("extraVotes")
    if x:
        for b, d, r in zip(x["block"], x["dem"], x["rep"]):
            bdem[b] += d; brep[b] += r
    gof = groups_for(fips)
    elections = {"2024": {"dem": "Harris", "rep": "Trump", "method": "precinct", "totals": [round(bdem.sum()), round(brep.sum())],
                          "source": "2024 precinct results (The New York Times), split to blocks by voting-age population"}}
    for year in ("2000", "2004", "2008", "2012", "2016"):
        fc, flat = county_factors(res[year], fips, cnty, bdem, brep, weight, gof, year)
        vd = np.where(flat[cnty], weight * fc[cnty, 0], bdem * fc[cnty, 0]); vr = np.where(flat[cnty], weight * fc[cnty, 1], brep * fc[cnty, 1])
        e = {"dem": CANDIDATES[year][0], "rep": CANDIDATES[year][1], "method": "county",
             "factors": [[float("%.6g" % a), float("%.6g" % b)] for a, b in fc], "totals": [round(vd.sum()), round(vr.sum())],
             "source": "official county results (MIT Election Data and Science Lab), spread over each county's blocks with a proportional swing of the 2024 block estimates"}
        if flat.any():
            e["perWeight"] = [int(c) for c in np.flatnonzero(flat)]
        elections[year] = e
    # 2020: precincts, plus the county fill where the Times left a county out
    pk = os.path.join(d2020, fips[0][:2] + ".pkl")
    fc20, flat20 = county_factors(res["2020"], fips, cnty, bdem, brep, weight, gof, "2020")
    e20 = {"dem": "Biden", "rep": "Trump", "method": "precinct"}
    filled = list(range(len(fips)))
    if os.path.exists(pk):
        rows = pickle.load(open(pk, "rb"))
        to_ll = Transformer.from_crs(STATES[st].get("crs", "EPSG:5070"), "EPSG:4326", always_xy=True)
        q = data["raster"]["q"]
        lon, lat = to_ll.transform(A["x"] * q, A["y"] * q)
        p20, pd20, pr20, xb, xd, xr, bd20, br20, td, tr = precinct_2020(rows, np.asarray(lon), np.asarray(lat), weight, cnty)
        # compare each county (or group) with its official total
        want = collections.defaultdict(lambda: [0.0, 0.0])
        for code, (d, r) in res["2020"].items():
            if in_state(code, fips[0][:2]):
                w = want[gof(code)]; w[0] += d; w[1] += r
        got = collections.defaultdict(float)
        cs = np.bincount(cnty, bd20 + br20, len(fips))
        for c in range(len(fips)):
            got[gof(fips[c])] += cs[c]
        filled = [c for c in range(len(fips)) if not (want[gof(fips[c])][0] + want[gof(fips[c])][1] > 0 and
                  abs(got[gof(fips[c])] / (want[gof(fips[c])][0] + want[gof(fips[c])][1]) - 1) <= FILL_TOL)]
        data["arrays"]["precinct2020"] = ["d32", pack(np.r_[p20[:1], np.diff(p20)].astype("<i4"))]
        e20["precincts"] = {"dem": pd20.astype(int).tolist(), "rep": pr20.astype(int).tolist()}
        e20["extraVotes"] = {"block": [int(b) for b in xb], "dem": [round(v, 3) for v in xd], "rep": [round(v, 3) for v in xr]}
        log(f"    2020: {len(rows):,} precincts; {int(td):,} D / {int(tr):,} R in the precinct file")
    else:
        e20["method"] = "county"
        bd20 = np.zeros(n); br20 = np.zeros(n)
    fillset = np.zeros(len(fips), bool); fillset[filled] = True
    if e20["method"] == "precinct":
        e20["fill"] = {str(c): [float("%.6g" % fc20[c, 0]), float("%.6g" % fc20[c, 1])] for c in filled}
        if flat20[filled].any():
            e20["perWeight"] = [int(c) for c in filled if flat20[c]]
        e20["source"] = "2020 precinct results (The New York Times), split to blocks by voting-age population" + (
            "; counties missing from them use official county results (via tonmcg/US_County_Level_Election_Results_08-24), spread with a proportional swing of the 2024 block estimates" if filled else "")
    else:
        e20["factors"] = [[float("%.6g" % a), float("%.6g" % b)] for a, b in fc20]
        if flat20.any():
            e20["perWeight"] = [int(c) for c in np.flatnonzero(flat20)]
        e20["source"] = "official county results (via tonmcg/US_County_Level_Election_Results_08-24), spread with a proportional swing of the 2024 block estimates"
    fb = fillset[cnty]
    vd = np.where(fb, np.where(flat20[cnty], weight, bdem) * fc20[cnty, 0], bd20)
    vr = np.where(fb, np.where(flat20[cnty], weight, brep) * fc20[cnty, 1], br20)
    e20["totals"] = [round(vd.sum()), round(vr.sum())]
    elections["2020"] = e20
    data["elections"] = {k: elections[k] for k in sorted(elections)}
    with open(path, "w", encoding="utf-8") as fo:
        fo.write(head + "\n")
        fo.write(rest[:i] + json.dumps(data, separators=(",", ":")) + ";\n")
    want20 = [sum(v[j] for k, v in res["2020"].items() if in_state(k, fips[0][:2])) for j in (0, 1)]
    log(f"  {st}: " + "; ".join(f"{y} {e['totals'][0] / max(1, sum(e['totals'])):.3f}" for y, e in sorted(elections.items())) +
        f" | 2020 counties filled from county results: {len(filled)} of {len(fips)} | 2020 totals {e20['totals']} vs official {want20}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("states", nargs="*")
    ap.add_argument("--cache", default=os.path.join(ROOT, ".cache", "redistricting", "elections"))
    args = ap.parse_args()
    os.makedirs(args.cache, exist_ok=True)
    res = county_results(args.cache)
    d2020 = split_2020(args.cache)
    states = [s.upper() for s in args.states] or sorted(f[:2].upper() for f in os.listdir(OUT_DIR) if f.endswith(".js"))
    for st in states:
        patch_state(os.path.join(OUT_DIR, st.lower() + ".js"), res, d2020)


if __name__ == "__main__":
    sys.exit(main())
