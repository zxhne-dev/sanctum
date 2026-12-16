import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Scala bezpośrednie meshe grupy o tym samym materiale i ustawieniach cieni. */
export function mergeStaticMeshes(group: THREE.Group): THREE.Mesh[] {
  const buckets = new Map<string, THREE.Mesh[]>();
  for (const child of group.children) {
    if (!(child instanceof THREE.Mesh) || child instanceof THREE.InstancedMesh) continue;
    const material = child.material as THREE.Material;
    if (material.transparent) continue;
    const key = `${material.uuid}|${child.castShadow}|${child.receiveShadow}|${!!child.geometry.index}`;
    const list = buckets.get(key);
    if (list) list.push(child);
    else buckets.set(key, [child]);
  }

  const merged: THREE.Mesh[] = [];
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const parts = list.map((m) => {
      m.updateMatrix();
      return m.geometry.clone().applyMatrix4(m.matrix);
    });
    const geometry = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    if (!geometry) continue;
    const mesh = new THREE.Mesh(geometry, list[0].material);
    mesh.castShadow = list[0].castShadow;
    mesh.receiveShadow = list[0].receiveShadow;
    group.remove(...list);
    group.add(mesh);
    merged.push(mesh);
  }
  return merged;
}
