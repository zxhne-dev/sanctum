import * as THREE from 'three';
import type { PBRMaterialSet } from './assets';

export interface WeaponModel {
  root: THREE.Group;
  muzzleTip: THREE.Object3D;
  foregripPoint: THREE.Object3D;
  /** Uchwyt dla prawej dłoni (broń ręczna) */
  gripPoint?: THREE.Object3D;
  getMuzzleWorldPosition: (target?: THREE.Vector3) => THREE.Vector3;
  dispose?: () => void;
}

export interface RifleRig extends WeaponModel {
  magazine: THREE.Group;
  magazineWellPoint: THREE.Object3D;
  boltHandle: THREE.Group;
  boltPoint: THREE.Object3D;
  setMagazineCharge: (charge01: number) => void;
  setBoltPull: (pull01: number) => void;
}

export interface RocketLauncherRig extends WeaponModel {
  podPivot: THREE.Group;
  setDeployment: (amount01: number) => void;
}

export interface EnemyWeaponRig extends WeaponModel {
  setChargeLevel: (charge01: number) => void;
}

function attachMuzzleHelper(
  root: THREE.Group,
  muzzleTip: THREE.Object3D
): (target?: THREE.Vector3) => THREE.Vector3 {
  return (target = new THREE.Vector3()) => {
    root.updateWorldMatrix(true, false);
    muzzleTip.updateWorldMatrix(true, false);
    return muzzleTip.getWorldPosition(target);
  };
}

/**
 * Ozdobny, dwuręczny karabin energetyczny gracza w stylu mrocznego baroku / Belle Époque.
 * Zawiera lufę z kutego żelaza, kolbę z ciemnego drewna i obsydianu, złote filigrany,
 * wyjmowany magazynek z rdzeniem HDR oraz ruchomy zamek (bolt).
 */
export function createTacticalRifle(materials: PBRMaterialSet): RifleRig {
  const root = new THREE.Group();

  // 1. Kolba z ciemnego drewna i obsydianu ze złotą stopką
  const stockWood = new THREE.Mesh(
    new THREE.BoxGeometry(0.052, 0.115, 0.34),
    materials.wood
  );
  stockWood.position.set(0, -0.025, -0.16);
  stockWood.rotation.x = 0.08;
  stockWood.castShadow = true;
  root.add(stockWood);

  const stockObsidianInlay = new THREE.Mesh(
    new THREE.BoxGeometry(0.056, 0.048, 0.24),
    materials.obsidian
  );
  stockObsidianInlay.position.set(0, -0.015, -0.17);
  stockObsidianInlay.rotation.x = 0.08;
  root.add(stockObsidianInlay);

  const buttPlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.058, 0.13, 0.022),
    materials.patinatedGildedBronze
  );
  buttPlate.position.set(0, -0.035, -0.33);
  buttPlate.rotation.x = 0.08;
  root.add(buttPlate);

  // Chwyt pistoletowy + złoty kabłąk spustowy
  const pistolGrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.044, 0.115, 0.055),
    materials.obsidian
  );
  pistolGrip.position.set(0, -0.055, -0.015);
  pistolGrip.rotation.x = -0.28;
  pistolGrip.castShadow = true;
  root.add(pistolGrip);

  const triggerGuard = new THREE.Mesh(
    new THREE.TorusGeometry(0.028, 0.005, 8, 16, Math.PI * 1.25),
    materials.patinatedGildedBronze
  );
  triggerGuard.rotation.y = Math.PI / 2;
  triggerGuard.rotation.z = Math.PI * 0.9;
  triggerGuard.position.set(0, -0.032, 0.042);
  root.add(triggerGuard);

  // 2. Komora zamkowa z kutego żelaza + złote filigrany Belle Époque
  const receiver = new THREE.Mesh(
    new THREE.BoxGeometry(0.064, 0.095, 0.3),
    materials.wroughtIronObsidian
  );
  receiver.position.set(0, 0.025, 0.11);
  receiver.castShadow = true;
  root.add(receiver);

  for (const side of [-1, 1]) {
    const filigreePlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.008, 0.058, 0.24),
      materials.patinatedGildedBronze
    );
    filigreePlate.position.set(side * 0.034, 0.028, 0.11);
    root.add(filigreePlate);

    const scrollRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.022, 0.004, 8, 16),
      materials.patinatedGildedBronze
    );
    scrollRing.rotation.y = Math.PI / 2;
    scrollRing.position.set(side * 0.037, 0.028, 0.14);
    root.add(scrollRing);
  }

  // Wewnętrzny rdzeń energetyczny lufy (HDR)
  const receiverCoreMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.10, 1.05, 0.23),
  });
  const receiverCore = new THREE.Mesh(
    new THREE.BoxGeometry(0.068, 0.014, 0.21),
    receiverCoreMat
  );
  receiverCore.position.set(0, 0.048, 0.13);
  root.add(receiverCore);

  // 3. Przednie łoże z ciemnego drewna i kutego żelaza + punkt uchwytu dla lewej dłoni
  const forend = new THREE.Mesh(
    new THREE.BoxGeometry(0.056, 0.064, 0.36),
    materials.wood
  );
  forend.position.set(0, 0.005, 0.38);
  forend.castShadow = true;
  root.add(forend);

  const underRail = new THREE.Mesh(
    new THREE.BoxGeometry(0.038, 0.024, 0.3),
    materials.patinatedGildedBronze
  );
  underRail.position.set(0, -0.032, 0.39);
  root.add(underRail);

  const foregripPoint = new THREE.Object3D();
  foregripPoint.position.set(0, -0.042, 0.3);
  root.add(foregripPoint);

  // 4. Długa, ryflowana lufa z kutego żelaza + złote obejmy + hamulec wylotowy
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.017, 0.023, 0.68, 12),
    materials.wroughtIronObsidian
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.048, 0.56);
  barrel.castShadow = true;
  root.add(barrel);

  const emitterSpine = new THREE.Mesh(
    new THREE.BoxGeometry(0.01, 0.012, 0.54),
    receiverCoreMat
  );
  emitterSpine.position.set(0, 0.066, 0.52);
  root.add(emitterSpine);

  for (const zPos of [0.29, 0.46, 0.64, 0.8]) {
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.026, 0.026, 0.022, 12),
      materials.patinatedGildedBronze
    );
    band.rotation.x = Math.PI / 2;
    band.position.set(0, 0.048, zPos);
    root.add(band);
  }

  const muzzleBrake = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.02, 0.075, 8),
    materials.wroughtIronObsidian
  );
  muzzleBrake.rotation.x = Math.PI / 2;
  muzzleBrake.position.set(0, 0.048, 0.89);
  root.add(muzzleBrake);

  // 5. Ozdobna luneta optyczna Belle Époque
  const scopeTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.021, 0.019, 0.25, 12),
    materials.patinatedGildedBronze
  );
  scopeTube.rotation.x = Math.PI / 2;
  scopeTube.position.set(0, 0.112, 0.12);
  root.add(scopeTube);

  for (const zMount of [0.06, 0.18]) {
    const mount = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.036, 0.022),
      materials.wroughtIronObsidian
    );
    mount.position.set(0, 0.088, zMount);
    root.add(mount);
  }

  const lens = new THREE.Mesh(
    new THREE.CylinderGeometry(0.017, 0.017, 0.008, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 1.20, 2.20) })
  );
  lens.rotation.x = Math.PI / 2;
  lens.position.set(0, 0.112, 0.248);
  root.add(lens);

  // 6. Ruchomy zamek (Bolt / Charging Handle) po lewej-górnej stronie komory (dostępny dla lewej dłoni w Fazie 4)
  const boltHandle = new THREE.Group();
  const boltRestZ = 0.17;
  boltHandle.position.set(0.036, 0.052, boltRestZ);
  root.add(boltHandle);

  const boltCarrier = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.085, 8),
    materials.patinatedGildedBronze
  );
  boltCarrier.rotation.x = Math.PI / 2;
  boltHandle.add(boltCarrier);

  const boltKnobStem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.006, 0.006, 0.038, 8),
    materials.wroughtIronObsidian
  );
  boltKnobStem.rotation.z = Math.PI / 2;
  boltKnobStem.position.set(0.018, 0.004, 0.015);
  boltHandle.add(boltKnobStem);

  const boltKnob = new THREE.Mesh(
    new THREE.SphereGeometry(0.013, 10, 10),
    materials.patinatedGildedBronze
  );
  boltKnob.position.set(0.036, 0.006, 0.015);
  boltHandle.add(boltKnob);

  const boltPoint = new THREE.Object3D();
  boltPoint.position.set(0.042, 0.006, 0.015);
  boltHandle.add(boltPoint);

  // 7. Gniazdo magazynka + wyjmowane ogniwo energetyczne HDR
  const magazineWellPoint = new THREE.Object3D();
  magazineWellPoint.position.set(0, -0.022, 0.15);
  root.add(magazineWellPoint);

  const magazine = new THREE.Group();
  magazineWellPoint.add(magazine);

  const magFrame = new THREE.Mesh(
    new THREE.BoxGeometry(0.046, 0.155, 0.078),
    materials.obsidian
  );
  magFrame.position.set(0, -0.068, 0.008);
  magFrame.rotation.x = 0.14;
  magFrame.castShadow = true;
  magazine.add(magFrame);

  const magBasePlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.052, 0.022, 0.086),
    materials.patinatedGildedBronze
  );
  magBasePlate.position.set(0, -0.145, 0.019);
  magBasePlate.rotation.x = 0.14;
  magazine.add(magBasePlate);

  const magCoreMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.30, 1.20, 0.28),
  });
  const magCore = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.11, 0.036),
    magCoreMat
  );
  magCore.position.set(0, -0.068, 0.008);
  magCore.rotation.x = 0.14;
  magazine.add(magCore);

  const gripPoint = new THREE.Object3D();
  gripPoint.position.set(0, -0.055, -0.015);
  root.add(gripPoint);

  const muzzleTip = new THREE.Object3D();
  muzzleTip.position.set(0, 0.048, 0.94);
  root.add(muzzleTip);

  return {
    root,
    gripPoint,
    magazine,
    magazineWellPoint,
    boltHandle,
    boltPoint,
    muzzleTip,
    foregripPoint,
    getMuzzleWorldPosition: attachMuzzleHelper(root, muzzleTip),
    setMagazineCharge: (charge01: number) => {
      const c = THREE.MathUtils.clamp(charge01, 0, 1);
      magCoreMat.color.setRGB(
        THREE.MathUtils.lerp(0.35, 4.6, c),
        THREE.MathUtils.lerp(0.18, 2.4, c),
        THREE.MathUtils.lerp(0.08, 0.55, c)
      );
    },
    setBoltPull: (pull01: number) => {
      boltHandle.position.z = boltRestZ - THREE.MathUtils.clamp(pull01, 0, 1) * 0.11;
    },
    dispose: () => {
      receiverCoreMat.dispose();
      magCoreMat.dispose();
      (lens.material as THREE.Material).dispose();
    },
  };
}

/**
 * Składany, wielolufowy moduł wyrzutni rakiet ze złota i obsydianu (odblokowywany na 10. poziomie).
 * Unosi się i rozkłada do pozycji strzału po aktywacji umiejętności [E].
 */
export function createRocketLauncher(materials: PBRMaterialSet): RocketLauncherRig {
  const root = new THREE.Group();

  // Płyta bazowa i przegub na prawym ramieniu/plecach
  const shoulderBracket = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.08, 0.16),
    materials.wroughtIronObsidian
  );
  shoulderBracket.castShadow = true;
  root.add(shoulderBracket);

  const hingeDrum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.046, 0.046, 0.13, 12),
    materials.patinatedGildedBronze
  );
  hingeDrum.rotation.z = Math.PI / 2;
  hingeDrum.position.set(0, 0.045, -0.02);
  root.add(hingeDrum);

  // Obrotowy zasobnik 3-lufowy unoszący się ze złożonej pozycji na plecach do poziomu strzału
  const podPivot = new THREE.Group();
  podPivot.position.set(0, 0.055, -0.02);
  // Pozycja złożona (skierowana ukośnie w górę/tył wzdłuż pleców)
  podPivot.rotation.x = -0.95;
  root.add(podPivot);

  const podHousing = new THREE.Mesh(
    new THREE.BoxGeometry(0.145, 0.135, 0.46),
    materials.obsidian
  );
  podHousing.position.set(0, 0.065, 0.16);
  podHousing.castShadow = true;
  podPivot.add(podHousing);

  for (const zBand of [-0.04, 0.16, 0.36]) {
    const goldFrame = new THREE.Mesh(
      new THREE.BoxGeometry(0.156, 0.146, 0.028),
      materials.patinatedGildedBronze
    );
    goldFrame.position.set(0, 0.065, zBand);
    podPivot.add(goldFrame);
  }

  // 3 symetryczne lufy rakietowe ze złota z żarzącymi się głowicami HDR
  const tubeOffsets: [number, number][] = [
    [-0.036, 0.045],
    [0.036, 0.045],
    [0.0, 0.098],
  ];

  const warheadMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.10, 0.68, 0.16),
  });

  for (const [ox, oy] of tubeOffsets) {
    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.026, 0.028, 0.52, 12),
      materials.patinatedGildedBronze
    );
    tube.rotation.x = Math.PI / 2;
    tube.position.set(ox, oy, 0.17);
    tube.castShadow = true;
    podPivot.add(tube);

    const warhead = new THREE.Mesh(
      new THREE.ConeGeometry(0.021, 0.055, 10),
      warheadMat
    );
    warhead.rotation.x = Math.PI / 2;
    warhead.position.set(ox, oy, 0.43);
    podPivot.add(warhead);
  }

  const foregripPoint = new THREE.Object3D();
  foregripPoint.position.set(0, 0.02, 0.25);
  podPivot.add(foregripPoint);

  const muzzleTip = new THREE.Object3D();
  muzzleTip.position.set(0, 0.068, 0.48);
  podPivot.add(muzzleTip);

  return {
    root,
    podPivot,
    muzzleTip,
    foregripPoint,
    getMuzzleWorldPosition: attachMuzzleHelper(root, muzzleTip),
    setDeployment: (amount01: number) => {
      const t = THREE.MathUtils.clamp(amount01, 0, 1);
      // Złożona (-0.98 rad na plecach) -> Rozłożona poziomo do strzału (+0.04 rad)
      podPivot.rotation.x = THREE.MathUtils.lerp(-0.98, 0.04, t);
      podPivot.position.y = THREE.MathUtils.lerp(0.04, 0.13, t);
      podPivot.position.z = THREE.MathUtils.lerp(-0.04, 0.06, t);
    },
    dispose: () => {
      warheadMat.dispose();
    },
  };
}

/**
 * Ozdobna halabarda / szabla egzekucyjna dla Szturmowca (PBR + żarzące się ostrze HDR).
 */
export function createEnemyHalberd(
  materials: PBRMaterialSet,
  glowColor: THREE.Color
): EnemyWeaponRig {
  const root = new THREE.Group();

  // Długie drzewce z kutego żelaza oplątane złotymi pierścieniami
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.024, 1.48, 10),
    materials.wroughtIronObsidian
  );
  shaft.position.set(0, 0, 0.36);
  shaft.rotation.x = Math.PI / 2;
  shaft.castShadow = true;
  root.add(shaft);

  for (const zRing of [-0.22, 0.05, 0.38, 0.72, 0.94]) {
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(0.027, 0.027, 0.026, 10),
      materials.patinatedGildedBronze
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0, zRing);
    root.add(ring);
  }

  // Tylny grot (przeciwwaga)
  const pommelSpike = new THREE.Mesh(
    new THREE.ConeGeometry(0.028, 0.16, 6),
    materials.patinatedGildedBronze
  );
  pommelSpike.rotation.x = -Math.PI / 2;
  pommelSpike.position.set(0, 0, -0.44);
  root.add(pommelSpike);

  // Głowica halabardy: centralne ostrze włóczni + półksiężycowe ostrze topora
  const spearHead = new THREE.Mesh(
    new THREE.ConeGeometry(0.045, 0.36, 4),
    materials.obsidian
  );
  spearHead.rotation.x = Math.PI / 2;
  spearHead.scale.set(0.45, 1, 1.3);
  spearHead.position.set(0, 0, 1.18);
  spearHead.castShadow = true;
  root.add(spearHead);

  const axeBlade = new THREE.Mesh(
    new THREE.BoxGeometry(0.016, 0.24, 0.32),
    materials.wroughtIronObsidian
  );
  axeBlade.position.set(0, -0.11, 0.96);
  axeBlade.castShadow = true;
  root.add(axeBlade);

  const goldCollar = new THREE.Mesh(
    new THREE.BoxGeometry(0.042, 0.09, 0.14),
    materials.patinatedGildedBronze
  );
  goldCollar.position.set(0, -0.02, 0.98);
  root.add(goldCollar);

  const edgeMat = new THREE.MeshBasicMaterial({
    color: glowColor.clone().multiplyScalar(2.6),
  });
  const runeEdge = new THREE.Mesh(
    new THREE.BoxGeometry(0.02, 0.026, 0.34),
    edgeMat
  );
  runeEdge.position.set(0, -0.225, 0.96);
  root.add(runeEdge);

  const foregripPoint = new THREE.Object3D();
  foregripPoint.position.set(0, 0, 0.2);
  root.add(foregripPoint);

  const gripPoint = new THREE.Object3D();
  gripPoint.position.set(0, 0, -0.04);
  root.add(gripPoint);

  const muzzleTip = new THREE.Object3D();
  muzzleTip.position.set(0, -0.1, 1.24);
  root.add(muzzleTip);

  return {
    root,
    gripPoint,
    muzzleTip,
    foregripPoint,
    getMuzzleWorldPosition: attachMuzzleHelper(root, muzzleTip),
    setChargeLevel: (charge01: number) => {
      const mult = 2.4 + THREE.MathUtils.clamp(charge01, 0, 1) * 2.4;
      edgeMat.color.copy(glowColor).multiplyScalar(mult);
    },
    dispose: () => {
      edgeMat.dispose();
    },
  };
}

/**
 * Długi muszkiet laserowy dla Strzelca Laserowego (PBR + cewki akceleracyjne HDR).
 */
export function createEnemyLaserMusket(
  materials: PBRMaterialSet,
  glowColor: THREE.Color
): EnemyWeaponRig {
  const root = new THREE.Group();

  const stock = new THREE.Mesh(
    new THREE.BoxGeometry(0.048, 0.095, 0.34),
    materials.obsidian
  );
  stock.position.set(0, -0.02, -0.12);
  stock.rotation.x = 0.06;
  stock.castShadow = true;
  root.add(stock);

  const receiver = new THREE.Mesh(
    new THREE.BoxGeometry(0.058, 0.085, 0.28),
    materials.patinatedGildedBronze
  );
  receiver.position.set(0, 0.02, 0.12);
  receiver.castShadow = true;
  root.add(receiver);

  // Długa oktagonalna lufa muszkietu laserowego
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.024, 0.86, 8),
    materials.wroughtIronObsidian
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.038, 0.64);
  barrel.castShadow = true;
  root.add(barrel);

  const coreMat = new THREE.MeshBasicMaterial({
    color: glowColor.clone().multiplyScalar(2.8),
  });

  // Żarzące się cewki akceleracyjne HDR wzdłuż lufy
  for (const zCoil of [0.34, 0.52, 0.7, 0.88]) {
    const coil = new THREE.Mesh(
      new THREE.TorusGeometry(0.027, 0.0055, 8, 16),
      coreMat
    );
    coil.position.set(0, 0.038, zCoil);
    root.add(coil);
  }

  const foregripPoint = new THREE.Object3D();
  foregripPoint.position.set(0, -0.015, 0.3);
  root.add(foregripPoint);

  const gripPoint = new THREE.Object3D();
  gripPoint.position.set(0, -0.045, -0.03);
  root.add(gripPoint);

  const muzzleTip = new THREE.Object3D();
  muzzleTip.position.set(0, 0.038, 1.09);
  root.add(muzzleTip);

  return {
    root,
    gripPoint,
    muzzleTip,
    foregripPoint,
    getMuzzleWorldPosition: attachMuzzleHelper(root, muzzleTip),
    setChargeLevel: (charge01: number) => {
      const mult = 2.4 + THREE.MathUtils.clamp(charge01, 0, 1) * 3.2;
      coreMat.color.copy(glowColor).multiplyScalar(mult);
    },
    dispose: () => {
      coreMat.dispose();
    },
  };
}

/**
 * Ciężkie działo moździerzowe dla Artylerzysty (PBR + komora plazmowa HDR).
 */
export function createEnemyMortarCannon(
  materials: PBRMaterialSet,
  glowColor: THREE.Color
): EnemyWeaponRig {
  const root = new THREE.Group();

  // Masywna kołyska i zamek działa
  const cradle = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.15, 0.46),
    materials.obsidian
  );
  cradle.position.set(0, 0.01, 0.14);
  cradle.castShadow = true;
  root.add(cradle);

  // Gruba lufa moździerzowa z kutego żelaza
  const mortarTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.072, 0.084, 0.72, 14),
    materials.wroughtIronObsidian
  );
  mortarTube.rotation.x = Math.PI / 2;
  mortarTube.position.set(0, 0.045, 0.44);
  mortarTube.castShadow = true;
  root.add(mortarTube);

  // Złote obręcze wzmacniające
  for (const zBand of [0.16, 0.42, 0.72]) {
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.088, 0.042, 14),
      materials.patinatedGildedBronze
    );
    band.rotation.x = Math.PI / 2;
    band.position.set(0, 0.045, zBand);
    root.add(band);
  }

  // Żarząca się komora termiczna HDR po bokach lufy
  const chamberMat = new THREE.MeshBasicMaterial({
    color: glowColor.clone().multiplyScalar(2.6),
  });
  for (const side of [-1, 1]) {
    const vent = new THREE.Mesh(
      new THREE.BoxGeometry(0.018, 0.045, 0.36),
      chamberMat
    );
    vent.position.set(side * 0.082, 0.045, 0.38);
    root.add(vent);
  }

  // Górny uchwyt stabilizujący dla lewej dłoni
  const braceHandle = new THREE.Mesh(
    new THREE.TorusGeometry(0.065, 0.011, 8, 16, Math.PI),
    materials.patinatedGildedBronze
  );
  braceHandle.position.set(0, 0.125, 0.42);
  root.add(braceHandle);

  const foregripPoint = new THREE.Object3D();
  foregripPoint.position.set(0.055, 0.135, 0.42);
  root.add(foregripPoint);

  const gripPoint = new THREE.Object3D();
  gripPoint.position.set(-0.09, -0.01, 0.03);
  root.add(gripPoint);

  const muzzleTip = new THREE.Object3D();
  muzzleTip.position.set(0, 0.045, 0.82);
  root.add(muzzleTip);

  return {
    root,
    gripPoint,
    muzzleTip,
    foregripPoint,
    getMuzzleWorldPosition: attachMuzzleHelper(root, muzzleTip),
    setChargeLevel: (charge01: number) => {
      const mult = 2.2 + THREE.MathUtils.clamp(charge01, 0, 1) * 3.4;
      chamberMat.color.copy(glowColor).multiplyScalar(mult);
    },
    dispose: () => {
      chamberMat.dispose();
    },
  };
}
