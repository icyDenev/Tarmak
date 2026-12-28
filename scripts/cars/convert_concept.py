"""Turn the Khronos "Car Concept" model into the game's breakable car format.

    python convert_concept.py CarConcept.gltf out.glb

Needs `pip install bpy` (Blender as a module). The result is one mesh per material class, where every
vertex says which panel it belongs to, so the game can draw the whole car at once and still tear it apart.
Run compress.mjs on the output afterwards.
"""
import sys

import bpy  # first: it provides the modules below
import bmesh
from mathutils import Matrix, Vector

from carlib import PARTS, SURF, ZONES, add_box, pack, sample_normal, smooth_source, write_car

SRC, OUT = sys.argv[1], sys.argv[2]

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


# Behind the front bumper: crash beam on two struts, radiator with end tanks and fins, lamp buckets.
add_box(soup['car'], 0, -2.05, 0.43, 1.30, 0.07, 0.11, 'metal', 0.015)
for x in (-0.46, 0.46):
    add_box(soup['car'], x, -1.88, 0.43, 0.09, 0.32, 0.10, 'dark', 0.01)
    add_box(soup['car'], x * 1.45, -1.98, 0.60, 0.24, 0.16, 0.11, 'trim', 0.02)
add_box(soup['car'], 0, -1.90, 0.36, 0.80, 0.05, 0.34, 'dark')
for i in range(12):
    add_box(soup['car'], 0, -1.935, 0.215 + i * 0.027, 0.76, 0.02, 0.006, 'metal')
for x in (-0.42, 0.42):
    add_box(soup['car'], x, -1.90, 0.36, 0.06, 0.08, 0.38, 'trim', 0.012)
# Behind the rear bumper: beam, silencer and its two pipes.
add_box(soup['car'], 0, 1.72, 0.52, 1.36, 0.07, 0.11, 'metal', 0.015)
add_box(soup['car'], 0, 1.62, 0.33, 0.78, 0.20, 0.17, 'metal', 0.05)
for x in (-0.52, 0.52):
    add_box(soup['car'], x, 1.60, 0.52, 0.09, 0.24, 0.10, 'dark', 0.01)
    add_box(soup['car'], x * 0.95, 1.70, 0.31, 0.20, 0.07, 0.07, 'metal', 0.02)


packed = {k: pack(v, k in ('wheel', 'caliper'), SX, S, CY) for k, v in soup.items()}
hubs = [((0.975) * SX, 0.384 * S, (1.486 - CY) * S), (-(0.975) * SX, 0.384 * S, (1.486 - CY) * S), (0.983 * SX, 0.384 * S, -(1.314 + CY) * S), (-0.983 * SX, 0.384 * S, -(1.314 + CY) * S)]
write_car(packed, hubs, 'Car Concept, (c) 2024 Darmstadt Graphics Group GmbH, CC BY 4.0, modified. Based on a public domain (CC0) model by Unity Fan.', OUT, 'convert_concept.py')
