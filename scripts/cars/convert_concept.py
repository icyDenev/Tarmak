"""Turn the Khronos "Car Concept" model into the game's breakable car format.

    python convert_concept.py CarConcept.gltf out.glb

Needs `pip install bpy` (Blender as a module). The result is one mesh per material class, where every
vertex says which panel it belongs to, so the game can draw the whole car at once and still tear it apart.
Run compress.mjs on the output afterwards.
"""
import json
import math
import struct
import sys

import bpy  # first: it provides the modules below
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SRC, OUT = sys.argv[1], sys.argv[2]

# Keep these three lists in step with src/vehicles/carFormat.ts.
PARTS = ['body', 'hood', 'bumperF', 'fenderFL', 'fenderFR', 'doorL', 'doorR', 'quarterL', 'quarterR', 'hatch', 'bumperR', 'mirrorL', 'mirrorR', 'roof']
SURF = ['paint', 'trim', 'glass', 'head', 'tail', 'red', 'blue', 'metal', 'tyre', 'signal', 'white', 'paint2', 'dark', 'cabin', 'accent', 'mirror', 'rim', 'disc', 'caliper', 'carbon']
ZONES = ['none', 'windshield', 'winL', 'winR', 'sideL', 'sideR', 'rear', 'headL', 'headR', 'tailL', 'tailR', 'screen']

# Source space: x left, -y forward, z up. The game wants x left, y up, z forward, centred on the wheels' box.
SX, S, CY = 0.945, 1.03, 0.24

SURF_OF = {
    'Paint 1 Carmine': 'paint', 'Paint 2 Carmine': 'carbon', 'Material_2': 'trim', 'Mechanical': 'dark', 'Glass': 'glass',
    'Interior 1': 'cabin', 'Interior 2': 'cabin', 'Panel Sides': 'cabin', 'Interior 3 Carmine': 'accent', 'Floormat': 'dark',
    'Hardware': 'metal', 'Dashboard': 'cabin', 'License': 'white', 'Mirror': 'mirror', 'Headlight': 'head',
    'Brakelight': 'tail', 'Signallight': 'signal', 'Rim1': 'rim', 'Rim2': 'metal', 'Disc': 'disc', 'Brake': 'caliper',
    'Tireside': 'tyre', 'Tiretread': 'tyre',
}
# Logos are not covered by the licence, and nobody sees the pedals. Panel linings would poke through dented
# skin, so the game shades the back of the skin instead.
SKIP = ('InteriorSteeringEmblem', 'InteriorPedal', 'InteriorFloormats', 'WheelFront', 'WheelRearR', 'BodyWindshieldWipersBase', 'BodyHoodInterior01', 'BodyHoodUnder', 'Engine')

# Share of the triangles that survive, by name prefix. Panels stay dense because they have to crumple.
KEEP = [
    ('BodyWindshieldWipers', 0.045), ('BodyHoodInterior', 0.3), ('BodyHoodTopgrill', 0.12), ('BodyHood', 0.55), ('BodyRearPanels', 0.55),
    ('BodyPillars', 0.42), ('BodyPanelsColor2', 0.62), ('BodyRoofPanel', 0.35), ('BodyWindshield', 0.3), ('BodyRearwindow', 0.3), ('BodyWindowsRear', 0.4),
    ('BodyTaillightsPanels', 0.35), ('MirrorColor', 0.45), ('Mirror', 0.3), ('Window', 0.35), ('BodyDoor', 0.9), ('Rim', 0.36), ('BrakePad', 0.12), ('Interior', 0.3), ('Body', 0.7),
]


def keep_ratio(name):
    for key, r in KEEP:
        if key in name:
            return r
    return 1.0


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

# Cuts that turn the two clamshells into panels: name -> [(point, normal)].
FRONT = [((0, -2.06, 0), (0, 1, 0)), ((0.66, 0, 0), (1, 0, 0)), ((-0.66, 0, 0), (1, 0, 0))]
REAR = [((0, 1.60, 0.52 / 0.6), (0, 0.80, -0.6)), ((0.73, 0, 0), (1, 0, 0)), ((-0.73, 0, 0), (1, 0, 0))]


def front_part(c):
    if c.y < -2.06:
        return 'bumperF'
    return 'fenderFL' if c.x > 0.66 else 'fenderFR' if c.x < -0.66 else 'hood'


def rear_part(c):
    if (c.y - 1.60) * 0.80 - c.z * 0.6 > -0.52:
        return 'bumperR'
    return 'quarterL' if c.x > 0.73 else 'quarterR' if c.x < -0.73 else 'hatch'


def classify(name, c):
    """Panel for a face centre of an object."""
    if name.startswith('BodyHeadlights'):
        return 'bumperF' if c.y < -2.06 else 'hood'
    if name.startswith('BodyHoodTopgrill') or name.startswith('BodyHoodInterior02'):
        return 'hood'
    if name.startswith('BodyHood'):
        return front_part(c)
    if name.startswith(('BodyTaillights', 'BodyRearwindow')):
        return 'hatch'
    if name.startswith(('BodyTurnsignalsRear', 'BodyWindowsRearSides', 'InteriorRearHatch')):
        return 'quarterL' if c.x > 0.73 else 'quarterR' if c.x < -0.73 else 'hatch'
    if name.startswith(('BodyRearPanels', 'InteriorRearPanels')):
        return rear_part(c)
    if name.startswith('BodyPanelsColor2'):
        return 'bumperF' if c.y < -1.9 else 'bumperR' if c.y > 1.55 else 'body'
    if name.startswith('License'):
        return 'bumperR'
    if name.startswith('BodyRoofPanel'):
        return 'roof'
    for s in 'LR':
        if name.startswith('BodyDoor%sMirror' % s):
            return 'mirror' + s
        if name.startswith(('BodyDoor' + s, 'InteriorDoor' + s)):
            return 'door' + s
    return 'body'


def zone(name, c):
    side = 'L' if c.x > 0 else 'R'
    for key, z in (('BodyWindshield', 'windshield'), ('BodyRearwindow', 'rear'), ('BodyWindowsRearSides', 'side' + side), ('BodyDoorLWindow', 'winL'),
                   ('BodyDoorRWindow', 'winR'), ('BodyHeadlights', 'head' + side), ('BodyTaillights', 'tail' + side), ('InteriorSteeringDash', 'screen')):
        if name.startswith(key):
            return z
    return 'none'


def smooth_source(me):
    """BVH of the untouched surface plus its authored normals, to shade the reduced one."""
    me.calc_loop_triangles()
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    n = np.empty(len(me.loops) * 3)
    me.corner_normals.foreach_get('vector', n)
    n = n.reshape(-1, 3)
    tv = np.array([t.vertices[:] for t in me.loop_triangles])
    tl = np.array([t.loops[:] for t in me.loop_triangles])
    return BVHTree.FromPolygons(co.tolist(), tv.tolist()), co, n, tv, tl


def sample_normal(src, p):
    bvh, co, n, tv, tl = src
    hit = bvh.find_nearest(p)
    a, b, c = co[tv[hit[2]]]
    q = np.array(hit[0])
    v0, v1, v2 = b - a, c - a, q - a
    d00, d01, d11, d20, d21 = v0 @ v0, v0 @ v1, v1 @ v1, v2 @ v0, v2 @ v1
    den = d00 * d11 - d01 * d01
    if abs(den) < 1e-18:
        return n[tl[hit[2]][0]]
    v = (d11 * d20 - d01 * d21) / den
    w = (d00 * d21 - d01 * d20) / den
    r = n[tl[hit[2]]]
    out = r[0] * (1 - v - w) + r[1] * v + r[2] * w
    return out / (np.linalg.norm(out) or 1)


soup = {'car': [], 'glass': [], 'wheel': [], 'caliper': []}  # rows: position, normal, part, surf, zone
occluders = []
# Read every transform before touching any object: the parts hang from one another.
work = []
for ob in [o for o in bpy.data.objects if o.type == 'MESH']:
    unnamed = ob.parent and ob.parent.name.startswith('Wheel') and not ob.name.startswith('Wheel')
    work.append((ob, ob.parent.name + 'Tyre' if unnamed else ob.name, ob.matrix_world.copy()))
for ob, _, m in work:
    if ob.data.users > 1:
        ob.data = ob.data.copy()
    ob.parent = None
    ob.matrix_world = Matrix.Identity(4)
    ob.data.transform(m)
bpy.context.view_layer.update()
for ob, name, _ in work:
    if name.startswith(SKIP):
        continue
    wheel = name.startswith('WheelRearL')
    me = ob.data
    if wheel:
        me.transform(Matrix.Translation(-Vector((0.983, 1.314, 0.384))))
    src = smooth_source(me)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    cuts = FRONT if name.startswith(('BodyHoodInterior01', 'BodyHoodUnder', 'Engine')) or name == 'BodyHood' else REAR if name.startswith(('BodyRearPanels', 'InteriorRearPanels', 'InteriorRearHatch')) else []
    r = keep_ratio(name)
    if wheel and 'Tyre' in name:
        r = 1
    if r < 1:
        bm.to_mesh(me)
        mod = ob.modifiers.new('d', 'DECIMATE')
        mod.ratio = r
        dg = bpy.context.evaluated_depsgraph_get()
        ev = ob.evaluated_get(dg).to_mesh()
        bm.free()
        bm = bmesh.new()
        bm.from_mesh(ev)
    for co, no in cuts:
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no, dist=1e-4)
    if name.startswith('BodyPanelsColor2'):
        for y in (-1.9, 1.55):
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, y, 0), plane_no=(0, 1, 0), dist=1e-4)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.faces.ensure_lookup_table()
    mats = [m.name.split('.')[0] for m in me.materials]
    for f in bm.faces:
        if f.calc_area() < 1e-9:
            continue
        c = f.calc_center_median()
        # The floor pan closes off both ends; open them so the structure behind the bumpers shows.
        if name in ('BodyUnderside', 'InteriorFloor') and c.z > 0.15 and (c.y < -1.72 or c.y > 1.45):
            continue
        s = SURF_OF.get(mats[f.material_index], 'trim')
        part = 'body' if wheel else classify(name, c)
        if name.startswith('InteriorRearPanels') and part != 'hatch':
            continue
        bucket = 'caliper' if wheel and s == 'caliper' else 'wheel' if wheel else 'glass' if s == 'glass' else 'car'
        z = zone(name, c)
        for v in f.verts:
            p = v.co.copy()
            # Open a real gap where the clamshells were cut.
            if cuts and not wheel:
                for co, no in cuts:
                    d = (p - Vector(co)).dot(Vector(no).normalized())
                    if abs(d) < 3e-4:
                        p += Vector(no).normalized() * (0.0022 if (c - Vector(co)).dot(Vector(no)) > 0 else -0.0022)
            n = sample_normal(src, v.co.lerp(c, 0.04))
            soup[bucket].append((*p, *n, PARTS.index(part), SURF.index(s), ZONES.index(z)))
    bm.free()


def add_box(cx, cy, cz, w, d, h, surf, bevel=0.0):
    """A block in source space, for the structure that shows once a bumper is off."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, verts=bm.verts, vec=(w, d, h))
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect='EDGES')
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.normal_update()
    for f in bm.faces:
        for v in f.verts:
            soup['car'].append((v.co.x + cx, v.co.y + cy, v.co.z + cz, *f.normal, 0, SURF.index(surf), 0))
    bm.free()


# Behind the front bumper: crash beam on two struts, radiator with end tanks and fins, lamp buckets.
add_box(0, -2.05, 0.43, 1.30, 0.07, 0.11, 'metal', 0.015)
for x in (-0.46, 0.46):
    add_box(x, -1.88, 0.43, 0.09, 0.32, 0.10, 'dark', 0.01)
    add_box(x * 1.45, -1.98, 0.60, 0.24, 0.16, 0.11, 'trim', 0.02)
add_box(0, -1.90, 0.36, 0.80, 0.05, 0.34, 'dark')
for i in range(12):
    add_box(0, -1.935, 0.215 + i * 0.027, 0.76, 0.02, 0.006, 'metal')
for x in (-0.42, 0.42):
    add_box(x, -1.90, 0.36, 0.06, 0.08, 0.38, 'trim', 0.012)
# Behind the rear bumper: beam, silencer and its two pipes.
add_box(0, 1.72, 0.52, 1.36, 0.07, 0.11, 'metal', 0.015)
add_box(0, 1.62, 0.33, 0.78, 0.20, 0.17, 'metal', 0.05)
for x in (-0.52, 0.52):
    add_box(x, 1.60, 0.52, 0.09, 0.24, 0.10, 'dark', 0.01)
    add_box(x * 0.95, 1.70, 0.31, 0.20, 0.07, 0.07, 'metal', 0.02)


def pack(rows, wheel):
    """Weld identical corners and convert to game space."""
    a = np.array(rows, dtype=np.float64)
    pos, nor, tag = a[:, :3], a[:, 3:6], a[:, 6:9].astype(np.int64)
    key = np.concatenate([np.round(pos * 4000).astype(np.int64), np.round(nor * 14).astype(np.int64), tag], 1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.reshape(-1)
    p, n, t = pos[first], nor[first], tag[first]
    if wheel:
        gp = np.stack([p[:, 0] * S, p[:, 2] * S, -p[:, 1] * S], 1)
        gn = np.stack([n[:, 0], n[:, 2], -n[:, 1]], 1)
    else:
        gp = np.stack([p[:, 0] * SX, p[:, 2] * S, -(p[:, 1] + CY) * S], 1)
        gn = np.stack([n[:, 0] / SX, n[:, 2] / S, -n[:, 1] / S], 1)
    gn /= np.linalg.norm(gn, axis=1, keepdims=True)
    tri = inv.reshape(-1, 3)
    ok = (tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])
    return gp, gn, t, tri[ok]


packed = {k: pack(v, k in ('wheel', 'caliper')) for k, v in soup.items()}


def bake_ao(gp, gn, bvh, rays=40, reach=0.7, ground=True):
    """Ambient occlusion per vertex: the share of a cosine-weighted hemisphere that escapes."""
    out = np.ones(len(gp))
    gold = math.pi * (3 - math.sqrt(5))
    dirs = [(math.sqrt((i + 0.5) / rays) * math.cos(i * gold), math.sqrt((i + 0.5) / rays) * math.sin(i * gold), math.sqrt(1 - (i + 0.5) / rays)) for i in range(rays)]
    for i in range(len(gp)):
        n = Vector(gn[i])
        t = n.orthogonal().normalized()
        b = n.cross(t)
        o = Vector(gp[i]) + n * 0.004
        hit = 0.0
        for dx, dy, dz in dirs:
            d = t * dx + b * dy + n * dz
            h = bvh.ray_cast(o, d, reach)
            if h[0] is not None:
                hit += 1 - 0.55 * (h[3] / reach)
            elif ground and d.y < -0.05 and o.y / -d.y < 1.4:
                hit += 0.55 * (1 - (o.y / -d.y) / 1.4)
        out[i] = 1 - hit / rays
    return out


all_p, all_t = [], []
base = 0
hubs = [((0.975) * SX, 0.384 * S, (1.486 - CY) * S), (-(0.975) * SX, 0.384 * S, (1.486 - CY) * S), (0.983 * SX, 0.384 * S, -(1.314 + CY) * S), (-0.983 * SX, 0.384 * S, -(1.314 + CY) * S)]
gp, _, _, tri = packed['car']
all_p.append(gp)
all_t.append(tri)
base = len(gp)
wp, _, _, wt = packed['wheel']
for i, h in enumerate(hubs):
    f = np.array([-1, 1, -1]) if i % 2 else np.array([1, 1, 1])
    all_p.append(wp * f + np.array(h))
    all_t.append(wt + base)
    base += len(wp)
scene_bvh = BVHTree.FromPolygons(np.concatenate(all_p).tolist(), np.concatenate(all_t).tolist())
wheel_bvh = BVHTree.FromPolygons(wp.tolist(), wt.tolist())

blob = b''
views, accessors, meshes, nodes = [], [], [], []


def view(data, target):
    global blob
    blob += b'\0' * (-len(blob) % 4)
    views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data), 'target': target})
    blob += data
    return len(views) - 1


for k, (gp, gn, tag, tri) in packed.items():
    ao = bake_ao(gp, gn, wheel_bvh if k in ('wheel', 'caliper') else scene_bvh, ground=k not in ('wheel', 'caliper'))
    info = np.concatenate([tag, np.round(ao * 255).astype(np.int64)[:, None]], 1).astype(np.uint8)
    acc = {}
    accessors.append({'bufferView': view(gp.astype('<f4').tobytes(), 34962), 'componentType': 5126, 'count': len(gp), 'type': 'VEC3', 'min': gp.astype('f4').min(0).tolist(), 'max': gp.astype('f4').max(0).tolist()})
    acc['POSITION'] = len(accessors) - 1
    accessors.append({'bufferView': view(gn.astype('<f4').tobytes(), 34962), 'componentType': 5126, 'count': len(gp), 'type': 'VEC3'})
    acc['NORMAL'] = len(accessors) - 1
    accessors.append({'bufferView': view(info.tobytes(), 34962), 'componentType': 5121, 'count': len(gp), 'type': 'VEC4'})
    acc['_INFO'] = len(accessors) - 1
    accessors.append({'bufferView': view(tri.astype('<u4').tobytes(), 34963), 'componentType': 5125, 'count': tri.size, 'type': 'SCALAR'})
    meshes.append({'name': k, 'primitives': [{'attributes': acc, 'indices': len(accessors) - 1}]})
    nodes.append({'name': k, 'mesh': len(meshes) - 1})
    print('OUT', k, 'tris', len(tri), 'verts', len(gp), 'ao', ao.min().round(2), ao.mean().round(2))

js = {
    'asset': {'version': '2.0', 'generator': 'Tarmak convert_concept.py', 'copyright': 'Car Concept, (c) 2024 Darmstadt Graphics Group GmbH, CC BY 4.0, modified. Based on a public domain (CC0) model by Unity Fan.'},
    'scene': 0, 'scenes': [{'nodes': list(range(len(nodes))), 'extras': {'hubs': [[round(x, 4) for x in h] for h in hubs]}}],
    'nodes': nodes, 'meshes': meshes, 'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}],
}
j = json.dumps(js).encode()
j += b' ' * (-len(j) % 4)
blob += b'\0' * (-len(blob) % 4)
with open(OUT, 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(j) + len(blob)) + struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(blob), 0x004E4942) + blob)
