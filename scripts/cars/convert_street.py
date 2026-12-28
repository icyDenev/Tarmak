"""Turn a downloaded street car into the game's breakable car format.

    python convert_street.py bulwark corvette/scene.gltf bulwark.glb
    python convert_street.py norda 911/scene.gltf norda.glb corvette/scene.gltf

The sources are by Martin Trafas (CC BY 4.0) and Karol Miklas (CC BY-SA 4.0); see the README for links.
Badges, lettering and number plates are left out, and the bodies are reshaped so that the cars in the game
are not copies of real ones. Needs `pip install bpy`. Run compress.mjs on the output afterwards.
"""
import math
import sys
from collections import defaultdict

import bpy  # first: it provides the modules below
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

from carlib import PARTS, SURF, ZONES, add_box, pack, sample_normal, smooth_source, write_car

WHICH, SRC, OUT = sys.argv[1:4]


class Piece:
    """A connected bit of the source. Space: metres, x left, y back, z up, ground at 0."""

    def __init__(self, mat, obj, lo, hi, count):
        self.mat, self.obj, self.lo, self.hi, self.count = mat, obj, lo, hi, count
        self.c = (lo + hi) / 2
        self.side = 'L' if self.c[0] > 0 else 'R'


def load(path, scale, shift):
    """Weld the meshes of each material, split them into pieces: yields (Piece, bmesh)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    groups = defaultdict(list)
    place = Matrix.Translation(shift) @ Matrix.Scale(scale, 4)
    for ob in [o for o in bpy.data.objects if o.type == 'MESH']:
        mat = ob.data.materials[0].name
        wheel = ob.name.split('_')[0] if ob.name.startswith(('Rim', 'Tire', 'Brake', 'Cylinder')) else ''
        groups[mat, wheel].append((ob.data, place @ ob.matrix_world))
    for (mat, wheel), list_ in groups.items():
        bm = bmesh.new()
        for me, m in list_:
            me = me.copy()
            me.transform(m)
            bm.from_mesh(me)
        me = bpy.data.meshes.new('all')
        bm.to_mesh(me)
        bm.free()
        normals = smooth_source(me) if len(me.polygons) else None
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=3e-5)
        bm.verts.ensure_lookup_table()
        seen = set()
        for v in bm.verts:
            if v.index in seen:
                continue
            seen.add(v.index)
            stack, verts = [v], []
            while stack:
                a = stack.pop()
                verts.append(a)
                for e in a.link_edges:
                    b = e.other_vert(a)
                    if b.index not in seen:
                        seen.add(b.index)
                        stack.append(b)
            faces = {f for a in verts for f in a.link_faces}
            if not faces:
                continue
            co = np.array([a.co[:] for a in verts])
            yield Piece(mat, wheel, co.min(0), co.max(0), len(verts)), verts, faces, normals
        bm.free()


# ---- what each source is made of ------------------------------------------------------------------
# rule(piece) returns None to drop it, or (surface, share of triangles to keep, zone, part or a function of the face centre).

def cut(planes):
    return [(Vector(p), Vector(n)) for p, n in planes]


def by_z(front, rear, edge):
    return lambda c: front if c.y < edge else rear


C7_MATS = {
    'Undercarriage': ('dark', 0.5), 'Exhaust_Housing': ('dark', 0.1), 'Exhaust': ('metal', 0.14), 'Mesh': ('trim', 0.3), 'Plastic': ('trim', 0.055),
    'Glossy_Plastic': ('trim', 0.07), 'Rubber': ('trim', 0.12), 'WindowBorder': ('trim', 0.7), 'Wipers': ('trim', 0.12), 'Side_Mirrors': ('mirror', 0.3),
    'Reflectors': ('metal', 0.08), 'Main_Headlight_Lens': ('head', 0.25), 'Daylight_Cover': ('head', 0.3), 'Blinker_Glass_Cover': ('signal', 0.05),
    'Side_Reflectors_Cover': ('signal', 0.1), 'Tail_Lights_Red_Cover': ('tail', 0.12), 'Tail_Lights_Red_Cover_2': ('tail', 0.4), 'Tail_Lights_White_Cover': ('tail', 0.15),
    'Spoiler_Light_Cover': ('tail', 0.5), 'Interior': ('cabin', 0.35), 'Chrome': ('metal', 0.5),
}


def c7_part(p):
    x, y, z = np.abs(p.c[0]), p.c[1], p.c[2]
    if p.lo[2] > 1.1 and y < 0.95:
        return 'body'
    if p.mat == 'Side_Mirrors':
        return 'mirror' + p.side
    if y < -1.95 or (y < -1.7 and x > 0.3) or p.hi[1] < -1.9:
        return 'bumperF'
    if y < -0.85:
        return 'fenderF' + p.side if x > 0.5 else 'hood'
    if y > 1.95:
        return 'hatch' if p.lo[2] > 0.92 else 'bumperR'
    if y > 0.8 and x > 0.5:
        return 'quarter' + p.side
    return 'body'


def c7(p):
    size = p.hi - p.lo
    if p.obj:
        if not p.obj.endswith('RL') or p.mat in ('CorvetteWingEmblem', 'Lug_Nuts') and p.mat != 'Lug_Nuts':
            return None
        surf, keep = {'TireMaterial': ('tyre', 0.07), 'material': ('rim', 0.2), 'Lug_Nuts': ('metal', 0.25), 'Brake_Disc': ('disc', 0.12), 'Brake_Caliper': ('caliper', 0.08)}[p.mat]
        return surf, keep, 'none', 'wheel'
    if p.mat in ('CorvetteWingEmblem', 'Shadow', 'License_Plate', 'LicensePlate_Frame'):
        return None
    if p.mat == 'Chrome' and size[0] < 1:  # model and maker lettering
        return None
    if p.mat == 'Windows':
        wide = size[0] > 0.8
        z = ('windshield' if p.c[1] < 0 else 'rear') if wide else ('win' if p.c[1] < 0.6 else 'side') + p.side
        return 'glass', 0.7, z, 'hatch' if z == 'rear' else 'door' + p.side if z.startswith('win') and z != 'windshield' else 'body' if wide else 'quarter' + p.side
    if p.mat == 'Headlight_Cover':
        return 'glass', 0.12, 'head' + p.side, 'bumperF'
    if p.mat == 'Car_Paint_2':
        return 'paint', 0.14, 'none', 'roof'
    if p.mat == 'Car_Paint':
        if p.count < 500 and size.max() < 0.5:
            return None
        x, y = abs(p.c[0]), p.c[1]
        if size[0] > 1.0:
            part = 'bumperF' if p.lo[1] < -2.1 else 'hood' if y < -0.8 else 'bumperR' if p.lo[2] < 0.4 else 'body' if size[1] < 0.3 and p.lo[2] > 1.1 else 'hatch'
        elif p.lo[2] > 1.1:
            part = 'body'
        elif x > 0.86 and size[1] < 0.3:
            part = 'mirror' + p.side
        elif y < -0.9:
            part = 'fenderF' + p.side
        elif size[1] > 1.5:
            part = 'body'
        elif y < 0.4:
            part = 'door' + p.side
        else:
            part = 'quarter' + p.side
        return 'paint', 0.075, 'none', part
    surf, keep = C7_MATS[p.mat]
    zone = 'none'
    if surf == 'head':
        zone = 'head' + p.side
    elif surf == 'tail' and size[0] < 0.6:
        zone = 'tail' + p.side
    if p.mat == 'Glossy_Plastic' and p.c[1] > 1.95 and 0.4 < size[0] < 0.7:
        # The four separate lamps become two full-width ones.
        surf, zone = 'tail', 'tail' + p.side
    return surf, keep, zone, c7_part(p)


P9_MATS = {'plastic': ('trim', 0.12), 'silver': ('metal', 0.14), 'full_black': ('dark', 0.35), 'lights': ('head', 0.3), 'coat': ('paint', 0.22)}


def p9(p):
    size = p.hi - p.lo
    y, z, x = p.c[1], p.c[2], abs(p.c[0])
    if p.obj:
        if p.obj != 'Cylinder.000' or p.c[0] < 0:
            return None
        surf, keep = {'rubber': ('tyre', 0.3), 'silver': ('rim', 0.3), 'plastic': ('rim', 0.22), 'Material.001': ('disc', 0.16)}[p.mat]
        return surf, keep, 'none', 'wheel'
    # The lacquer repeats the paintwork, so one of the two is enough.
    if p.mat in ('paint', 'logo', 'license', 'Material'):
        return None
    if p.mat == 'window':
        if size[0] > 0.8:
            return 'glass', 0.8, 'windshield' if y < 0 else 'rear', 'body' if y < 0 else 'hatch'
        return 'glass', 0.2, ('win' if y < 0.3 else 'side') + p.side, ('door' if y < 0.3 else 'quarter') + p.side
    if p.mat == 'glass':
        return ('glass', 0.4, 'head' + p.side, 'bumperF') if z > 0.5 else None
    if p.mat == 'tex_shiny':
        if size[0] < 0.6 and y > 1.6 or size[0] < 0.2:
            tail = z > 0.5 and y > 1.6
            return 'tail' if y > 1.6 else 'signal', 0.35, 'tail' + p.side if tail and x > 0.4 else 'none', 'bumperR' if y > 1.6 else 'fenderF' + p.side
        return None  # the panel with the lettering
    surf, keep = P9_MATS[p.mat]
    zone = 'none'
    if p.mat == 'lights':
        if z > 0.5:
            zone = 'head' + p.side
        else:
            surf = 'white'  # the lower lamps stay unlit
    if p.mat == 'coat':
        if p.count < 60:
            return None
        if x > 0.8 and size[1] < 0.3 and y < 0:
            return surf, keep, zone, 'mirror' + p.side
        if p.lo[2] > 1.05:
            return surf, keep, zone, 'roof'
        if size[0] > 1:
            part = 'bumperF' if y < -1.6 else 'hood' if y < -0.6 else 'bumperR' if z < 0.6 else 'hatch'
        elif x < 0.3:
            part = 'hatch' if y > 0 else 'hood'
        elif size[1] > 2:
            part = p9_side
        else:
            part = 'fenderF' + p.side if y < -0.9 else 'door' + p.side
        return surf, keep, zone, part
    if y < -1.5:
        part = 'bumperF'
    elif y > 1.55 and z < 0.75:
        part = 'bumperR'
    elif x > 0.75 and size[1] < 0.35 and y < -0.2:
        part = 'mirror' + p.side
    elif y > 1.4:
        part = 'hatch'
    else:
        part = 'body'
    return surf, keep, zone, part


def p9_side(c):
    """The one pressing that runs from the windscreen pillar over the sill to the rear wing."""
    s = 'L' if c.x > 0 else 'R'
    return 'body' if c.z > 0.93 or c.y < 0.52 else 'quarter' + s


CARS = {
    'bulwark': {
        'scale': 0.00503, 'shift': (0, 0, -0.0243), 'rule': c7, 'cuts': {},
        'wheel': (0.795, 1.3605, 0.3598), 'hubs': [(0.795, -1.3515), (0.795, 1.3605)],
        'copyright': 'Based on "Chevrolet Corvette (C7)" by Martin Trafas (https://sketchfab.com/Bexxie), CC BY 4.0. Reshaped, badges removed.',
        'stripes': True, 'beam': (-2.02, 2.0),
    },
    'norda': {
        'scale': 1.02, 'shift': (0.0155, 0, 0.645), 'rule': p9,
        'cuts': {'coat': cut([((0, 0.52, 0), (0, 1, 0)), ((0, 0, 0.93), (0, 0, 1))])},
        'wheel': None, 'hubs': None, 'stripes': False, 'beam': (-1.98, 1.85),
        'copyright': 'Based on "(FREE) Porsche 911 Carrera 4S" by Karol Miklas (https://sketchfab.com/karolmiklas), CC BY-SA 4.0; cabin from "Chevrolet Corvette (C7)" by Martin Trafas (https://sketchfab.com/Bexxie), CC BY 4.0. Reshaped, badges removed. This file is licensed CC BY-SA 4.0.',
    },
}


def bump(v, c, w):
    return np.exp(-(((v - c) / w) ** 2))


def step(v, a, b):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def reshape(p):
    """Move points of the finished car, so that its proportions and face are its own."""
    q = p.copy()
    x, y, z = p.T
    if WHICH == 'bulwark':
        # A muscle coupe: longer bonnet, higher blunt nose, taller cabin set further back, squarer tail.
        q[:, 1] -= 0.10 * step(y, -0.55, -0.95) * (y < -0.4)
        nose = step(-y, 1.35, 2.2)
        q[:, 2] += nose * (step(z, 0.18, 0.62) * 0.13 + step(z, 0.40, 0.52) * 0.035)
        q[:, 2] += 0.055 * step(z, 0.88, 1.18) * bump(y, 0.25, 1.1)
        q[:, 1] += 0.05 * step(y, 1.9, 2.25) * step(z, 0.95, 0.55)
        q[:, 2] += 0.045 * step(y, 0.9, 1.9) * step(z, 0.6, 0.9)
        q[:, 0] *= 1 + 0.02 * step(-y, 0.9, 1.9)
    else:
        # A grand-touring coupe: longer wheelbase, slim swept lamps, higher tail.
        q[:, 1] += 0.09 * step(y, -0.55, 0.95) - 0.05
        lamp = np.exp(-((np.abs(x) - 0.70) / 0.24) ** 2 - ((y + 1.76) / 0.34) ** 2)
        q[:, 2] -= lamp * (z - 0.66) * 0.58 * step(z, 0.40, 0.52)
        q[:, 1] += lamp * (np.abs(x) - 0.70) * 0.9
        q[:, 2] += 0.10 * step(y, 0.8, 1.9) * step(z, 0.55, 0.85)
        q[:, 2] += 0.05 * step(z, 0.95, 1.2) * bump(y, 0.95, 0.55)
        q[:, 2] += 0.05 * step(-y, 1.5, 2.2) * step(z, 0.25, 0.6)
        q[:, 0] *= 1 - 0.025 * step(y, 0.7, 1.4) * step(z, 0.3, 0.7)
    return q


GRILLE = (0.42, 0.34, 0.50)  # half width, bottom and top of the norda's


def face_lift(surf, part, c, n):
    """Repaint what would give the original away: a grille where there was none, a dark band between the lamps."""
    if surf not in ('paint', 'paint2'):
        return surf
    if WHICH == 'norda' and part == 'bumperF' and abs(c.x) < GRILLE[0] and GRILLE[1] < c.z < GRILLE[2] and n.y < -0.3:
        return 'carbon'
    if WHICH == 'norda' and part == 'hatch' and abs(c.x) < 0.43 and 1.68 < c.y < 1.93 and c.z > 0.8:
        return 'carbon'
    if WHICH == 'bulwark' and c.y > 2.0 and 0.70 < c.z < 0.925 and n.y > 0.3:
        return 'trim'
    return surf


def warp(rows):
    """reshape() for positions, and its inverse transpose for normals."""
    a = np.array(rows, dtype=np.float64)
    p, n = a[:, :3], a[:, 3:6]
    e = 1e-4
    j = np.stack([(reshape(p + d) - reshape(p - d)) / (2 * e) for d in np.eye(3) * e], 2)
    m = np.linalg.solve(np.transpose(j, (0, 2, 1)), n[:, :, None])[:, :, 0]
    a[:, :3], a[:, 3:6] = reshape(p), m / np.linalg.norm(m, axis=1, keepdims=True)
    return a


spec = CARS[WHICH]
soup = {'car': [], 'glass': [], 'wheel': [], 'caliper': []}
meshes = []  # (bmesh of one group, source normals, surface, zone, part)


def collect(path, scale, shift, rule):
    groups = {}
    for piece, verts, faces, normals in load(path, scale, shift):
        r = rule(piece)
        if '-v' in sys.argv:
            print('PIECE', piece.mat, piece.obj, piece.count, piece.lo.round(2), piece.hi.round(2), r and (r[0], r[2], r[3]))
        if not r:
            continue
        key = (piece.mat, piece.obj, *r)
        bm, _ = groups.setdefault(key, (bmesh.new(), normals))
        made = {v: bm.verts.new(v.co) for v in verts}
        for f in faces:
            bm.faces.new([made[v] for v in f.verts])
        if r[3] == 'wheel' and r[0] == 'tyre':
            spec['tyre'] = piece
    for (mat, _, surf, keep, zone, part), (bm, normals) in groups.items():
        meshes.append((mat, bm, normals, surf, keep, zone, part))


def decimated(bm, ratio):
    me = bpy.data.meshes.new('d')
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(me)
    ob = bpy.data.objects.new('d', me)
    bpy.context.scene.collection.objects.link(ob)
    mod = ob.modifiers.new('d', 'DECIMATE')
    mod.ratio = ratio
    out = bmesh.new()
    out.from_mesh(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh())
    bpy.data.objects.remove(ob)
    return out


def refine(bm, src, longest):
    """Split long edges and lay the new points on the source, so that flat doors can still crumple."""
    for _ in range(3):
        long_ = [e for e in bm.edges if e.calc_length() > longest]
        if not long_:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_, cuts=1)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])


collect(SRC, spec['scale'], spec['shift'], spec['rule'])
if WHICH == 'norda':
    # The source has next to nothing behind its windows; the other car's cabin fits.
    def cabin(p):
        if p.mat != 'Interior' or p.hi[1] - p.lo[1] > 2.05 and p.hi[2] > 1.1:
            return None
        return 'cabin' if p.lo[2] < 0.5 and p.hi[2] < 0.6 else 'accent' if p.hi[2] > 1.1 and p.c[1] > 0.3 else 'cabin', 0.45, 'none', 'body'
    collect(sys.argv[4], 0.00485, (0, -0.03, -0.045), cabin)

if WHICH == 'norda':
    t = spec['tyre']
    spec['wheel'] = tuple(t.c)
    spec['hubs'] = [(t.c[0] - 0.012, -1.275 * 1.02), (t.c[0], t.c[1])]
wheel_at = Vector(spec['wheel'])

for mat, bm, src, surf, keep, zone, part in meshes:
    wheel = part == 'wheel'
    bm = decimated(bm, keep) if keep < 1 else bm
    planes = spec['cuts'].get(mat, []) if callable(part) else []
    if spec['stripes'] and part in ('hood', 'roof', 'hatch', 'body', 'bumperF') and surf == 'paint':
        planes = planes + cut([((x, 0, 0), (1, 0, 0)) for x in (-0.30, -0.07, 0.07, 0.30)])
    if surf == 'paint' and part == 'bumperF' and WHICH == 'norda':
        planes = planes + cut([((x, 0, 0), (1, 0, 0)) for x in (-GRILLE[0], GRILLE[0])] + [((0, 0, z), (0, 0, 1)) for z in GRILLE[1:]])
    if surf == 'paint' and part in ('hatch', 'bumperR') and WHICH == 'bulwark':
        planes = planes + cut([((0, 0, z), (0, 0, 1)) for z in (0.70, 0.925)] + [((0, 1.97, 0), (0, 1, 0))])
    if surf == 'paint':
        refine(bm, src, 0.14)
    for co, no in planes:
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no, dist=1e-4)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.normal_update()
    bucket = 'caliper' if surf == 'caliper' else 'wheel' if wheel else 'glass' if surf == 'glass' else 'car'
    for f in bm.faces:
        if f.calc_area() < 1e-9:
            continue
        c = f.calc_center_median()
        if bucket == 'glass' and f.normal.dot(c - Vector((0, 0.2 if zone[:4] != 'head' else c.y + 0.5, 0.7))) < 0:
            continue  # the inner face of the pane
        s = surf
        if spec['stripes'] and surf == 'paint' and 0.07 < abs(c.x) < 0.30 and c.z > 0.55 and c.y < 1.97:
            s = 'paint2'
        s = face_lift(s, part, c, f.normal)
        name = 'body' if wheel else part(c) if callable(part) else part
        for v in f.verts:
            n = sample_normal(src, v.co.lerp(c, 0.04))
            if n @ np.array(f.normal) < 0:
                n = -n
            p = v.co - wheel_at if wheel else v.co
            soup[bucket].append((*p, *n, PARTS.index(name), SURF.index(s), ZONES.index(zone)))
    if '-v' in sys.argv:
        print('FACES', mat, part if isinstance(part, str) else 'cut', len(bm.faces))
    bm.free()

if not soup['caliper']:
    for a in np.linspace(-0.5, 0.5, 5):
        r = 0.155
        add_box(soup['caliper'], 0.0, r * math.cos(a), r * math.sin(a), 0.07, 0.055, 0.05, 'caliper', 0.008)


def visible(rows, blockers, rays=48):
    """Drop triangles that no ray from outside can reach."""
    a = np.array(rows).reshape(-1, 3, 9)
    tri = blockers[:, :, :3].reshape(-1, 3)
    bvh = BVHTree.FromPolygons(tri.tolist(), np.arange(len(tri)).reshape(-1, 3).tolist())
    gold = math.pi * (3 - math.sqrt(5))
    dirs = [Vector((math.sqrt(1 - t * t) * math.cos(i * gold), math.sqrt(1 - t * t) * math.sin(i * gold), t)) for i in range(rays) for t in [1 - 1.25 * (i + 0.5) / rays]]
    keep = np.zeros(len(a), bool)
    for i, t in enumerate(a):
        for p in (t[:, :3].mean(0), t[0, :3] * 0.8 + t[1:, :3].sum(0) * 0.1, t[1, :3] * 0.8 + t[::2, :3].sum(0) * 0.1):
            o = Vector(p)
            if any(bvh.ray_cast(o + d * 0.003, d, 8)[0] is None for d in dirs):
                keep[i] = True
                break
    print('VISIBLE', keep.sum(), 'of', len(a))
    return a[keep].reshape(-1, 9).tolist()


soup['car'] = visible(soup['car'], np.array(soup['car']).reshape(-1, 3, 9))

# What shows once a bumper is off: crash beams on struts, a radiator and lamp buckets in front, a silencer behind.
car = soup['car']
f, r = spec['beam']
add_box(car, 0, f, 0.45, 1.24, 0.07, 0.11, 'metal', 0.015)
for x in (-0.44, 0.44):
    add_box(car, x, f + 0.17, 0.45, 0.09, 0.32, 0.10, 'dark', 0.01)
    add_box(car, x, r - 0.12, 0.50, 0.09, 0.24, 0.10, 'dark', 0.01)
add_box(car, 0, f + 0.15, 0.37, 0.80, 0.05, 0.32, 'dark')
for i in range(12):
    add_box(car, 0, f + 0.115, 0.235 + i * 0.025, 0.76, 0.02, 0.006, 'metal')
add_box(car, 0, r, 0.50, 1.28, 0.07, 0.11, 'metal', 0.015)
add_box(car, 0, r - 0.10, 0.33, 0.78, 0.20, 0.17, 'metal', 0.05)

for k in ('car', 'glass'):
    soup[k] = warp(soup[k])
hubs_src = np.array([(x, y, wheel_at.z) for x, y in spec['hubs']])
hubs_new = reshape(hubs_src)
mid = np.concatenate([soup['car'][:, 1]])
CY = -(mid.min() + mid.max()) / 2
packed = {k: pack(v, k in ('wheel', 'caliper'), 1, 1, CY) for k, v in soup.items()}
hubs = [(s * x, wheel_at.z, -(y + CY)) for x, y, _ in hubs_new.tolist() for s in (1, -1)]
p = packed['car'][0]
print('SIZE', (p.max(0) - p.min(0)).round(3), 'min', p.min(0).round(3), 'hubs', np.round(hubs, 3).tolist())
write_car(packed, hubs, spec['copyright'], OUT, 'convert_street.py')
