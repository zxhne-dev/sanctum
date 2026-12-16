import * as THREE from 'three';

export type LaserOwner = 'player' | 'enemy';
export type LaserStyle = 'player' | 'enemy' | 'heavy' | 'overload';
export type LaserImpactSurface = 'obstacle' | 'character' | 'floor' | 'ground' | (string & {});

export interface LaserBeamHandle {
  readonly id: number;
  readonly owner: LaserOwner;
  active: boolean;
}

export interface LaserPalette {
  coreHdr: THREE.Color;
  plasmaHdr: THREE.Color;
  sparkHdr: THREE.Color;
  emberHdr: THREE.Color;
  lightColor: THREE.Color;
}

export interface LaserBeamOptions {
  style?: LaserStyle;
  duration?: number;
  thickness?: number;
}

export interface MuzzleFlashOptions {
  style?: LaserStyle;
  scale?: number;
  duration?: number;
  withLight?: boolean;
}

export interface LaserImpactOptions {
  style?: LaserStyle;
  intensity?: number;
  sparkCount?: number;
  decalRadius?: number;
  withDecal?: boolean;
}

export function ownerToLaserStyle(owner: LaserOwner | LaserStyle = 'player'): LaserStyle {
  return owner;
}

export const LASER_PALETTES: Record<LaserStyle, LaserPalette> = {
  player: {
    coreHdr: new THREE.Color(1.0, 0.93, 0.62).multiplyScalar(5.4),
    plasmaHdr: new THREE.Color(1.0, 0.72, 0.16).multiplyScalar(3.3),
    sparkHdr: new THREE.Color(1.0, 0.82, 0.28).multiplyScalar(5.4),
    emberHdr: new THREE.Color(0.96, 0.56, 0.1).multiplyScalar(2.1),
    lightColor: new THREE.Color(0xffc857),
  },
  enemy: {
    coreHdr: new THREE.Color(1.0, 0.78, 0.68).multiplyScalar(5.0),
    plasmaHdr: new THREE.Color(1.0, 0.16, 0.12).multiplyScalar(3.2),
    sparkHdr: new THREE.Color(1.0, 0.48, 0.18).multiplyScalar(5.2),
    emberHdr: new THREE.Color(0.95, 0.22, 0.06).multiplyScalar(2.1),
    lightColor: new THREE.Color(1.0, 0.26, 0.18),
  },
  heavy: {
    coreHdr: new THREE.Color(1.0, 0.95, 0.75).multiplyScalar(5.8),
    plasmaHdr: new THREE.Color(1.0, 0.45, 0.1).multiplyScalar(3.6),
    sparkHdr: new THREE.Color(1.0, 0.72, 0.24).multiplyScalar(5.6),
    emberHdr: new THREE.Color(0.92, 0.3, 0.06).multiplyScalar(2.2),
    lightColor: new THREE.Color(1.0, 0.56, 0.18),
  },
  overload: {
    coreHdr: new THREE.Color(0.94, 0.82, 1.0).multiplyScalar(5.6),
    plasmaHdr: new THREE.Color(0.68, 0.22, 1.0).multiplyScalar(3.5),
    sparkHdr: new THREE.Color(0.84, 0.52, 1.0).multiplyScalar(5.5),
    emberHdr: new THREE.Color(0.48, 0.14, 0.88).multiplyScalar(2.1),
    lightColor: new THREE.Color(0.74, 0.34, 1.0),
  },
};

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
`;