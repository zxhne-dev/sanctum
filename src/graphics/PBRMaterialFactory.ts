import * as THREE from 'three';

export interface ProceduralPBRSet {
  albedo: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  metalness: THREE.CanvasTexture;
  material: THREE.MeshStandardMaterial;
}

export interface ArenaPBRMaterials {
  crackedGildedMarble: ProceduralPBRSet;
  patinatedGildedBronze: ProceduralPBRSet;
  wroughtIronObsidian: ProceduralPBRSet;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Deterministic 2D hash with periodic wrapping so generated textures tile seamlessly.
 */
function hash2D(ix: number, iy: number, period: number, seed: number): number {
  const wx = ((ix % period) + period) % period;
  const wy = ((iy % period) + period) % period;
  let n = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function hash2DVec(ix: number, iy: number, period: number, seed: number): [number, number] {
  return [
    hash2D(ix, iy, period, seed),
    hash2D(ix, iy, period, seed + 7919),
  ];
}

function periodicValueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2D(ix, iy, period, seed);
  const n10 = hash2D(ix + 1, iy, period, seed);
  const n01 = hash2D(ix, iy + 1, period, seed);
  const n11 = hash2D(ix + 1, iy + 1, period, seed);

  const nx0 = lerp(n00, n10, sx);
  const nx1 = lerp(n01, n11, sx);
  return lerp(nx0, nx1, sy);
}

function periodicFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += periodicValueNoise(u, v, period, seed + o * 1013) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

/**
 * Tileable Voronoi cellular distance returning [F1, F2 - F1] for crisp cracks and hammered pits.
 */
function periodicVoronoi(
  u: number,
  v: number,
  cells: number,
  seed: number
): [number, number] {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  let d1 = 8.0;
  let d2 = 8.0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const [ox, oy] = hash2DVec(ix + dx, iy + dy, cells, seed);
      const px = dx + ox - fx;
      const py = dy + oy - fy;
      const dist = Math.sqrt(px * px + py * py);
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }

  return [d1, d2 - d1];
}

/**
 * Antyaliasing połysku: tam, gdzie normal mapa zmienia się mocno między pikselami,
 * zwiększamy szorstkość. Usuwa to iskrzenie metalu i złota podczas ruchu kamery.
 */
function applySpecularAntialiasing(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_physical_fragment>',
      `#include <lights_physical_fragment>
      vec3 aaDelta = max(abs(dFdx(normal)), abs(dFdy(normal)));
      float aaRough = min(max(max(aaDelta.x, aaDelta.y), aaDelta.z), 0.5);
      material.roughness = min(1.0, material.roughness + aaRough);`
    );
  };
}

export class PBRMaterialFactory {
  /**
   * Builds all 3 Dark Baroque / Belle Époque procedural PBR material suites.
   */
  public static createMaterialSets(
    maxAnisotropy: number,
    resolution = 512
  ): ArenaPBRMaterials {
    const sets: ArenaPBRMaterials = {
      crackedGildedMarble: this.buildCrackedGildedMarble(resolution, maxAnisotropy),
      patinatedGildedBronze: this.buildPatinatedGildedBronze(resolution, maxAnisotropy),
      wroughtIronObsidian: this.buildWroughtIronObsidian(resolution, maxAnisotropy),
    };
    for (const set of Object.values(sets)) applySpecularAntialiasing(set.material);
    return sets;
  }

  /**
   * Converts a continuous heightfield [0..1] into a tangent-space Normal Map CanvasTexture
   * using a 3x3 Sobel operator with periodic edge wrapping.
   */
  private static heightToNormalTexture(
    heightMap: Float32Array,
    size: number,
    strength: number,
    maxAnisotropy: number
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const data = img.data;

    const sample = (x: number, y: number): number => {
      const wx = ((x % size) + size) % size;
      const wy = ((y % size) + size) % size;
      return heightMap[wy * size + wx];
    };

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const tl = sample(x - 1, y - 1);
        const t = sample(x, y - 1);
        const tr = sample(x + 1, y - 1);
        const l = sample(x - 1, y);
        const r = sample(x + 1, y);
        const bl = sample(x - 1, y + 1);
        const b = sample(x, y + 1);
        const br = sample(x + 1, y + 1);

        // Sobel gradient (OpenGL +Y up tangent convention mapped from top-down canvas coordinates)
        const dX = tr + 2 * r + br - (tl + 2 * l + bl);
        const dY = bl + 2 * b + br - (tl + 2 * t + tr);

        let nx = -dX * strength;
        let ny = dY * strength;
        let nz = 1.0;
        const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx *= invLen;
        ny *= invLen;
        nz *= invLen;

        const idx = (y * size + x) * 4;
        data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
    return this.configureTexture(canvas, false, maxAnisotropy);
  }

  private static createGrayscaleTexture(
    values: Float32Array,
    size: number,
    maxAnisotropy: number
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    const data = img.data;

    for (let i = 0; i < size * size; i++) {
      const v = Math.round(clamp01(values[i]) * 255);
      const idx = i * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }

    ctx.putImageData(img, 0, 0);
    return this.configureTexture(canvas, false, maxAnisotropy);
  }

  private static configureTexture(
    canvas: HTMLCanvasElement,
    isColor: boolean,
    maxAnisotropy: number
  ): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAnisotropy;
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * 1) Cracked Dark Obsidian-Marble with Golden Kintsugi Veins & Belle Époque Brass Inlays.
   */
  private static buildCrackedGildedMarble(
    size: number,
    maxAnisotropy: number
  ): ProceduralPBRSet {
    const count = size * size;
    const heightMap = new Float32Array(count);
    const roughMap = new Float32Array(count);
    const metalMap = new Float32Array(count);

    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const ctx = albedoCanvas.getContext('2d')!;
    const albedoImg = ctx.createImageData(size, size);
    const aData = albedoImg.data;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = y * size + x;

        // Domain-warped marble strata
        const warpX = periodicFbm(u, v, 4, 4, 11) - 0.5;
        const warpY = periodicFbm(u, v, 4, 4, 37) - 0.5;
        const strata = periodicFbm(u + warpX * 0.28, v + warpY * 0.28, 3, 5, 73);
        const microGrain = periodicFbm(u, v, 16, 3, 191);

        // Primary & secondary fracture cracks
        const [, edgePrimary] = periodicVoronoi(
          u + warpX * 0.08,
          v + warpY * 0.08,
          5,
          307
        );
        const [, edgeSecondary] = periodicVoronoi(
          u + warpY * 0.05,
          v - warpX * 0.05,
          11,
          509
        );

        const deepCrack = 1.0 - smoothstep(0.0, 0.032, edgePrimary);
        const goldKintsugi =
          (1.0 - smoothstep(0.0, 0.017, edgePrimary)) *
          smoothstep(0.32, 0.62, strata);
        const fineCrack = (1.0 - smoothstep(0.0, 0.022, edgeSecondary)) * 0.65;

        // Belle Époque geometric golden border & corner diamond inlays
        const bx = Math.min(u, 1.0 - u);
        const by = Math.min(v, 1.0 - v);
        const borderDist = Math.min(bx, by);
        const outerTrim =
          smoothstep(0.036, 0.041, borderDist) *
          (1.0 - smoothstep(0.052, 0.057, borderDist));
        const innerHairline =
          smoothstep(0.072, 0.076, borderDist) *
          (1.0 - smoothstep(0.082, 0.086, borderDist));

        const cornerDist = Math.hypot(bx - 0.047, by - 0.047);
        const cornerRosette =
          (1.0 - smoothstep(0.024, 0.029, cornerDist)) *
          smoothstep(0.01, 0.014, cornerDist);

        const inlayMask = clamp01(Math.max(outerTrim, innerHairline, cornerRosette));
        const totalGold = clamp01(Math.max(goldKintsugi, inlayMask));

        // Base dark marble Albedo
        const veinHighlight = smoothstep(0.54, 0.82, strata);
        let r = lerp(20, 44, veinHighlight) + (microGrain - 0.5) * 10;
        let g = lerp(23, 49, veinHighlight) + (microGrain - 0.5) * 10;
        let b = lerp(32, 66, veinHighlight) + (microGrain - 0.5) * 12;

        // Darken fracture recesses
        const crackDarken = clamp01(deepCrack * 0.85 + fineCrack * 0.55);
        r = lerp(r, 8, crackDarken);
        g = lerp(g, 9, crackDarken);
        b = lerp(b, 14, crackDarken);

        // Blend warm antique gold veins & geometric inlays
        const goldShimmer = 0.88 + 0.24 * microGrain;
        r = lerp(r, 232 * goldShimmer, totalGold);
        g = lerp(g, 182 * goldShimmer, totalGold);
        b = lerp(b, 84 * goldShimmer, totalGold);

        const pIdx = idx * 4;
        aData[pIdx] = Math.round(clamp01(r / 255) * 255);
        aData[pIdx + 1] = Math.round(clamp01(g / 255) * 255);
        aData[pIdx + 2] = Math.round(clamp01(b / 255) * 255);
        aData[pIdx + 3] = 255;

        // Heightmap: sunken cracks, slightly raised kintsugi gold bead & crisp inlaid channels
        const h =
          0.56 +
          strata * 0.08 +
          microGrain * 0.03 -
          deepCrack * 0.36 -
          fineCrack * 0.16 +
          goldKintsugi * 0.22 +
          inlayMask * 0.06;
        heightMap[idx] = clamp01(h);

        // Roughness: polished stone (0.31), rough cracks (0.86), mirror-sheen gold (0.21)
        const baseRough = lerp(0.28, 0.42, microGrain) + crackDarken * 0.48;
        roughMap[idx] = clamp01(lerp(baseRough, 0.21, totalGold));

        // Metalness: dielectric stone (0.04) vs metallic gold inlays/veins (0.94)
        metalMap[idx] = clamp01(lerp(0.04, 0.94, totalGold));
      }
    }

    ctx.putImageData(albedoImg, 0, 0);

    const albedo = this.configureTexture(albedoCanvas, true, maxAnisotropy);
    const normal = this.heightToNormalTexture(heightMap, size, 4.4, maxAnisotropy);
    const roughness = this.createGrayscaleTexture(roughMap, size, maxAnisotropy);
    const metalness = this.createGrayscaleTexture(metalMap, size, maxAnisotropy);

    const material = new THREE.MeshStandardMaterial({
      map: albedo,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: roughness,
      metalnessMap: metalness,
      roughness: 1.0,
      metalness: 1.0,
      envMapIntensity: 0.9,
    });

    return { albedo, normal, roughness, metalness, material };
  }

  /**
   * 2) Patinated Antique Gold / Gilded Bronze with Belle Époque Filigree & Verdigris Recesses.
   */
  private static buildPatinatedGildedBronze(
    size: number,
    maxAnisotropy: number
  ): ProceduralPBRSet {
    const count = size * size;
    const heightMap = new Float32Array(count);
    const roughMap = new Float32Array(count);
    const metalMap = new Float32Array(count);

    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const ctx = albedoCanvas.getContext('2d')!;
    const albedoImg = ctx.createImageData(size, size);
    const aData = albedoImg.data;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = y * size + x;

        const brushNoise = periodicFbm(u, v, 12, 4, 881);
        const patinaPatch = periodicFbm(u, v, 6, 4, 947);

        // Symmetric Belle Époque filigree scrollwork & radial medallion relief
        const cx = (u - 0.5) * 2.0;
        const cy = (v - 0.5) * 2.0;
        const rad = Math.hypot(cx, cy);
        const ang = Math.atan2(cy, cx);

        // Central sunburst rosette
        const petalWave = Math.cos(ang * 8.0) * 0.08 + Math.cos(ang * 16.0) * 0.03;
        const ring1 = 1.0 - smoothstep(0.0, 0.055, Math.abs(rad - (0.34 + petalWave)));
        const ring2 = 1.0 - smoothstep(0.0, 0.045, Math.abs(rad - (0.62 - petalWave * 0.7)));
        const centerBoss = 1.0 - smoothstep(0.08, 0.16, rad);

        // Interlocking Art Nouveau border scrolls & beaded trim
        const edgeX = Math.min(u, 1.0 - u);
        const edgeY = Math.min(v, 1.0 - v);
        const edgeDist = Math.min(edgeX, edgeY);
        const frameRail =
          smoothstep(0.025, 0.045, edgeDist) *
          (1.0 - smoothstep(0.085, 0.105, edgeDist));
        const scrollWave =
          Math.sin(u * Math.PI * 8.0) * Math.sin(v * Math.PI * 8.0);
        const filigreeRelief = clamp01(
          Math.max(
            centerBoss,
            ring1,
            ring2,
            frameRail,
            smoothstep(0.55, 0.85, Math.abs(scrollWave)) * 0.72
          )
        );

        // Verdigris & dark bronze patina gathers in recessed areas
        const recess = 1.0 - filigreeRelief;
        const verdigrisMask = clamp01(recess * smoothstep(0.42, 0.78, patinaPatch) * 1.25);
        const darkOxideMask = clamp01(recess * (1.0 - verdigrisMask * 0.65));

        // Burnished antique gold Albedo on raised relief
        const goldTone = 0.86 + brushNoise * 0.26;
        let r = 224 * goldTone;
        let g = 174 * goldTone;
        let b = 76 * goldTone;

        // Dark bronze oxide in recesses
        r = lerp(r, 56, darkOxideMask * 0.82);
        g = lerp(g, 42, darkOxideMask * 0.82);
        b = lerp(b, 26, darkOxideMask * 0.82);

        // Subtle emerald-teal verdigris patina in deep pockets
        r = lerp(r, 42, verdigrisMask * 0.78);
        g = lerp(g, 92, verdigrisMask * 0.78);
        b = lerp(b, 84, verdigrisMask * 0.78);

        const pIdx = idx * 4;
        aData[pIdx] = Math.round(clamp01(r / 255) * 255);
        aData[pIdx + 1] = Math.round(clamp01(g / 255) * 255);
        aData[pIdx + 2] = Math.round(clamp01(b / 255) * 255);
        aData[pIdx + 3] = 255;

        heightMap[idx] = clamp01(0.28 + filigreeRelief * 0.62 + brushNoise * 0.06);
        roughMap[idx] = clamp01(lerp(0.22, 0.84, recess * (0.65 + 0.35 * patinaPatch)));
        metalMap[idx] = clamp01(lerp(0.95, 0.24, verdigrisMask));
      }
    }

    ctx.putImageData(albedoImg, 0, 0);

    const albedo = this.configureTexture(albedoCanvas, true, maxAnisotropy);
    const normal = this.heightToNormalTexture(heightMap, size, 5.2, maxAnisotropy);
    const roughness = this.createGrayscaleTexture(roughMap, size, maxAnisotropy);
    const metalness = this.createGrayscaleTexture(metalMap, size, maxAnisotropy);

    const material = new THREE.MeshStandardMaterial({
      map: albedo,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: roughness,
      metalnessMap: metalness,
      roughness: 1.0,
      metalness: 1.0,
      envMapIntensity: 0.95,
    });

    return { albedo, normal, roughness, metalness, material };
  }

  /**
   * 3) Forged Wrought Iron & Matte Volcanic Obsidian with Hammered Pits & Rivets.
   */
  private static buildWroughtIronObsidian(
    size: number,
    maxAnisotropy: number
  ): ProceduralPBRSet {
    const count = size * size;
    const heightMap = new Float32Array(count);
    const roughMap = new Float32Array(count);
    const metalMap = new Float32Array(count);

    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const ctx = albedoCanvas.getContext('2d')!;
    const albedoImg = ctx.createImageData(size, size);
    const aData = albedoImg.data;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = y * size + x;

        // Hammered anvil indentations via Voronoi cells
        const [hammerDist] = periodicVoronoi(u, v, 18, 1201);
        const hammerPit = smoothstep(0.0, 0.55, hammerDist);
        const slagNoise = periodicFbm(u, v, 10, 4, 1307);

        // Conchoidal volcanic glass fracture waves for obsidian core
        const obsidianWave = periodicFbm(
          u + slagNoise * 0.14,
          v - slagNoise * 0.14,
          5,
          4,
          1453
        );
        const glassyBand = smoothstep(0.46, 0.54, obsidianWave) *
          (1.0 - smoothstep(0.54, 0.62, obsidianWave));

        // Forged iron structural frame around matte obsidian panel
        const bx = Math.min(u, 1.0 - u);
        const by = Math.min(v, 1.0 - v);
        const edgeDist = Math.min(bx, by);
        const ironFrame = 1.0 - smoothstep(0.11, 0.135, edgeDist);

        // Dome-headed forged rivets along the iron frame
        const rivetGridU = (u * 8.0) % 1.0;
        const rivetGridV = (v * 8.0) % 1.0;
        const rivetDist = Math.hypot(rivetGridU - 0.5, rivetGridV - 0.5);
        const inRivetBand =
          smoothstep(0.045, 0.055, edgeDist) *
          (1.0 - smoothstep(0.085, 0.095, edgeDist));
        const rivetDome =
          inRivetBand * (1.0 - smoothstep(0.14, 0.24, rivetDist));

        // Obsidian panel Albedo vs Forged Iron Albedo
        const obsBase = 14 + obsidianWave * 12 + glassyBand * 14;
        const ironBase = 38 + hammerPit * 22 + slagNoise * 16;

        let r = lerp(obsBase, ironBase, ironFrame);
        let g = lerp(obsBase + 2, ironBase + 4, ironFrame);
        let b = lerp(obsBase + 7, ironBase + 12, ironFrame);

        // Subtle warm bronze-iron glint on rivet heads
        r = lerp(r, 112, rivetDome * 0.65);
        g = lerp(g, 92, rivetDome * 0.65);
        b = lerp(b, 68, rivetDome * 0.65);

        const pIdx = idx * 4;
        aData[pIdx] = Math.round(clamp01(r / 255) * 255);
        aData[pIdx + 1] = Math.round(clamp01(g / 255) * 255);
        aData[pIdx + 2] = Math.round(clamp01(b / 255) * 255);
        aData[pIdx + 3] = 255;

        const h =
          0.32 +
          obsidianWave * 0.12 +
          glassyBand * 0.05 +
          ironFrame * (0.24 + hammerPit * 0.12) +
          rivetDome * 0.22;
        heightMap[idx] = clamp01(h);

        // Matte obsidian (0.64, glassy streaks 0.42) vs rough hammered iron (0.46) vs rivets (0.26)
        const obsRough = lerp(0.66, 0.42, glassyBand);
        const ironRough = lerp(0.56, 0.38, hammerPit);
        roughMap[idx] = clamp01(
          lerp(lerp(obsRough, ironRough, ironFrame), 0.26, rivetDome)
        );

        // Obsidian stone (0.08) vs wrought iron (0.88)
        metalMap[idx] = clamp01(lerp(0.08, 0.89, clamp01(ironFrame + rivetDome)));
      }
    }

    ctx.putImageData(albedoImg, 0, 0);

    const albedo = this.configureTexture(albedoCanvas, true, maxAnisotropy);
    const normal = this.heightToNormalTexture(heightMap, size, 4.8, maxAnisotropy);
    const roughness = this.createGrayscaleTexture(roughMap, size, maxAnisotropy);
    const metalness = this.createGrayscaleTexture(metalMap, size, maxAnisotropy);

    const material = new THREE.MeshStandardMaterial({
      map: albedo,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: roughness,
      metalnessMap: metalness,
      roughness: 1.0,
      metalness: 1.0,
      envMapIntensity: 0.9,
    });

    return { albedo, normal, roughness, metalness, material };
  }
}
