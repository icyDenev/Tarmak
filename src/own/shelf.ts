import type { CarBody } from '../config';
import type { Fit } from './build';
import type { Credit } from './open';
import type { Stock } from './stock';

/** What the garage needs to know about a car before its model is loaded. */
export interface OwnCard {
  id: string;
  name: string;
  /** Built-in car whose driving and engine sound it borrows. */
  like: string;
  /** First paint colour, or null when the car keeps its own pictures. */
  paint: string | null;
  size: CarBody;
  credit: Credit | null;
}
export interface OwnParts { stock: Stock; pictures: Blob[]; fit: Fit }

/** Cards and models are stored apart, so that opening the game does not read every model. */
let open: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  open ??= new Promise((ok, no) => {
    const r = indexedDB.open('tarmak-cars', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('cards', { keyPath: 'id' });
      r.result.createObjectStore('parts');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = r.onblocked = () => no(r.error);
  });
  open.catch(() => (open = null));
  return open;
}
async function run<T>(mode: IDBTransactionMode, act: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
  const t = (await db()).transaction(['cards', 'parts'], mode);
  return new Promise((ok, no) => {
    const r = act(t);
    t.oncomplete = () => ok(r?.result as T);
    t.onerror = t.onabort = () => no(t.error);
  });
}

export const readCards = () => run<OwnCard[]>('readonly', (t) => t.objectStore('cards').getAll());
export const readParts = (id: string) => run<OwnParts | undefined>('readonly', (t) => t.objectStore('parts').get(id));
export const keep = (card: OwnCard, parts: OwnParts) => run('readwrite', (t) => {
  t.objectStore('cards').put(card);
  t.objectStore('parts').put(parts, card.id);
});
export const discard = (id: string) => run('readwrite', (t) => {
  t.objectStore('cards').delete(id);
  t.objectStore('parts').delete(id);
});
