"""
How good are the shipped geocoding maps? Checks them against the raw,
unsimplified OpenStreetMap data (the build's .cache), at random spots near the
lines that matter, and writes GeoJSON to look at.

  py scripts/check-geocoding.py                      # the benchmark
  py scripts/check-geocoding.py --region 7.2,43.65,7.35,43.72
                                                     # + raw vs shipped GeoJSON for a box

Benchmark: spots 0-50 m from a border (any territory's edge, sea limits
included) and from the coastline, in random places worldwide. For each, the
raw answer (exact, from OpenStreetMap) against the shipped answer (decoded
exactly as the app does, scripts/geocoding-inspect.ts), binned by how far the
spot is from the true line. The maps promise the right answer beyond 10 m.
The coarse coastline (the fallback) promises the same beyond 500 m.
Disagreements go to .cache/geocoding/inspect/disagreements.geojson.

Needs what build-geocoding.py needs, and a build's .cache (run that first).
"""

from __future__ import annotations

import importlib.util
import json
import math
import os
import subprocess
import sys
import time
from collections import defaultdict

import numpy as np
import shapely
from shapely.geometry import Point, box, mapping

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('build_geocoding', os.path.join(HERE, 'build-geocoding.py'))
B = importlib.util.module_from_spec(spec)
spec.loader.exec_module(B)

ROOT, CACHE = B.ROOT, B.CACHE
INSPECT = os.path.join(ROOT, '.cache', 'geocoding', 'inspect')
BANDS = [(0, 2), (2, 5), (5, 10), (10, 20), (20, 50)]
N_BORDER = 20_000
N_COAST = 20_000
COAST_CELLS = 400
SEED = 11


def local(lon, lat):
    """Metres per degree east and north at a latitude."""
    return 111195.0 * math.cos(math.radians(lat)), 111195.0


def shipped(points):
    """Answers from the shipped files, as the app gives them."""
    os.makedirs(INSPECT, exist_ok=True)
    src, dst = os.path.join(INSPECT, 'points.json'), os.path.join(INSPECT, 'answers.json')
    with open(src, 'w') as f:
        json.dump([[lat, lon] for lon, lat in points], f)
    subprocess.run(['node', os.path.join(HERE, 'geocoding-inspect.ts'), 'lookup', src, dst], check=True)
    with open(dst) as f:
        return json.load(f)


def raw_territories():
    con = B._duck()
    rows = con.execute(f"""SELECT country, ST_AsWKB(geometry) FROM read_parquet('{CACHE}/areas.parquet')
        WHERE class = 'maritime' OR (is_land AND is_territorial)""").fetchall()
    return [(B.CLAIMS.get(c, [c]), shapely.make_valid(shapely.from_wkb(bytes(w)))) for c, w in rows]


def border_spots(terr, rng):
    """Spots near territory edges: (lon, lat, raw claims, metres to the nearest edge)."""
    gs = [g for _, g in terr]
    tree = shapely.STRtree(gs)
    rings = [r for g in gs for p in shapely.get_parts(g) for r in [p.exterior, *p.interiors]]
    lengths = np.array([len(r.coords) for r in rings], dtype=float)
    pick = rng.choice(len(rings), size=N_BORDER, p=lengths / lengths.sum())
    out = []
    for i in pick:
        xy = np.asarray(rings[i].coords)
        lon, lat = xy[rng.integers(len(xy))]
        kx, ky = local(lon, lat)
        d, a = rng.uniform(0, 50), rng.uniform(0, 2 * math.pi)
        lon, lat = lon + d * math.cos(a) / kx, lat + d * math.sin(a) / ky
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            continue
        pt = Point(lon, lat)
        claims = set()
        for j in tree.query(pt, predicate='intersects'):
            claims.update(terr[j][0])
        pad = 300 / ky
        win = (lon - pad * ky / kx, lat - pad, lon + pad * ky / kx, lat + pad)
        dist = math.inf
        for j in tree.query(box(*win)):
            edge = shapely.clip_by_rect(shapely.boundary(gs[j]), *win)
            if not edge.is_empty:
                dist = min(dist, shapely.distance(Point(0, 0), shapely.transform(edge, lambda c: (c - [lon, lat]) * [kx, ky])))
        out.append((lon, lat, sorted(claims), dist))
    return out


def raw_land_cells(cells):
    """The raw OpenStreetMap land in each of these 1-degree cells: {cell: geometry}."""
    con = B._duck()
    want = set(cells)
    pieces = defaultdict(list)
    cur = con.execute(f"SELECT ST_AsWKB(geometry) FROM read_parquet('{CACHE}/land.parquet') WHERE class = 'land'")
    while True:
        rows = cur.fetchmany(100_000)
        if not rows:
            break
        gs = shapely.from_wkb(np.array([bytes(r[0]) for r in rows], dtype=object))
        b = shapely.bounds(gs)
        for g, (x0, y0, x1, y1) in zip(gs, b):
            for cy in range(int(math.floor(y0 + 90)), int(math.floor(y1 + 90)) + 1):
                for cx in range(int(math.floor(x0 + 180)), int(math.floor(x1 + 180)) + 1):
                    c = cy * 360 + cx
                    if c in want:
                        pieces[c].append(g)
    out = {}
    for c in cells:
        lon0, lat0 = c % 360 - 180, c // 360 - 90
        # (a true intersection: clip_by_rect can return a polygon's complement)
        gs = shapely.intersection(shapely.make_valid(np.array(pieces.get(c, []), dtype=object)), box(lon0, lat0, lon0 + 1, lat0 + 1))
        gs = [g for g in gs if g is not None and not g.is_empty]
        try:
            out[c] = B._areal(shapely.union_all(gs)) if gs else shapely.MultiPolygon()
        except shapely.errors.GEOSException:
            out[c] = B._areal(shapely.union_all(gs, grid_size=1e-7))
    return out


def coast_spots(rng):
    """Spots near the coastline in random coastal cells, (lon, lat, raw land?, metres to the coast):
    0-50 m out for the tiles, 0-2000 m out for the coarse coastline."""
    with open(os.path.join(ROOT, 'data', 'geocoding', 'land', 'index.json')) as f:
        index = json.load(f)
    state = np.frombuffer(__import__('base64').b64decode(index['cells']), dtype=np.uint8)
    coastal = [c for c in range(64800) if (state[c >> 2] >> ((c & 3) * 2)) & 3 == 2]
    cells = sorted(rng.choice(coastal, size=min(COAST_CELLS, len(coastal)), replace=False).tolist())
    land = raw_land_cells(cells)
    out, far = [], []
    per = N_COAST // len(cells)
    for c in cells:
        g = land[c]
        if g is None or g.is_empty:
            continue
        lon0, lat0 = c % 360 - 180, c // 360 - 90
        cell = box(lon0, lat0, lon0 + 1, lat0 + 1)
        coast = shapely.difference(shapely.boundary(g), shapely.boundary(cell).buffer(1e-9))  # not the cell's own edges
        if g.is_empty or coast is None or coast.is_empty or coast.length == 0:
            continue
        shapely.prepare(g)
        for reach, into, n in ((50, out, per), (2000, far, per // 2)):
            for t in rng.uniform(0, coast.length, size=n):
                p = shapely.line_interpolate_point(coast, t)
                kx, ky = local(p.x, p.y)
                d, a = rng.uniform(0, reach), rng.uniform(0, 2 * math.pi)
                lon, lat = p.x + d * math.cos(a) / kx, p.y + d * math.sin(a) / ky
                # Distances are to this cell's coast only, so stay clear of its
                # edges (the coast just across one could be nearer).
                if min(lon - lon0, lon0 + 1 - lon) * kx < reach + 10 or min(lat - lat0, lat0 + 1 - lat) * ky < reach + 10:
                    continue
                pad = (reach + 100) / ky
                pt = Point(lon, lat)
                dist = shapely.distance(Point(0, 0), shapely.transform(
                    shapely.clip_by_rect(coast, lon - pad * ky / kx, lat - pad, lon + pad * ky / kx, lat + pad), lambda q: (q - [lon, lat]) * [kx, ky]))
                into.append((lon, lat, bool(shapely.contains(g, pt)), float(dist)))
    return out, far, cells


def report(title, spots, answers, same, bands=BANDS):
    print(f'\n{title}: {len(spots)} spots')
    print(f'  {"from the true line":>20}  {"spots":>7}  {"agree":>8}')
    bad = []
    for lo, hi in bands:
        rows = [(s, a) for s, a in zip(spots, answers) if lo <= s[3] < hi]
        ok = sum(1 for s, a in rows if same(s, a))
        pct = f'{100 * ok / len(rows):.2f}%' if rows else '-'
        print(f'  {f"{lo}-{hi} m":>20}  {len(rows):>7}  {pct:>8}')
    for s, a in zip(spots, answers):
        if not same(s, a):
            bad.append((s, a))
    worst = max((s[3] for s, _ in bad), default=0)
    print(f'  disagreements: {len(bad)}, the farthest {worst:.1f} m from the true line')
    return bad


def region(box_, terr):
    """Raw vs shipped, for one box, as one GeoJSON (stroke colours for geojson.io)."""
    w, s, e, n = box_
    feats = []
    for claims, g in terr:
        clip = shapely.intersection(g, box(w, s, e, n))
        if not clip.is_empty:
            feats.append({'type': 'Feature', 'properties': {'layer': 'raw territory edge', 'claims': '/'.join(claims), 'stroke': '#f97316'},
                          'geometry': mapping(shapely.boundary(clip))})
    cells = sorted({(cy + 90) * 360 + cx + 180 for cy in range(math.floor(s), math.ceil(n)) for cx in range(math.floor(w), math.ceil(e))})
    for c, g in raw_land_cells(cells).items():
        clip = shapely.intersection(g, box(w, s, e, n))
        if not clip.is_empty:
            feats.append({'type': 'Feature', 'properties': {'layer': 'raw coastline', 'stroke': '#ef4444'}, 'geometry': mapping(shapely.boundary(clip))})
    tmp = os.path.join(INSPECT, 'tmp')
    os.makedirs(tmp, exist_ok=True)
    subprocess.run(['node', os.path.join(HERE, 'geocoding-inspect.ts'), 'territories', os.path.join(tmp, 't.geojson')], check=True)
    subprocess.run(['node', os.path.join(HERE, 'geocoding-inspect.ts'), 'land', f'{w},{s},{e},{n}', os.path.join(tmp, 'l.geojson')], check=True)
    for name, layer, colour in (('t.geojson', 'shipped territory', '#3b82f6'), ('l.geojson', 'shipped land', '#22c55e')):
        with open(os.path.join(tmp, name)) as f:
            for ft in json.load(f)['features']:
                g = shapely.intersection(shapely.make_valid(shapely.geometry.shape(ft['geometry'])), box(w, s, e, n))
                if not g.is_empty:
                    props = {**ft['properties'], 'layer': layer, 'stroke': colour, 'fill': colour, 'fill-opacity': 0.15}
                    feats.append({'type': 'Feature', 'properties': props, 'geometry': mapping(g)})
    path = os.path.join(INSPECT, f'region_{w}_{s}_{e}_{n}.geojson')
    with open(path, 'w', encoding='utf-8') as f:
        json.dump({'type': 'FeatureCollection', 'features': feats}, f)
    print(f'\nwrote {path}: raw OSM lines (orange borders, red coast) over the shipped maps (blue areas, green land)')


def main():
    sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)
    t0 = time.time()
    rng = np.random.default_rng(SEED)
    terr = raw_territories()
    if '--region' in sys.argv:
        region([float(v) for v in sys.argv[sys.argv.index('--region') + 1].split(',')], terr)

    borders = border_spots(terr, rng)
    coasts, far, cells = coast_spots(rng)
    print(f'[check] {len(borders)} border spots, {len(coasts)} + {len(far)} coast spots in {len(cells)} cells ({time.time() - t0:.0f}s)')
    answers = shipped([(s[0], s[1]) for s in borders + coasts + far])
    bad_b = report('Which country (territories, near borders)', borders, answers[:len(borders)],
                   lambda s, a: sorted(a['claims'] or []) == s[2])
    bad_c = report('Land or sea (coastline, near the coast)', coasts, answers[len(borders):len(borders) + len(coasts)],
                   lambda s, a: a['land'] == s[2])
    report('Land or sea, coarse coastline (offline, or before a tile loads)', far, answers[len(borders) + len(coasts):],
           lambda s, a: a['coarse'] == s[2], [(0, 250), (250, 500), (500, 1000), (1000, 2000)])

    feats = []
    for kind, bad in (('border', bad_b), ('coast', bad_c)):
        for s, a in bad:
            raw = '/'.join(s[2]) if kind == 'border' else ('land' if s[2] else 'sea')
            got = '/'.join(a['claims'] or []) if kind == 'border' else ('land' if a['land'] else 'sea')
            feats.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [s[0], s[1]]},
                          'properties': {'kind': kind, 'raw': raw, 'shipped': got, 'metres_from_line': round(s[3], 2)}})
    path = os.path.join(INSPECT, 'disagreements.geojson')
    with open(path, 'w', encoding='utf-8') as f:
        json.dump({'type': 'FeatureCollection', 'features': feats}, f)
    print(f'\nwrote {path} ({len(feats)} spots) in {time.time() - t0:.0f}s')


if __name__ == '__main__':
    main()
