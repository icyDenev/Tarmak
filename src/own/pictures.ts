import * as THREE from 'three';
import type { OwnMaterial, RawMesh } from './stock';

/** Texels all layers together may have: about 22 MB on the graphics card with mipmaps. */
const TEXELS = 2048 * 2048;
/** More pictures than this would leave too little for each. The smallest ones become plain colours. */
const MAX_LAYERS = 16;

function canvas(size: number) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return { c, g: c.getContext('2d', { willReadFrequently: true })! };
}

/** How much surface each material covers. */
function surfaces(meshes: RawMesh[], materials: OwnMaterial[]) {
  const out = materials.map(() => 0);
  for (const { pos: p, index, material } of meshes) {
    const n = index?.length ?? p.length / 3;
    for (let t = 0; t + 2 < n; t += 3) {
      const a = (index ? index[t] : t) * 3, b = (index ? index[t + 1] : t + 1) * 3, c = (index ? index[t + 2] : t + 2) * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      out[material] += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    }
  }
  return out;
}

/**
 * Look at the pictures of a file one after the other, so that never more than one is in memory at full size.
 * Shrinks them, turns plain ones into a colour, and points the materials at what is left.
 */
export async function shrinkPictures(images: (() => Promise<Blob>)[], materials: OwnMaterial[], meshes: RawMesh[], step: (f: number) => void): Promise<Blob[]> {
  const area = surfaces(meshes, materials);
  const covers = (l: number) => materials.reduce((sum, m, i) => sum + (m.layer === l ? area[i] : 0), 0);
  const used = [...new Set(materials.map((m) => m.layer).filter((l) => l >= 0))].map((l) => [l, covers(l)]).sort((a, b) => b[1] - a[1]).map(([l]) => l);
  let size = 2048;
  while (size > 128 && size * size * Math.min(used.length, MAX_LAYERS) > TEXELS) size /= 2;
  const out: Blob[] = [];
  const { c, g } = canvas(size), small = canvas(16);
  for (const [n, id] of used.entries()) {
    const mine = materials.filter((m) => m.layer === id);
    let flat: number[] | null = [0.5, 0.5, 0.5];
    try {
      const pic = await createImageBitmap(await images[id]());
      g.clearRect(0, 0, size, size);
      g.drawImage(pic, 0, 0, size, size);
      small.g.clearRect(0, 0, 16, 16);
      small.g.drawImage(pic, 0, 0, 16, 16);
      pic.close();
      const px = small.g.getImageData(0, 0, 16, 16).data;
      const lo = [255, 255, 255, 255], hi = [0, 0, 0, 0], sum = [0, 0, 0];
      for (let i = 0; i < px.length; i++) {
        lo[i % 4] = Math.min(lo[i % 4], px[i]);
        hi[i % 4] = Math.max(hi[i % 4], px[i]);
        if (i % 4 < 3) sum[i % 4] += (px[i] / 255) ** 2.2 / 256;
      }
      if (lo[3] > 250) for (const m of mine) m.cutout = false;
      if (out.length < MAX_LAYERS && hi.some((h, i) => h - lo[i] > 5)) flat = null;
      else flat = sum;
    } catch (err) {
      console.warn('A picture of the model could not be read', err);
    }
    if (flat) for (const m of mine) {
      m.layer = -1;
      m.color = m.color.map((v, i) => v * flat[i]) as OwnMaterial['color'];
    } else {
      const holes = mine.some((m) => m.cutout);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, holes ? 'image/webp' : 'image/jpeg', 0.9));
      if (!blob) throw new Error('no room for the pictures');
      for (const m of mine) m.layer = 1000 + out.length;
      out.push(blob);
    }
    step((n + 1) / used.length);
  }
  for (const m of materials) if (m.layer >= 1000) m.layer -= 1000;
  return out;
}

/** The stored pictures as one texture. */
export async function loadPictures(blobs: Blob[]): Promise<THREE.DataArrayTexture> {
  let data = new Uint8Array(4).fill(255), size = 1;
  let read: ReturnType<typeof canvas> | null = null;
  for (const [i, b] of blobs.entries()) {
    const pic = await createImageBitmap(b);
    if (!read) {
      size = pic.width;
      read = canvas(size);
      data = new Uint8Array(size * size * 4 * blobs.length);
    }
    read.g.clearRect(0, 0, size, size);
    read.g.drawImage(pic, 0, 0, size, size);
    pic.close();
    data.set(read.g.getImageData(0, 0, size, size).data, size * size * 4 * i);
  }
  const t = new THREE.DataArrayTexture(data, size, size, Math.max(1, blobs.length));
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
