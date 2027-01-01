import * as THREE from 'three';
import type { Job } from './frameWork';

/** Bytes in one go. */
const PIECE = 32 * 1024;
const TYPES = new Map<unknown, number>([[Float32Array, 0x1406], [Uint32Array, 0x1405], [Uint16Array, 0x1403], [Int16Array, 0x1402], [Uint8Array, 0x1401], [Int8Array, 0x1400]]);

/**
 * Send shapes to the graphics card in pieces, before they are drawn for the first time. Left to itself, the renderer sends a whole shape
 * the moment it comes into view, and a square of the city is megabytes. The shapes keep no copy in main memory.
 */
export function* sendShapes(renderer: THREE.WebGLRenderer, shapes: THREE.BufferGeometry[]): Job {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const sent = new Map<THREE.BufferAttribute, THREE.GLBufferAttribute>();
  function* send(a: THREE.BufferAttribute): Generator<number, THREE.GLBufferAttribute> {
    const done = sent.get(a);
    if (done) return done;
    const data = a.array as Float32Array, target = gl.ARRAY_BUFFER, buffer = gl.createBuffer()!;
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, bytes.byteLength, gl.STATIC_DRAW);
    for (let from = 0; from < bytes.byteLength; from += PIECE) {
      // Others bind their own buffers between two frames.
      gl.bindBuffer(target, buffer);
      const size = Math.min(PIECE, bytes.byteLength - from);
      gl.bufferSubData(target, from, bytes, from, size);
      yield size;
    }
    const out = new THREE.GLBufferAttribute(buffer, TYPES.get(data.constructor)!, a.itemSize, data.BYTES_PER_ELEMENT as 1 | 2 | 4, a.count, a.normalized);
    sent.set(a, out);
    return out;
  }
  function* sendIndex(a: THREE.BufferAttribute): Generator<number, THREE.GLBufferAttribute> {
    const data = a.array as Uint32Array, target = gl.ELEMENT_ARRAY_BUFFER, buffer = gl.createBuffer()!;
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    // This binding belongs to whatever vertex array is bound, which must not lose its own.
    const apart = (f: () => void) => {
      const was = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
      gl.bindVertexArray(null);
      gl.bindBuffer(target, buffer);
      f();
      gl.bindVertexArray(was);
    };
    apart(() => gl.bufferData(target, bytes.byteLength, gl.STATIC_DRAW));
    for (let from = 0; from < bytes.byteLength; from += PIECE) {
      const size = Math.min(PIECE, bytes.byteLength - from);
      apart(() => gl.bufferSubData(target, from, bytes, from, size));
      yield size;
    }
    return new THREE.GLBufferAttribute(buffer, TYPES.get(data.constructor)!, 1, data.BYTES_PER_ELEMENT as 1 | 2 | 4, a.count);
  }
  for (const g of shapes) {
    if (!g.boundingSphere) g.computeBoundingSphere();
    for (const [name, a] of Object.entries(g.attributes)) g.setAttribute(name, (yield* send(a as THREE.BufferAttribute)) as object as THREE.BufferAttribute);
    if (g.index) g.setIndex((yield* sendIndex(g.index)) as object as THREE.BufferAttribute);
  }
}

/** Take shapes off the graphics card again, also those that were sent but never drawn, which the renderer does not know. */
export function dropShapes(renderer: THREE.WebGLRenderer, shapes: THREE.BufferGeometry[]) {
  const gl = renderer.getContext();
  for (const g of shapes) {
    g.dispose();
    for (const a of [...Object.values(g.attributes), g.index]) if (a && (a as object as THREE.GLBufferAttribute).isGLBufferAttribute) gl.deleteBuffer((a as object as THREE.GLBufferAttribute).buffer);
  }
}
