import * as THREE from 'three';

const NOTHING = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * Draw everything in `roots` once, whether or not there is anything to see of it yet. The graphics driver builds
 * a shader, and takes in a shape, when it is first drawn; on a phone that can take longer than a frame,
 * and so it must not wait until the first crash. `draw` has to put the picture where nobody sees it.
 */
export function warmUp(roots: THREE.Object3D[], draw: () => void) {
  const undo: (() => void)[] = [];
  for (const root of roots) root.traverse((o) => {
    const { visible, frustumCulled } = o;
    undo.push(() => {
      o.visible = visible;
      o.frustumCulled = frustumCulled;
    });
    o.visible = true;
    o.frustumCulled = false;
    if (!(o instanceof THREE.InstancedMesh) || o.count) return;
    // One copy without any size.
    const first = new THREE.Matrix4();
    o.getMatrixAt(0, first);
    o.setMatrixAt(0, NOTHING);
    o.instanceMatrix.needsUpdate = true;
    o.count = 1;
    undo.push(() => {
      o.setMatrixAt(0, first);
      o.instanceMatrix.needsUpdate = true;
      o.count = 0;
    });
  });
  draw();
  for (const f of undo) f();
}
