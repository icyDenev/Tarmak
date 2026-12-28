import * as THREE from 'three';
import { unzip, unzipSync, type Unzipped } from 'three/examples/jsm/libs/fflate.module.js';
import type { OwnMaterial, RawMesh } from './stock';

/** Something the player can act on, in words for the screen. */
export class ImportError extends Error {}

export interface Credit { title: string; author: string; licence: string; url: string }

export interface OpenedFile {
  name: string;
  meshes: RawMesh[];
  /** `layer` is the number of the picture in `images` until the pictures have been looked at. */
  materials: OwnMaterial[];
  images: (() => Promise<Blob>)[];
  credit: Credit | null;
  /** Pictures the model asks for were not among the files. */
  missing: boolean;
}

const MAX_BYTES = 400e6, MAX_TRIANGLES = 6e6;
type Read = () => Promise<Uint8Array<ArrayBuffer>>;
type Files = Map<string, Read>;
const ext = (n: string) => n.slice(n.lastIndexOf('.') + 1).toLowerCase();
const base = (n: string) => n.slice(Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\')) + 1);
const clean = (n: string) => n.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();

function inflate(data: Uint8Array, want: (name: string) => boolean): Promise<Unzipped> {
  const filter = (f: { name: string }) => want(f.name);
  const broken = new ImportError('This ZIP file is damaged. Download it again and retry.');
  return new Promise((ok, no) => {
    try {
      if (typeof Worker === 'undefined') ok(unzipSync(data, { filter }));
      else unzip(data, { filter }, (e, d) => (e ? no(broken) : ok(d)));
    } catch {
      no(broken);
    }
  });
}

/** The files of a ZIP, unpacked only when they are asked for. */
async function openZip(data: Uint8Array, into: Files) {
  const names: string[] = [];
  await inflate(data, (n) => {
    if (!n.endsWith('/') && !n.startsWith('__MACOSX')) names.push(n);
    return false;
  });
  for (const n of names) into.set(clean(n), async () => (await inflate(data, (k) => k === n))[n] as Uint8Array<ArrayBuffer>);
}

const MODELS = ['glb', 'gltf', 'fbx', 'obj'];

/** Open what the player picked: a GLB, glTF, FBX or OBJ, alone, with its textures, or packed in a ZIP. */
export async function openFiles(picked: File[]): Promise<OpenedFile> {
  if (picked.reduce((s, f) => s + f.size, 0) > MAX_BYTES) throw new ImportError('This file is too big. Up to 400 MB works.');
  const files: Files = new Map();
  for (const f of picked) {
    const read: Read = async () => new Uint8Array(await f.arrayBuffer());
    if (ext(f.name) === 'zip') await openZip(await read(), files);
    else files.set(clean(f.name), read);
  }
  const find = () => MODELS.map((e) => [...files.keys()].filter((n) => ext(n) === e)).find((l) => l.length)?.sort((a, b) => a.length - b.length)[0];
  let main = find();
  if (!main) {
    // Original files are often packed twice.
    for (const [n, read] of [...files]) if (ext(n) === 'zip') await openZip(await read(), files);
    main = find();
  }
  if (!main) {
    const kinds = [...files.keys()].map(ext);
    if (kinds.some((k) => k === 'rar' || k === '7z')) throw new ImportError('RAR and 7z archives cannot be opened. Unpack it and pick the model file, or use a ZIP.');
    throw new ImportError('No car model found in there. Pick a GLB, glTF, FBX or OBJ file, or a ZIP with one inside.');
  }
  const dir = main.includes('/') ? main.slice(0, main.lastIndexOf('/') + 1) : '';
  /** By path, or else by file name, because exporters often write paths of their own computer. */
  const lookup = (uri: string): Read | undefined => {
    let p = clean(uri.split('?')[0]);
    try {
      p = decodeURIComponent(p);
    } catch {
      // Not encoded after all.
    }
    return files.get(dir + p) ?? files.get(p) ?? files.get([...files.keys()].find((k) => base(k) === base(p)) ?? '');
  };
  const data = await files.get(main)!();
  const kind = ext(main);
  let out: OpenedFile;
  try {
    out = kind === 'glb' || kind === 'gltf' ? await openGltf(data, lookup) : await openOther(kind, data, lookup, files);
  } catch (e) {
    if (e instanceof ImportError) throw e;
    console.error(e);
    throw new ImportError('This model could not be read. A GLB file works best.');
  }
  if (!out.meshes.length) throw new ImportError('There is no 3D shape in this file.');
  const own = picked.length === 1 ? picked[0].name : base(main);
  out.name = (out.credit?.title || own.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')).replace(/^\(?free\)?\s+/i, '').trim().slice(0, 28) || 'My car';
  return out;
}

const plain = (name: string): OwnMaterial => ({ name, color: [0.6, 0.6, 0.6], opacity: 1, rough: 0.6, metal: 0, glow: false, clear: false, cutout: false, layer: -1 });

// ---- glTF ----------------------------------------------------------------------------------------

type Json = Record<string, any>;

/**
 * Pictures and materials are taken out of the file before three.js reads it. Loading every normal map
 * of a detailed car at full size would run a phone out of memory.
 */
async function openGltf(data: Uint8Array<ArrayBuffer>, lookup: (uri: string) => Read | undefined): Promise<OpenedFile> {
  let json: Json, bin: Uint8Array<ArrayBuffer> | null = null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const text = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b)) as Json;
  if (data.byteLength > 20 && view.getUint32(0, true) === 0x46546c67) {
    if (view.getUint32(4, true) !== 2) throw new ImportError('This is an old kind of GLB. Export it again as glTF 2.0.');
    const n = view.getUint32(12, true);
    json = text(data.subarray(20, 20 + n));
    if (28 + n <= data.byteLength) bin = data.subarray(28 + n, 28 + n + view.getUint32(20 + n, true));
  } else json = text(data);

  const urls: string[] = [];
  const buffers: Uint8Array<ArrayBuffer>[] = [];
  const bytesOf = async (uri: string) => {
    if (uri.startsWith('data:')) return new Uint8Array(await (await fetch(uri)).arrayBuffer());
    const read = lookup(uri);
    if (!read) throw new ImportError(`The file "${base(uri)}" is missing. Pick it together with the model, or use a ZIP or GLB.`);
    return read();
  };
  for (const b of json.buffers ?? []) {
    const raw: Uint8Array<ArrayBuffer> = b.uri ? await bytesOf(b.uri) : bin ?? new Uint8Array();
    buffers.push(raw);
    b.uri = URL.createObjectURL(new Blob([raw]));
    urls.push(b.uri);
  }

  const images: OpenedFile['images'] = [];
  const known = new Map<number, number>();
  let missing = false;
  const picture = (ref: Json | undefined): number => {
    const tex = ref && json.textures?.[ref.index];
    const src: number | undefined = tex?.extensions?.EXT_texture_webp?.source ?? tex?.source;
    const img = src === undefined ? undefined : json.images?.[src];
    if (!img) return -1;
    if (!known.has(src!)) {
      if (img.uri && !img.uri.startsWith('data:') && !lookup(img.uri)) {
        missing = true;
        return -1;
      }
      const v = img.bufferView === undefined ? null : json.bufferViews[img.bufferView];
      const part = v ? buffers[v.buffer].subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength) : null;
      known.set(src!, images.length);
      images.push(async () => new Blob([part ?? (await bytesOf(img.uri))]));
    }
    return known.get(src!)!;
  };
  const place: { set: number; t: [number, number, number, number, number] | null }[] = [];
  const materials = ((json.materials ?? []) as Json[]).map((m, i): OwnMaterial => {
    const pbr = m.pbrMetallicRoughness ?? {}, x = m.extensions ?? {}, old = x.KHR_materials_pbrSpecularGlossiness;
    const f: number[] = old ? old.diffuseFactor ?? [1, 1, 1, 1] : pbr.baseColorFactor ?? [1, 1, 1, 1];
    const ref: Json | undefined = old ? old.diffuseTexture : pbr.baseColorTexture;
    const move = ref?.extensions?.KHR_texture_transform;
    place[i] = { set: move?.texCoord ?? ref?.texCoord ?? 0, t: move ? [...(move.offset ?? [0, 0]), ...(move.scale ?? [1, 1]), move.rotation ?? 0] as [number, number, number, number, number] : null };
    const through = x.KHR_materials_transmission?.transmissionFactor ?? 0;
    const e = (m.emissiveFactor ?? [0, 0, 0]) as number[];
    // Old-style chrome is a black surface with a bright reflection.
    const spec: number[] = old?.specularFactor ?? [0, 0, 0];
    const shiny = old && Math.min(...spec) > 0.4 && Math.max(f[0], f[1], f[2]) < 0.3 && !ref;
    const mode = String(m.alphaMode ?? 'OPAQUE');
    const kept = { name: m.name ?? '', extras: { own: i } };
    for (const k of Object.keys(m)) delete m[k];
    Object.assign(m, kept);
    return {
      name: String(kept.name), color: (shiny ? spec : f).slice(0, 3) as [number, number, number], opacity: Math.min(f[3] ?? 1, 1 - through * 0.8),
      rough: old ? 1 - (old.glossinessFactor ?? 1) : pbr.roughnessFactor ?? (pbr.metallicRoughnessTexture ? 0.5 : 1),
      // With a map the factor says little; most of a car is not bare metal.
      metal: old ? (shiny ? 1 : 0) : pbr.metallicRoughnessTexture ? 0.25 : pbr.metallicFactor ?? 1,
      glow: Math.max(...e) > 0.05, layer: picture(ref),
      ...clarity(mode, f[3] ?? 1, through),
    };
  });
  const title = (json.asset?.extras ?? {}) as Record<string, string>;
  const credit = title.author ? { title: title.title ?? '', author: title.author.replace(/\s*\(http.*\)$/, ''), licence: (title.license ?? '').replace(/\s*\(http.*\)$/, ''), url: title.source ?? '' } : null;

  for (const k of ['images', 'textures', 'samplers', 'animations']) delete json[k];
  const geometry = (l?: string[]) => l?.filter((e) => /mesh|instancing|draco/i.test(e));
  json.extensionsUsed = geometry(json.extensionsUsed);
  json.extensionsRequired = geometry(json.extensionsRequired);

  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  let draco: { dispose(): unknown } | null = null;
  if (json.extensionsUsed?.some((e: string) => /draco/i.test(e))) {
    const { DRACOLoader } = await import('three/examples/jsm/loaders/DRACOLoader.js');
    const d = new DRACOLoader();
    loader.setDRACOLoader(d);
    draco = d;
  }
  try {
    const { scene } = await loader.parseAsync(JSON.stringify(json), '');
    const spare = materials.push(plain('')) - 1;
    const meshes = flatten(scene, (m) => (m.userData.own as number | undefined) ?? spare, (i) => place[i] ?? { set: 0, t: null }, false);
    return { name: '', meshes, materials, images, credit, missing };
  } finally {
    draco?.dispose();
    for (const u of urls) URL.revokeObjectURL(u);
  }
}

// ---- FBX and OBJ ---------------------------------------------------------------------------------

/** Remembers which picture a material wants, without loading it. */
class Note extends THREE.Loader {
  override load(url: string): THREE.Texture {
    const t = new THREE.Texture();
    t.userData.file = url;
    return t;
  }
}

async function openOther(kind: string, data: Uint8Array<ArrayBuffer>, lookup: (uri: string) => Read | undefined, files: Files): Promise<OpenedFile> {
  const manager = new THREE.LoadingManager();
  manager.addHandler(/.*/, new Note(manager) as THREE.Loader);
  let root: THREE.Object3D;
  if (kind === 'fbx') {
    const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
    root = new FBXLoader(manager).parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
  } else {
    const [{ OBJLoader }, { MTLLoader }] = await Promise.all([import('three/examples/jsm/loaders/OBJLoader.js'), import('three/examples/jsm/loaders/MTLLoader.js')]);
    const loader = new OBJLoader(manager);
    const text = new TextDecoder().decode(data);
    const lib = text.match(/^mtllib\s+(.+)$/m)?.[1].trim();
    const mtl = (lib && lookup(lib)) || files.get([...files.keys()].find((k) => ext(k) === 'mtl') ?? '');
    if (mtl) {
      const set = new MTLLoader(manager).parse(new TextDecoder().decode(await mtl()), '');
      set.preload();
      loader.setMaterials(set);
    }
    root = loader.parse(text);
  }
  const images: OpenedFile['images'] = [];
  const known = new Map<string, number>();
  let missing = false;
  const materials: OwnMaterial[] = [];
  const ids = new Map<THREE.Material, number>();
  const place: { set: number; t: [number, number, number, number, number] | null }[] = [];
  const add = (mat: THREE.Material) => {
    let id = ids.get(mat);
    if (id !== undefined) return id;
    const m = mat as THREE.MeshPhongMaterial;
    const file = m.map?.userData.file as string | undefined;
    let layer = -1;
    if (file) {
      const read = /^(blob|data):/.test(file) ? async () => (await fetch(file)).blob() : lookup(file) && (async () => new Blob([await lookup(file)!()]));
      if (read) {
        if (!known.has(file)) known.set(file, images.push(read) - 1);
        layer = known.get(file)!;
      } else missing = true;
    }
    const shine = m.shininess ?? 30, spec = m.specular ? (m.specular.r + m.specular.g + m.specular.b) / 3 : 0;
    id = materials.push({
      ...plain(m.name), color: file && layer < 0 ? [0.3, 0.3, 0.3] : m.color ? [m.color.r, m.color.g, m.color.b] : [0.6, 0.6, 0.6], opacity: m.opacity, rough: Math.min(1, Math.max(0.08, 1 - Math.sqrt(shine / 120))),
      metal: spec > 0.6 && shine > 60 ? 0.6 : 0, glow: !!m.emissive && m.emissive.r + m.emissive.g + m.emissive.b > 0.15, layer,
      // These formats seldom say that a picture has holes, so the picture is asked later.
      ...clarity((m.transparent && m.opacity < 1) || layer >= 0 ? 'BLEND' : 'OPAQUE', m.opacity, 0),
    }) - 1;
    place[id] = { set: 0, t: m.map ? [m.map.offset.x, m.map.offset.y, m.map.repeat.x, m.map.repeat.y, 0] : null };
    ids.set(mat, id);
    return id;
  };
  const meshes = flatten(root, add, (i) => place[i], true);
  return { name: '', meshes, materials, images, credit: null, missing };
}

/** Tell glass from stickers: both are drawn see-through. */
function clarity(mode: string, opacity: number, through: number) {
  const clear = through > 0.2 || (mode === 'BLEND' && opacity < 0.92);
  return { clear, cutout: !clear && mode !== 'OPAQUE' };
}

// ---- both ----------------------------------------------------------------------------------------

/** Every visible mesh as plain arrays, with all positions applied. */
function flatten(root: THREE.Object3D, idOf: (m: THREE.Material) => number, place: (id: number) => { set: number; t: [number, number, number, number, number] | null }, flipV: boolean): RawMesh[] {
  const out: RawMesh[] = [];
  let triangles = 0;
  root.updateMatrixWorld(true);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3(), at = new THREE.Matrix4();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    const g = mesh.geometry, p = g.getAttribute('position');
    if (!p) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const names: string[] = [];
    for (let k: THREE.Object3D | null = o; k && names.length < 4; k = k.parent) if (k.name) names.push(k.name);
    const inst = o as THREE.InstancedMesh, copies = inst.isInstancedMesh ? inst.count : 1;
    const bent = (o as THREE.SkinnedMesh).isSkinnedMesh || (g.morphAttributes.position && mesh.morphTargetInfluences?.some((w) => w));
    for (let copy = 0; copy < copies; copy++) {
      at.copy(mesh.matrixWorld);
      if (inst.isInstancedMesh) {
        const own = new THREE.Matrix4();
        inst.getMatrixAt(copy, own);
        at.multiply(own);
      }
      nm.getNormalMatrix(at);
      const mirrored = at.determinant() < 0;
      const pos = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        if (bent) mesh.getVertexPosition(i, v);
        else v.fromBufferAttribute(p, i);
        v.applyMatrix4(at);
        pos.set([v.x, v.y, v.z], i * 3);
      }
      const n = g.getAttribute('normal');
      let nor: Float32Array | null = null;
      if (n && !(o as THREE.SkinnedMesh).isSkinnedMesh) {
        nor = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) {
          v.fromBufferAttribute(n, i).applyMatrix3(nm);
          nor.set([v.x, v.y, v.z], i * 3);
        }
      }
      const c = g.getAttribute('color');
      let col: Uint8Array | null = null;
      if (c) {
        col = new Uint8Array(p.count * 3);
        const b = (x: number) => Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, x))));
        for (let i = 0; i < p.count; i++) col.set([b(c.getX(i)), b(c.getY(i)), b(c.getZ(i))], i * 3);
      }
      const total = g.index?.count ?? p.count;
      const groups = Array.isArray(mesh.material) && g.groups.length ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
      for (const part of groups) {
        const material = idOf(list[part.materialIndex ?? 0] ?? list[0]);
        const count = Math.min(part.count, total - part.start);
        triangles += count / 3;
        if (triangles > MAX_TRIANGLES) throw new ImportError('This model is too detailed for the game. Look for one under 6 million triangles.');
        const index = new Uint32Array(count - (count % 3));
        for (let i = 0; i < index.length; i++) index[i] = g.index ? g.index.getX(part.start + i) : part.start + i;
        if (mirrored) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
        const { set, t } = place(material);
        const u = g.getAttribute(set ? `uv${set}` : 'uv');
        let uv: Float32Array | null = null;
        if (u) {
          uv = new Float32Array(p.count * 2);
          const [ox, oy, sx, sy, rot] = t ?? [0, 0, 1, 1, 0], cs = Math.cos(rot), sn = Math.sin(rot);
          for (let i = 0; i < p.count; i++) {
            const x = u.getX(i) * sx, y = u.getY(i) * sy;
            const a = x * cs + y * sn + ox, b = y * cs - x * sn + oy;
            uv[i * 2] = a;
            uv[i * 2 + 1] = flipV ? 1 - b : b;
          }
        }
        out.push({ name: names.join('/'), material, pos: groups.length > 1 ? pos.slice() : pos, nor: groups.length > 1 && nor ? nor.slice() : nor, uv, col: groups.length > 1 && col ? col.slice() : col, index });
      }
    }
    g.dispose();
  });
  return out;
}
