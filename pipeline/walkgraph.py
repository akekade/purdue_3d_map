"""Pedestrian network for class-to-class directions. Writes public/data/walk.json

OSM footways, paths, steps, cycleways and streets become a graph; OSM entrance nodes (or, where a building
has none, the outline points nearest a path) become doors. Degree-2 vertices are folded into edge polylines.
walk.json: n = node x,y (decimetres from X0/Y0), e = [a, b, cost dm, length dm, first point, point count],
p = edge interior points x,y (dm), d = {building index: [door node, ...]}.
"""
import json, pickle, math
from collections import defaultdict
import numpy as np
import shapely
from shapely.geometry import LineString, Point
from shapely.strtree import STRtree
from common import *

D = json.load(open(RAW+'/osm.json'))['elements']
ENT = json.load(open(RAW+'/osm_entr.json'))['elements']
R = pickle.load(open(WORK+'/mesh.pkl', 'rb'))
# cost per metre: prefer dedicated paths, lightly penalise walking along busy streets
F = dict(footway=1, pedestrian=1, path=1.05, cycleway=1.05, corridor=1, steps=1.15, living_street=1, service=1.1, residential=1.1, unclassified=1.15, track=1.15,
         tertiary=1.25, tertiary_link=1.25, secondary=1.3, secondary_link=1.3, primary=1.35, primary_link=1.35)
LINK = 1.3          # door / entrance connectors cut across lawns and car parks
xy = {}; adj = defaultdict(dict)   # vertex -> {vertex: (cost, length)}
def link(a, b, f):
    L = math.dist(xy[a], xy[b]); c = L*f
    if b not in adj[a] or adj[a][b][0] > c: adj[a][b] = adj[b][a] = (c, L)
for e in D:
    t = e.get('tags', {}); hw = t.get('highway')
    if e['type'] != 'way' or hw not in F or t.get('area') == 'yes' or t.get('foot') == 'no': continue
    if t.get('access') in ('private', 'no') and t.get('foot') not in ('yes', 'designated', 'permissive'): continue
    g = e.get('geometry') or []; ns = e['nodes']
    if len(g) != len(ns) or len(ns) < 2: continue
    for n, p in zip(ns, g): xy[n] = tuple(x.item() for x in ll(p['lon'], p['lat']))
    for a, b in zip(ns, ns[1:]):
        if a != b: link(a, b, F[hw])
print('ways -> vertices', len(xy))
# ---- splitting segments to attach doors ---------------------------------------------
segs = [(a, b) for a in adj for b in adj[a] if a < b]; ST = STRtree([LineString([xy[a], xy[b]]) for a, b in segs]); nid = [-1]
def attach(p, f=LINK, maxd=45.0):
    """New vertex at p, joined to the nearest point of the network (splitting that segment). None if too far."""
    P = Point(p); k = ST.query_nearest(P, max_distance=maxd)
    if not len(k): return None
    a, b = segs[k[0]]
    if b not in adj[a]: return None          # segment already split; rare, skip
    s = LineString([xy[a], xy[b]]); q = s.interpolate(s.project(P)).coords[0]; ca, la = adj[a][b]; fa = ca/la if la else 1
    m = nid[0]; nid[0] -= 1; xy[m] = q; del adj[a][b], adj[b][a]; link(a, m, fa); link(m, b, fa)
    v = nid[0]; nid[0] -= 1; xy[v] = tuple(p); link(v, m, f); return v
# ---- doors ------------------------------------------------------------------------
BT = STRtree([r['poly'] for r in R]); doors = defaultdict(list)
for e in ENT:
    if 'lat' not in e: continue
    p = tuple(x.item() for x in ll(e['lon'], e['lat'])); hit = [i for i in BT.query(Point(p).buffer(2)) if R[i]['poly'].buffer(2).contains(Point(p))]
    if not hit: continue
    v = e['id'] if e['id'] in adj else attach(p)
    if v is None: continue
    xy.setdefault(v, p)
    for i in hit: doors[i].append(v)
ne = sum(map(len, doors.values()))
for i, r in enumerate(R):                    # synthetic doors for Purdue buildings without mapped entrances
    if not r['codes'] or doors.get(i): continue
    ring = r['poly'].exterior if r['poly'].geom_type == 'Polygon' else max(r['poly'].geoms, key=lambda g: g.area).exterior
    cand = []
    for s in np.arange(0, ring.length, 8):
        q = ring.interpolate(s); k = ST.query_nearest(q, max_distance=60, return_distance=True)
        if len(k[0]): cand.append((k[1][0], q.coords[0]))
    cand.sort(); pick = []
    for dd, q in cand:
        if len(pick) < 3 and all(math.dist(q, o) > 30 for o in pick): pick.append(q)
    for q in pick:
        v = attach(q, maxd=60)
        if v is not None: doors[i].append(v)
print('doors: mapped', ne, 'synthetic', sum(map(len, doors.values()))-ne, 'buildings with doors', len(doors), 'of', sum(1 for r in R if r['codes']))
# ---- keep the largest connected piece ------------------------------------------------
seen = {}; comp = 0
for s in adj:
    if s in seen: continue
    st = [s]; seen[s] = comp
    while st:
        u = st.pop()
        for v in adj[u]:
            if v not in seen: seen[v] = comp; st.append(v)
    comp += 1
sz = np.bincount(list(seen.values())); big = int(sz.argmax()); keep = {v for v, c in seen.items() if c == big}
print('components', comp, 'largest', sz[big], 'of', len(seen))
# ---- fold degree-2 vertices into polylines ----------------------------------------------
dset = {v for vs in doors.values() for v in vs}
node = [v for v in keep if len(adj[v]) != 2 or v in dset]; idx = {v: k for k, v in enumerate(node)}
q10 = lambda p: [int(round((p[0]-X0)*10)), int(round((p[1]-Y0)*10))]
E, P, done = [], [], set()
def walk(a, b):
    pts, c, L, prev, cur = [], 0.0, 0.0, a, b
    while True:
        c += adj[prev][cur][0]; L += adj[prev][cur][1]
        if cur in idx: return cur, pts, c, L
        pts.append(cur); nxt = [w for w in adj[cur] if w != prev]
        if not nxt: return None
        prev, cur = cur, nxt[0]
        if cur == a and not nxt: return None
for a in node:
    for b in adj[a]:
        if (a, b) in done: continue
        r = walk(a, b)
        if r is None: continue
        z, pts, c, L = r; done.add((z, pts[-1] if pts else a))
        if a == z and not pts: continue
        E.append([idx[a], idx[z], int(round(c*10)), int(round(L*10)), len(P)//2, len(pts)]); P += [x for v in pts for x in q10(xy[v])]
out = dict(n=[x for v in node for x in q10(xy[v])], e=E, p=P, d={str(i): sorted({idx[v] for v in vs if v in idx}) for i, vs in doors.items() if R[i]['codes'] and any(v in idx for v in vs)})
json.dump(out, open(OUT+'/walk.json', 'w'), separators=(',', ':'))
print('nodes', len(node), 'edges', len(E), 'points', len(P)//2, 'buildings routable', len(out['d']), os.path.getsize(OUT+'/walk.json')//1024, 'KB')
miss = sorted({c for i, r in enumerate(R) if r['codes'] and str(i) not in out['d'] for c in r['codes']}); print('not routable:', ' '.join(miss))
