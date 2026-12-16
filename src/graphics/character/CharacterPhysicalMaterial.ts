import * as THREE from 'three';
import type { CoatShaderUniforms, DissolveShaderUniforms } from './characterTypes';

export interface PhysicalMaterialOptions {
  colorHex: number;
  metalness: number;
  roughness: number;
  sheen?: number;
  sheenColorHex?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  envMapIntensity?: number;
  isCoat?: boolean;
}

export interface EmissiveEntry {
  mat: THREE.MeshPhysicalMaterial;
  color: THREE.Color;
  intensity: number;
}

/**
 * Tworzy fizycznie poprawny materiał PBR (MeshPhysicalMaterial) z wielokrotnym odbiciem
 * światła pośredniego (path-traced bounce), mikro-ziarnem oraz obsługą rozpadu po śmierci.
 */
export function createCharacterPhysicalMaterial(
  base: THREE.MeshStandardMaterial,
  options: PhysicalMaterialOptions,
  coatUniforms: CoatShaderUniforms,
  dissolveUniforms: DissolveShaderUniforms,
  instanceMaterials: THREE.MeshPhysicalMaterial[],
  baseEmissives: EmissiveEntry[]
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: options.colorHex,
    map: base.map,
    normalMap: base.normalMap,
    normalScale: base.normalScale ? base.normalScale.clone() : new THREE.Vector2(1, 1),
    roughnessMap: base.roughnessMap,
    metalnessMap: base.metalnessMap,
    aoMap: base.aoMap,
    aoMapIntensity: base.aoMapIntensity,
    metalness: options.metalness,
    roughness: options.roughness,
    envMapIntensity: options.envMapIntensity ?? 1.45,
    sheen: options.sheen ?? 0.0,
    sheenRoughness: 0.62,
    sheenColor: new THREE.Color(options.sheenColorHex ?? 0xffffff),
    clearcoat: options.clearcoat ?? 0.0,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.25,
  });

  const isCoat = Boolean(options.isCoat);
  if (isCoat) {
    mat.side = THREE.DoubleSide;
  }

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDissolve = dissolveUniforms.uDissolve;
    shader.uniforms.uEmberColor = dissolveUniforms.uEmberColor;
    shader.uniforms.uRimTint = dissolveUniforms.uRimTint;
    shader.uniforms.uMicroDetail = dissolveUniforms.uMicroDetail;

    if (isCoat) {
      shader.uniforms.uTime = coatUniforms.uTime;
      shader.uniforms.uSpeed = coatUniforms.uSpeed;
      shader.uniforms.uLocalVel = coatUniforms.uLocalVel;
      shader.uniforms.uTurnRate = coatUniforms.uTurnRate;
      shader.uniforms.uClothAmp = coatUniforms.uClothAmp;
    }

    shader.vertexShader =
      /* glsl */ `
      varying vec3 vDissolvePos;
      varying vec3 vWorldNorm;
      ${
        isCoat
          ? `
      uniform float uTime;
      uniform float uSpeed;
      uniform vec3 uLocalVel;
      uniform float uTurnRate;
      uniform float uClothAmp;
      `
          : ''
      }
    ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      /* glsl */ `
      #include <beginnormal_vertex>
      vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
    `
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      /* glsl */ `
      #include <begin_vertex>
      vDissolvePos = position;
      ${
        isCoat
          ? `
      float flex = clamp((-position.y) / 0.78, 0.0, 1.0);
      float w = flex * flex;
      float w1 = sin(uTime * 5.4 + position.x * 8.0 + position.y * 6.5);
      float w2 = cos(uTime * 3.9 + position.z * 8.5 - position.y * 5.0);

      vec3 drag = vec3(
        -uLocalVel.x * 0.032,
        min(0.14, uSpeed * 0.011),
        -uLocalVel.z * 0.044
      );

      vec3 radial = normalize(vec3(position.x, 0.0, position.z) + vec3(0.0001));
      vec3 flare = radial * (uSpeed * 0.017 + abs(uTurnRate) * 0.045);
      vec3 swirl = vec3(-position.z, 0.0, position.x) * (uTurnRate * 0.055);
      vec3 ripple = vec3(w1 * 0.024, w2 * 0.01, (w1 + w2) * 0.028) * (0.45 + uSpeed * 0.12);

      transformed += (drag + flare + swirl + ripple) * w * uClothAmp;
      `
          : ''
      }
    `
    );

    shader.fragmentShader =
      /* glsl */ `
      uniform float uDissolve;
      uniform vec3 uEmberColor;
      uniform vec3 uRimTint;
      uniform float uMicroDetail;
      varying vec3 vDissolvePos;
      varying vec3 vWorldNorm;
    ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      // Symulacja path-traced GI (odbicie ciepłej posadzki + chłodnego nieba + mikro-ziarno)
      vec3 wN = normalize(vWorldNorm);
      vec3 vDir = normalize(vViewPosition);
      float fresnelGI = pow(1.0 - clamp(dot(normalize(normal), vDir), 0.0, 1.0), 3.0);

      float microWave = sin(vDissolvePos.x * 68.0 + vDissolvePos.y * 54.0)
                      * cos(vDissolvePos.z * 64.0 - vDissolvePos.y * 47.0);
      outgoingLight *= (1.0 + microWave * uMicroDetail);

      float skyWeight = clamp(wN.y * 0.5 + 0.5, 0.0, 1.0);
      vec3 groundBounce = vec3(0.16, 0.10, 0.06);
      vec3 skyBounce = vec3(0.10, 0.13, 0.18);
      vec3 indirectBounce = mix(groundBounce, skyBounce, skyWeight) * diffuseColor.rgb * 0.65;
      vec3 rimBounce = uRimTint * fresnelGI * (0.28 + 0.35 * skyWeight);
      outgoingLight += indirectBounce + rimBounce;

      // Rozpad w żarzący się popiół po pokonaniu
      if (uDissolve > 0.001) {
        float cellNoise = fract(sin(dot(floor(vDissolvePos * 46.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        float organicWave = sin(vDissolvePos.x * 24.0 + vDissolvePos.y * 18.0) * 0.25
                          + cos(vDissolvePos.z * 26.0 - vDissolvePos.y * 22.0) * 0.25 + 0.5;
        float pattern = mix(organicWave, cellNoise, 0.32);
        float hFactor = clamp((vDissolvePos.y + 0.45) * 0.55, 0.0, 1.0);
        float threshold = uDissolve * 1.24 - (1.0 - hFactor) * 0.14;
        if (pattern < threshold) {
          discard;
        }
        float edge = pattern - threshold;
        if (edge < 0.115) {
          float tEdge = 1.0 - (edge / 0.115);
          float hot = tEdge * tEdge;
          outgoingLight = mix(outgoingLight * 0.1, uEmberColor * (2.6 + hot * 2.5), hot);
        }
      }
      #include <opaque_fragment>
    `
    );
  };

  mat.customProgramCacheKey = () =>
    isCoat ? 'pathtraced-baroque-coat-v2' : 'pathtraced-baroque-body-v2';

  instanceMaterials.push(mat);
  baseEmissives.push({
    mat,
    color: mat.emissive.clone(),
    intensity: mat.emissiveIntensity,
  });
  return mat;
}