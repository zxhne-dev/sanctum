import * as THREE from 'three';

const DOWN_VEC = new THREE.Vector3(0, -1, 0);

export function shortestAngleDiff(a: number, b: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Analityczny solver Two-Bone IK (Bark -> Łokieć -> Nadgarstek) w przestrzeni klatki piersiowej.
 */
export function solveTwoBoneIK(
  parentFrame: THREE.Object3D,
  shoulderObj: THREE.Object3D,
  elbowObj: THREE.Object3D,
  upperLen: number,
  foreLen: number,
  targetWorld: THREE.Vector3,
  poleWorld: THREE.Vector3
): void {
  const targetLocal = parentFrame.worldToLocal(targetWorld.clone());
  const poleLocal = parentFrame.worldToLocal(poleWorld.clone());

  const shoulderPos = shoulderObj.position;
  const toTarget = targetLocal.sub(shoulderPos);
  const rawDist = toTarget.length();
  const minDist = Math.abs(upperLen - foreLen) + 0.008;
  const maxDist = upperLen + foreLen - 0.008;
  const dist = THREE.MathUtils.clamp(rawDist, minDist, maxDist);

  const dir = rawDist > 1e-5 ? toTarget.divideScalar(rawDist) : new THREE.Vector3(0, -1, 0);

  const cosAlpha = THREE.MathUtils.clamp(
    (upperLen * upperLen + dist * dist - foreLen * foreLen) / (2 * upperLen * dist),
    -1,
    1
  );
  const alpha = Math.acos(cosAlpha);

  const poleDir = poleLocal.sub(shoulderPos);
  poleDir.addScaledVector(dir, -poleDir.dot(dir));
  if (poleDir.lengthSq() < 1e-6) {
    poleDir.set(0.6, -0.8, 0);
    poleDir.addScaledVector(dir, -poleDir.dot(dir));
  }
  poleDir.normalize();

  const upperDir = dir
    .clone()
    .multiplyScalar(Math.cos(alpha))
    .addScaledVector(poleDir, Math.sin(alpha))
    .normalize();

  shoulderObj.quaternion.setFromUnitVectors(DOWN_VEC, upperDir);

  const elbowPos = shoulderPos.clone().addScaledVector(upperDir, upperLen);
  const exactTarget = shoulderPos.clone().addScaledVector(dir, dist);
  const foreDirParent = exactTarget.sub(elbowPos).normalize();

  const invShoulderQuat = shoulderObj.quaternion.clone().invert();
  const foreDirLocal = foreDirParent.applyQuaternion(invShoulderQuat).normalize();
  elbowObj.quaternion.setFromUnitVectors(DOWN_VEC, foreDirLocal);
}