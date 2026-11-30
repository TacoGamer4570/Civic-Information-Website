#!/usr/bin/env python3
"""Voting-age population (VAP) by race and Hispanic origin for every census block,
from the 2020 P.L. 94-171 redistricting file (table P4: 18 and over).

Groups, as courts and the Justice Department count them for Voting Rights Act work:
  vap   all residents 18 and over
  vapH  Hispanic or Latino, of any race
  vapW  non-Hispanic White alone
  vapB  non-Hispanic Black, any part: alone or with any other race
        (the "any part Black" count from Georgia v. Ashcroft, 539 U.S. 461 (2003))
  vapA  non-Hispanic Asian, any part: alone or with any other race
Hispanic residents are counted only as Hispanic, never also as White, Black or
Asian. Someone who reports both Black and Asian counts in both of those groups, so
the four groups can add up to slightly more than 100%.

Run on its own, this adds the five arrays to the state files already in
data/redistricting/ without rebuilding anything else:
    python3 tools/redistricting/demographics.py [ST ...]
"""
import argparse
import base64
import io
import itertools
import json
import os
import sys
import urllib.request
import zipfile
import zlib

import numpy as np

PL_URL = ("https://www2.census.gov/programs-surveys/decennial/2020/data/"
          "01-Redistricting_File--PL_94-171/{name}/{st}2020.pl.zip")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(ROOT, "data", "redistricting")

# Table P4 (segment 2, after the 71 fields of P3): 0 total, 1 Hispanic, 2 not
# Hispanic, 3 one race, 4-9 one race alone (White, Black, AIAN, Asian, NHPI, Other),
# 10 two or more races, then for 2..6 races a subtotal followed by every
# combination in order.
P4_START = 5 + 71
WHITE, BLACK, ASIAN = 0, 1, 3


def _combo_columns():
    cols, idx = [], 11
    for r in range(2, 7):
        idx += 1  # subtotal for r races
        for combo in itertools.combinations(range(6), r):
            cols.append((combo, idx))
            idx += 1
    assert idx == 73
    return cols


COMBOS = _combo_columns()
BLACK_COLS = [4 + BLACK] + [i for c, i in COMBOS if BLACK in c]
ASIAN_COLS = [4 + ASIAN] + [i for c, i in COMBOS if ASIAN in c]


def pl_demographics(zpath, st):
    """{block GEOID20: (vap, vapH, vapW, vapB, vapA)} from a P.L. 94-171 zip."""
    st = st.lower()
    rec, out = {}, {}
    with zipfile.ZipFile(zpath) as z:
        with z.open(f"{st}geo2020.pl") as raw:
            for line in io.TextIOWrapper(raw, encoding="latin-1"):
                f = line.split("|")
                if f[2] == "750":
                    rec[f[7]] = f[8][-15:]
        with z.open(f"{st}000022020.pl") as raw:
            for line in io.TextIOWrapper(raw, encoding="latin-1"):
                f = line.rstrip("\n").split("|")
                g = rec.get(f[4])
                if not g:
                    continue
                p4 = [int(x) for x in f[P4_START:P4_START + 73]]
                out[g] = (p4[0], p4[1], p4[4 + WHITE],
                          sum(p4[i] for i in BLACK_COLS), sum(p4[i] for i in ASIAN_COLS))
    return out


def demographic_arrays(geoids, demo):
    """Five u32 arrays in block order, packed like the other state-file arrays."""
    a = np.zeros((len(geoids), 5), dtype="<u4")
    for i, g in enumerate(geoids):
        v = demo.get(g)
        if v:
            a[i] = v
    names = ["vap", "vapH", "vapW", "vapB", "vapA"]
    return {nm: ["u32", base64.b64encode(zlib.compress(np.ascontiguousarray(a[:, j]).tobytes(), 9)).decode()]
            for j, nm in enumerate(names)}


def _unpack(t, b64):
    raw = zlib.decompress(base64.b64decode(b64))
    return np.frombuffer(raw, dtype={"u32": "<u4", "u16": "<u2", "u8": "u1", "i32": "<i4"}[t])


def patch_state(path, cache):
    text = open(path, encoding="utf-8").read()
    head, rest = text.split("\n", 1)
    st = os.path.basename(path)[:2].upper()
    marker = ")." + st + " = "
    i = rest.index(marker) + len(marker)
    data = json.loads(rest[i:rest.rstrip().rindex(";")])
    # name for the census folder: the state's own name with underscores
    folder = data["name"].replace(" ", "_")
    zpath = os.path.join(cache, f"{st.lower()}2020.pl.zip")
    if not os.path.exists(zpath):
        print(f"  downloading {st} census file", flush=True)
        urllib.request.urlretrieve(PL_URL.format(name=folder, st=st.lower()), zpath)
    demo = pl_demographics(zpath, st)
    A = data["arrays"]
    county = _unpack(*A["county"]); tract = _unpack(*A["tract"]); block = _unpack(*A["block"])
    fips = [c["fips"] for c in data["counties"]]
    geoids = [fips[county[u]] + f"{tract[u]:06d}" + f"{block[u]:04d}" for u in range(data["n"])]
    found = sum(1 for g in geoids if g in demo)
    arrays = demographic_arrays(geoids, demo)
    vap = int(_unpack(*arrays["vap"]).sum())
    A.update(arrays)
    data["source"]["demographics"] = ("2020 P.L. 94-171 table P4, voting-age population: Hispanic (any race); "
                                      "non-Hispanic White alone; non-Hispanic Black and Asian, alone or in combination")
    with open(path, "w", encoding="utf-8") as f:
        f.write(head + "\n")
        f.write(rest[:i] + json.dumps(data, separators=(",", ":")) + ";\n")
    tot = {nm: int(_unpack(*arrays[nm]).sum()) for nm in ("vapH", "vapW", "vapB", "vapA")}
    print(f"  {st}: {found:,} of {data['n']:,} blocks matched; VAP {vap:,}; "
          + ", ".join(f"{k[3:]} {v / vap:.1%}" for k, v in tot.items()), flush=True)
    os.remove(zpath)  # the files are big; keep disk use down


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("states", nargs="*")
    ap.add_argument("--cache", default=os.path.join(ROOT, ".cache", "redistricting"))
    args = ap.parse_args()
    os.makedirs(args.cache, exist_ok=True)
    states = [s.upper() for s in args.states] or sorted(f[:2].upper() for f in os.listdir(OUT_DIR) if f.endswith(".js"))
    for st in states:
        patch_state(os.path.join(OUT_DIR, st.lower() + ".js"), args.cache)


if __name__ == "__main__":
    sys.exit(main())
