import * as THREE from 'three';

export type ExplosiveStyle = 'rocket' | 'artillery' | 'plasma' | 'grenade';
export type ExplosiveOwner = 'player' | 'enemy';

export interface ExplosiveProjectileHandle {
  readonly id: number;
  readonly owner: ExplosiveOwner;
  active: boolean;
}

export interface ExplosivePalette {
  coreHdr: THREE.Color;
  flameHdr: THREE.Color;
  smokeColor: THREE.Color;
  sparkHdr: THREE.Color;
  trailHdr: THREE.Color;
  lightColor: THREE.Color;
}

export interface WarheadSpawnOptions {
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  speed: number;
  maxLifetime?: number;
  gravity?: number;
  style?: ExplosiveStyle;
  onImpact?: (position: THREE.Vector3) => void;
}

export interface WarheadHandle {
  readonly id: number;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  active: boolean;
  detonate: () => void;
  cancel: () => void;
}

export function ownerToExplosiveStyle(owner: ExplosiveOwner): ExplosiveStyle {
  return owner === 'player' ? 'rocket' : 'artillery';
}

export const EXPLOSIVE_PALETTES: Record<ExplosiveStyle, ExplosivePalette> = {
  rocket: {
    coreHdr: new THREE.Color(1.0, 0.94, 0.72).multiplyScalar(6.2),
    flameHdr: new THREE.Color(1.0, 0.44, 0.08).multiplyScalar(4.4),
    smokeColor: new THREE.Color(0.11, 0.1, 0.095),
    sparkHdr: new THREE.Color(1.0, 0.72, 0.24).multiplyScalar(6.0),
    trailHdr: new THREE.Color(1.0, 0.56, 0.18).multiplyScalar(3.0),
    lightColor: new THREE.Color(1.0, 0.54, 0.18),
  },
  artillery: {
    coreHdr: new THREE.Color(1.0, 0.88, 0.58).multiplyScalar(6.8),
    flameHdr: new THREE.Color(1.0, 0.34, 0.05).multiplyScalar(4.8),
    smokeColor: new THREE.Color(0.09, 0.08, 0.075),
    sparkHdr: new THREE.Color(1.0, 0.62, 0.16).multiplyScalar(6.4),
    trailHdr: new THREE.Color(0.98, 0.46, 0.12).multiplyScalar(2.7),
    lightColor: new THREE.Color(1.0, 0.46, 0.12),
  },
  plasma: {
    coreHdr: new THREE.Color(0.78, 0.97, 1.0).multiplyScalar(6.2),
    flameHdr: new THREE.Color(0.18, 0.7, 1.0).multiplyScalar(4.4),
    smokeColor: new THREE.Color(0.07, 0.11, 0.17),
    sparkHdr: new THREE.Color(0.48, 0.9, 1.0).multiplyScalar(6.2),
    trailHdr: new THREE.Color(0.26, 0.8, 1.0).multiplyScalar(3.1),
    lightColor: new THREE.Color(0.32, 0.84, 1.0),
  },
  grenade: {
    coreHdr: new THREE.Color(1.0, 0.92, 0.64).multiplyScalar(5.6),
    flameHdr: new THREE.Color(1.0, 0.48, 0.1).multiplyScalar(3.9),
    smokeColor: new THREE.Color(0.13, 0.12, 0.11),
    sparkHdr: new THREE.Color(1.0, 0.74, 0.26).multiplyScalar(5.6),
    trailHdr: new THREE.Color(0.88, 0.54, 0.22).multiplyScalar(2.2),
    lightColor: new THREE.Color(1.0, 0.56, 0.18),
  },
};

/**
 * Współdzielony szum 3D Simplex Noise, 4-oktawowy FBM oraz kłębiasta turbulencja
 * typu billow dla shaderów detonacji, smug i kraterów.
 */
export const SIMPLEX_NOISE_3D_GLSL = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = mod289(i);
  vec4 p = permute(permute(permute(
             i.z + vec4(0.0, i1.z, i2.z, 1.0))
           + i.y + vec4(0.0, i1.y, i2.y, 1.0))
           + i.x + vec4(0.0, i1.x, i2.x, 1.0));

  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbm3(vec3 p) {
  float sum = 0.0;
  float amp = 0.55;
  float freq = 1.0;
  for (int i = 0; i < 3; i++) {
    sum += amp * snoise(p * freq);
    freq *= 2.07;
    amp *= 0.48;
  }
  return sum;
}

float billowFbm4(vec3 p) {
  float sum = 0.0;
  float amp = 0.52;
  float freq = 1.0;
  for (int i = 0; i < 4; i++) {
    float n = abs(snoise(p * freq));
    sum += amp * (1.0 - n * 1.45);
    freq *= 2.12;
    amp *= 0.48;
  }
  return sum;
}
`;