import * as THREE from 'three';
import type { PBRMaterialSet } from '../../assets';
import {
  createCharacterPhysicalMaterial,
  type EmissiveEntry,
  type PhysicalMaterialOptions,
} from './CharacterPhysicalMaterial';
import {
  ARCHETYPE_PALETTES,
  type CharacterArchetype,
  type CoatShaderUniforms,
  type DissolveShaderUniforms,
} from './characterTypes';

export interface CharacterSkeletonJoints {
  pelvis: THREE.Group;
  spine: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  leftHand: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  rightHand: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  leftFoot: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  rightFoot: THREE.Group;
  hipPouchPoint: THREE.Object3D;
}

export interface CharacterLimbLengths {
  upperArmLen: number;
  forearmLen: number;
  thighLen: number;
  shinLen: number;
}

function addMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  pos: [number, number, number],
  rot?: [number, number, number],
  scale?: [number, number, number]
): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(pos[0], pos[1], pos[2]);
  if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
  if (scale) mesh.scale.set(scale[0], scale[1], scale[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

export function buildCharacterMeshes(params: {
  archetype: CharacterArchetype;
  joints: CharacterSkeletonJoints;
  limbs: CharacterLimbLengths;
  materials: PBRMaterialSet;
  accentGlow: THREE.Color;
  coatUniforms: CoatShaderUniforms;
  dissolveUniforms: DissolveShaderUniforms;
  instanceMaterials: THREE.MeshPhysicalMaterial[];
  baseEmissives: EmissiveEntry[];
}): { reloadCell: THREE.Mesh | null } {
  const {
    archetype,
    joints,
    limbs,
    materials,
    accentGlow,
    coatUniforms,
    dissolveUniforms,
    instanceMaterials,
    baseEmissives,
  } = params;

  const palette = ARCHETYPE_PALETTES[archetype];
  const isPlayer = archetype === 'player';

  const makeMat = (base: THREE.MeshStandardMaterial, opts: PhysicalMaterialOptions) =>
    createCharacterPhysicalMaterial(
      base,
      opts,
      coatUniforms,
      dissolveUniforms,
      instanceMaterials,
      baseEmissives
    );

  const primaryClothMat = makeMat(materials.darkCloth, {
    colorHex: palette.primaryClothTint,
    metalness: 0.02,
    roughness: 0.82,
    sheen: 0.65,
    sheenColorHex: palette.primaryClothSheen,
    envMapIntensity: 1.25,
  });

  const secondaryClothMat = makeMat(materials.darkCloth, {
    colorHex: palette.secondaryClothTint,
    metalness: 0.02,
    roughness: 0.78,
    sheen: 0.55,
    sheenColorHex: palette.secondaryClothSheen,
    envMapIntensity: 1.25,
  });

  const coatMat = makeMat(materials.darkCloth, {
    colorHex: palette.coatTint,
    metalness: 0.03,
    roughness: 0.8,
    sheen: 0.72,
    sheenColorHex: palette.coatSheen,
    envMapIntensity: 1.3,
    isCoat: true,
  });

  const trimCoatMat = makeMat(materials.darkCloth, {
    colorHex: palette.secondaryClothTint,
    metalness: 0.02,
    roughness: 0.76,
    sheen: 0.58,
    sheenColorHex: palette.secondaryClothSheen,
    envMapIntensity: 1.3,
    isCoat: true,
  });

  const armorMat = makeMat(
    isPlayer ? materials.wroughtIronObsidian : materials.obsidian,
    {
      colorHex: palette.armorTint,
      metalness: palette.armorMetalness,
      roughness: palette.armorRoughness,
      clearcoat: palette.armorClearcoat,
      clearcoatRoughness: 0.22,
      envMapIntensity: 1.65,
    }
  );

  const goldMat = makeMat(materials.patinatedGildedBronze, {
    colorHex: palette.trimMetalTint,
    metalness: 0.9,
    roughness: 0.26,
    clearcoat: 0.3,
    clearcoatRoughness: 0.24,
    envMapIntensity: 1.65,
  });

  const darkAccentMat = makeMat(materials.wroughtIronObsidian, {
    colorHex: isPlayer ? 0x161924 : 0x2c241e,
    metalness: isPlayer ? 0.65 : 0.22,
    roughness: isPlayer ? 0.38 : 0.62,
    clearcoat: 0.18,
    envMapIntensity: 1.35,
  });

  const visorMat = new THREE.MeshBasicMaterial({
    color: accentGlow.clone().multiplyScalar(2.6),
  });

  // 1. Miednica i pas ze złotą klamrą
  addMesh(
    joints.pelvis,
    new THREE.CylinderGeometry(0.155, 0.175, 0.18, 12),
    primaryClothMat,
    [0, 0.02, 0]
  );
  addMesh(
    joints.pelvis,
    new THREE.CylinderGeometry(0.17, 0.174, 0.052, 14),
    darkAccentMat,
    [0, 0.06, 0]
  );
  addMesh(
    joints.pelvis,
    new THREE.BoxGeometry(0.09, 0.068, 0.032),
    goldMat,
    [0, 0.06, 0.17]
  );

  if (archetype === 'player') {
    addMesh(
      joints.hipPouchPoint,
      new THREE.BoxGeometry(0.065, 0.12, 0.14),
      darkAccentMat,
      [0.01, -0.02, 0]
    );
    for (const zOff of [-0.035, 0.035]) {
      addMesh(
        joints.hipPouchPoint,
        new THREE.CylinderGeometry(0.014, 0.014, 0.09, 8),
        visorMat,
        [0.02, 0.01, zOff]
      );
    }
  } else if (archetype === 'artillery') {
    for (const side of [-1, 1]) {
      addMesh(
        joints.pelvis,
        new THREE.BoxGeometry(0.075, 0.13, 0.16),
        darkAccentMat,
        [side * 0.21, 0.02, 0.04]
      );
      addMesh(
        joints.pelvis,
        new THREE.CylinderGeometry(0.022, 0.022, 0.1, 8),
        goldMat,
        [side * 0.22, 0.05, 0.04]
      );
    }
  }

  // 2. Płaszcz / szata / fartuch bojowy (Vertex Shader cloth wave)
  buildCoatGeometry(archetype, joints.pelvis, coatMat, trimCoatMat, goldMat, armorMat);

  // 3. Tułów (Spine + Chest) zróżnicowany dla archetypów
  addMesh(
    joints.spine,
    new THREE.CylinderGeometry(0.165, 0.148, 0.24, 12),
    primaryClothMat,
    [0, 0.1, 0]
  );

  const chestWidth =
    archetype === 'artillery' ? 0.44 : archetype === 'melee' ? 0.39 : 0.35;
  const chestDepth =
    archetype === 'artillery' ? 0.31 : archetype === 'melee' ? 0.26 : 0.23;

  addMesh(
    joints.chest,
    new THREE.BoxGeometry(chestWidth, 0.34, chestDepth),
    primaryClothMat,
    [0, 0.16, 0]
  );

  addMesh(
    joints.chest,
    new THREE.CylinderGeometry(0.138, 0.168, 0.078, 12),
    goldMat,
    [0, 0.33, 0]
  );

  if (archetype === 'player') {
    for (const yRib of [0.1, 0.18, 0.26]) {
      addMesh(
        joints.chest,
        new THREE.BoxGeometry(0.24, 0.018, 0.245),
        goldMat,
        [0, yRib, 0.005]
      );
    }
    addMesh(
      joints.chest,
      new THREE.BoxGeometry(0.045, 0.38, 0.25),
      darkAccentMat,
      [0, 0.16, 0],
      [0, 0, 0.52]
    );
  } else if (archetype === 'melee') {
    addMesh(
      joints.chest,
      new THREE.BoxGeometry(0.24, 0.32, 0.268),
      secondaryClothMat,
      [0, 0.16, 0.006]
    );
    addMesh(
      joints.chest,
      new THREE.BoxGeometry(0.35, 0.22, 0.275),
      armorMat,
      [0, 0.18, 0.008]
    );
    for (const tilt of [-0.48, 0.48]) {
      addMesh(
        joints.chest,
        new THREE.BoxGeometry(0.044, 0.37, 0.286),
        secondaryClothMat,
        [0, 0.17, 0.008],
        [0, 0, tilt]
      );
    }
    addMesh(
      joints.chest,
      new THREE.OctahedronGeometry(0.048, 0),
      visorMat,
      [0, 0.18, 0.155]
    );
  } else if (archetype === 'laser') {
    for (const side of [-1, 1]) {
      addMesh(
        joints.chest,
        new THREE.BoxGeometry(0.085, 0.31, 0.03),
        secondaryClothMat,
        [side * 0.095, 0.17, 0.116],
        [0, 0, -side * 0.16]
      );
    }
    addMesh(
      joints.chest,
      new THREE.CylinderGeometry(0.145, 0.155, 0.11, 12, 1, true, Math.PI * 0.22, Math.PI * 1.56),
      armorMat,
      [0, 0.35, -0.005]
    );
    addMesh(
      joints.chest,
      new THREE.TorusGeometry(0.072, 0.013, 8, 16),
      goldMat,
      [0, 0.19, 0.125]
    );
    addMesh(
      joints.chest,
      new THREE.CylinderGeometry(0.068, 0.075, 0.3, 12),
      armorMat,
      [0, 0.17, -0.155]
    );
    for (const yCoil of [0.1, 0.17, 0.24]) {
      addMesh(
        joints.chest,
        new THREE.TorusGeometry(0.074, 0.011, 8, 16),
        visorMat,
        [0, yCoil, -0.155],
        [Math.PI / 2, 0, 0]
      );
    }
  } else {
    addMesh(
      joints.chest,
      new THREE.BoxGeometry(0.46, 0.27, 0.335),
      armorMat,
      [0, 0.16, 0.005]
    );
    addMesh(
      joints.chest,
      new THREE.BoxGeometry(0.055, 0.4, 0.348),
      darkAccentMat,
      [0, 0.16, 0.008],
      [0, 0, 0.56]
    );
    for (const offset of [-0.08, 0, 0.08]) {
      addMesh(
        joints.chest,
        new THREE.CylinderGeometry(0.022, 0.022, 0.095, 8),
        goldMat,
        [-offset * 0.56, 0.16 + offset, 0.18],
        [0, 0, 0.56]
      );
      addMesh(
        joints.chest,
        new THREE.SphereGeometry(0.021, 8, 8),
        visorMat,
        [-offset * 0.56 - 0.026, 0.16 + offset + 0.042, 0.18]
      );
    }
    for (const side of [-1, 1]) {
      addMesh(
        joints.chest,
        new THREE.CylinderGeometry(0.082, 0.082, 0.36, 12),
        armorMat,
        [side * 0.125, 0.2, -0.205]
      );
      addMesh(
        joints.chest,
        new THREE.CylinderGeometry(0.088, 0.088, 0.032, 12),
        goldMat,
        [side * 0.125, 0.32, -0.205]
      );
      addMesh(
        joints.chest,
        new THREE.BoxGeometry(0.034, 0.24, 0.032),
        visorMat,
        [side * 0.125, 0.2, -0.285]
      );
    }
  }

  // 4. Naramienniki i elementy barkowe
  buildPauldrons(
    archetype,
    joints.leftShoulder,
    joints.rightShoulder,
    armorMat,
    goldMat,
    coatMat,
    trimCoatMat
  );

  // 5. Głowa i ornamentowana maska / hełm / kapelusz
  addMesh(
    joints.neck,
    new THREE.CylinderGeometry(0.065, 0.078, 0.1, 10),
    darkAccentMat,
    [0, 0.04, 0]
  );
  buildHeadAndMask(
    archetype,
    joints.head,
    armorMat,
    goldMat,
    darkAccentMat,
    coatMat,
    trimCoatMat,
    visorMat
  );

  let reloadCell: THREE.Mesh | null = null;
  if (archetype === 'laser' || archetype === 'artillery') {
    const big = archetype === 'artillery';
    reloadCell = addMesh(
      joints.leftHand,
      new THREE.CylinderGeometry(big ? 0.045 : 0.024, big ? 0.045 : 0.024, big ? 0.15 : 0.1, 10),
      visorMat,
      [0, -0.05, 0.04],
      [Math.PI / 2, 0, 0]
    );
    reloadCell.visible = false;
  }

  // 6. Kończyny górne
  buildArmMeshes(
    archetype,
    limbs,
    joints.leftShoulder,
    joints.leftElbow,
    joints.leftHand,
    primaryClothMat,
    secondaryClothMat,
    armorMat,
    goldMat,
    1
  );
  buildArmMeshes(
    archetype,
    limbs,
    joints.rightShoulder,
    joints.rightElbow,
    joints.rightHand,
    primaryClothMat,
    secondaryClothMat,
    armorMat,
    goldMat,
    -1
  );

  // 7. Kończyny dolne
  buildLegMeshes(
    archetype,
    limbs,
    joints.leftHip,
    joints.leftKnee,
    joints.leftFoot,
    secondaryClothMat,
    armorMat,
    goldMat
  );
  buildLegMeshes(
    archetype,
    limbs,
    joints.rightHip,
    joints.rightKnee,
    joints.rightFoot,
    secondaryClothMat,
    armorMat,
    goldMat
  );

  return { reloadCell };
}

function buildCoatGeometry(
  archetype: CharacterArchetype,
  pelvis: THREE.Group,
  coatMat: THREE.MeshPhysicalMaterial,
  trimCoatMat: THREE.MeshPhysicalMaterial,
  goldMat: THREE.MeshPhysicalMaterial,
  armorMat: THREE.MeshPhysicalMaterial
): void {
  if (archetype === 'artillery') {
    const apronLen = 0.64;
    const frontApron = new THREE.CylinderGeometry(
      0.185,
      0.27,
      apronLen,
      12,
      8,
      true,
      -Math.PI * 0.24,
      Math.PI * 0.48
    );
    frontApron.translate(0, -apronLen * 0.5 + 0.03, 0.015);
    addMesh(pelvis, frontApron, coatMat, [0, 0, 0]);

    const apronHem = new THREE.CylinderGeometry(
      0.258,
      0.274,
      0.09,
      12,
      2,
      true,
      -Math.PI * 0.24,
      Math.PI * 0.48
    );
    apronHem.translate(0, -apronLen + 0.075, 0.015);
    addMesh(pelvis, apronHem, armorMat, [0, 0, 0]);

    const backSkirt = new THREE.CylinderGeometry(
      0.185,
      0.31,
      0.62,
      14,
      8,
      true,
      Math.PI * 0.52,
      Math.PI * 0.96
    );
    backSkirt.translate(0, -0.28, 0);
    addMesh(pelvis, backSkirt, coatMat, [0, 0, 0]);
  } else if (archetype === 'melee') {
    const tailLen = 0.68;
    const tails: [number, number][] = [
      [Math.PI * 0.64, Math.PI * 0.32],
      [Math.PI * 1.04, Math.PI * 0.32],
    ];
    for (const [start, len] of tails) {
      const tailGeo = new THREE.CylinderGeometry(0.175, 0.32, tailLen, 10, 8, true, start, len);
      tailGeo.translate(0, -tailLen * 0.5 + 0.04, 0);
      addMesh(pelvis, tailGeo, coatMat, [0, 0, 0]);

      const trimGeo = new THREE.CylinderGeometry(0.3, 0.324, 0.07, 10, 2, true, start, len);
      trimGeo.translate(0, -tailLen + 0.075, 0);
      addMesh(pelvis, trimGeo, trimCoatMat, [0, 0, 0]);
    }

    for (const side of [-1, 1]) {
      addMesh(
        pelvis,
        new THREE.BoxGeometry(0.032, 0.24, 0.19),
        armorMat,
        [side * 0.185, -0.1, 0.02],
        [0, 0, side * 0.18]
      );
    }
  } else {
    const coatLength = archetype === 'laser' ? 0.8 : 0.72;
    const panels: [number, number][] = [
      [Math.PI * 0.58, Math.PI * 0.84],
      [Math.PI * 0.16, Math.PI * 0.42],
      [-Math.PI * 0.58, Math.PI * 0.42],
    ];

    for (const [thetaStart, thetaLength] of panels) {
      const geo = new THREE.CylinderGeometry(
        0.175,
        0.32,
        coatLength,
        14,
        10,
        true,
        thetaStart,
        thetaLength
      );
      geo.translate(0, -coatLength * 0.5 + 0.04, 0);
      addMesh(pelvis, geo, coatMat, [0, 0, 0]);

      if (archetype === 'laser') {
        const trimGeo = new THREE.CylinderGeometry(
          0.305,
          0.323,
          0.065,
          14,
          2,
          true,
          thetaStart,
          thetaLength
        );
        trimGeo.translate(0, -coatLength + 0.072, 0);
        addMesh(pelvis, trimGeo, trimCoatMat, [0, 0, 0]);
      }
    }
  }

  addMesh(
    pelvis,
    new THREE.TorusGeometry(0.178, 0.013, 8, 20),
    goldMat,
    [0, 0.03, 0],
    [Math.PI / 2, 0, 0]
  );
}

function buildPauldrons(
  archetype: CharacterArchetype,
  leftShoulder: THREE.Group,
  rightShoulder: THREE.Group,
  armorMat: THREE.MeshPhysicalMaterial,
  goldMat: THREE.MeshPhysicalMaterial,
  coatMat: THREE.MeshPhysicalMaterial,
  trimCoatMat: THREE.MeshPhysicalMaterial
): void {
  for (const side of [-1, 1]) {
    const shoulderObj = side === 1 ? leftShoulder : rightShoulder;
    if (archetype === 'player') {
      addMesh(
        shoulderObj,
        new THREE.SphereGeometry(0.095, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.6),
        armorMat,
        [side * 0.02, 0.02, 0],
        [0, 0, -side * 0.25]
      );
      addMesh(
        shoulderObj,
        new THREE.TorusGeometry(0.088, 0.011, 8, 16),
        goldMat,
        [side * 0.025, -0.01, 0],
        [Math.PI / 2, -side * 0.25, 0]
      );
    } else if (archetype === 'melee') {
      const pScale = side === 1 ? 1.34 : 1.02;
      addMesh(
        shoulderObj,
        new THREE.SphereGeometry(0.105 * pScale, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
        side === 1 ? armorMat : coatMat,
        [side * 0.03, 0.02, 0]
      );
      addMesh(
        shoulderObj,
        new THREE.TorusGeometry(0.102 * pScale, 0.012, 8, 16),
        goldMat,
        [side * 0.03, -0.005, 0],
        [Math.PI / 2, 0, 0]
      );
      if (side === 1) {
        addMesh(
          shoulderObj,
          new THREE.ConeGeometry(0.026, 0.16, 6),
          goldMat,
          [0.09, 0.1, 0.03],
          [0.15, 0, -0.45]
        );
        addMesh(
          shoulderObj,
          new THREE.ConeGeometry(0.022, 0.13, 6),
          goldMat,
          [0.08, 0.085, -0.04],
          [-0.15, 0, -0.55]
        );
      }
    } else if (archetype === 'laser') {
      if (side === 1) {
        addMesh(
          shoulderObj,
          new THREE.ConeGeometry(0.19, 0.34, 12, 1, true, 0, Math.PI * 1.35),
          coatMat,
          [0.04, -0.1, -0.02],
          [0.12, 0.4, -0.22]
        );
        addMesh(
          shoulderObj,
          new THREE.TorusGeometry(0.105, 0.014, 8, 16),
          trimCoatMat,
          [0.025, 0.02, 0],
          [Math.PI / 2, -0.25, 0]
        );
      } else {
        addMesh(
          shoulderObj,
          new THREE.ConeGeometry(0.095, 0.16, 8),
          goldMat,
          [-0.03, 0.03, 0],
          [0, 0, 0.45]
        );
      }
    } else {
      addMesh(
        shoulderObj,
        new THREE.SphereGeometry(0.148, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65),
        armorMat,
        [side * 0.04, 0.03, 0]
      );
      addMesh(
        shoulderObj,
        new THREE.TorusGeometry(0.138, 0.017, 8, 16),
        goldMat,
        [side * 0.04, -0.01, 0],
        [Math.PI / 2, 0, 0]
      );
    }
  }
}

function buildHeadAndMask(
  archetype: CharacterArchetype,
  head: THREE.Group,
  armorMat: THREE.MeshPhysicalMaterial,
  goldMat: THREE.MeshPhysicalMaterial,
  darkAccentMat: THREE.MeshPhysicalMaterial,
  coatMat: THREE.MeshPhysicalMaterial,
  trimCoatMat: THREE.MeshPhysicalMaterial,
  visorMat: THREE.MeshBasicMaterial
): void {
  addMesh(
    head,
    new THREE.SphereGeometry(0.115, 14, 12),
    archetype === 'player' ? darkAccentMat : armorMat,
    [0, 0.08, 0]
  );

  if (archetype === 'player') {
    addMesh(
      head,
      new THREE.CylinderGeometry(0.165, 0.185, 0.022, 16),
      darkAccentMat,
      [0, 0.165, 0],
      [0.08, 0, 0]
    );
    addMesh(
      head,
      new THREE.TorusGeometry(0.175, 0.01, 8, 20),
      goldMat,
      [0, 0.165, 0],
      [Math.PI / 2 + 0.08, 0, 0]
    );
    addMesh(
      head,
      new THREE.CylinderGeometry(0.105, 0.082, 0.15, 10, 1, false, -Math.PI * 0.42, Math.PI * 0.84),
      goldMat,
      [0, 0.065, 0.022]
    );
    addMesh(
      head,
      new THREE.BoxGeometry(0.145, 0.022, 0.035),
      visorMat,
      [0, 0.095, 0.105]
    );
  } else if (archetype === 'melee') {
    addMesh(
      head,
      new THREE.CylinderGeometry(0.126, 0.116, 0.21, 10),
      armorMat,
      [0, 0.09, 0]
    );
    addMesh(
      head,
      new THREE.BoxGeometry(0.032, 0.11, 0.22),
      coatMat,
      [0, 0.22, -0.02],
      [-0.18, 0, 0]
    );
    for (const side of [-1, 1]) {
      addMesh(
        head,
        new THREE.ConeGeometry(0.028, 0.19, 6),
        goldMat,
        [side * 0.115, 0.21, 0.02],
        [0.25, 0, -side * 0.36]
      );
      addMesh(
        head,
        new THREE.BoxGeometry(0.044, 0.024, 0.032),
        visorMat,
        [side * 0.042, 0.095, 0.112]
      );
    }
  } else if (archetype === 'laser') {
    addMesh(
      head,
      new THREE.CylinderGeometry(0.24, 0.25, 0.018, 18),
      coatMat,
      [0, 0.155, 0],
      [0.06, 0, -0.08]
    );
    addMesh(
      head,
      new THREE.TorusGeometry(0.245, 0.009, 8, 22),
      goldMat,
      [0, 0.155, 0],
      [Math.PI / 2 + 0.06, -0.08, 0]
    );
    addMesh(
      head,
      new THREE.CylinderGeometry(0.095, 0.125, 0.18, 12),
      coatMat,
      [0, 0.24, -0.005],
      [0.06, 0, -0.08]
    );
    addMesh(
      head,
      new THREE.CylinderGeometry(0.122, 0.126, 0.026, 12),
      visorMat,
      [0, 0.172, 0],
      [0.06, 0, -0.08]
    );
    addMesh(
      head,
      new THREE.ConeGeometry(0.024, 0.24, 6),
      trimCoatMat,
      [0.13, 0.26, -0.06],
      [-0.35, 0.2, -0.45]
    );
    addMesh(
      head,
      new THREE.BoxGeometry(0.135, 0.022, 0.035),
      visorMat,
      [0, 0.092, 0.11]
    );
    addMesh(
      head,
      new THREE.CylinderGeometry(0.026, 0.026, 0.042, 10),
      goldMat,
      [-0.062, 0.092, 0.112],
      [Math.PI / 2, 0, 0]
    );
  } else {
    addMesh(
      head,
      new THREE.SphereGeometry(0.148, 14, 12),
      armorMat,
      [0, 0.085, 0]
    );
    addMesh(
      head,
      new THREE.CylinderGeometry(0.16, 0.22, 0.045, 14),
      goldMat,
      [0, 0.035, 0]
    );
    addMesh(
      head,
      new THREE.BoxGeometry(0.165, 0.034, 0.042),
      visorMat,
      [0, 0.088, 0.13]
    );
    for (const side of [-1, 1]) {
      addMesh(
        head,
        new THREE.CylinderGeometry(0.02, 0.024, 0.16, 8),
        goldMat,
        [side * 0.085, 0.17, -0.09],
        [-0.25, 0, -side * 0.18]
      );
    }
  }
}

function buildArmMeshes(
  archetype: CharacterArchetype,
  limbs: CharacterLimbLengths,
  shoulder: THREE.Object3D,
  elbow: THREE.Object3D,
  hand: THREE.Object3D,
  primaryClothMat: THREE.MeshPhysicalMaterial,
  secondaryClothMat: THREE.MeshPhysicalMaterial,
  armorMat: THREE.MeshPhysicalMaterial,
  goldMat: THREE.MeshPhysicalMaterial,
  sideSign: number
): void {
  const r = archetype === 'artillery' ? 0.056 : 0.044;
  addMesh(
    shoulder,
    new THREE.CylinderGeometry(r, r * 0.88, limbs.upperArmLen, 10),
    primaryClothMat,
    [0, -limbs.upperArmLen * 0.5, 0]
  );
  addMesh(
    elbow,
    new THREE.SphereGeometry(r * 0.98, 10, 8),
    goldMat,
    [sideSign * 0.01, 0, -0.01]
  );
  addMesh(
    elbow,
    new THREE.CylinderGeometry(r * 0.9, r * 0.74, limbs.forearmLen, 10),
    armorMat,
    [0, -limbs.forearmLen * 0.5, 0]
  );

  if (archetype === 'melee') {
    addMesh(
      elbow,
      new THREE.BoxGeometry(0.014, 0.16, 0.065),
      goldMat,
      [sideSign * (r * 0.95), -limbs.forearmLen * 0.52, -0.02]
    );
  } else if (archetype === 'laser') {
    addMesh(
      elbow,
      new THREE.CylinderGeometry(r * 1.08, r * 0.96, 0.065, 10),
      secondaryClothMat,
      [0, -limbs.forearmLen * 0.82, 0]
    );
  }

  addMesh(
    hand,
    new THREE.BoxGeometry(0.068, 0.082, 0.078),
    armorMat,
    [0, -0.02, 0.01]
  );
  addMesh(
    hand,
    new THREE.BoxGeometry(0.072, 0.022, 0.082),
    goldMat,
    [0, 0.022, 0.01]
  );
}

function buildLegMeshes(
  archetype: CharacterArchetype,
  limbs: CharacterLimbLengths,
  hip: THREE.Object3D,
  knee: THREE.Object3D,
  foot: THREE.Object3D,
  secondaryClothMat: THREE.MeshPhysicalMaterial,
  armorMat: THREE.MeshPhysicalMaterial,
  goldMat: THREE.MeshPhysicalMaterial
): void {
  const r = archetype === 'artillery' ? 0.076 : 0.062;
  addMesh(
    hip,
    new THREE.CylinderGeometry(r, r * 0.84, limbs.thighLen, 10),
    secondaryClothMat,
    [0, -limbs.thighLen * 0.5, 0]
  );
  addMesh(
    knee,
    new THREE.SphereGeometry(r * 0.95, 10, 8),
    goldMat,
    [0, 0, 0.022]
  );
  addMesh(
    knee,
    new THREE.CylinderGeometry(r * 0.85, r * 0.68, limbs.shinLen, 10),
    armorMat,
    [0, -limbs.shinLen * 0.5, 0]
  );

  if (archetype === 'laser') {
    addMesh(
      knee,
      new THREE.CylinderGeometry(r * 1.04, r * 0.9, 0.075, 10),
      secondaryClothMat,
      [0, -0.06, 0]
    );
  }

  addMesh(
    foot,
    new THREE.BoxGeometry(0.095, 0.075, 0.21),
    armorMat,
    [0, -0.038, 0.045]
  );
  addMesh(
    foot,
    new THREE.BoxGeometry(0.1, 0.022, 0.09),
    goldMat,
    [0, -0.01, 0.11]
  );
}