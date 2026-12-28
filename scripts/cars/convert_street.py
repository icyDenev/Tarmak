"""Turn a downloaded street car into the game's breakable car format.

    python convert_street.py bulwark corvette/scene.gltf bulwark.glb
    python convert_street.py norda 911/scene.gltf norda.glb corvette/scene.gltf
    python convert_street.py pip punto/scene.gltf pip.glb
    python convert_street.py massif tiguan/scene.gltf massif.glb
    python convert_street.py classic datsun/scene.gltf classic.glb      (traffic only)
    python convert_street.py camper motorhome/scene.gltf camper.glb     (traffic only)

The sources, their authors and licences are listed in src/vehicles/models/README.md.
The panels and proportions come from the source. designs.py gives each car its own nose, windows, tail and wheels, and badges, lettering and number plates are left out. Needs `pip install bpy`. Run compress.mjs on the output afterwards.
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
from designs import DESIGNS

WHICH, SRC, OUT = sys.argv[1:4]


class Piece:
    """A connected bit of the source. Space: metres, x left, y back, z up, ground at 0."""

    def __init__(self, mat, obj, lo, hi, count, rgb):
        self.mat, self.obj, self.lo, self.hi, self.count, self.rgb = mat, obj, lo, hi, count, rgb
        self.c = (lo + hi) / 2
        self.side = 'L' if self.c[0] > 0 else 'R'


def face_colours(me):
    """Average base colour under every polygon, 0..1, or None for a plain material."""
    tex = [n for n in me.materials[0].node_tree.nodes if n.type == 'TEX_IMAGE' and any(l.to_socket.name in ('Base Color', 'A') for o in n.outputs for l in o.links)]
    if not tex or not me.uv_layers:
        return None
    img = tex[0].image
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    uv = np.empty(len(me.loops) * 2)
    me.uv_layers[0].data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    mid = np.array([uv[f.loop_start:f.loop_start + f.loop_total].mean(0) for f in me.polygons]) % 1
    return px[np.minimum((mid[:, 1] * h).astype(int), h - 1), np.minimum((mid[:, 0] * w).astype(int), w - 1), :3]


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
        colours = [face_colours(me) for me, _ in list_] if spec.get('textured') else []
        colours = np.concatenate(colours) if colours and all(c is not None for c in colours) else None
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
        layer = bm.faces.layers.int.new('was')
        for i, f in enumerate(bm.faces):
            f[layer] = i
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
            tint = {f: colours[f[layer]] for f in faces} if colours is not None else {}
            yield Piece(mat, wheel, co.min(0), co.max(0), len(verts), np.mean(list(tint.values()), 0) if tint else np.zeros(3)), verts, faces, normals, tint
        bm.free()


# ---- what each source is made of ------------------------------------------------------------------
# rule(piece) returns None to drop it, or (surface or a function of the face's colour and centre, share of triangles to keep, zone,
# part or a function of the face centre).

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


def by_plane(k, dx, f):
    """A panel rule written in the source's own units, as read off its drawings."""
    return lambda c: f(abs(c.x / k - dx), c.y / k, c.z / k, 'L' if c.x > 0 else 'R')


PK = 0.93


def punto_part(x, y, z, s):
    if z > 1.50 and y > -0.25:
        return 'roof'
    if y < -1.60 and z < 0.60:
        return 'bumperF'
    if y < -0.88 and z < 1.12:
        return 'hood' if x < 0.70 and z > 0.60 and y < -0.98 else 'fenderF' + s if z < 0.97 else 'body'
    if y > 1.86 and z < 0.60:
        return 'bumperR'
    if y > 1.62 and x < 0.60 and z > 0.60:
        return 'hatch'
    if z > 0.95 or z < 0.30:
        return 'body'
    return 'door' + s if y < 0.62 else 'quarter' + s


PUNTO_CUTS = ([('y', v) for v in (-1.60, -0.98, -0.88, 0.62, 1.62, 1.86)] + [('z', v) for v in (0.30, 0.60, 0.95, 1.50)] + [('x', v) for v in (-0.70, 0.70, -0.60, 0.60)])


def punto(p):
    size = (p.hi - p.lo) / PK
    x, y, z = np.abs(p.c[0]) / PK, p.c[1] / PK, p.c[2] / PK
    part = by_plane(PK, 0, punto_part)
    if p.mat in ('gt_license', 'gt_shadow'):
        return None
    if p.mat in ('gt_tire', 'gt_rim'):
        return ('tyre' if p.mat == 'gt_tire' else 'rim', 1, 'none', 'wheel') if y > 1 and p.c[0] > 0 else None
    if p.mat == 'gt_windows':
        if size[0] > 1:
            return 'glass', 1, 'windshield' if y < 0 else 'rear', 'body' if y < 0 else 'hatch'
        if size[0] > 0.5:
            return 'glass', 1, 'none', 'roof'
        return 'glass', 1, ('win' if y < 0.3 else 'side') + p.side, ('door' if y < 0.3 else 'quarter') + p.side
    if p.mat == 'Hemi.001':
        if y < -1.5:
            return ('head', 1, 'head' + p.side, 'bumperF') if z > 0.5 else ('white', 1, 'none', 'bumperF')
        if y > 1.5 and size[2] > 0.3:
            return 'tail', 1, 'tail' + p.side, 'quarter' + p.side
        return ('signal', 1, 'none', 'fenderF' + p.side) if y < 0 else None
    if p.mat == 'gt_body':
        if size[1] > 1:
            return 'paint', 1, 'none', part
        return 'paint', 1, 'none', 'mirror' + p.side
    if p.mat == 'gt_details':
        if y > 1.9 and z > 0.85 and size[0] < 0.4 or y < -1.7 and z > 0.60 and x < 0.3 or size[2] > 0.35 and x < 0.2:
            return None  # badges and the aerial
        if x > 0.85 and y < 0 and 0.9 < z < 1.25:
            return ('mirror' if size[1] < 0.06 else 'trim'), 1, 'none', 'mirror' + p.side
        whole = 'body' if size[0] > 1 and size[1] > 1 else 'bumperF' if y < -1.5 else 'bumperR' if y > 1.7 and z < 0.7 else 'hatch' if y > 1.6 else 'roof' if z > 1.5 else part if size[1] > 0.3 and x > 0.7 else 'body'
        return 'trim', 1, 'none', whole
    inside = z > 0.8 and size[0] < 1.5
    return 'cabin' if inside else 'dark', 1, 'none', 'bumperF' if y < -1.7 and size[1] < 0.5 else 'body'


TK = 1.03


def tiguan_part(x, y, z, s):
    if y < -1.85 and z < 0.66 or y < -2.12:
        return 'bumperF'
    if z > 1.52 and y < 1.62:
        return 'roof'
    if y < -0.96 and z < 1.12:
        return 'hood' if x < 0.74 and z > 0.66 and y < -1.20 else 'fenderF' + s if z < 1.05 else 'body'
    if y > 1.75 and z < 0.60:
        return 'bumperR'
    if y > 1.62 and x < 0.70 and z > 0.60:
        return 'hatch'
    if z > 1.05 or z < 0.50 and y < 0.90:
        return 'body'
    return 'door' + s if y < 0.10 else 'quarter' + s


TIGUAN_CUTS = ([('y', v) for v in (-2.12, -1.85, -1.20, -0.96, 0.10, 1.62, 1.75)] + [('z', v) for v in (0.50, 0.60, 0.66, 1.05, 1.52)] + [('x', v) for v in (-0.74, 0.74, -0.70, 0.70)])


def tiguan(p):
    size = (p.hi - p.lo) / TK
    x, y, z = np.abs(p.c[0]) / TK, p.c[1] / TK, p.c[2] / TK
    part = by_plane(TK, 0, tiguan_part)
    light, red = p.rgb.max(), p.rgb[0] > 0.3 and p.rgb[1] < 0.15
    if p.mat == 'Paint_Color':
        return 'paint', 0.7, 'none', part if size[1] > 1 else 'mirror' + p.side if x > 0.92 else ('door' if y < 0.1 else 'quarter') + p.side
    if p.mat == 'Index_0_2_SS':
        return 'head', 0.6, 'head' + p.side, 'bumperF'
    if p.mat == 'Index_0_2':
        if red:
            return 'tail', 1, 'tail' + p.side if z > 0.7 else 'none', 'hatch' if x < 0.6 and z > 0.7 else 'quarter' + p.side if z > 0.7 else 'bumperR'
        if size[0] > 1.2:
            return 'glass', 1, 'windshield' if y < 0 else 'rear', 'body' if y < 0 else 'hatch'
        if z > 1.5:
            return ('glass', 1, 'none', 'roof') if size[0] > 0.5 else ('tail', 1, 'none', 'hatch')
        if z > 1.0 and x > 0.6 and size[2] > 0.15:
            return 'glass', 1, ('win' if y < 0.1 else 'side') + p.side, ('door' if y < 0.1 else 'quarter') + p.side
        if y < -1.8 and size[2] > 0.15 and size[0] < 0.6:
            return 'glass', 1, 'head' + p.side, 'bumperF'
        if y < -1.8:
            return 'trim', 1, 'none', 'bumperF'
        return 'signal', 1, 'none', 'mirror' + p.side if x > 0.9 and z > 1 else 'fenderF' + p.side if y < 0 else 'quarter' + p.side
    # Wheels: one is enough.
    if 0.6 < x < 0.95 and z < 0.7 and size[2] > 0.04 and max(size[1], size[2]) < 0.8 and min(abs(y + 1.445), abs(y - 1.34)) < 0.12:
        if y < 0 or p.c[0] < 0:
            return None
        if size[2] > 0.65:
            return 'tyre', 1, 'none', 'wheel'
        if size[2] < 0.1:
            return ('metal', 0.3, 'none', 'wheel') if p.count > 200 else None
        return ('rim', 0.3, 'none', 'wheel') if size[0] < 0.1 else ('disc', 0.3, 'none', 'wheel')
    # The maker's badges and the model's name.
    if x < 0.05 and size[0] < 0.2 and (y > 2.2 and 0.9 < z < 1.12 or y < -2.15 and z > 0.6):
        return None
    if y > 2.1 and 0.74 < z < 0.96 and size.max() < 0.4 and x < 0.75:
        return None
    if size[0] < 1.62 and max(abs(p.lo[0]), abs(p.hi[0])) < 0.8 * TK and -1.25 < y < 2.0 and p.hi[2] < 1.545 * TK and p.lo[2] > 0.6 * TK:
        return 'cabin' if size[0] > 0.7 or size[2] < 0.5 else 'accent', 0.5, 'none', 'body'
    surf = 'metal' if light > 0.45 else 'trim'
    if size[1] > 3:
        return 'dark', 0.4, 'none', 'body'
    if y < -1.7:
        return surf, 1, 'none', 'bumperF'
    if y > 1.7:
        return surf, 0.6, 'none', 'bumperR' if z < 0.65 else 'hatch' if size[0] > 0.3 or x < 0.6 else 'quarter' + p.side
    if x > 0.82 and 0.95 < z < 1.3 and size[1] < 0.3 and y < -0.5:
        return surf, 0.6, 'none', 'mirror' + p.side
    return surf, 0.6, 'none', 'roof' if p.lo[2] > 1.5 else 'body'


DATSUN = {'chrome': ('metal', 0.03), 'black_matte': ('trim', 0.05), 'black_paint': ('trim', 0.05), 'coat': ('paint', 0.07), 'tire': ('tyre', 0.08), 'alloy': ('rim', 0.08),
          'headlights': ('head', 0.04), 'red_glass': ('tail', 0.08), 'orange_glass': ('signal', 0.08), 'glass': ('glass', 0.3)}


def datsun(p):
    if p.mat not in DATSUN or p.count < 30:
        return None
    surf, keep = DATSUN[p.mat]
    if p.obj:
        return (surf, keep, 'none', 'wheel') if p.obj == 'Cylinder.012' else None
    if p.mat == 'headlights' and p.c[1] > 0:
        surf = 'tail'
    if p.mat == 'chrome' and (p.hi - p.lo).max() < 0.12:  # lettering
        return None
    return surf, keep, 'none', 'body'


def camper_surface(rgb, at):
    r, g, b = rgb
    if r > 0.35 and g < 0.12:
        return 'tail' if at.y > 0 else 'trim'
    if r > 0.3 and r > b * 2.2 or min(rgb) > 0.55:
        return 'paint'
    return 'metal' if r > 0.25 else 'trim'


def camper_shell(rgb, at):
    """The body itself is one mesh whose stripes exist only in the picture on it, so it gets a single colour."""
    return 'trim' if max(rgb) < 0.06 else 'paint'


def camper(p):
    if p.mat == 'clay.001':
        return (lambda rgb, _: 'metal' if max(rgb) > 0.2 else 'tyre', 1, 'none', 'wheel') if p.c[0] > 0 and p.c[1] > 1.2 else None
    if p.mat == 'windows':
        return 'glass', 1, 'none', 'body'
    if p.mat == 'interior' or p.hi[2] > 1.4 * 1.98 and (p.hi - p.lo).max() < 0.2:
        return None
    return camper_shell if p.hi[1] - p.lo[1] > 3 else camper_surface, 1, 'none', 'body'


def planes(k, list_):
    axis = {'x': (1, 0, 0), 'y': (0, 1, 0), 'z': (0, 0, 1)}
    return cut([(tuple(np.array(axis[a]) * v * k), axis[a]) for a, v in list_])


CARS = {
    'bulwark': {
        'scale': 0.00503, 'shift': (0, 0, -0.0243), 'rule': c7, 'cuts': {},
        'wheel': (0.795, 1.3605, 0.3598), 'hubs': [(0.795, -1.3515), (0.795, 1.3605)],
        'copyright': 'Based on "Chevrolet Corvette (C7)" by Martin Trafas (https://sketchfab.com/Bexxie), CC BY 4.0. Redesigned; badges removed.',
        'beam': (-2.02, 2.0),
    },
    'norda': {
        'scale': 1.02, 'shift': (0.0155, 0, 0.645), 'rule': p9,
        'cuts': {'coat': cut([((0, 0.52, 0), (0, 1, 0)), ((0, 0, 0.93), (0, 0, 1))])},
        'front': -1.275 * 1.02, 'beam': (-1.98, 1.85),
        'copyright': 'Based on "(FREE) Porsche 911 Carrera 4S" by Karol Miklas (https://sketchfab.com/karolmiklas), CC BY-SA 4.0; cabin from "Chevrolet Corvette (C7)" by Martin Trafas (https://sketchfab.com/Bexxie), CC BY 4.0. Redesigned; badges removed. This file is licensed CC BY-SA 4.0.',
    },
    'pip': {
        'scale': PK, 'shift': (0.04 * PK, 0, 0), 'rule': punto, 'cuts': {'gt_body': planes(PK, PUNTO_CUTS), 'gt_details': planes(PK, [('y', 0.62), ('y', -0.88)])},
        'front': -1.225 * PK, 'beam': (-1.80, 1.80), 'bulb': (0.49, 0.623, 0.10, 0.052),
        'copyright': 'Based on "(FREE) 1995 Fiat Punto GT" by Karol Miklas (https://sketchfab.com/karolmiklas), CC BY 4.0. Redesigned; badges removed.',
    },
    'massif': {
        'scale': TK, 'shift': (0, 0, 0), 'rule': tiguan, 'cuts': {'Paint_Color': planes(TK, TIGUAN_CUTS)}, 'textured': True,
        'front': -1.445 * TK, 'beam': (-2.12, 2.15),
        'copyright': 'Based on "Volkswagen Tiguan 2020" by ItsDiyor (https://sketchfab.com/ItsDiyor), CC BY 4.0. Redesigned; badges removed.',
    },
    'classic': {
        'scale': 1.09, 'shift': (9.41 * 1.09, 3.78 * 1.09, 10.935 * 1.09), 'rule': datsun, 'cuts': {}, 'front': -1.29 * 1.09, 'light': True,
        'copyright': 'Based on "(FREE) 1972 Datsun 240k GT" by Karol Miklas (https://sketchfab.com/karolmiklas), CC BY-SA 4.0. Redesigned; badges removed. This file is licensed CC BY-SA 4.0.',
    },
    'camper': {
        'scale': 0.66, 'shift': (0, -0.07, 1.4 * 0.66), 'rule': camper, 'cuts': {}, 'textured': True, 'front': -3.06 * 0.66 - 0.07, 'middle': 1.14 * 0.66 - 0.07, 'light': True,
        'copyright': 'Based on "FREE GMC Motorhome reimagined low poly" by Karol Miklas (https://sketchfab.com/karolmiklas), CC BY 4.0. Redesigned; lettering removed.',
    },
}


spec = CARS[WHICH]
soup = {'car': [], 'glass': [], 'wheel': [], 'caliper': []}
meshes = []  # (bmesh of one group, source normals, surface, zone, part)


def collect(path, scale, shift, rule):
    groups = {}
    for piece, verts, faces, normals, tint in load(path, scale, shift):
        r = rule(piece)
        if '-v' in sys.argv:
            print('PIECE', piece.mat, piece.obj, piece.count, piece.lo.round(2), piece.hi.round(2), r and (r[0], r[2], r[3]))
        if not r:
            continue
        sorts = defaultdict(list)
        for f in faces:
            sorts[r[0](tint[f], f.calc_center_median()) if callable(r[0]) else r[0]].append(f)
        for surf, some in sorts.items():
            bm, _ = groups.setdefault((piece.mat, piece.obj, surf, *r[1:]), (bmesh.new(), normals))
            made = {v: bm.verts.new(v.co) for v in {v for f in some for v in f.verts}}
            for f in some:
                bm.faces.new([made[v] for v in f.verts])
        if r[3] == 'wheel' and (callable(r[0]) or r[0] == 'tyre'):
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

if not spec.get('wheel'):
    t = spec['tyre']
    spec['wheel'] = tuple(t.c)
    spec['hubs'] = [(t.c[0] - 0.012, spec['front'])] + [(t.c[0], y) for y in (spec.get('middle'), t.c[1]) if y is not None]
wheel_at = Vector(spec['wheel'])

for mat, bm, src, surf, keep, zone, part in meshes:
    wheel = part == 'wheel'
    bm = decimated(bm, keep) if keep < 1 else bm
    cuts = spec['cuts'].get(mat, []) if callable(part) else []
    bulb = spec.get('bulb') if surf == 'head' else None
    if bulb:
        # The source has one flat lens: light an octagon in the middle and leave a reflector around it.
        cuts = cut([((s * (bulb[0] + math.cos(a) * bulb[2]), 0, bulb[1] + math.sin(a) * bulb[3]), (s * math.cos(a) / bulb[2], 0, math.sin(a) / bulb[3]))
                    for s in (1, -1) for a in np.arange(8) * math.pi / 4])
    if surf == 'paint' and not spec.get('light'):
        refine(bm, src, 0.14)
    for co, no in cuts:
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
        if bulb and any((abs(c.x) - bulb[0]) * math.cos(a) / bulb[2] + (c.z - bulb[1]) * math.sin(a) / bulb[3] > 1 for a in np.arange(8) * math.pi / 4):
            s = 'mirror'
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


if WHICH in DESIGNS:
    DESIGNS[WHICH](soup)

if WHICH != 'camper':
    soup['car'] = visible(soup['car'], np.array(soup['car']).reshape(-1, 3, 9))

# What shows once a bumper is off: crash beams on struts, a radiator and lamp buckets in front, a silencer behind.
car = soup['car']
if not spec.get('light'):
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

mid = np.array(soup['car'])[:, 1]
CY = -(mid.min() + mid.max()) / 2
packed = {k: pack(v, k in ('wheel', 'caliper'), 1, 1, CY) for k, v in soup.items()}
hubs = [(s * x, wheel_at.z, -(y + CY)) for x, y in spec['hubs'] for s in (1, -1)]
p = packed['car'][0]
print('SIZE', (p.max(0) - p.min(0)).round(3), 'min', p.min(0).round(3), 'hubs', np.round(hubs, 3).tolist())
write_car(packed, hubs, spec['copyright'], OUT, 'convert_street.py')
