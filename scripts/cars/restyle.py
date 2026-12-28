"""Give a converted car a face, sides and tail of its own.

A `Skin` is a smooth height field laid over one side of the car. It follows the source where that is bare paint and
runs straight across its lamps, grilles and vents, so new ones can be drawn on it as flat outlines. `panel` cuts the
outlines out of the skin, sinks them and puts new parts inside. Space: metres, x left, y back, z up, as in convert_street.py.
"""
import math

import numpy as np
import scipy.sparse as sp
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt
from scipy.interpolate import LinearNDInterpolator, RectBivariateSpline
from scipy.ndimage import binary_closing, binary_erosion, binary_fill_holes, gaussian_filter, label
from scipy.sparse.linalg import spsolve
from shapely import contains_xy
from shapely.geometry import MultiPolygon, Point, Polygon, box
from shapely.ops import triangulate, unary_union
from skimage.measure import find_contours

from carlib import PARTS, SURF, ZONES

GAP = 0.034  # spacing of the new vertices; close enough for dents to look right


class Body:
    """All triangles of the car so far, for looking at it from outside."""

    def __init__(self, soup):
        self.a = np.concatenate([np.array(soup['car'], float), np.array(soup['glass'], float)]).reshape(-1, 3, 9)
        self.bvh = BVHTree.FromPolygons(self.a[:, :, :3].reshape(-1, 3).tolist(), np.arange(len(self.a) * 3).reshape(-1, 3).tolist())


class Skin:
    """view: 'front' or 'rear' (wrapped round the end of the car), 'left', 'right', 'back' or 'top' (flat).
    `lean` looks at a side from that much above."""

    def __init__(self, body, view, lo, hi, good, step=0.01, axis=1.0, tilt=0.35, fair=0.0, bend=None, clear=2, lean=0.0):
        self.lean, self.view, self.lo, self.hi, self.axis, self.tilt, self.body = lean, view, lo, hi, axis, tilt, body
        self.u, self.v = np.arange(lo[0], hi[0] + step, step), np.arange(lo[1], hi[1] + step, step)
        hit, t = self.look(self.u, self.v)
        ok = np.isin(hit, np.flatnonzero(good(body.a)))
        # Stay clear of the rolled edges round every opening.
        ok = binary_erosion(ok, iterations=clear, border_value=1) if clear else ok
        t = fill(np.where(ok, t, np.nan))
        if bend is not None:
            o, d = self.ray(*np.meshgrid(self.u, self.v, indexing='ij'))
            t = t + bend(o + d * t[..., None])
        if fair:
            t = gaussian_filter(t, fair / step, mode='nearest')
        self.t = RectBivariateSpline(self.u, self.v, t, s=0)
        p, _ = self.at(np.stack(np.meshgrid(self.u, self.v, indexing='ij'), -1).reshape(-1, 2))
        if view not in ('top', 'back'):
            self.back = LinearNDInterpolator(p[:, [0, 2] if view in ('front', 'rear') else [1, 2]], np.stack(np.meshgrid(self.u, self.v, indexing='ij'), -1).reshape(-1, 2))

    def ray(self, u, v):
        o, d = np.zeros((*np.shape(u), 3)), np.zeros((*np.shape(u), 3))
        if self.view in ('front', 'rear'):
            s = -1 if self.view == 'front' else 1
            th = u / 1.2
            h = np.stack([np.sin(th), s * np.cos(th), 0 * th], -1)
            d = -h * math.cos(self.tilt)
            d[..., 2] = -math.sin(self.tilt)
            o = h * 1.2
            o[..., 1] += s * self.axis
            o[..., 2] = v
            o = o - d * 2
        elif self.view == 'top':
            o[..., 0], o[..., 1], o[..., 2], d[..., 2] = u, v, 3, -1
        elif self.view == 'back':
            o[..., 0], o[..., 1], o[..., 2], d[..., 1] = u, 5, v, -1
        else:
            s = 1 if self.view == 'left' else -1
            c, k = math.cos(self.lean), math.sin(self.lean)
            d[..., 0], d[..., 2] = -s * c, -k
            o = -3 * d + np.stack([-s * k * v, u, c * v], -1)
        return o, d

    def look(self, u, v):
        o, d = self.ray(*np.meshgrid(u, v, indexing='ij'))
        hit, t = np.full(o.shape[:2], -1), np.full(o.shape[:2], np.nan)
        for i in np.ndindex(hit.shape):
            h = self.body.bvh.ray_cast(Vector(o[i]), Vector(d[i]))
            if h[0] is not None:
                hit[i], t[i] = h[2], h[3]
        return hit, t

    def at(self, uv):
        """Points and outward normals of the skin."""
        u, v = np.asarray(uv, float).T
        def p(u, v):
            o, d = self.ray(u, v)
            return o + d * self.t(u, v, grid=False)[:, None], d
        e = 2e-3
        q, d = p(u, v)
        n = np.cross(p(u + e, v)[0] - p(u - e, v)[0], p(u, v + e)[0] - p(u, v - e)[0])
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        n[(n * d).sum(1) > 0] *= -1
        return q, n

    def flat(self, p):
        """Skin coordinates of points, for the flat views."""
        if self.view == 'top':
            return p[..., :2]
        if self.view == 'back':
            return p[..., [0, 2]]
        s = 1 if self.view == 'left' else -1
        return np.stack([p[..., 1], p[..., 2] * math.cos(self.lean) - s * p[..., 0] * math.sin(self.lean)], -1)

    def draw(self, points, mirror=False):
        """An outline as seen straight on, (x, z), (y, z) or (x, y), to skin coordinates."""
        g = Polygon(points)
        c = np.array(g.exterior.segmentize(0.02).coords)
        if self.view not in ('top', 'back'):
            c = self.back(c * ([-1, 1] if mirror else [1, 1]))
            assert not np.isnan(c).any(), f'outline runs off the {self.view} skin: {points}'
        return Polygon(c).buffer(0)

    def below(self, z):
        """The part of an end view that lies under height z."""
        v = np.arange(self.lo[1], self.hi[1], 0.004)
        edge = []
        for u in np.arange(self.lo[0], self.hi[0], 0.02):
            h = self.at(np.stack([np.full(len(v), u), v], 1))[0][:, 2]
            edge.append((u, np.interp(z, np.maximum.accumulate(h), v)))
        return Polygon([(edge[0][0], self.lo[1] - 1), *edge, (edge[-1][0], self.lo[1] - 1)])

    def region(self, mine, step=0.004):
        """Outline of everything the triangles in `mine` show from here."""
        u, v = np.arange(self.lo[0], self.hi[0], step), np.arange(self.lo[1], self.hi[1], step)
        hit, _ = self.look(u, v)
        m = binary_fill_holes(binary_closing(np.isin(hit, np.flatnonzero(mine)), iterations=3))
        lab, n = label(m)
        m = lab == np.argmax(np.bincount(lab.ravel())[1:]) + 1
        c = max(find_contours(gaussian_filter(np.pad(m, 3).astype(float), 1.2), 0.5), key=len)
        return Polygon((c - 3) * step + [u[0], v[0]]).buffer(0).simplify(0.0012)


def fill(t):
    """Continue a height field across its holes with the least bending."""
    n, m = t.shape
    d = lambda k: sp.diags([1.0, -2.0, 1.0], [0, 1, 2], shape=(k - 2, k))
    e = lambda k: sp.diags([-1.0, 1.0], [0, 1], shape=(k - 1, k))
    A = sp.vstack([sp.kron(d(n), sp.eye(m)), sp.kron(sp.eye(n), d(m)), math.sqrt(2) * sp.kron(e(n), e(m))]).tocsr()
    known = ~np.isnan(t.ravel())
    K, U = A[:, known], A[:, ~known]
    out = t.ravel().copy()
    out[~known] = spsolve((U.T @ U + 1e-9 * sp.eye(U.shape[1])).tocsc(), -U.T @ (K @ out[known]))
    return out.reshape(n, m)


def rounded(g, r):
    return g.buffer(-r).buffer(2 * r).buffer(-r)


def polys(g):
    return [p for p in (g.geoms if hasattr(g, 'geoms') else [g]) if isinstance(p, Polygon) and p.area > 1e-5]


class Feature:
    """A sunken shape. `inside` lists (outline, depth, surface): blocks that stand on its floor."""

    def __init__(self, shape, depth, floor='dark', wall='trim', inside=(), glass=None, zone='none'):
        self.shape, self.depth, self.floor, self.wall, self.inside, self.glass, self.zone = shape, depth, floor, wall, inside, glass, zone


class Shop:
    """Collects the new triangles."""

    def __init__(self, skin, part):
        self.skin, self.part, self.rows = skin, part, {'car': [], 'glass': []}

    def tri(self, p, n, surf, zone, bucket='car'):
        """p, n: (k, 3, 3) corners and normals."""
        f = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
        keep = np.linalg.norm(f, axis=1) > 1e-10
        flip = (f * n.sum(1)).sum(1) < 0
        for a, b, w, k in zip(p, n, flip, keep):
            if not k:
                continue
            c = a.mean(0)
            side = 'L' if c[0] > 0 else 'R'
            part = self.part(c) if callable(self.part) else self.part
            z = zone + side if zone in ('head', 'tail', 'win', 'side') else zone
            for i in ((0, 2, 1) if w else (0, 1, 2)):
                self.rows[bucket].append((*a[i], *b[i], PARTS.index(part), SURF.index(surf), ZONES.index(z)))

    def sheet(self, g, depth, surf, zone='none', bucket='car', gap=GAP):
        for g in polys(g):
            rings = [np.array(r.segmentize(gap).coords)[:-1] for r in (g.exterior, *g.interiors)]
            pts, edges = [], []
            for r in rings:
                k = len(pts)
                pts += r.tolist()
                edges += [(k + i, k + (i + 1) % len(r)) for i in range(len(r))]
            x0, y0, x1, y1 = g.bounds
            X, Y = np.meshgrid(np.arange(x0 + gap / 2, x1, gap), np.arange(y0 + gap / 2, y1, gap * 0.87))
            X[1::2] += gap / 2
            inner = g.buffer(-gap * 0.45)
            ok = contains_xy(inner, X.ravel(), Y.ravel()) if not inner.is_empty else np.zeros(X.size, bool)
            pts += np.stack([X.ravel()[ok], Y.ravel()[ok]], 1).tolist()
            co, _, tris, *_ = delaunay_2d_cdt([Vector(p) for p in pts], edges, [], 0, 1e-6)
            co, tris = np.array([tuple(c) for c in co]), np.array([t for t in tris if len(t) == 3])
            mid = co[tris].mean(1)
            tris = tris[contains_xy(g, mid[:, 0], mid[:, 1])]
            p, n = self.skin.at(co)
            q = p - self.sink(co, n) * depth
            self.tri(q[tris], n[tris], surf, zone, bucket)

    def sink(self, uv, n):
        """Which way is in: along the view for deep recesses, so that their walls stay straight."""
        _, d = self.skin.ray(*np.asarray(uv, float).T)
        if self.skin.view in ('front', 'rear'):
            d = d.copy()
            d[:, 2] = 0
            d /= np.linalg.norm(d, axis=1, keepdims=True)
        return -d

    def wall(self, g, top, bottom, surf, zone='none', lip=0.0, lip_surf='paint', out=1):
        """Sides of a hole (out=1) or of a block (out=-1), with a rolled edge at the top."""
        for g in polys(g):
            for r in (g.exterior, *g.interiors):
                c = np.array(r.segmentize(GAP).coords)
                t = np.gradient(c, axis=0)
                t[0] = t[-1] = c[1] - c[-2]
                m = np.stack([-t[:, 1], t[:, 0]], 1)
                m /= np.linalg.norm(m, axis=1, keepdims=True) + 1e-12
                # Point into the hole, or away from the block.
                probe = contains_xy(g, *(c + m * 1e-4).T)
                m[~probe] *= -1
                p, n = self.skin.at(c)
                side = self.skin.at(c + m * 2e-3)[0] - p
                side *= out / (np.linalg.norm(side, axis=1, keepdims=True) + 1e-12)
                s = self.sink(c, n)
                levels = [(top, 0.0, n, lip_surf)]
                if lip:
                    levels += [(top + lip * 0.35, lip * 0.35, n + side, lip_surf), (top + lip, lip * 0.5, side, surf)]
                    levels[0] = (top, 0.0, n, lip_surf)
                else:
                    levels = [(top, 0.0, side, surf)]
                levels.append((bottom, levels[-1][1], side, surf))
                for (d0, i0, n0, s0), (d1, i1, n1, _) in zip(levels, levels[1:]):
                    a, b = p - s * d0 + side * i0, p - s * d1 + side * i1
                    n0, n1 = (k / np.linalg.norm(k, axis=1, keepdims=True) for k in (n0, n1))
                    k = np.arange(len(c) - 1)
                    self.tri(np.stack([a[k], a[k + 1], b[k + 1]], 1), np.stack([n0[k], n0[k + 1], n1[k + 1]], 1), s0, zone)
                    self.tri(np.stack([a[k], b[k + 1], b[k]], 1), np.stack([n0[k], n1[k + 1], n1[k]], 1), s0, zone)

    def panel(self, region, features, surf='paint', skirt=0.03, depth=0.0):
        holes = unary_union([f.shape for f in features]) if features else Polygon()
        self.sheet(region.difference(holes), depth, surf)
        if skirt:
            self.wall(region, depth, depth + skirt, surf, out=-1)
        for f in features:
            shape = f.shape.intersection(region)
            self.wall(shape, depth, f.depth, f.wall, f.zone if f.zone in ('head', 'tail') else 'none', lip=min(0.009, f.depth * 0.6), lip_surf=surf)
            if f.floor:
                self.sheet(shape, f.depth, f.floor, f.zone, 'glass' if f.floor == 'glass' else 'car', 0.06)
            for g, d, s, *z in f.inside:
                g = g.intersection(shape)
                self.sheet(g, d, s, z[0] if z else 'none', gap=0.045)
                self.wall(g, d, f.depth, s, z[0] if z else 'none', out=-1)
            if f.glass is not None:
                self.sheet(shape, f.glass, 'glass', f.zone, 'glass', 0.05)

    def into(self, soup):
        for k, rows in self.rows.items():
            soup[k] = np.concatenate([np.array(soup[k], float).reshape(-1, 9), np.array(rows, float).reshape(-1, 9)])


def drop(soup, dead):
    """Remove the triangles for which dead(corners) is true."""
    for k in ('car', 'glass'):
        a = np.array(soup[k], float).reshape(-1, 3, 9)
        soup[k] = a[~dead(a)].reshape(-1, 9)


def cookie(soup, skin, area, deep=0.05):
    """Cut an area of a flat view out of the shell of the car: everything from the skin down to `deep` below it."""
    for k in ('car', 'glass'):
        a = np.array(soup[k], float).reshape(-1, 3, 9)
        q = skin.flat(a[:, :, :3])
        x0, y0, x1, y1 = area.bounds
        near = (q[:, :, 0].max(1) > x0) & (q[:, :, 0].min(1) < x1) & (q[:, :, 1].max(1) > y0) & (q[:, :, 1].min(1) < y1)
        c = a[:, :, :3].mean(1)
        uv = np.clip(skin.flat(c[near]), [x0, y0], [x1, y1])
        p, _ = skin.at(uv)
        _, d = skin.ray(*uv.T)
        sink = ((c[near] - p) * d).sum(1)
        near[near] = (sink > -0.04) & (sink < deep)
        out = [a[~near]]
        for t, f in zip(a[near], q[near]):
            g = Polygon(f)
            if g.area < 1e-9:
                if not area.contains(Point(f.mean(0))):
                    out.append(t[None])
                continue
            if not area.intersects(g):
                out.append(t[None])
                continue
            M = np.linalg.inv(np.concatenate([f.T, np.ones((1, 3))]))
            for left in polys(g.difference(area)):
                for w in triangulate(left):
                    if not left.contains(w.representative_point()):
                        continue
                    xy = np.array(w.exterior.coords)[:3]
                    b = np.concatenate([xy, np.ones((3, 1))], 1) @ M.T
                    n = b @ t
                    n[:, 6:9] = t[0, 6:9]
                    if (np.cross(n[1, :3] - n[0, :3], n[2, :3] - n[0, :3]) * np.cross(t[1, :3] - t[0, :3], t[2, :3] - t[0, :3])).sum() < 0:
                        n = n[::-1]
                    out.append(n[None])
        soup[k] = np.concatenate(out).reshape(-1, 9)


def split(soup, axis, at, mine):
    """Cut the triangles picked by mine(corners) along the plane where the axis has the value `at`."""
    for k in ('car', 'glass'):
        a = np.array(soup[k], float).reshape(-1, 3, 9)
        h = a[:, :, axis] - at
        todo = mine(a) & (h.min(1) < -1e-5) & (h.max(1) > 1e-5)
        out = [a[~todo]]
        for t, d in zip(a[todo], h[todo]):
            lone = int(np.argmax(d > 0) if (d > 0).sum() == 1 else np.argmin(d > 0))
            p, q, r = t[[lone, (lone + 1) % 3, (lone + 2) % 3]]
            dp, dq, dr = d[[lone, (lone + 1) % 3, (lone + 2) % 3]]
            q2, r2 = p + (q - p) * dp / (dp - dq), p + (r - p) * dp / (dp - dr)
            for x, src in ((q2, q), (r2, r)):
                x[6:9] = src[6:9]
            out.append(np.stack([np.stack([p, q2, r2]), np.stack([q2, q, r]), np.stack([q2, r, r2])]))
        soup[k] = np.concatenate(out).reshape(-1, 9)


def wheel(soup, spokes, lip, dish, foot, tip, split=0.0, twist=0.0):
    """Put a rim of our own in the tyre. `lip` and `dish`: how far out the edge and the centre lie; `foot` and `tip`: half
    widths of a spoke; `split`: angle by which each spoke parts into two; `twist`: how far it leans."""
    a = np.array(soup['wheel'], float).reshape(-1, 3, 9)
    tyre = a[a[:, 0, 7] == SURF.index('tyre')]
    R = np.hypot(tyre[:, :, 1], tyre[:, :, 2]).min() + 0.006
    rows = []

    def quad(p, n, surf):
        p = np.array(p, float)
        n = np.array(n, float)
        f = np.cross(p[1] - p[0], p[2] - p[0])
        for t in ((0, 1, 2), (0, 2, 3)):
            for i in t if f @ n.mean(0) > 0 else t[::-1]:
                rows.append((*p[i], *(n[i] / np.linalg.norm(n[i])), 0, SURF.index(surf), 0))

    def lathe(profile, surf, sides):
        """profile: (x, r) from the outer edge inwards; every segment gets its own flat bevel."""
        t = np.linspace(0, 2 * np.pi, sides + 1)
        for (x0, r0), (x1, r1) in zip(profile, profile[1:]):
            nx, nr = r0 - r1, x1 - x0
            for a0, a1 in zip(t, t[1:]):
                at = lambda x, r, a: (x, r * np.cos(a), r * np.sin(a))
                no = lambda a: (nx, nr * np.cos(a), nr * np.sin(a))
                quad([at(x0, r0, a0), at(x0, r0, a1), at(x1, r1, a1), at(x1, r1, a0)], [no(a0), no(a1), no(a1), no(a0)], surf)

    lathe([(lip - 0.008, R), (lip, R - 0.004), (lip, R - 0.012), (lip - 0.006, R - 0.018), (lip - 0.05, R - 0.028), (-lip, R - 0.022)], 'rim', 44)
    lathe([(dish - 0.012, 0.070), (dish + 0.004, 0.058), (dish + 0.004, 0.034), (dish - 0.006, 0.030), (dish - 0.006, 0.0)], 'rim', 24)
    lathe([(0.012, R * 0.80), (0.012, R * 0.36), (-0.012, R * 0.36), (-0.012, R * 0.80), (0.012, R * 0.80)], 'disc', 36)
    k = np.linspace(0, 1, 7)
    radius = 0.050 + (R - 0.022 - 0.050) * k
    face = dish + (lip - 0.004 - dish) * k ** 1.6
    half = foot + (tip - foot) * k
    for i in range(spokes):
        for branch in ((-1, 1) if split else (0,)):
            angle = i / spokes * 2 * np.pi + branch * split * k + twist * k
            c, t = np.stack([0 * k, np.cos(angle), np.sin(angle)], 1), np.stack([0 * k, -np.sin(angle), np.cos(angle)], 1)
            out = np.array([1.0, 0, 0])
            mid = c * radius[:, None] + out * face[:, None]
            # Flat face, chamfers and sides: offsets across the spoke and down from the face.
            ring = [(-1, 0.034, -1, 0), (-1, 0.006, -1, 0), (-0.72, 0, 0, 1), (0.72, 0, 0, 1), (1, 0.006, 1, 0), (1, 0.034, 1, 0)]
            line = [mid + t * (half * w)[:, None] - out * d for w, d, *_ in ring]
            for j in range(5):
                n = {0: -t, 1: -t + out, 2: out + 0 * t, 3: t + out, 4: t}[j]
                for m in range(len(k) - 1):
                    quad([line[j][m], line[j][m + 1], line[j + 1][m + 1], line[j + 1][m]], [n[m], n[m + 1], n[m + 1], n[m]], 'rim')
    # Wheel nuts.
    for i in range(5):
        a0 = (i + 0.5) / 5 * 2 * np.pi
        y, z = 0.046 * np.cos(a0), 0.046 * np.sin(a0)
        t = np.linspace(0, 2 * np.pi, 7)
        for b0, b1 in zip(t, t[1:]):
            p = lambda b, r, x: (x, y + r * np.cos(b), z + r * np.sin(b))
            quad([p(b0, 0.0075, dish + 0.004), p(b1, 0.0075, dish + 0.004), p(b1, 0.0065, dish + 0.014), p(b0, 0.0065, dish + 0.014)], [(0.2, np.cos(b), np.sin(b)) for b in (b0, b1, b1, b0)], 'metal')
            quad([p(b0, 0.0065, dish + 0.014), p(b1, 0.0065, dish + 0.014), p(b1, 0.0, dish + 0.014), p(b0, 0.0, dish + 0.014)], [(1, 0, 0)] * 4, 'metal')
    soup['wheel'] = np.concatenate([tyre.reshape(-1, 9), np.array(rows)])
