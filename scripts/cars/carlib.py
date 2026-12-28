"""Shared by the car converters: shading transfer, ambient occlusion and the game's breakable car format."""
import json
import math
import struct

import bpy  # first: it provides the modules below
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

# Keep these three lists in step with src/vehicles/carFormat.ts.
PARTS = ['body', 'hood', 'bumperF', 'fenderFL', 'fenderFR', 'doorL', 'doorR', 'quarterL', 'quarterR', 'hatch', 'bumperR', 'mirrorL', 'mirrorR', 'roof']
SURF = ['paint', 'trim', 'glass', 'head', 'tail', 'red', 'blue', 'metal', 'tyre', 'signal', 'white', 'paint2', 'dark', 'cabin', 'accent', 'mirror', 'rim', 'disc', 'caliper', 'carbon']
ZONES = ['none', 'windshield', 'winL', 'winR', 'sideL', 'sideR', 'rear', 'headL', 'headR', 'tailL', 'tailR', 'screen']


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


def add_box(rows, cx, cy, cz, w, d, h, surf, bevel=0.0):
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
            rows.append((v.co.x + cx, v.co.y + cy, v.co.z + cz, *f.normal, 0, SURF.index(surf), 0))
    bm.free()


def pack(rows, wheel, sx, sc, cy):
    """Weld identical corners and convert to game space: width scale, scale and the length offset of the centre."""
    a = np.array(rows, dtype=np.float64)
    pos, nor, tag = a[:, :3], a[:, 3:6], a[:, 6:9].astype(np.int64)
    key = np.concatenate([np.round(pos * 4000).astype(np.int64), np.round(nor * 14).astype(np.int64), tag], 1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.reshape(-1)
    p, n, t = pos[first], nor[first], tag[first]
    if wheel:
        gp = np.stack([p[:, 0] * sc, p[:, 2] * sc, -p[:, 1] * sc], 1)
        gn = np.stack([n[:, 0], n[:, 2], -n[:, 1]], 1)
    else:
        gp = np.stack([p[:, 0] * sx, p[:, 2] * sc, -(p[:, 1] + cy) * sc], 1)
        gn = np.stack([n[:, 0] / sx, n[:, 2] / sc, -n[:, 1] / sc], 1)
    gn /= np.linalg.norm(gn, axis=1, keepdims=True)
    tri = inv.reshape(-1, 3)
    ok = (tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])
    return gp, gn, t, tri[ok]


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


def write_car(packed, hubs, copyright, out, generator):
    """Bake occlusion with the wheels in place and write the GLB. `packed` maps car, glass, wheel and caliper to pack() results."""
    all_p, all_t = [], []
    base = 0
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
        nonlocal blob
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
        'asset': {'version': '2.0', 'generator': f'Tarmak {generator}', 'copyright': copyright},
        'scene': 0, 'scenes': [{'nodes': list(range(len(nodes))), 'extras': {'hubs': [[round(x, 4) for x in h] for h in hubs]}}],
        'nodes': nodes, 'meshes': meshes, 'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}],
    }
    j = json.dumps(js).encode()
    j += b' ' * (-len(j) % 4)
    blob += b'\0' * (-len(blob) % 4)
    with open(out, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(j) + len(blob)) + struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(blob), 0x004E4942) + blob)
