import { softColor } from './effectIntensity';
import * as THREE from 'three';
import { mergeStaticMeshes } from './mergeStatic';
import type { PBRMaterialSet } from '../assets';
import { addStaticBox, type JoltContext } from '../physics';
import type { ChiaroscuroLighting } from './ChiaroscuroLighting';

export interface ArenaBuildResult {
  floorMesh: THREE.Mesh;
  obstacleMeshes: THREE.Mesh[];
  update: (elapsedSeconds: number) => void;
  /** Wygasza dolną ścianę, gdy zasłania gracza */
  updateWallFade: (playerX: number, playerZ: number, dt: number) => void;
  dispose: () => void;
}

// Wysokość wizualna ścian obrzeża (1 = pierwotna, 3.8 m)
const WALL_HEIGHT_SCALE = 0.45;
// Dolna ściana (od strony kamery): od tej odległości od gracza zaczyna prześwitywać...
const WALL_FADE_START = 2.3;
// ...a od tej jest już maksymalnie przezroczysta
const WALL_FADE_END = 1.1;
const WALL_MIN_OPACITY = 0.3;

interface FadingWall {
  meshes: THREE.Mesh[];
  depthMeshes: THREE.Mesh[];
  materials: THREE.Material[];
  opacity: number;
}

export class ArenaEnvironmentBuilder {
  public static build(
    scene: THREE.Scene,
    joltCtx: JoltContext,
    materials: PBRMaterialSet,
    lighting: ChiaroscuroLighting,
    arenaHalf = 44
  ): ArenaBuildResult {
    const obstacleMeshes: THREE.Mesh[] = [];
    const disposableGeos: THREE.BufferGeometry[] = [];
    const disposableMats: THREE.Material[] = [];

    // Shared invisible BVH collider material (casts 0 pixels, preserves exact raycast & LOS hitboxes)
    const hitboxProxyMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    });
    disposableMats.push(hitboxProxyMat);

    const registerExactHitbox = (
      x: number,
      y: number,
      z: number,
      sx: number,
      sy: number,
      sz: number
    ) => {
      const boxGeo = new THREE.BoxGeometry(sx, sy, sz);
      boxGeo.computeBoundsTree();
      disposableGeos.push(boxGeo);

      const proxyMesh = new THREE.Mesh(boxGeo, hitboxProxyMat);
      proxyMesh.position.set(x, y, z);
      scene.add(proxyMesh);
      obstacleMeshes.push(proxyMesh);

      addStaticBox(joltCtx, x, y, z, sx / 2, sy / 2, sz / 2);
    };

    // -------------------------------------------------------------------------
    // 1. MULTI-LAYERED BEVELED FLOOR SLABS & GILDED SANCTUARY MEDALLIONS
    // -------------------------------------------------------------------------
    const floorGeo = new THREE.PlaneGeometry(arenaHalf * 2 + 4, arenaHalf * 2 + 4);
    floorGeo.computeBoundsTree();
    disposableGeos.push(floorGeo);

    const floorMesh = new THREE.Mesh(floorGeo, materials.wroughtIronObsidian);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    addStaticBox(joltCtx, 0, -0.5, 0, arenaHalf + 6, 0.5, arenaHalf + 6);

    // Beveled stone floor tile geometry (4m grid with 0.08m dark mortar seams & 45-deg bevels)
    const tileStep = 4.0;
    const tileBodyHalf = 1.91;
    const bevelSize = 0.05;
    const tileShape = new THREE.Shape();
    tileShape.moveTo(-tileBodyHalf, -tileBodyHalf);
    tileShape.lineTo(tileBodyHalf, -tileBodyHalf);
    tileShape.lineTo(tileBodyHalf, tileBodyHalf);
    tileShape.lineTo(-tileBodyHalf, tileBodyHalf);
    tileShape.closePath();

    const beveledTileGeo = new THREE.ExtrudeGeometry(tileShape, {
      depth: 0.022,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize,
      bevelSegments: 2,
    });
    beveledTileGeo.rotateX(-Math.PI / 2);

    // Normalize UVs to [0..1] across each beveled slab so the gilded border inlay frames every tile
    const posAttr = beveledTileGeo.getAttribute('position') as THREE.BufferAttribute;
    const uvAttr = beveledTileGeo.getAttribute('uv') as THREE.BufferAttribute;
    const fullHalf = tileBodyHalf + bevelSize;
    for (let i = 0; i < posAttr.count; i++) {
      const u = (posAttr.getX(i) + fullHalf) / (fullHalf * 2);
      const v = (posAttr.getZ(i) + fullHalf) / (fullHalf * 2);
      uvAttr.setXY(i, u, v);
    }
    uvAttr.needsUpdate = true;
    disposableGeos.push(beveledTileGeo);

    const gridCount = Math.floor((arenaHalf * 2) / tileStep);
    const totalTiles = gridCount * gridCount;
    const floorTilesInstanced = new THREE.InstancedMesh(
      beveledTileGeo,
      materials.crackedGildedMarble,
      totalTiles
    );
    floorTilesInstanced.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const tileColor = new THREE.Color();
    let tileIdx = 0;
    for (let gz = 0; gz < gridCount; gz++) {
      const z = -arenaHalf + tileStep * 0.5 + gz * tileStep;
      for (let gx = 0; gx < gridCount; gx++) {
        const x = -arenaHalf + tileStep * 0.5 + gx * tileStep;
        const hash = Math.sin(gx * 127.1 + gz * 311.7) * 43758.5453;
        const frac = hash - Math.floor(hash);
        const quarterTurn = Math.floor(frac * 4) * (Math.PI / 2);

        dummy.position.set(x, 0.018, z);
        dummy.rotation.set(0, quarterTurn, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        floorTilesInstanced.setMatrixAt(tileIdx, dummy.matrix);

        const shade = 0.9 + frac * 0.16;
        tileColor.setRGB(shade, shade * 0.99, shade * 1.02);
        floorTilesInstanced.setColorAt(tileIdx, tileColor);
        tileIdx++;
      }
    }
    floorTilesInstanced.instanceMatrix.needsUpdate = true;
    if (floorTilesInstanced.instanceColor) {
      floorTilesInstanced.instanceColor.needsUpdate = true;
    }
    scene.add(floorTilesInstanced);

    // Central Belle Époque Gilded Sanctuary Medallion & Cardinal Inlay Strips
    const medallionGroup = new THREE.Group();
    // Wierzch płytek to y = 0.058, więc inkrustacje leżą tuż nad nim
    medallionGroup.position.y = 0.064;
    scene.add(medallionGroup);

    const ringRadii: [number, number][] = [
      [3.6, 3.85],
      [7.4, 7.62],
      [14.2, 14.42],
    ];
    for (const [rIn, rOut] of ringRadii) {
      const rGeo = new THREE.RingGeometry(rIn, rOut, 64);
      rGeo.rotateX(-Math.PI / 2);
      disposableGeos.push(rGeo);
      const rMesh = new THREE.Mesh(rGeo, materials.patinatedGildedBronze);
      rMesh.receiveShadow = true;
      medallionGroup.add(rMesh);
    }

    for (let a = 0; a < 4; a++) {
      const spokeGeo = new THREE.BoxGeometry(0.18, 0.008, arenaHalf * 1.94);
      disposableGeos.push(spokeGeo);
      const spoke = new THREE.Mesh(spokeGeo, materials.patinatedGildedBronze);
      spoke.rotation.y = (a * Math.PI) / 4;
      spoke.position.y = a * 0.0012; // bez nakładania się ścian w środku (z-fighting)
      spoke.receiveShadow = true;
      medallionGroup.add(spoke);
    }

    // -------------------------------------------------------------------------
    // 2. PERIMETER WALLS WITH WROUGHT-IRON BALUSTRADES & GILDED CORNICES
    // -------------------------------------------------------------------------
    const wallH = 3.8;
    const wallSpan = arenaHalf * 2 + 4;
    const wallDefs: [number, number, number, number][] = [
      [0, -arenaHalf - 1, wallSpan, 2],
      [0, arenaHalf + 1, wallSpan, 2],
      [-arenaHalf - 1, 0, 2, wallSpan],
      [arenaHalf + 1, 0, 2, wallSpan],
    ];

    let frontWall: FadingWall | null = null;
    const staticGroups: THREE.Group[] = [];

    for (const [wx, wz, wsx, wsz] of wallDefs) {
      registerExactHitbox(wx, wallH / 2, wz, wsx, wallH, wsz);

      const isHorizontal = wsx > wsz;
      const length = isHorizontal ? wsx : wsz;
      const wallGroup = new THREE.Group();
      // Ściany boczne minimalnie wyżej: bez z-fightingu w narożnikach
      wallGroup.position.set(wx, isHorizontal ? 0 : 0.006, wz);
      if (!isHorizontal) wallGroup.rotation.y = Math.PI / 2;
      wallGroup.scale.y = WALL_HEIGHT_SCALE;
      scene.add(wallGroup);

      // Stepped Obsidian & Gilded Plinth Base
      const baseGeo = new THREE.BoxGeometry(length, 0.62, 1.96);
      disposableGeos.push(baseGeo);
      const baseMesh = new THREE.Mesh(baseGeo, materials.wroughtIronObsidian);
      baseMesh.position.y = 0.31;
      baseMesh.castShadow = true;
      baseMesh.receiveShadow = true;
      wallGroup.add(baseMesh);

      const plinthTrimGeo = new THREE.BoxGeometry(length + 0.14, 0.14, 2.12);
      disposableGeos.push(plinthTrimGeo);
      const plinthTrim = new THREE.Mesh(plinthTrimGeo, materials.patinatedGildedBronze);
      plinthTrim.position.y = 0.66;
      plinthTrim.castShadow = true;
      plinthTrim.receiveShadow = true;
      wallGroup.add(plinthTrim);

      // Lower Cracked Marble Wall Dado
      const lowerWallGeo = new THREE.BoxGeometry(length - 0.1, 2.02, 1.72);
      disposableGeos.push(lowerWallGeo);
      const lowerWall = new THREE.Mesh(lowerWallGeo, materials.crackedGildedMarble);
      lowerWall.position.y = 1.74;
      lowerWall.castShadow = true;
      lowerWall.receiveShadow = true;
      wallGroup.add(lowerWall);

      // Upper Wrought-Iron Gallery Balustrade (y = 2.75 .. 3.62)
      const galleryCenterGeo = new THREE.BoxGeometry(length - 0.3, 0.86, 0.72);
      disposableGeos.push(galleryCenterGeo);
      const galleryCenter = new THREE.Mesh(galleryCenterGeo, materials.wroughtIronObsidian);
      galleryCenter.position.y = 3.18;
      galleryCenter.castShadow = true;
      galleryCenter.receiveShadow = true;
      wallGroup.add(galleryCenter);

      // Pilasters every 4m + Wrought-Iron Balusters & Art Nouveau Rings
      const bayStep = 4.0;
      const halfLen = length * 0.5;
      const pilasterGeo = new THREE.BoxGeometry(0.68, 3.65, 1.94);
      const pilasterCapGeo = new THREE.BoxGeometry(0.84, 0.22, 2.08);
      const balusterGeo = new THREE.CylinderGeometry(0.055, 0.07, 0.86, 8);
      const scrollRingGeo = new THREE.TorusGeometry(0.24, 0.032, 8, 18);
      disposableGeos.push(pilasterGeo, pilasterCapGeo, balusterGeo, scrollRingGeo);

      for (let pos = -halfLen + 2.0; pos <= halfLen - 1.9; pos += bayStep) {
        const pilaster = new THREE.Mesh(pilasterGeo, materials.crackedGildedMarble);
        pilaster.position.set(pos, 1.825, 0);
        pilaster.castShadow = true;
        pilaster.receiveShadow = true;
        wallGroup.add(pilaster);

        const pCap = new THREE.Mesh(pilasterCapGeo, materials.patinatedGildedBronze);
        pCap.position.set(pos, 3.55, 0);
        wallGroup.add(pCap);

        // Wrought-iron balustrade bars between pilasters
        if (pos + bayStep <= halfLen - 1.5) {
          const bayMid = pos + bayStep * 0.5;
          for (const zSide of [-0.66, 0.66]) {
            for (let bOff = -1.2; bOff <= 1.21; bOff += 0.4) {
              const baluster = new THREE.Mesh(balusterGeo, materials.wroughtIronObsidian);
              baluster.position.set(bayMid + bOff, 3.18, zSide);
              baluster.castShadow = true;
              wallGroup.add(baluster);
            }
            const scrollRing = new THREE.Mesh(scrollRingGeo, materials.patinatedGildedBronze);
            scrollRing.position.set(bayMid, 3.18, zSide);
            wallGroup.add(scrollRing);
          }
        }
      }

      // Heavy Beveled Patinated Gold Top Cornice
      const corniceGeo = new THREE.BoxGeometry(length + 0.24, 0.22, 2.16);
      disposableGeos.push(corniceGeo);
      const cornice = new THREE.Mesh(corniceGeo, materials.patinatedGildedBronze);
      cornice.position.y = wallH - 0.08;
      cornice.castShadow = true;
      cornice.receiveShadow = true;
      wallGroup.add(cornice);

      // Ściana scalona po materiałach: ta sama geometria niezależnie od przezroczystości
      for (const m of mergeStaticMeshes(wallGroup)) disposableGeos.push(m.geometry);

      // Tylko dolna ściana (+Z, między kamerą a graczem) może zasłaniać postać
      if (!isHorizontal || wz < 0) continue;

      const meshes = wallGroup.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh);
      const wallMats: THREE.Material[] = [];
      // Sam zapis głębi przed kolorem: prześwituje tylko zewnętrzna powłoka ściany,
      // bez widocznych (i losowo znikających) wewnętrznych ścianek i elementów
      const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true });
      disposableMats.push(depthMat);
      const depthMeshes = meshes.map((mesh) => {
        const source = mesh.material as THREE.Material;
        const copy = source.clone();
        // clone() nie kopiuje onBeforeCompile (wygładzanie połysku)
        copy.onBeforeCompile = source.onBeforeCompile;
        mesh.material = copy;
        wallMats.push(copy);
        disposableMats.push(copy);

        const depth = new THREE.Mesh(mesh.geometry, depthMat);
        depth.position.copy(mesh.position);
        depth.quaternion.copy(mesh.quaternion);
        depth.scale.copy(mesh.scale);
        depth.renderOrder = 20;
        depth.visible = false;
        wallGroup.add(depth);
        return depth;
      });
      frontWall = { meshes, depthMeshes, materials: wallMats, opacity: 1 };
    }

    // -------------------------------------------------------------------------
    // 3. CRACKED COLUMNS WITH STEPPED BASES, CAPITALS & TORCH BRAZIERS
    // -------------------------------------------------------------------------
    const pillars: [number, number, number, number, number, boolean][] = [
      [-12, -10, 2.8, 3.4, 2.8, true],
      [12, -10, 2.8, 3.4, 2.8, true],
      [-12, 10, 2.8, 3.4, 2.8, true],
      [12, 10, 2.8, 3.4, 2.8, true],
      [-24, -22, 3.2, 3.8, 3.2, false],
      [24, -22, 3.2, 3.8, 3.2, false],
      [-24, 22, 3.2, 3.8, 3.2, false],
      [24, 22, 3.2, 3.8, 3.2, false],
    ];

    for (const [x, z, sx, sy, sz, withTorch] of pillars) {
      // Exact Jolt & BVH collider
      registerExactHitbox(x, sy / 2, z, sx, sy, sz);

      const colGroup = new THREE.Group();
      colGroup.position.set(x, 0, z);
      scene.add(colGroup);
      staticGroups.push(colGroup);

      // Tiered Plinth Base
      const subPlinthGeo = new THREE.BoxGeometry(sx, 0.26, sz);
      const goldStepGeo = new THREE.BoxGeometry(sx * 0.9, 0.2, sz * 0.9);
      const ironCollarGeo = new THREE.BoxGeometry(sx * 0.82, 0.16, sz * 0.82);
      disposableGeos.push(subPlinthGeo, goldStepGeo, ironCollarGeo);

      const subPlinth = new THREE.Mesh(subPlinthGeo, materials.wroughtIronObsidian);
      subPlinth.position.y = 0.13;
      subPlinth.castShadow = true;
      subPlinth.receiveShadow = true;
      colGroup.add(subPlinth);

      const goldStep = new THREE.Mesh(goldStepGeo, materials.patinatedGildedBronze);
      goldStep.position.y = 0.36;
      goldStep.castShadow = true;
      goldStep.receiveShadow = true;
      colGroup.add(goldStep);

      const ironCollar = new THREE.Mesh(ironCollarGeo, materials.wroughtIronObsidian);
      ironCollar.position.y = 0.54;
      ironCollar.castShadow = true;
      colGroup.add(ironCollar);

      // Cracked Marble Column Shaft + Corner Pilaster Ribs + Gilded Astragal Rings
      const baseH = 0.62;
      const capH = 0.56;
      const shaftH = sy - baseH - capH;
      const shaftY = baseH + shaftH * 0.5;

      const coreShaftGeo = new THREE.BoxGeometry(sx * 0.72, shaftH, sz * 0.72);
      const ribShaftGeo = new THREE.BoxGeometry(sx * 0.78, shaftH, sz * 0.54);
      const ribShaftCrossGeo = new THREE.BoxGeometry(sx * 0.54, shaftH, sz * 0.78);
      disposableGeos.push(coreShaftGeo, ribShaftGeo, ribShaftCrossGeo);

      for (const geo of [coreShaftGeo, ribShaftGeo, ribShaftCrossGeo]) {
        const m = new THREE.Mesh(geo, materials.crackedGildedMarble);
        m.position.y = shaftY;
        m.castShadow = true;
        m.receiveShadow = true;
        colGroup.add(m);
      }

      // Gilded Kintsugi / Astragal Bands encircling the cracked shaft
      const bandGeo = new THREE.BoxGeometry(sx * 0.83, 0.11, sz * 0.83);
      disposableGeos.push(bandGeo);
      for (const ratio of [0.32, 0.68]) {
        const band = new THREE.Mesh(bandGeo, materials.patinatedGildedBronze);
        band.position.y = baseH + shaftH * ratio;
        band.castShadow = true;
        colGroup.add(band);
      }

      // Ornate Belle Époque Capital (Echinus Bell + Volute Brackets + Beveled Abacus)
      const neckRingGeo = new THREE.BoxGeometry(sx * 0.84, 0.14, sz * 0.84);
      const bellGeo = new THREE.CylinderGeometry(sx * 0.56, sx * 0.42, 0.26, 8);
      bellGeo.rotateY(Math.PI / 8);
      const abacusGeo = new THREE.BoxGeometry(sx * 0.98, 0.2, sz * 0.98);
      const voluteGeo = new THREE.TorusGeometry(0.16, 0.045, 8, 16);
      disposableGeos.push(neckRingGeo, bellGeo, abacusGeo, voluteGeo);

      const neckRing = new THREE.Mesh(neckRingGeo, materials.wroughtIronObsidian);
      neckRing.position.y = sy - capH + 0.07;
      colGroup.add(neckRing);

      const bell = new THREE.Mesh(bellGeo, materials.patinatedGildedBronze);
      bell.position.y = sy - capH + 0.26;
      bell.castShadow = true;
      colGroup.add(bell);

      const abacus = new THREE.Mesh(abacusGeo, materials.patinatedGildedBronze);
      abacus.position.y = sy - 0.1;
      abacus.castShadow = true;
      abacus.receiveShadow = true;
      colGroup.add(abacus);

      for (const [vx, vz] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        const volute = new THREE.Mesh(voluteGeo, materials.patinatedGildedBronze);
        volute.position.set(vx * (sx * 0.36), sy - 0.24, vz * (sz * 0.36));
        volute.rotation.y = Math.atan2(vx, vz);
        colGroup.add(volute);
      }

      // Ornate Wrought-Iron & Gold Torch Brazier on inner columns
      if (withTorch) {
        const pedestalGeo = new THREE.CylinderGeometry(0.14, 0.26, 0.16, 8);
        const bowlGeo = new THREE.CylinderGeometry(0.36, 0.16, 0.22, 12);
        const rimGeo = new THREE.TorusGeometry(0.36, 0.032, 8, 16);
        rimGeo.rotateX(Math.PI / 2);
        const flameGeo = new THREE.OctahedronGeometry(0.17, 1);
        const flameMat = new THREE.MeshBasicMaterial({
          color: softColor(new THREE.Color(2.2, 0.95, 0.22)),
        });
        disposableGeos.push(pedestalGeo, bowlGeo, rimGeo, flameGeo);
        disposableMats.push(flameMat);

        const pedestal = new THREE.Mesh(pedestalGeo, materials.wroughtIronObsidian);
        pedestal.position.y = sy + 0.08;
        colGroup.add(pedestal);

        const bowl = new THREE.Mesh(bowlGeo, materials.patinatedGildedBronze);
        bowl.position.y = sy + 0.24;
        bowl.castShadow = true;
        colGroup.add(bowl);

        const rim = new THREE.Mesh(rimGeo, materials.wroughtIronObsidian);
        rim.position.y = sy + 0.35;
        colGroup.add(rim);

        const flame = new THREE.Mesh(flameGeo, flameMat);
        flame.position.y = sy + 0.44;
        flame.scale.set(0.85, 1.35, 0.85);
        colGroup.add(flame);

        const light = new THREE.PointLight(0xff9b3d, 6.8, 17, 1.6);
        light.position.set(x, sy + 0.65, z);
        scene.add(light);
        lighting.registerTorchLight(light);
      }
    }

    // -------------------------------------------------------------------------
    // 4. TACTICAL COVERS — WROUGHT-IRON & OBSIDIAN BALUSTRADES (EXACT HITBOXES)
    // -------------------------------------------------------------------------
    const barricades: [number, number, number, number, number][] = [
      [0, -20, 6.0, 1.8, 1.8],
      [0, 20, 6.0, 1.8, 1.8],
      [-22, 0, 1.8, 1.8, 6.0],
      [22, 0, 1.8, 1.8, 6.0],
    ];

    for (const [x, z, sx, sy, sz] of barricades) {
      // Exact Jolt & BVH collider matching original 6.0 x 1.8 x 1.8 dimensions
      registerExactHitbox(x, sy / 2, z, sx, sy, sz);

      const isHorizontal = sx >= sz;
      const length = isHorizontal ? sx : sz;
      const depth = isHorizontal ? sz : sx;

      const balGroup = new THREE.Group();
      staticGroups.push(balGroup);
      balGroup.position.set(x, 0, z);
      if (!isHorizontal) balGroup.rotation.y = Math.PI / 2;
      scene.add(balGroup);

      // End Cracked-Marble Newel Piers with Gilded Caps & Finials
      const pierW = 1.48;
      const pierGeo = new THREE.BoxGeometry(pierW, sy - 0.14, depth * 0.94);
      const pierBaseGeo = new THREE.BoxGeometry(pierW + 0.16, 0.24, depth);
      const pierCapGeo = new THREE.BoxGeometry(pierW + 0.14, 0.16, depth * 0.98);
      const finialGeo = new THREE.SphereGeometry(0.14, 12, 10);
      disposableGeos.push(pierGeo, pierBaseGeo, pierCapGeo, finialGeo);

      const pierOffset = length * 0.5 - pierW * 0.5;
      for (const side of [-1, 1]) {
        const px = side * pierOffset;

        const pier = new THREE.Mesh(pierGeo, materials.crackedGildedMarble);
        pier.position.set(px, (sy - 0.14) * 0.5, 0);
        pier.castShadow = true;
        pier.receiveShadow = true;
        balGroup.add(pier);

        const pBase = new THREE.Mesh(pierBaseGeo, materials.wroughtIronObsidian);
        pBase.position.set(px, 0.12, 0);
        pBase.castShadow = true;
        pBase.receiveShadow = true;
        balGroup.add(pBase);

        const pCap = new THREE.Mesh(pierCapGeo, materials.patinatedGildedBronze);
        pCap.position.set(px, sy - 0.08, 0);
        pCap.castShadow = true;
        balGroup.add(pCap);

        const finial = new THREE.Mesh(finialGeo, materials.patinatedGildedBronze);
        finial.position.set(px, sy + 0.12, 0);
        finial.castShadow = true;
        balGroup.add(finial);
      }

      // Central Obsidian Plinth & Gilded Top Handrail spanning between piers
      const spanLen = length - pierW * 1.92;
      const plinthGeo = new THREE.BoxGeometry(spanLen, 0.46, depth * 0.78);
      const lowerRailGeo = new THREE.BoxGeometry(spanLen, 0.1, depth * 0.64);
      const topRailGeo = new THREE.BoxGeometry(spanLen + 0.1, 0.16, depth * 0.76);
      disposableGeos.push(plinthGeo, lowerRailGeo, topRailGeo);

      const plinth = new THREE.Mesh(plinthGeo, materials.wroughtIronObsidian);
      plinth.position.y = 0.23;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      balGroup.add(plinth);

      const lowerRail = new THREE.Mesh(lowerRailGeo, materials.patinatedGildedBronze);
      lowerRail.position.y = 0.51;
      lowerRail.castShadow = true;
      balGroup.add(lowerRail);

      const topRail = new THREE.Mesh(topRailGeo, materials.patinatedGildedBronze);
      topRail.position.y = sy - 0.12;
      topRail.castShadow = true;
      topRail.receiveShadow = true;
      balGroup.add(topRail);

      // Openwork Wrought-Iron Balusters & Intertwined Gold Filigree Rings
      const railBottom = 0.56;
      const railTop = sy - 0.2;
      const barH = railTop - railBottom;
      const barY = (railBottom + railTop) * 0.5;

      const barGeo = new THREE.CylinderGeometry(0.042, 0.052, barH, 8);
      const collarGeo = new THREE.SphereGeometry(0.072, 8, 8);
      const filigreeRingGeo = new THREE.TorusGeometry(0.28, 0.028, 8, 20);
      disposableGeos.push(barGeo, collarGeo, filigreeRingGeo);

      const barSpan = spanLen - 0.36;
      const barStep = 0.38;
      for (const zRow of [-depth * 0.22, depth * 0.22]) {
        for (let bx = -barSpan * 0.5; bx <= barSpan * 0.5 + 0.01; bx += barStep) {
          const bar = new THREE.Mesh(barGeo, materials.wroughtIronObsidian);
          bar.position.set(bx, barY, zRow);
          bar.castShadow = true;
          balGroup.add(bar);

          const collar = new THREE.Mesh(collarGeo, materials.patinatedGildedBronze);
          collar.position.set(bx, barY, zRow);
          balGroup.add(collar);
        }

        for (const ringX of [-0.72, 0.0, 0.72]) {
          const ring = new THREE.Mesh(filigreeRingGeo, materials.patinatedGildedBronze);
          ring.position.set(ringX, barY, zRow);
          balGroup.add(ring);
        }
      }
    }

    // -------------------------------------------------------------------------
    // 5. GPU ATMOSPHERIC PARTICLE SYSTEM (1000 MOTES: GOLD DUST, ASH & DARK FLAKES)
    // -------------------------------------------------------------------------
    for (const group of staticGroups) {
      for (const m of mergeStaticMeshes(group)) disposableGeos.push(m.geometry);
    }

    const particleCount = 1000;
    const particleGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(particleCount * 3);
    const seeds = new Float32Array(particleCount * 4);
    const scales = new Float32Array(particleCount);

    for (let i = 0; i < particleCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * arenaHalf * 2.04;
      positions[i * 3 + 1] = 0.25 + Math.random() * 7.8;
      positions[i * 3 + 2] = (Math.random() - 0.5) * arenaHalf * 2.04;

      seeds[i * 4] = Math.random() * Math.PI * 2; // Phase
      seeds[i * 4 + 1] = 0.16 + Math.random() * 0.32; // Vertical drift speed
      seeds[i * 4 + 2] = 0.35 + Math.random() * 0.95; // Horizontal swirl radius
      seeds[i * 4 + 3] = Math.random(); // Archetype selector (gold dust / ash / dark flake)

      scales[i] = 0.55 + Math.random() * 1.15;
    }

    particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    particleGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    particleGeo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    disposableGeos.push(particleGeo);

    const atmosphereUniforms = {
      uTime: { value: 0.0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uArenaHalf: { value: arenaHalf },
    };

    const atmosphereMat = new THREE.ShaderMaterial({
      uniforms: atmosphereUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        attribute float aScale;

        uniform float uTime;
        uniform float uPixelRatio;
        uniform float uArenaHalf;

        varying float vType;
        varying float vAlpha;
        varying float vAngle;

        void main() {
          vType = aSeed.w;
          float phase = aSeed.x;
          float speed = aSeed.y;
          float swirlRadius = aSeed.z;

          vec3 pos = position;

          // Gold dust & embers rise in warm thermal currents; dark ash flakes drift slowly downward
          float dirSign = (vType < 0.72) ? 1.0 : -0.78;
          float minY = 0.25;
          float maxY = 8.2;
          float spanY = maxY - minY;
          pos.y = mod(pos.y + uTime * speed * dirSign - minY, spanY) + minY;

          // Multi-harmonic GPU air turbulence
          float t = uTime * (0.45 + speed * 0.8) + phase;
          pos.x += sin(t * 1.1 + pos.z * 0.08) * swirlRadius + cos(t * 0.63) * (swirlRadius * 0.5);
          pos.z += cos(t * 0.95 + pos.x * 0.08) * swirlRadius + sin(t * 0.57) * (swirlRadius * 0.5);

          // Wrap seamlessly inside arena volume
          float spanXZ = uArenaHalf * 2.04;
          pos.x = mod(pos.x + uArenaHalf * 1.02, spanXZ) - uArenaHalf * 1.02;
          pos.z = mod(pos.z + uArenaHalf * 1.02, spanXZ) - uArenaHalf * 1.02;

          // Smooth vertical boundary fade so wrapping is imperceptible
          float verticalFade = smoothstep(minY, minY + 0.85, pos.y) * (1.0 - smoothstep(maxY - 1.25, maxY, pos.y));
          float shimmer = 0.68 + 0.32 * sin(uTime * 2.4 + phase * 3.1);
          vAlpha = verticalFade * shimmer;
          vAngle = t * 1.6 + phase;

          vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
          gl_Position = projectionMatrix * mvPosition;

          float perspectiveScale = 235.0 / max(1.5, -mvPosition.z);
          gl_PointSize = clamp(aScale * uPixelRatio * perspectiveScale, 1.5, 36.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vType;
        varying float vAlpha;
        varying float vAngle;

        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float distSq = dot(uv, uv);
          if (distSq > 0.25) discard;

          if (vType < 0.46) {
            // 1. Luminous HDR Golden Dust Motes
            float glow = exp(-distSq * 16.0);
            vec3 goldHdr = vec3(1.20, 0.82, 0.30);
            gl_FragColor = vec4(goldHdr, glow * vAlpha * 0.88);
          } else if (vType < 0.72) {
            // 2. Smoldering Amber Ash / Embers
            float core = smoothstep(0.25, 0.02, distSq);
            vec3 emberCol = mix(vec3(0.55, 0.48, 0.52), vec3(1.10, 0.45, 0.16), core);
            gl_FragColor = vec4(emberCol, core * vAlpha * 0.82);
          } else {
            // 3. Tumbling Dark Obsidian / Velvet Ash Flakes with subtle gilded rim
            float s = sin(vAngle);
            float c = cos(vAngle);
            vec2 rotUv = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
            float diamond = abs(rotUv.x) * 1.35 + abs(rotUv.y) * 0.95;
            if (diamond > 0.42) discard;

            float rim = smoothstep(0.24, 0.41, diamond);
            vec3 flakeCol = mix(vec3(0.035, 0.03, 0.055), vec3(0.52, 0.38, 0.16), rim * 0.65);
            float edgeSoft = 1.0 - smoothstep(0.34, 0.42, diamond);
            gl_FragColor = vec4(flakeCol, edgeSoft * vAlpha * 0.85);
          }
        }
      `,
    });
    disposableMats.push(atmosphereMat);

    const atmospherePoints = new THREE.Points(particleGeo, atmosphereMat);
    atmospherePoints.frustumCulled = false;
    scene.add(atmospherePoints);

    return {
      floorMesh,
      obstacleMeshes,
      update: (elapsedSeconds: number) => {
        atmosphereUniforms.uTime.value = elapsedSeconds;
      },
      updateWallFade: (_playerX: number, playerZ: number, dt: number) => {
        const wall = frontWall;
        if (!wall) return;
        const distance = arenaHalf - playerZ;
        const t = THREE.MathUtils.smoothstep(distance, WALL_FADE_END, WALL_FADE_START);
        const target = THREE.MathUtils.lerp(WALL_MIN_OPACITY, 1, t);
        wall.opacity = THREE.MathUtils.damp(wall.opacity, target, 10, dt);

        const transparent = wall.opacity < 0.99;
        for (const depth of wall.depthMeshes) depth.visible = transparent;
        for (const mesh of wall.meshes) mesh.renderOrder = transparent ? 21 : 0;
        for (const mat of wall.materials) {
          mat.opacity = transparent ? wall.opacity : 1;
          if (mat.transparent !== transparent) {
            mat.transparent = transparent;
            mat.depthWrite = !transparent;
            mat.needsUpdate = true;
          }
        }
      },
      dispose: () => {
        scene.remove(floorMesh);
        scene.remove(floorTilesInstanced);
        scene.remove(medallionGroup);
        scene.remove(atmospherePoints);
        for (const geo of disposableGeos) geo.dispose();
        for (const mat of disposableMats) mat.dispose();
      },
    };
  }
}
