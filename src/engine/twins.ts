import * as THREE from 'three';

/** Shaders differ between a single thing, copies of a shape, and copies with a colour each. */
const kindOf = (m: THREE.Mesh) => (m instanceof THREE.InstancedMesh ? (m.instanceColor ? 2 : 1) : 0);

let next = 0;
/**
 * A second material that is the first in everything, also in what is changed later. To the renderer it is a material of
 * its own, with a shader of its own.
 */
function twin<M extends THREE.Material>(of: M): M {
  // Only what the renderer tells materials apart by, and who listens, must not be shared.
  const t = Object.create(of, {
    id: { value: 1e6 + next++ }, uuid: { value: THREE.MathUtils.generateUUID() }, _listeners: { value: undefined, writable: true },
  }) as M;
  of.addEventListener('dispose', () => t.dispose());
  return t;
}

/**
 * Three.js remembers one shader per material. Where single things and copies share a material, it works out the right
 * shader again at every change between them, in every picture. So each kind of copy gets a twin of the material.
 */
export function splitMaterials(roots: THREE.Object3D[]) {
  const twins = new Map<THREE.Material, (THREE.Material | undefined)[]>();
  const own = <M extends THREE.Material>(m: M, kind: number): M => {
    if (!kind) return m;
    let list = twins.get(m);
    if (!list) twins.set(m, (list = []));
    return (list[kind] ??= twin(m)) as M;
  };
  // The renderer has one material for all plain shadows, which single things go on using.
  const shadow = new THREE.MeshDepthMaterial();
  for (const root of roots) root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material) || o.material.isShaderMaterial) return;
    const kind = kindOf(o), { material } = o;
    o.material = own(material, kind);
    if (o.customDepthMaterial) o.customDepthMaterial = own(o.customDepthMaterial, kind);
    else if (kind && !(material.alphaTest > 0)) o.customDepthMaterial = own(shadow, kind);
  });
}

/** Copies of which there are none right now. The renderer would still prepare to draw them, in every picture. */
export class Empties {
  private all: THREE.InstancedMesh[] = [];
  private hidden = new Set<THREE.InstancedMesh>();
  constructor(root: THREE.Object3D) {
    root.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) this.all.push(o);
    });
  }
  hide() {
    const { all, hidden } = this;
    for (const m of all)
      if (!m.count) {
        if (!m.visible) continue;
        m.visible = false;
        hidden.add(m);
      } else if (hidden.delete(m)) m.visible = true;
  }
}
