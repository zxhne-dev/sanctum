import * as THREE from 'three';
import type { PBRMaterialSet } from '../assets';

export interface VorathBossModel {
  root: THREE.Group;
  update: (dt: number, elapsed: number, enraged: boolean, deathProgress?: number, walk?: number) => void;
  strike: () => void;
  tips: THREE.Object3D[];
  hitReact: () => void;
  setAttackPose: (attack: 'idle' | 'slam' | 'artillery' | 'volley' | 'sweep' | 'spikes') => void;
  phaseShift: () => void;
  dispose: () => void;
}

/**
 * Procedural first-pass boss silhouette for Sanctum.
 * Built from the project's existing PBR material set; no external runtime asset required.
 */
export function createVorathBossModel(materials: PBRMaterialSet): VorathBossModel {
  const root = new THREE.Group();
  root.name = 'Vorath — King of the Rift';

  const flesh = new THREE.MeshStandardMaterial({
    color: 0x210b18,
    roughness: 0.72,
    metalness: 0.12,
    normalMap: materials.detailNormal,
    normalScale: new THREE.Vector2(0.7, 0.7),
    envMapIntensity: 0.9,
  });
  const armor = new THREE.MeshStandardMaterial({
    color: 0x090b13,
    roughness: 0.28,
    metalness: 0.48,
    normalMap: materials.wroughtIronObsidian.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    envMapIntensity: 1.25,
  });
  const coreMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.8, 0.12, 0.62),
  });
  flesh.emissive = new THREE.Color(0x25000d);
  flesh.emissiveIntensity = 0.18;
  armor.emissive = new THREE.Color(0x10000a);
  armor.emissiveIntensity = 0.12;
  const phaseRingMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 0.035, 0.72), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
  const phaseRing = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.12, 8, 64), phaseRingMat);
  phaseRing.rotation.x = -Math.PI / 2;
  phaseRing.position.y = 0.12;
  phaseRing.visible = false;
  root.add(phaseRing);
  const veinMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.2, 0.035, 0.22),
    transparent: true,
    opacity: 0.82,
  });

  const addMesh = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    position: THREE.Vector3,
    scale?: THREE.Vector3,
    rotation?: THREE.Euler
  ) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(position);
    if (scale) mesh.scale.copy(scale);
    if (rotation) mesh.rotation.copy(rotation);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };

  // Tall, hunched torso and narrow skull: a corrupted humanoid silhouette.
  addMesh(new THREE.CapsuleGeometry(0.72, 1.65, 8, 16), flesh, new THREE.Vector3(0, 2.25, 0),
    new THREE.Vector3(1.0, 1.0, 0.72), new THREE.Euler(0.12, 0, -0.08));
  addMesh(new THREE.SphereGeometry(0.47, 16, 12), armor, new THREE.Vector3(0, 3.55, 0.02),
    new THREE.Vector3(0.82, 1.15, 0.72), new THREE.Euler(0.2, 0, 0));
  addMesh(new THREE.ConeGeometry(0.22, 0.8, 7), armor, new THREE.Vector3(-0.25, 4.12, 0.02),
    new THREE.Vector3(1, 1, 0.8), new THREE.Euler(0, 0, -0.25));
  addMesh(new THREE.ConeGeometry(0.22, 0.8, 7), armor, new THREE.Vector3(0.25, 4.12, 0.02),
    new THREE.Vector3(1, 1, 0.8), new THREE.Euler(0, 0, 0.25));

  // Exposed rib cage framing the pulsing heart.
  for (let i = 0; i < 5; i++) {
    const y = 2.0 + i * 0.27;
    const rib = new THREE.TorusGeometry(0.58 - i * 0.045, 0.065, 6, 18, Math.PI * 1.72);
    addMesh(rib, armor, new THREE.Vector3(0, y, 0.42),
      new THREE.Vector3(1.0, 0.72, 0.78), new THREE.Euler(0, 0, Math.PI));
  }
  const heart = addMesh(new THREE.OctahedronGeometry(0.36, 2), coreMat,
    new THREE.Vector3(0, 2.65, 0.58), new THREE.Vector3(0.9, 1.35, 0.8));
  heart.name = 'Vorath exposed core';

  const arms: THREE.Group[] = [];
  const legs: THREE.Group[] = [];
  const limb = (list: THREE.Group[], x: number, y: number, from: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    root.add(pivot);
    root.updateMatrixWorld(true);
    for (const part of root.children.slice(from, -1)) pivot.attach(part);
    list.push(pivot);
  };

  // Asymmetric, overlong arms ending in hooked claws.
  for (const side of [-1, 1]) {
    const from = root.children.length;
    const shoulder = new THREE.Vector3(side * 0.72, 3.05, 0);
    addMesh(new THREE.SphereGeometry(0.42, 12, 10), armor, shoulder,
      new THREE.Vector3(1.2, 0.8, 0.9));
    addMesh(new THREE.CapsuleGeometry(0.2, 1.1, 5, 10), flesh,
      new THREE.Vector3(side * 1.05, 2.25, 0.02),
      new THREE.Vector3(1, 1.3, 0.9), new THREE.Euler(0, 0, side * -0.22));
    addMesh(new THREE.CapsuleGeometry(0.14, 0.95, 5, 9), armor,
      new THREE.Vector3(side * 1.32, 1.25, 0.05),
      new THREE.Vector3(1, 1.35, 0.9), new THREE.Euler(0, 0, side * 0.12));
    for (let claw = 0; claw < 3; claw++) {
      addMesh(new THREE.ConeGeometry(0.085, 0.56, 6), armor,
        new THREE.Vector3(side * (1.32 + (claw - 1) * 0.16), 0.58, 0.18),
        new THREE.Vector3(0.8, 1.0, 0.8), new THREE.Euler(0.12, 0, side * (0.18 + (claw - 1) * 0.15)));
    }
    limb(arms, side * 0.72, 3.05, from);
  }

  // Lower body tapers into root-like legs, keeping the monster readable at isometric scale.
  for (const side of [-1, 1]) {
    const from = root.children.length;
    addMesh(new THREE.CapsuleGeometry(0.24, 1.1, 5, 10), flesh,
      new THREE.Vector3(side * 0.38, 0.75, 0),
      new THREE.Vector3(0.9, 1.2, 0.85), new THREE.Euler(0, 0, side * -0.12));
    addMesh(new THREE.ConeGeometry(0.3, 0.75, 7), armor,
      new THREE.Vector3(side * 0.4, 0.12, 0.18),
      new THREE.Vector3(1, 0.65, 1.3), new THREE.Euler(-0.2, 0, side * 0.12));
    limb(legs, side * 0.38, 1.45, from);
  }

  // Eight thick, independently animated tendrils, with hooked terminal barbs.
  const tentacles: THREE.Group[] = [];
  const tips: THREE.Object3D[] = [];
  const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.15, 1.1), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.position.set(Math.cos(angle) * 0.38, 2.75 + (i % 3) * 0.16, -0.18);
    pivot.rotation.y = angle;
    root.add(pivot);

    const points = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.12, 0.25, -0.52),
      new THREE.Vector3(0.22 + (i % 2) * 0.12, 0.55, -1.05),
      new THREE.Vector3(0.05, 0.95 + (i % 3) * 0.12, -1.55),
      new THREE.Vector3(-0.18, 1.2 + (i % 2) * 0.2, -1.92),
    ];
    const curve = new THREE.CatmullRomCurve3(points);
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 22, i % 3 === 0 ? 0.17 : 0.12, 7, false),
      i % 3 === 0 ? armor : flesh
    );
    tube.castShadow = true;
    pivot.add(tube);

    const barb = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.48, 7), armor);
    barb.position.copy(points[4]);
    barb.rotation.x = -Math.PI / 2.4;
    pivot.add(barb);

    const vein = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), veinMat);
    vein.position.copy(points[2]);
    pivot.add(vein);
    // Żarząca się końcówka i węzły energii wzdłuż macki.
    for (const [t, size] of [[1, 0.2], [0.75, 0.13], [0.3, 0.11]]) {
      const glow = new THREE.Mesh(new THREE.SphereGeometry(size, 10, 8), glowMat);
      glow.position.copy(curve.getPoint(t));
      pivot.add(glow);
      tips.push(glow);
    }
    tentacles.push(pivot);
  }

  // Spinal spines and shoulder spikes.
  for (let i = 0; i < 7; i++) {
    addMesh(new THREE.ConeGeometry(0.16, 0.72 + (i % 3) * 0.12, 6), armor,
      new THREE.Vector3((i - 3) * 0.18, 3.0 - i * 0.18, -0.52),
      new THREE.Vector3(1, 1, 0.7), new THREE.Euler(-0.55, 0, (i - 3) * 0.12));
  }

  // Phase-two silhouette: a jagged crown grows from the back of the skull.
  const phaseCrown = new THREE.Group();
  phaseCrown.position.set(0, 3.92, -0.42);
  phaseCrown.visible = false;
  root.add(phaseCrown);
  for (let i = 0; i < 5; i++) {
    const shard = new THREE.Mesh(new THREE.ConeGeometry(0.16 + (i % 2) * 0.045, 1.15 + (i % 3) * 0.22, 6), armor);
    shard.position.set((i - 2) * 0.27, 0.48 + (i % 2) * 0.08, -0.12 - (i % 2) * 0.08);
    shard.rotation.z = (i - 2) * -0.22;
    shard.rotation.x = -0.3;
    shard.scale.setScalar(0.001);
    phaseCrown.add(shard);
  }
  let phaseTwoVisual = false;
  let hitReactTimer = 0;
  let attackPose: 'idle' | 'slam' | 'artillery' | 'volley' | 'sweep' | 'spikes' = 'idle';
  let phaseShiftTimer = 0;
  const phaseShift = () => { phaseShiftTimer = 1.35; phaseRing.visible = true; phaseTwoVisual = true; phaseCrown.visible = true; };
  let poseTime = 0;
  let strikePose = 'idle' as string;
  let strikeTimer = 0;
  let walkPhase = 0;
  let walkAmount = 0;
  const setAttackPose = (attack: typeof attackPose) => {
    if (attack !== attackPose) poseTime = 0;
    attackPose = attack;
  };
  const strike = () => { strikePose = attackPose; strikeTimer = 0.5; };
  const hitReact = () => { hitReactTimer = 0.22; };

  const dispose = () => {
    root.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    phaseRing.geometry.dispose();
    phaseRingMat.dispose();
    flesh.dispose();
    armor.dispose();
    coreMat.dispose();
    veinMat.dispose();
    glowMat.dispose();
  };

  return {
    root,
    hitReact,
    setAttackPose,
    phaseShift,
    strike,
    tips,
    update: (_dt, elapsed, enraged, deathProgress = 0, walk = 0) => {
      const rate = enraged ? 1.8 : 1.0;
      hitReactTimer = Math.max(0, hitReactTimer - _dt);
      const hitPulse = hitReactTimer > 0 ? Math.sin((1 - hitReactTimer / 0.22) * Math.PI) : 0;
      phaseShiftTimer = Math.max(0, phaseShiftTimer - _dt);
      const phaseProgress = 1 - phaseShiftTimer / 1.35;
      phaseRing.visible = phaseShiftTimer > 0;
      phaseRing.scale.setScalar(1 + phaseProgress * 8);
      phaseRingMat.opacity = phaseShiftTimer > 0 ? Math.sin(phaseProgress * Math.PI) * 0.9 : 0;
      root.position.y = 0.28 + Math.sin(elapsed * 1.6) * 0.06 - deathProgress * 1.25;
      root.rotation.x = deathProgress * 0.34 + hitPulse * 0.07;
      root.rotation.z = deathProgress * 0.12 - hitPulse * 0.045;
      root.scale.setScalar(1.25 * (1 - deathProgress * 0.28));
      const crownGrowth = phaseTwoVisual ? THREE.MathUtils.smoothstep(1.35 - phaseShiftTimer, 0.12, 1.35) : 0;
      phaseCrown.children.forEach((shard, index) => {
        const target = crownGrowth * (0.9 + (index % 3) * 0.12);
        shard.scale.setScalar(THREE.MathUtils.damp(shard.scale.x, target, 5.5, _dt));
        shard.rotation.z = (index - 2) * -0.22 + Math.sin(elapsed * 2.4 + index) * 0.035 * crownGrowth;
      });
      flesh.emissiveIntensity = 0.18 + hitPulse * 1.8 + (phaseShiftTimer > 0 ? 1.4 : 0);
      armor.emissiveIntensity = 0.12 + hitPulse * 1.25 + (phaseTwoVisual ? 0.72 : 0) + (phaseShiftTimer > 0 ? 0.9 : 0);
      heart.scale.setScalar((1 + Math.sin(elapsed * (enraged ? 8 : 4.5)) * (phaseTwoVisual ? 0.2 : 0.12) + hitPulse * 0.3) * (phaseTwoVisual ? 1.12 : 1) * (1 - deathProgress * 0.45));
      heart.rotation.y += _dt * (enraged ? 2.4 : 1.1);
      const charge = attackPose === 'artillery' || attackPose === 'volley' ? 1 : 0;
      const corePulse = 1 + charge * (0.25 + Math.sin(elapsed * 15) * 0.12);
      coreMat.color.setRGB(2.8 * corePulse, 0.12 * corePulse, 0.62 * corePulse);
      // Chód, zamach i uderzenie.
      poseTime += _dt;
      strikeTimer = Math.max(0, strikeTimer - _dt);
      walkAmount = THREE.MathUtils.damp(walkAmount, Math.min(1, walk / 1.6), 8, _dt);
      walkPhase += _dt * Math.max(walk, 0.5) * 2.4;
      const step = Math.sin(walkPhase) * walkAmount;
      const wind = THREE.MathUtils.smoothstep(poseTime / 0.55, 0, 1);
      const k = 1 - strikeTimer / 0.5;
      const hit = strikeTimer > 0 ? Math.sin(Math.min(1, k * 3) * Math.PI / 2) * (1 - k * k) : 0;
      const striking: string = strikeTimer > 0 ? strikePose : 'idle';
      legs.forEach((leg, i) => { leg.rotation.x = step * (i ? -0.6 : 0.6); });
      arms.forEach((arm, i) => {
        const side = i ? 1 : -1;
        let x = -step * side * 0.45 + Math.sin(elapsed * 2 + i) * 0.05;
        let z = 0;
        if (attackPose === 'slam') x = -2.7 * wind;
        else if (attackPose === 'spikes') { x = -1.9 * wind; z = side * 0.7 * wind; }
        else if (attackPose === 'sweep') { x = -0.5 * wind; z = side * 1.45 * wind; }
        else if (attackPose === 'artillery') { x = -2.9 * wind; z = side * 0.35 * wind; }
        else if (attackPose === 'volley' && i) { x = -2.2 * wind; z = 0.6 * wind; }
        if (striking === 'slam' || striking === 'spikes') x = -2.6 + 2.2 * Math.min(1, k * 5);
        if (striking === 'volley' && i) { x = -1.5; z = 1.1 - 2.2 * Math.min(1, k * 2.5); }
        arm.rotation.set(x, 0, z);
      });
      root.position.y += Math.abs(Math.cos(walkPhase)) * 0.16 * walkAmount;
      root.rotation.z += step * 0.07;
      root.rotation.x += walkAmount * 0.1 + (attackPose === 'slam' ? -0.22 * wind : 0)
        + (striking === 'slam' || striking === 'spikes' ? 0.5 * hit : 0) - (striking === 'artillery' ? 0.25 * hit : 0);
      root.rotation.y += striking === 'volley' ? hit * 0.35 : attackPose === 'sweep' ? -wind * 0.5 : striking === 'sweep' ? hit * 1.1 : 0;
      glowMat.opacity = 0.4 + Math.sin(elapsed * 9) * 0.15 + (attackPose !== 'idle' ? 0.35 : 0);
      tentacles.forEach((tentacle, index) => {
        const phase = elapsed * rate * (1.1 + (index % 3) * 0.16) + index * 0.9;
        const flare = hitPulse * (index % 2 === 0 ? 1 : -1);
        const side = index % 2 === 0 ? 1 : -1;
        const lash = strikeTimer > 0 && index % 2 === 0 ? hit * 1.2 : strikeTimer > 0 ? hit * 0.7 : 0;
        const poseX = attackPose === 'slam' ? -0.68 : attackPose === 'spikes' ? 0.82 : attackPose === 'volley' ? -0.34 : 0;
        const poseZ = attackPose === 'sweep' ? side * 0.82 : attackPose === 'artillery' ? side * 0.34 : attackPose === 'slam' ? side * 0.18 : 0;
        tentacle.rotation.x = Math.sin(phase) * 0.22 + poseX + flare * 0.32 + deathProgress * 0.12 + lash;
        tentacle.rotation.z = Math.cos(phase * 0.8) * (enraged ? 0.34 : 0.2) + poseZ + flare * 0.22 + deathProgress * (index % 2 === 0 ? 0.25 : -0.25);
      });
    },
    dispose,
  };
}
