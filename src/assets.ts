import * as THREE from 'three';
import {
  acceleratedRaycast,
  computeBoundsTree,
  disposeBoundsTree,
} from 'three-mesh-bvh';
import { EnvironmentBuilder } from './graphics/EnvironmentBuilder';
import { PBRMaterialFactory } from './graphics/PBRMaterialFactory';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export interface PBRMaterialSet {
  // Stage 2 Procedural Dark Baroque / Belle Époque PBR Materials
  crackedGildedMarble: THREE.MeshStandardMaterial;
  patinatedGildedBronze: THREE.MeshStandardMaterial;
  wroughtIronObsidian: THREE.MeshStandardMaterial;
  // Character & Weapon PBR Materials
  darkCloth: THREE.MeshStandardMaterial;
  obsidian: THREE.MeshStandardMaterial;
  cobble: THREE.MeshStandardMaterial;
  marble: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  gildedBronze: THREE.MeshStandardMaterial;
  darkIron: THREE.MeshStandardMaterial;
  detailNormal: THREE.Texture;
  detailRough: THREE.Texture;
}

export interface LoadedAssets {
  envMap: THREE.Texture;
  materials: PBRMaterialSet;
}

function loadTexture(
  loader: THREE.TextureLoader,
  url: string,
  isColor: boolean,
  repeat: number,
  maxAnisotropy: number
): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(repeat, repeat);
        tex.anisotropy = maxAnisotropy;
        if (isColor) {
          tex.colorSpace = THREE.SRGBColorSpace;
        }
        resolve(tex);
      },
      undefined,
      reject
    );
  });
}

const BASE = import.meta.env.BASE_URL;

export async function loadAllAssets(
  renderer: THREE.WebGLRenderer,
  onProgress: (pct: number, label: string) => void
): Promise<LoadedAssets> {
  const texLoader = new THREE.TextureLoader();
  const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  onProgress(18, 'Generowanie proceduralnej mapy środowiskowej HDR (PMREM)...');
  const envMap = EnvironmentBuilder.buildChiaroscuroEnvMap(renderer);

  onProgress(45, 'Synteza proceduralnych map PBR (Albedo, Normal, Roughness, Metalness)...');
  const proceduralSets = PBRMaterialFactory.createMaterialSets(maxAnisotropy, 512);

  onProgress(74, 'Kompilacja materiałów postaci i uzbrojenia PBR...');
  const [wdDiff, wdNor, wdRough] = await Promise.all([
    loadTexture(texLoader, `${BASE}assets/textures/wood_diff.jpg`, true, 2, maxAnisotropy),
    loadTexture(texLoader, `${BASE}assets/textures/wood_nor.jpg`, false, 2, maxAnisotropy),
    loadTexture(texLoader, `${BASE}assets/textures/wood_rough.jpg`, false, 2, maxAnisotropy),
  ]);

  const wood = new THREE.MeshStandardMaterial({
    map: wdDiff,
    normalMap: wdNor,
    roughnessMap: wdRough,
    color: new THREE.Color(0x523424),
    roughness: 0.62,
    metalness: 0.08,
    envMapIntensity: 0.85,
  });

  const darkCloth = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x161722),
    normalMap: proceduralSets.crackedGildedMarble.normal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: proceduralSets.crackedGildedMarble.roughness,
    roughness: 0.88,
    metalness: 0.05,
    envMapIntensity: 0.75,
  });

  const obsidian = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x0c0e17),
    normalMap: proceduralSets.wroughtIronObsidian.normal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.24,
    metalness: 0.22,
    envMapIntensity: 1.45,
  });

  const crackedGildedMarble = proceduralSets.crackedGildedMarble.material;
  const patinatedGildedBronze = proceduralSets.patinatedGildedBronze.material;
  const wroughtIronObsidian = proceduralSets.wroughtIronObsidian.material;

  onProgress(100, 'Gotowe!');

  return {
    envMap,
    materials: {
      crackedGildedMarble,
      patinatedGildedBronze,
      wroughtIronObsidian,
      darkCloth,
      obsidian,
      cobble: crackedGildedMarble,
      marble: crackedGildedMarble,
      wood,
      gildedBronze: patinatedGildedBronze,
      darkIron: wroughtIronObsidian,
      detailNormal: proceduralSets.crackedGildedMarble.normal,
      detailRough: proceduralSets.crackedGildedMarble.roughness,
    },
  };
}