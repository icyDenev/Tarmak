import * as THREE from 'three';
import { CARS, OWN_CARS, carById, type CarConfig } from '../config';
import { dropCarModel, finish, type CarModel } from '../vehicles/carFormat';
import type { Built, Fit, OwnMesh } from './build';
import { openFiles, ImportError } from './open';
import { loadPictures, shrinkPictures } from './pictures';
import { discard, keep, readCards, readParts, type OwnCard, type OwnParts } from './shelf';
import type { RawMesh } from './stock';
import type { Answer, Job } from './worker';

/** A car on the bench: being fitted, and only kept once the player says so. */
export interface Draft {
  card: OwnCard;
  parts: OwnParts;
  built: Built;
  skin: THREE.DataArrayTexture;
  missing: boolean;
}

// ---- worker --------------------------------------------------------------------------------------

type Task = Job extends infer J ? (J extends Job ? Omit<J, 'id'> : never) : never;

/** One job in a worker of its own, whose memory goes back to the phone afterwards. */
function work(task: Task, transfer: Transferable[] = []): Promise<Answer> {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Answer>((ok, no) => {
    worker.onmessage = (e: MessageEvent<Answer>) => (e.data.error ? no(new Error(e.data.error)) : ok(e.data));
    worker.onerror = (e) => no(new Error(e.message || 'worker failed'));
    worker.postMessage({ ...task, id: 0 }, transfer);
  }).finally(() => worker.terminate());
}
const shape = async (parts: OwnParts) => (await work({ do: 'build', stock: parts.stock, fit: parts.fit })).built!;

// ---- building ------------------------------------------------------------------------------------

function geometry(m: OwnMesh) {
  const g = new THREE.BufferGeometry();
  // A mesh with nothing in it still needs one corner to be drawn from.
  const some = m.position.length > 0;
  g.setAttribute('position', new THREE.BufferAttribute(some ? m.position : new Float32Array(3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(some ? m.normal : new Float32Array([0, 1, 0]), 3));
  g.setAttribute('aInfo', new THREE.BufferAttribute(some ? m.aInfo : new Uint8Array(4), 4));
  g.setAttribute('aTint', new THREE.BufferAttribute(some ? m.aTint : new Uint8Array(4), 4, true));
  g.setAttribute('aFinish', new THREE.BufferAttribute(some ? m.aFinish : new Uint8Array(4), 4, true));
  g.setAttribute('aUv', new THREE.BufferAttribute(some ? m.aUv : new Float32Array(2), 2));
  g.setIndex(new THREE.BufferAttribute(some ? m.index : new Uint32Array(3), 1));
  return g;
}

export function toModel(b: Built, skin: THREE.DataArrayTexture): CarModel {
  const v = (a: [number, number, number]) => new THREE.Vector3(...a);
  return finish({ body: geometry(b.body), glass: geometry(b.glass), wheel: geometry(b.wheel), caliper: geometry(b.caliper), hubs: b.hubs.map(v), wheelScale: b.wheelScale.map(v), skin },
    b.found.lamps ? undefined : b.headlights.map(v));
}

const PAINTS = ['#c9ced6', '#101216', '#b3121d', '#1c4fb8', '#e7b416'];
function configOf(card: OwnCard, load: () => Promise<CarModel>): CarConfig {
  const like = carById(card.like);
  return {
    ...like, id: card.id, name: card.name, kind: 'Your car', blurb: `Your own model. Drives like the ${like.name}.`, sound: card.like,
    colors: card.paint ? [card.paint, ...PAINTS.filter((c) => c !== card.paint)] : [], body: card.size, load, credit: card.credit,
  };
}

/** Which built-in car a shape resembles most. */
function resembles({ height, length }: Built['size']) {
  return length < 4.35 && height > 1.32 ? 'pip' : height > 1.58 ? 'massif' : height < 1.22 ? 'vento' : height < 1.32 ? 'bulwark' : 'norda';
}
const hex = (c: Built['paint']) => (c ? `#${new THREE.Color(...c).getHexString()}` : null);

export type Progress = (share: number, text: string) => void;

/** Read what the player picked, and make a first guess at how it fits together. */
export async function openDraft(files: File[], on: Progress): Promise<Draft> {
  on(0.05, 'Opening the file');
  const file = await openFiles(files);
  on(0.3, 'Looking at the paintwork');
  const pictures = await shrinkPictures(file.images, file.materials, file.meshes, (f) => on(0.3 + f * 0.2, 'Looking at the paintwork'));
  on(0.55, 'Slimming it down for the road');
  const buffers = new Set<ArrayBuffer>();
  for (const m of file.meshes) for (const a of [m.pos, m.nor, m.uv, m.col, m.index] as const) if (a) buffers.add(a.buffer as ArrayBuffer);
  const meshes: RawMesh[] = file.meshes.splice(0);
  let made: Answer;
  try {
    made = await work({ do: 'reduce', meshes, materials: file.materials }, [...buffers]);
  } catch (err) {
    console.error(err);
    throw new ImportError('This model is too big or too broken to convert on this device.');
  }
  on(0.85, 'Fitting wheels, glass and panels');
  const parts: OwnParts = { stock: made.stock!, pictures, fit: made.fit! };
  const built = await shape(parts);
  const card: OwnCard = { id: `own-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: file.name, like: resembles(built.size), paint: hex(built.paint), size: built.size, credit: file.credit };
  const skin = await loadPictures(pictures);
  on(1, 'Ready');
  return { card, parts, built, skin, missing: file.missing };
}

/** Take a car that is already kept back onto the bench. */
export async function reopen(id: string): Promise<Draft> {
  const card = (await readCards()).find((c) => c.id === id), parts = await readParts(id);
  if (!card || !parts) throw new Error('gone');
  const [built, skin] = await Promise.all([shape(parts), loadPictures(parts.pictures)]);
  return { card, parts, built, skin, missing: false };
}

/** Build again after a turn or a change of size. */
export async function refit(d: Draft, change: Partial<Fit>) {
  const fit = { ...d.parts.fit, ...change };
  const built = await shape({ ...d.parts, fit });
  d.parts.fit = fit;
  d.built = built;
  d.card.size = built.size;
  d.card.paint = hex(built.paint);
}

let preview = 0;
let shown: CarModel | null = null;
/** The draft as a car the garage can show. A new one every time, so that changes are seen. */
export function previewOf(d: Draft): CarConfig {
  dropCarModel(`draft-${preview}`);
  // Frees the graphics card; if the old one is drawn once more, it is simply sent again.
  if (shown) for (const g of [shown.body, shown.glass, shown.wheel, shown.caliper]) g.dispose();
  const model = (shown = toModel(d.built, d.skin));
  return { ...configOf(d.card, async () => model), id: `draft-${++preview}` };
}

// ---- the player's cars ---------------------------------------------------------------------------

function shelve(card: OwnCard) {
  dropCarModel(card.id);
  const cfg = configOf(card, async () => {
    const parts = await readParts(card.id);
    if (!parts) throw new Error('gone');
    const [built, skin] = await Promise.all([shape(parts), loadPictures(parts.pictures)]);
    return toModel(built, skin);
  });
  const i = OWN_CARS.findIndex((c) => c.id === card.id);
  if (i < 0) OWN_CARS.push(cfg);
  else OWN_CARS[i] = cfg;
}

export async function loadOwnCars() {
  for (const c of await readCards()) if (CARS.some((k) => k.id === c.like)) shelve(c);
}

export async function saveDraft(d: Draft) {
  // Ask the browser not to clear the cars away when space gets short.
  void navigator.storage?.persist?.().catch(() => false);
  try {
    await keep(d.card, d.parts);
  } catch (err) {
    console.error(err);
    throw new ImportError('There is no room left on this device to keep the car.');
  }
  shelve(d.card);
  return d.card.id;
}

export async function removeOwnCar(id: string) {
  await discard(id);
  dropCarModel(id);
  const i = OWN_CARS.findIndex((c) => c.id === id);
  if (i >= 0) OWN_CARS.splice(i, 1);
}
