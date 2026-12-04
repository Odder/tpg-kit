"""
Build the reverse-geocoding maps from OpenStreetMap (through Overture Maps):

  public/data/geocoding/territories.bin   which country (or countries) a point
                                          is in: every country's land plus its
                                          territorial sea, borders within 10 m
  public/data/geocoding/land/index.json   per 1-degree cell: water, land, or
                                          which tile holds its coastline
  public/data/geocoding/land/<hash>.bin   the coastline (land vs sea) in tiles,
                                          within 10 m; fetched only where needed
  public/data/geocoding/land/coarse-<hash>.bin
                                          the coastline within 500 m, one ~1 MB
                                          file: the answer while a tile loads,
                                          and offline where no tile is cached
  src/lib/geo/geocoding-version.ts        content hashes for the URLs

Sources (Overture release RELEASE, ODbL, (c) OpenStreetMap contributors):
  - divisions/division_area, countries and dependencies: each one's territory
    is its 'maritime' area (land + territorial sea), or its land when it has no
    sea. Land borders are OpenStreetMap's own.
  - base/land, subtype and class 'land': the land polygons OSMCoastline builds
    from OpenStreetMap's coastline (matches it exactly; Overture's country land
    areas don't, their coasts are generalised by 50-300 m).

Territories:
  - Claims. Where territories overlap (the Southern Patagonian Ice Field, the
    Ems estuary, Mont Blanc, ...) the overlap is its own area claimed by all of
    them. Overture's own codes for disputed areas (X?) are given their
    claimants from CLAIMS. Areas are keyed by their set of claimants, so a
    point in one names every country that claims it.
  - Snapped to the grid (STEP x 1e-5 degrees, 4.4 m), then every border is
    simplified within TOL_M (Douglas-Peucker on the lon/lat plane scaled to
    metres, since the app's edges are straight in lon/lat): a border two
    areas share is one line, simplified once, so neighbours never gap or
    overlap.
Land:
  - Clipped to 1-degree cells and merged. Islets and sea pockets so thin that
    every point of them is within THIN_M of their own coast are left out (the
    promise below holds without them), the rest simplified within TOL_M (the
    same way, per cell) and snapped to the grid. A cell all land or all water
    needs no file; the rest are grouped into tiles of at most TILE_BYTES.
  - The coarse coastline is the same, with the COARSE_* settings.
The promise: a point more than 10 m from OpenStreetMap's line (500 m for the
coarse coastline) gets OpenStreetMap's answer. TOL_M plus half the grid's
diagonal is at most 10 m; scripts/check-geocoding.py measures it.

Then scripts/pack-geocoding.ts (Node, the app's own encoder) writes the files.

Run once (output is committed). Needs Python 3 with duckdb, shapely >= 2.1 and
numpy, and Node >= 22.18:
    py -m pip install duckdb shapely numpy
    py scripts/build-geocoding.py
Downloads ~1.6 GB into .cache/geocoding/ the first time (kept for reruns).
Then check it: py scripts/check-geocoding.py (accuracy against the raw data);
look at it: node scripts/geocoding-inspect.ts (GeoJSON, speed).
"""

from __future__ import annotations

import base64
import json
import math
import os
import struct
import subprocess
import sys
import time
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor

import duckdb
import numpy as np
import shapely
from shapely.geometry import box

RELEASE = '2026-10-21.0'
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
CACHE = os.path.join(ROOT, '.cache', 'geocoding', RELEASE)
S3 = f's3://overturemaps-us-west-2/release/{RELEASE}'

R = 6371008.8      # mean Earth radius (m)
# The 10 m budget, split for size (measured: -18% against a 1.1 m grid):
# a coarser grid takes ~2 bits a coordinate off every vertex and costs a few
# more vertices. 6.8 m + half the diagonal of a 4.45 m grid (3.15 m) <= 10 m.
TOL_M = 6.8        # simplification
STEP = 4           # grid step, in the format's unit (1e-5 degrees); steps divide 100000, so cell edges stay on the grid
THIN_M = 10.0      # islets and sea pockets thinner than this (every point within it of their coast) go
COARSE_TOL_M, COARSE_STEP, COARSE_THIN_M = 400.0, 125, 500.0  # the coarse coastline: 400 + 98 <= 500 m
UNIT = 1e-5        # the format's unit, degrees
GRID = UNIT * STEP # output grid, degrees
SCALE = 100_000    # 1 / UNIT: integers here are degrees x SCALE (multiples of the step)
COS_SPREAD = 0.02  # a border is simplified in pieces whose east-west scale varies at most this much
TILE_BYTES = 300_000   # target tile size (estimated before encoding)
BYTES_PER_VERTEX = 1.6  # measured on the encoded output, for that estimate
ROOT_CELLS = 16    # the tile quadtree starts from 16 x 16-degree blocks

# Overture's codes for areas whose sovereignty is disputed, and who claims them
# (the administering country first). Codes that aren't disputed areas but a
# part of a dependency get that dependency's ISO code.
CLAIMS = {
    'XA': ['RU', 'JP'], 'XI': ['RU', 'JP'], 'XO': ['RU', 'JP'], 'XU': ['RU', 'JP'],  # southern Kurils
    'XB': ['KR', 'JP'],              # Liancourt Rocks (Dokdo / Takeshima)
    'XC': ['IN', 'CN'], 'XL': ['IN', 'CN'], 'XQ': ['IN', 'CN'], 'XX': ['IN', 'CN'],  # Demchok, Barahoti, Nilang-Jadhang, Gue-Kaurik
    'XD': ['JP', 'CN', 'TW'],        # Senkaku / Diaoyu Islands
    'XH': ['IL', 'SY'],              # Golan Heights
    'XM': ['IR', 'AE'], 'XN': ['IR', 'AE'],  # Abu Musa, Tunb Islands
    'XP': ['CN', 'VN', 'TW'],        # Paracel Islands
    'XR': ['CN', 'VN', 'TW', 'PH', 'MY', 'BN'],  # Spratly Islands
    'XY': ['SD', 'SS'],              # Abyei
    'XZ': ['IL', 'PS'],              # No man's land (1949 armistice line, Latrun)
    'XG': ['PS'], 'XW': ['PS'],      # Gaza Strip, West Bank
    'XT': [],                        # Bir Tawil: claimed by no one
    'XE': ['BQ'], 'XS': ['BQ'],      # Sint Eustatius, Saba: Caribbean Netherlands
    'XJ': ['SJ'],                    # Jan Mayen: Svalbard and Jan Mayen
}
# Names for codes several areas fold into, and plainer English for a few disputed areas.
NAMES = {'BQ': 'Caribbean Netherlands', 'SJ': 'Svalbard and Jan Mayen', 'PS': 'Palestine'}
AREA_NAMES = {'XH': 'Golan Heights', 'XB': 'Liancourt Rocks', 'XD': 'Senkaku / Diaoyu Islands'}


# ─── Download ───────────────────────────────────────────────────────────────

def _duck():
    con = duckdb.connect()
    for s in ('INSTALL spatial', 'LOAD spatial', 'INSTALL httpfs', 'LOAD httpfs', "SET s3_region='us-west-2'"):
        con.execute(s)
    return con


def download():
    os.makedirs(CACHE, exist_ok=True)
    con = _duck()
    jobs = [
        ('areas.parquet', f"""SELECT country, subtype, class, is_land, is_territorial, division_id, geometry
            FROM read_parquet('{S3}/theme=divisions/type=division_area/*.parquet', hive_partitioning=1)
            WHERE subtype IN ('country', 'dependency')"""),
        ('divisions.parquet', f"""SELECT id, country, subtype, names
            FROM read_parquet('{S3}/theme=divisions/type=division/*.parquet', hive_partitioning=1)
            WHERE subtype IN ('country', 'dependency')"""),
        ('land.parquet', f"""SELECT class, geometry
            FROM read_parquet('{S3}/theme=base/type=land/*.parquet', hive_partitioning=1)
            WHERE subtype = 'land' AND class = 'land'"""),
    ]
    for name, sql in jobs:
        path = os.path.join(CACHE, name)
        if os.path.exists(path):
            continue
        t = time.time()
        print(f'[geocoding] downloading {name} (Overture {RELEASE}) ...')
        con.execute(f"COPY ({sql}) TO '{path}.part' (FORMAT parquet, COMPRESSION zstd)")
        os.replace(path + '.part', path)
        print(f'[geocoding]   {name}: {os.path.getsize(path) / 1e6:.0f} MB in {time.time() - t:.0f}s')


def _areal_each(gs):
    return np.array([_areal(g) for g in gs], dtype=object)


def _polygons(g):
    """Every polygon in g, however deep: make_valid can return a collection
    holding a MultiPolygon, and one level of get_parts would drop it."""
    t = g.geom_type
    if t == 'Polygon':
        return [] if g.is_empty else [g]
    if t in ('MultiPolygon', 'GeometryCollection'):
        return [p for part in shapely.get_parts(g) for p in _polygons(part)]
    return []


def _areal(g):
    parts = _polygons(g)
    return shapely.MultiPolygon(parts) if parts else shapely.MultiPolygon()


def _ints(coords) -> np.ndarray:
    return np.rint(np.asarray(coords) * SCALE).astype(np.int64)


# ─── Territories ────────────────────────────────────────────────────────────

def territories():
    """[(claims, name, MultiPolygon on the grid)], disjoint, one per set of claimants (+ name, when disputed)."""
    t0 = time.time()
    con = _duck()
    names = {}  # division id -> English name
    country_name = {}
    for did, code, primary, en in con.execute(f"""SELECT id, country, names.primary, names.common['en']
            FROM read_parquet('{CACHE}/divisions.parquet')""").fetchall():
        names[did] = en or primary or code
        country_name[code] = NAMES.get(code) or names[did]
    rows = con.execute(f"""SELECT country, division_id, ST_AsWKB(geometry) FROM read_parquet('{CACHE}/areas.parquet')
        WHERE class = 'maritime' OR (is_land AND is_territorial) ORDER BY country""").fetchall()
    terr = []  # (claims, the area's own name when it's a disputed or unclaimed one, geometry)
    for code, did, wkb in rows:
        claims = CLAIMS.get(code, [code])
        own = (AREA_NAMES.get(code) or names.get(did, code)) if len(claims) != 1 else ''
        g = _areal(shapely.set_precision(shapely.make_valid(shapely.from_wkb(bytes(wkb))), GRID))
        terr.append((claims, own, g))
    # Countries first, disputed areas after: an overlap lists the country that
    # holds it first.
    terr.sort(key=lambda t: len(t[0]) != 1)
    print(f'[geocoding] {len(terr)} territories ({time.time() - t0:.0f}s)')

    regions = []  # [geometry, bounds, claims, own name]
    for claims, own, g in terr:
        rest = g
        gb = shapely.bounds(g)
        shapely.prepare(g)
        for reg in list(regions):
            rg, rb = reg[0], reg[1]
            if rg.is_empty or rb[0] > gb[2] or rb[2] < gb[0] or rb[1] > gb[3] or rb[3] < gb[1]:
                continue
            if not shapely.intersects(g, rg) or not shapely.relate_pattern(rg, g, 'T********'):
                continue  # apart, or only touching
            inter = _areal(shapely.intersection(rg, g, grid_size=GRID))
            rest = _areal(shapely.difference(rest, rg, grid_size=GRID))
            if inter.is_empty or shapely.buffer(inter, -UNIT).is_empty:
                continue  # a hairline, not a claim: the area already there keeps it
            reg[0] = _areal(shapely.difference(rg, g, grid_size=GRID))
            regions.append([inter, shapely.bounds(inter), reg[2] + [c for c in claims if c not in reg[2]], reg[3] or own])
        regions.append([rest, shapely.bounds(rest), list(claims), own])

    # One area per set of claimants (Bonaire, Saba and Sint Eustatius are one BQ).
    by_key = defaultdict(list)
    for g, _, claims, own in regions:
        if not g.is_empty:
            by_key[(tuple(claims), own if len(claims) != 1 else '')].append(g)
    out = []
    for (claims, own), gs in sorted(by_key.items()):
        name = (NAMES.get(claims[0]) or country_name.get(claims[0], claims[0])) if len(claims) == 1 else own
        out.append((list(claims), name, _areal(shapely.union_all(gs, grid_size=GRID))))
    multi = [('/'.join(c), n) for c, n, _ in out if len(c) != 1]
    print(f'[geocoding] {len(out)} areas; claimed by several countries or none: {multi} ({time.time() - t0:.0f}s)')
    return out


def _metric(lat_lo: float, lat_hi: float) -> np.ndarray:
    """Degrees -> metres for simplifying between two latitudes. The app draws edges straight in lon/lat,
    so the simplification must too: a scaled lon/lat plane, never a projection where straight means a
    great circle (over a long edge the two part by hundreds of metres). East-west is scaled by the
    largest cos(latitude) in the range, so distances are never understated and TOL_M holds."""
    nearest_equator = 0.0 if lat_lo <= 0 <= lat_hi else min(abs(lat_lo), abs(lat_hi))
    return np.array([R * math.radians(1) * math.cos(math.radians(nearest_equator)), R * math.radians(1)])


def _simplify_line(xy: np.ndarray) -> np.ndarray:
    """Douglas-Peucker within TOL_M, ends kept, in pieces whose latitude range keeps the east-west
    scale within COS_SPREAD (so it overstates by at most that). Kept vertices are original ones."""
    n = len(xy)
    if n <= 2:
        return xy
    deg = xy / SCALE
    out = [xy[:1]]
    s = 0
    while s < n - 1:
        # Grow the piece while cos(lat) stays within COS_SPREAD of its largest value.
        lat = deg[s:, 1]
        c = np.cos(np.radians(lat))
        hi = np.maximum.accumulate(c)
        lo = np.minimum.accumulate(c)
        over = np.nonzero(lo < hi * (1 - COS_SPREAD))[0]
        e = s + max(1, int(over[0]) - 1) if len(over) else n - 1
        piece = deg[s:e + 1]
        k = _metric(piece[:, 1].min(), piece[:, 1].max())
        simple = shapely.simplify(shapely.LineString(piece * k), TOL_M, preserve_topology=False)
        out.append(_ints(np.asarray(simple.coords) / k)[1:])
        s = e
    return np.vstack(out)


def simplify_areas(areas):
    """Simplify every border once (shared borders identical on both sides). Returns rings as int arrays."""
    t0 = time.time()
    rings = []  # (area, polygon, ring) -> open int ring as tuples
    struct_ = []
    for a, (_, _, g) in enumerate(areas):
        polys = []
        for p in shapely.get_parts(g):
            rs = []
            for r in [p.exterior] + list(p.interiors):
                pts = [tuple(v) for v in _ints(r.coords)[:-1].tolist()]
                if len(pts) >= 3:
                    rs.append(len(rings))
                    rings.append(pts)
            if rs:
                polys.append(rs)
        struct_.append(polys)
    # Junctions: points whose neighbours differ between the rings through them.
    first, junction = {}, set()
    for r in rings:
        n = len(r)
        for i in range(n):
            a, b = r[i - 1], r[(i + 1) % n]
            pair = (a, b) if a < b else (b, a)
            if first.setdefault(r[i], pair) != pair:
                junction.add(r[i])
    del first
    simplified = {}

    def arc(pts):
        t = tuple(pts)
        rev = t[::-1]
        key = min(t, rev)
        if key not in simplified:
            simplified[key] = _simplify_line(np.array(key, dtype=np.int64))
        s = simplified[key]
        return s if key == t else s[::-1]

    out_rings = []
    for r in rings:
        n = len(r)
        cuts = [i for i, p in enumerate(r) if p in junction]
        if not cuts:
            m = min(range(n), key=r.__getitem__)
            pieces = [r[m:] + r[:m + 1]]
        else:
            pieces = [r[s:e + 1] if e > s else r[s:] + r[:e + 1] for s, e in zip(cuts, cuts[1:] + cuts[:1])]
        parts = [arc(pc) for pc in pieces]
        ring = np.vstack([parts[0]] + [p[1:] for p in parts[1:]])[:-1]  # open
        out_rings.append(ring)
    # Rebuild: rings that collapsed (fewer than 3 distinct vertices) go.
    out = []
    before = sum(len(r) for r in rings)
    after = 0
    for (claims, name, _), polys in zip(areas, struct_):
        kept = []
        for rs in polys:
            rr = [out_rings[i] for i in rs]
            if len(np.unique(rr[0], axis=0)) < 3:
                continue
            rr = [rr[0]] + [h for h in rr[1:] if len(np.unique(h, axis=0)) >= 3]
            after += sum(len(h) for h in rr)
            kept.append(rr)
        out.append((claims, name, kept))
    print(f'[geocoding] borders simplified: {before} -> {after} vertices, {len(simplified)} arcs ({time.time() - t0:.0f}s)')
    return out


# ─── Land ───────────────────────────────────────────────────────────────────

def _cell_shape(g, cell_box, k, tol, step, thin):
    """A cell's land, cut down to `thin`, simplified within `tol`, on a grid of `step` units.
    `k` takes degrees to (conservative) metres, see _metric."""
    m = shapely.transform(g, lambda c: c * k)
    edge = shapely.transform(shapely.boundary(cell_box), lambda c: c * k)
    parts = []
    for p in shapely.get_parts(m):
        # Every point of it within `thin` of its own coast: answers beyond
        # `thin` from the coast don't change without it. (Not if it runs
        # into the cell's edge: the land goes on in the next cell.)
        if shapely.distance(p, edge) > 1 and shapely.buffer(p, -thin).is_empty:
            continue
        holes = [h for h in p.interiors if not shapely.buffer(shapely.Polygon(h), -thin).is_empty]
        parts.append(p if len(holes) == len(p.interiors) else shapely.Polygon(p.exterior, holes))
    s = shapely.simplify(shapely.MultiPolygon(parts), tol, preserve_topology=True)
    back = _areal(shapely.set_precision(shapely.make_valid(shapely.transform(s, lambda c: c / k)), UNIT * step))
    back = _areal(shapely.intersection(back, cell_box))
    # The coast moves by at most tol (thin pieces go whole), so land changes by
    # at most about coast length x (tol + thin). Anything more is a broken cell.
    moved = abs(shapely.area(shapely.transform(back, lambda c: c * k)) - shapely.area(m))
    allowed = shapely.length(shapely.boundary(m)) * (tol + thin + 1)
    if moved > allowed + 1:
        lon0, lat0 = shapely.bounds(cell_box)[:2]
        raise RuntimeError(f'land cell {lon0:.0f},{lat0:.0f}: area moved {moved:.0f} m2, at most {allowed:.0f} m2 expected')
    return back


def _is_cell(g, cell_box) -> bool:
    parts = shapely.get_parts(g)
    return (shapely.area(g) >= shapely.area(cell_box) * (1 - 1e-12) and len(parts) == 1
            and not len(parts[0].interiors))


def _rings(g):
    polys = []
    for p in shapely.get_parts(g):
        rs = [_ints(r.coords)[:-1] for r in [p.exterior, *p.interiors]]
        rs = [r.astype(np.int32) for r in rs if len(r) >= 3]
        if rs:
            polys.append(rs)
    return polys


def _land_cell(args):
    """One 1-degree cell: (cell, state, polygons, coarse polygons). state 0 sea, 1 land, 2 coastal."""
    cell, wkbs = args
    lon0, lat0 = cell % 360 - 180, cell // 360 - 90
    cell_box = box(lon0, lat0, lon0 + 1, lat0 + 1)
    gs = shapely.from_wkb(np.array(wkbs, dtype=object))
    # A true intersection, never clip_by_rect: GEOS's fast rectangle clip can
    # return the complement of a polygon that runs along the rectangle (it
    # turned a cell of land into its one lake). If the merge trips, snap at
    # OpenStreetMap's own precision (1e-7 degrees).
    try:
        gs = _areal_each(shapely.intersection(shapely.make_valid(gs), cell_box))
    except shapely.errors.GEOSException:
        gs = _areal_each(shapely.intersection(shapely.make_valid(gs), cell_box, grid_size=1e-7))
    try:
        g = _areal(shapely.union_all(gs))
    except shapely.errors.GEOSException:
        g = _areal(shapely.union_all(gs, grid_size=1e-7))
    if g.is_empty:
        return cell, 0, [], []
    if _is_cell(g, cell_box):
        return cell, 1, [], []
    k = _metric(lat0, lat0 + 1)
    fine = _cell_shape(g, cell_box, k, TOL_M, STEP, THIN_M)
    if fine.is_empty:
        return cell, 0, [], []
    if _is_cell(fine, cell_box):
        return cell, 1, [], []
    coarse = _cell_shape(g, cell_box, k, COARSE_TOL_M, COARSE_STEP, COARSE_THIN_M)
    return cell, 2, _rings(fine), _rings(coarse)


def land():
    """{cell: (state, polygons, coarse polygons)} for every cell with any land."""
    t0 = time.time()
    con = _duck()
    by_cell = defaultdict(list)
    cur = con.execute(f"SELECT ST_AsWKB(geometry) FROM read_parquet('{CACHE}/land.parquet') WHERE class = 'land'")
    n = 0
    while True:
        rows = cur.fetchmany(100_000)
        if not rows:
            break
        wkbs = [bytes(r[0]) for r in rows]
        b = shapely.bounds(shapely.from_wkb(np.array(wkbs, dtype=object)))
        x0 = np.clip(np.floor(b[:, 0] + 180).astype(int), 0, 359)
        x1 = np.clip(np.ceil(b[:, 2] + 180).astype(int) - 1, 0, 359)
        y0 = np.clip(np.floor(b[:, 1] + 90).astype(int), 0, 179)
        y1 = np.clip(np.ceil(b[:, 3] + 90).astype(int) - 1, 0, 179)
        for i, w in enumerate(wkbs):
            for y in range(y0[i], max(y0[i], y1[i]) + 1):
                for x in range(x0[i], max(x0[i], x1[i]) + 1):
                    by_cell[y * 360 + x].append(w)
        n += len(rows)
    print(f'[geocoding] {n} land pieces over {len(by_cell)} cells ({time.time() - t0:.0f}s)')
    cells = {}
    vertices = 0
    with ProcessPoolExecutor() as pool:
        for i, (cell, state, polys, coarse) in enumerate(pool.map(_land_cell, sorted(by_cell.items()), chunksize=8)):
            cells[cell] = (state, polys, coarse)
            vertices += sum(len(r) for p in polys for r in p)
            if (i + 1) % 5000 == 0:
                print(f'[geocoding]   {i + 1}/{len(by_cell)} cells ({time.time() - t0:.0f}s)')
    states = [s for s, _, _ in cells.values()]
    print(f'[geocoding] land: {states.count(1)} cells all land, {states.count(2)} coastal, {vertices} vertices ({time.time() - t0:.0f}s)')
    return cells


def tiles(cells):
    """Group coastal cells into tiles: quadtree blocks of the cell grid, each under TILE_BYTES."""
    size_of = {c: sum(len(r) for p in polys for r in p) * BYTES_PER_VERTEX for c, (s, polys, _) in cells.items() if s == 2}
    out = []

    def block(x0, y0, size):
        inside = [c for c in size_of if x0 <= c % 360 < x0 + size and y0 <= c // 360 < y0 + size]
        if not inside:
            return
        if size == 1 or sum(size_of[c] for c in inside) <= TILE_BYTES:
            out.append((x0, y0, size, sorted(inside)))
            return
        h = size // 2
        for dy in (0, h):
            for dx in (0, h):
                block(x0 + dx, y0 + dy, h)

    for y0 in range(0, 180, ROOT_CELLS):
        for x0 in range(0, 360, ROOT_CELLS):
            block(x0, y0, ROOT_CELLS)
    print(f'[geocoding] {len(out)} land tiles')
    return out


# ─── Interchange for the packer ─────────────────────────────────────────────
#
# 'TRAW', u32 features; per feature: u8 + claims (ASCII, run together),
# u16 + name (UTF-8), u32 polygons; per polygon u32 rings; per ring u32
# vertices, then int32 x, y pairs (open ring).

def write_raw(path, features, step):
    """Rings are integers in the format's unit (1e-5 degrees), all multiples of `step`."""
    with open(path, 'wb') as f:
        f.write(b'TRAW' + struct.pack('<HI', step, len(features)))
        for claims, name, polys in features:
            c = ''.join(claims).encode('ascii')
            nm = name.encode('utf-8')
            f.write(struct.pack('<B', len(c)) + c + struct.pack('<H', len(nm)) + nm + struct.pack('<I', len(polys)))
            for rings in polys:
                f.write(struct.pack('<I', len(rings)))
                for r in rings:
                    r = np.asarray(r, dtype=np.int64)
                    assert not (r % step).any(), 'off the grid'
                    a = np.ascontiguousarray(r // step, dtype='<i4')
                    f.write(struct.pack('<I', len(a)) + a.tobytes())


def read_raw(path):
    """write_raw's file back: (step, [(claims, name, polygons)]), rings in the format's unit."""
    with open(path, 'rb') as f:
        data = f.read()
    assert data[:4] == b'TRAW'
    step, n = struct.unpack_from('<HI', data, 4)
    o = 10
    feats = []
    for _ in range(n):
        nc = data[o]
        o += 1
        claims = [data[o + i:o + i + 2].decode('ascii') for i in range(0, nc, 2)]
        o += nc
        (nn,) = struct.unpack_from('<H', data, o)
        name = data[o + 2:o + 2 + nn].decode('utf-8')
        o += 2 + nn
        (np_,) = struct.unpack_from('<I', data, o)
        o += 4
        polys = []
        for _ in range(np_):
            (nr,) = struct.unpack_from('<I', data, o)
            o += 4
            rings = []
            for _ in range(nr):
                (nv,) = struct.unpack_from('<I', data, o)
                o += 4
                rings.append(np.frombuffer(data, dtype='<i4', count=2 * nv, offset=o).reshape(-1, 2).astype(np.int64) * step)
                o += 8 * nv
            polys.append(rings)
        feats.append((claims, name, polys))
    return step, feats


def _shape(polys):
    return shapely.MultiPolygon([shapely.Polygon(rs[0] / SCALE, [r / SCALE for r in rs[1:]]) for rs in polys])


# ─── Countries: each one's land, light (the host generator's map shapes) ────
#
# The host generator samples targets inside the territories (exact borders) and
# checks land against the coastline; these shapes never decide where a target
# lands. They're for drawing: the host map shows every country at once, so they
# are kept light (tens of thousands of vertices, not the coastline's millions),
# plus the line rules ("how much land does this line cross") and each country's
# land area. Each is its territory ∩ the coarse coastline, without islets and
# water pockets under SHAPE_MIN_KM2, simplified as one coverage: a border two
# countries share stays one line, and no country shrinks below a triangle.
# Same features as the territories, same order.

SHAPE_VW = 0.06        # Visvalingam-Whyatt tolerance (~sqrt of the triangle areas dropped), degrees,
                       # on a plane where a degree of longitude is as long as on the ground
SHAPE_MIN_KM2 = 50.0   # islets (unless 5% of the country's largest piece) and water pockets below this go
SHAPE_STEP = 25        # their grid, in the format's unit (~28 m)
_C_STATE = None
_C_COARSE = None


def _country_init(state, coarse_wkb):
    global _C_STATE, _C_COARSE
    _C_STATE = state
    _C_COARSE = {c: shapely.from_wkb(w) for c, w in coarse_wkb.items()}


def _cell_pieces(g, x0, x1, y0, y1):
    """Cut g (already inside the box) into 1-degree cells, halving the box each time: (cell, piece)."""
    if g.is_empty:
        return
    if x1 - x0 <= 1 and y1 - y0 <= 1:
        yield (y0 + 90) * 360 + (x0 + 180), g
        return
    if x1 - x0 >= y1 - y0:
        m = (x0 + x1) // 2
        halves = ((x0, m, y0, y1), (m, x1, y0, y1))
    else:
        m = (y0 + y1) // 2
        halves = ((x0, x1, y0, m), (x0, x1, m, y1))
    for a, b, c, d in halves:
        try:
            part = _areal(shapely.intersection(g, box(a, c, b, d)))
        except shapely.errors.GEOSException:
            part = _areal(shapely.intersection(g, box(a, c, b, d), grid_size=UNIT))
        yield from _cell_pieces(part, a, b, c, d)


SHAPE_EDGE_DEG = 0.002  # coarse land this close to its cell's edge is taken to the edge


def _to_cell_edge(cell, g):
    """The coarse coastline can stop a few metres short of its cell's edge, so a
    country's land would come apart along the degree line (a seam on the map):
    land within SHAPE_EDGE_DEG of the edge is taken to it (well inside 500 m)."""
    x0, y0 = cell % 360 - 180, cell // 360 - 90
    d = SHAPE_EDGE_DEG
    strip = shapely.difference(box(x0, y0, x0 + 1, y0 + 1), box(x0 + d, y0 + d, x0 + 1 - d, y0 + 1 - d))
    return _areal(shapely.union(g, shapely.intersection(shapely.buffer(g, d), strip)))


def _country_land(args):
    i, wkb = args
    g = _areal(shapely.make_valid(shapely.from_wkb(wkb)))
    if g.is_empty:
        return i, []
    bx0, by0, bx1, by1 = g.bounds
    x0, x1 = max(-180, math.floor(bx0)), min(180, math.ceil(bx1))
    y0, y1 = max(-90, math.floor(by0)), min(90, math.ceil(by1))
    pieces = []
    for cell, piece in _cell_pieces(g, x0, max(x1, x0 + 1), y0, max(y1, y0 + 1)):
        st = (_C_STATE[cell >> 2] >> ((cell & 3) * 2)) & 3
        if st == 1:
            pieces.append(piece)
        elif st == 2 and cell in _C_COARSE:
            pieces.append(_areal(shapely.intersection(piece, _C_COARSE[cell])))
    if not pieces:
        return i, None, 0.0
    # Unsimplified, on the territories' grid: a border keeps the same vertices
    # on both sides, which the coverage simplification relies on.
    land = _areal(shapely.set_precision(shapely.union_all(pieces), GRID))
    # Its area, cell by cell (a piece spans at most a degree of latitude).
    return i, shapely.to_wkb(land), sum(_km2(p) for p in pieces)


def _km2(p):
    if p.is_empty:
        return 0.0
    return shapely.area(p) * math.cos(math.radians(p.centroid.y)) * (R * math.radians(1) / 1000) ** 2


def _shape_parts(lands):
    """Drop islets and water pockets under SHAPE_MIN_KM2. An islet stays when it's at least 5% of its
    country's largest piece (an atoll nation keeps its atolls); a pocket stays when it's another
    country's enclave (it holds one of their pieces)."""
    kept = []
    for g in lands:
        ps = _polygons(g)
        big = max((_km2(p) for p in ps), default=0)
        kept.append([p for p in ps if _km2(p) >= min(SHAPE_MIN_KM2, 0.05 * big)])
    points = [(i, p.representative_point()) for i, ps in enumerate(kept) for p in ps]
    tree = shapely.STRtree([pt for _, pt in points])
    out = []
    for i, ps in enumerate(kept):
        polys = []
        for p in ps:
            holes = []
            for h in p.interiors:
                hp = shapely.Polygon(h)
                enclave = any(points[j][0] != i for j in tree.query(hp, predicate='contains'))
                if enclave or _km2(hp) >= SHAPE_MIN_KM2:
                    holes.append(h)
            polys.append(shapely.Polygon(p.exterior, holes))
        out.append(shapely.MultiPolygon(polys) if polys else shapely.MultiPolygon())
    return out


def _ground(c):
    k = np.maximum(np.cos(np.radians(c[:, 1])), 0.05)
    return np.column_stack([c[:, 0] * k, c[:, 1]])


def _unground(c):
    k = np.maximum(np.cos(np.radians(c[:, 1])), 0.05)
    return np.column_stack([c[:, 0] / k, c[:, 1]])


def map_shapes(lands):
    """Each country's land, light: see SHAPE_VW. Returns rings as int arrays, per feature."""
    parts = np.array(_shape_parts(lands), dtype=object)
    before = sum(shapely.get_num_coordinates(parts))
    # Simplified on a plane where east-west is as long as on the ground; the
    # vertices kept are original ones, so the way back is exact.
    simple = shapely.transform(shapely.coverage_simplify(shapely.transform(parts, _ground), SHAPE_VW), _unground)
    out = []
    for i, g in enumerate(simple):
        g = _areal(shapely.set_precision(shapely.make_valid(g), UNIT * SHAPE_STEP)) if not g.is_empty else g
        if not parts[i].is_empty and shapely.area(g) < 0.25 * shapely.area(parts[i]):
            # Flattened with its neighbour (an enclave's outline is one edge,
            # Vatican's, and goes to a sliver): simplified alone, it stays at
            # least a triangle. Drawn over the neighbour; clicks take the
            # smallest country.
            alone = shapely.transform(shapely.coverage_simplify(shapely.transform(parts[i], _ground), SHAPE_VW), _unground)
            g = _areal(shapely.set_precision(shapely.make_valid(alone), UNIT * SHAPE_STEP))
        out.append(_rings(g))
    print(f'[geocoding] map shapes: {before} -> {sum(len(r) for ps in out for rs in ps for r in rs)} vertices')
    return out


def countries_stage(raw):
    t0 = time.time()
    _, terr = read_raw(os.path.join(raw, 'territories.raw'))
    with open(os.path.join(raw, 'manifest.json'), encoding='utf-8') as f:
        state = base64.b64decode(json.load(f)['cells'])
    _, coarse = read_raw(os.path.join(raw, 'coarse.raw'))
    by_cell = defaultdict(list)
    for rings in coarse[0][2]:
        lo = rings[0].min(axis=0) / SCALE  # a coarse polygon lies within its cell
        by_cell[(math.floor(lo[1]) + 90) * 360 + math.floor(lo[0]) + 180].append(_shape([rings]))
    coarse_wkb = {c: shapely.to_wkb(_to_cell_edge(c, shapely.union_all(ps))) for c, ps in by_cell.items()}
    lands = [shapely.MultiPolygon()] * len(terr)
    land_km2 = [0.0] * len(terr)
    jobs = [(i, shapely.to_wkb(_shape(polys))) for i, (_, _, polys) in enumerate(terr)]
    with ProcessPoolExecutor(initializer=_country_init, initargs=(state, coarse_wkb)) as pool:
        for i, wkb, km2 in pool.map(_country_land, jobs):
            if wkb is not None:
                lands[i] = shapely.from_wkb(wkb)
                land_km2[i] = round(km2, 2)
    shapes = map_shapes(lands)
    # The land areas, unsimplified (the light shapes lose much of a small
    # island's): the generator weighs regions by them.
    with open(os.path.join(raw, 'land-km2.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(land_km2, f)
    out = [(claims, name, polys) for (claims, name, _), polys in zip(terr, shapes)]
    write_raw(os.path.join(raw, 'countries.raw'), out, SHAPE_STEP)
    print(f'[geocoding] countries: {sum(len(r) for _, _, p in out for rs in p for r in rs)} vertices ({time.time() - t0:.0f}s)')

    # The 21 metrics the generator can weight by, from the Natural Earth
    # countries map (World Bank etc., scripts/build-countries.mjs), by code.
    with open(os.path.join(ROOT, 'data', 'countries-10m.geojson'), encoding='utf-8') as f:
        ne = json.load(f)
    metrics = {}
    for feat in ne['features']:
        p = feat['properties']
        code = (p.get('iso_a2') or '').upper()
        if len(code) == 2 and code.isalpha() and code not in metrics:
            metrics[code] = {k: v for k, v in p.items() if k not in ('name', 'iso_a2', 'continent') and v is not None}
    with open(os.path.join(raw, 'metrics.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(metrics, f, sort_keys=True)


def main():
    # --only territories | land | countries | pack: redo one stage (countries
    # follows either of the first two), reuse the others' output.
    only = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else None
    t0 = time.time()
    download()
    raw = os.path.join(CACHE, 'raw')
    os.makedirs(raw, exist_ok=True)
    if only in (None, 'territories'):
        write_raw(os.path.join(raw, 'territories.raw'), simplify_areas(territories()), STEP)
    if only in (None, 'land'):
        for f in os.listdir(raw):
            if f.startswith('tile-') or f == 'manifest.json':
                os.remove(os.path.join(raw, f))
        land_stage(raw)
    if only in (None, 'territories', 'land', 'countries'):
        countries_stage(raw)
    print(f'[geocoding] geometry done ({time.time() - t0:.0f}s); packing', flush=True)
    subprocess.run(['node', os.path.join(ROOT, 'scripts', 'pack-geocoding.ts'), raw], check=True)
    print(f'[geocoding] done in {time.time() - t0:.0f}s')


def land_stage(raw):
    cells = land()
    state = bytearray(64800 * 2 // 8)
    for c, (s, _, _) in cells.items():
        state[c // 4] |= s << (2 * (c % 4))
    manifest = {'tolerance_m': 10, 'coarse_tolerance_m': 500, 'release': RELEASE,
                'cells': base64.b64encode(bytes(state)).decode(), 'tiles': []}
    for i, (x0, y0, size, inside) in enumerate(tiles(cells)):
        name = f'tile-{i}.raw'
        write_raw(os.path.join(raw, name), [([], '', [p for c in inside for p in cells[c][1]])], STEP)
        manifest['tiles'].append({'x': x0, 'y': y0, 'size': size, 'raw': name})
    coarse = [p for c, (s, _, cp) in sorted(cells.items()) if s == 2 for p in cp]
    write_raw(os.path.join(raw, 'coarse.raw'), [([], '', coarse)], COARSE_STEP)
    print(f'[geocoding] coarse coastline: {sum(len(r) for p in coarse for r in p)} vertices')
    with open(os.path.join(raw, 'manifest.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(manifest, f)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)
    main()
