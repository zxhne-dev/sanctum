import { softShader, LIGHT_SCALE } from '../effectIntensity';
import * as THREE from 'three';
import {
  LASER_PALETTES,
  SIMPLEX_NOISE_3D_GLSL,
  type LaserStyle,
  type MuzzleFlashOptions,
} from './laserTypes';

const MAX_MUZZLE_FLASHES = 24;
const MAX_MUZZLE_LIGHTS = 6;
const UNIT_Z = new THREE.Vector3(0, 0, 1);

interface MuzzleSlot {
  active: boolean;
  age: number;
  duration: number;
  baseScale: number;
  seed: number;

  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  light: THREE.PointLight | null;
  baseLightIntensity: number;
}

export class MuzzleFlashPool {
  private readonly scene: THREE.Scene;
  private readonly slots: MuzzleSlot[] = [];
  private readonly lightPool: THREE.PointLight[] = [];
  private readonly sharedFlashGeo: THREE.BufferGeometry;
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpRollQuat = new THREE.Quaternion();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.sharedFlashGeo = this.createMultiPlaneFlashGeometry();

    for (let i = 0; i < MAX_MUZZLE_LIGHTS; i++) {
      const light = new THREE.PointLight(0x44ccff, 0, 10, 2.0);
      light.userData.busy = false;
      light.intensity = 0;
      this.scene.add(light);
      this.lightPool.push(light);
    }

    for (let i = 0; i < MAX_MUZZLE_FLASHES; i++) {
      const material = this.createMuzzleMaterial();
      const mesh = new THREE.Mesh(this.sharedFlashGeo, material);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);

      this.slots.push({
        active: false,
        age: 0,
        duration: 0.095,
        baseScale: 1,
        seed: 0,
        mesh,
        material,
        light: null,
        baseLightIntensity: 0,
      });
    }
  }

  /**
   * Wielopłaszczyznowa geometria rozbłysku:
   * - 3 płaszczyzny wzdłużne (0°, 60°, 120°) wystające przed lufę (+Z),
   * - 1 prostopadła korona czołowa przy wylocie lufy (z = 0.03).
   */
  private createMultiPlaneFlashGeometry(): THREE.BufferGeometry {
    const sidePlanes = 3;
    const totalQuads = sidePlanes + 1;
    const positions = new Float32Array(totalQuads * 4 * 3);
    const uvs = new Float32Array(totalQuads * 4 * 2);
    const indices: number[] = [];

    for (let p = 0; p < sidePlanes; p++) {
      const angle = (p * Math.PI) / sidePlanes;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const halfW = 0.34;
      const len = 0.95;

      const ox = cosA * halfW;
      const oy = sinA * halfW;

      const vBase = p * 4;
      const pIdx = vBase * 3;
      const uIdx = vBase * 2;

      positions[pIdx] = -ox;
      positions[pIdx + 1] = -oy;
      positions[pIdx + 2] = -0.05;
      uvs[uIdx] = 0;
      uvs[uIdx + 1] = 0;

      positions[pIdx + 3] = ox;
      positions[pIdx + 4] = oy;
      positions[pIdx + 5] = -0.05;
      uvs[uIdx + 2] = 1;
      uvs[uIdx + 3] = 0;

      positions[pIdx + 6] = -ox;
      positions[pIdx + 7] = -oy;
      positions[pIdx + 8] = len;
      uvs[uIdx + 4] = 0;
      uvs[uIdx + 5] = 1;

      positions[pIdx + 9] = ox;
      positions[pIdx + 10] = oy;
      positions[pIdx + 11] = len;
      uvs[uIdx + 6] = 1;
      uvs[uIdx + 7] = 1;

      indices.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
    }

    // Korona czołowa (quad prostopadły do osi lufy)
    const cBase = sidePlanes * 4;
    const cpIdx = cBase * 3;
    const cuIdx = cBase * 2;
    const r = 0.42;

    positions[cpIdx] = -r;
    positions[cpIdx + 1] = -r;
    positions[cpIdx + 2] = 0.03;
    uvs[cuIdx] = -1;
    uvs[cuIdx + 1] = -1;

    positions[cpIdx + 3] = r;
    positions[cpIdx + 4] = -r;
    positions[cpIdx + 5] = 0.03;
    uvs[cuIdx + 2] = -1;
    uvs[cuIdx + 3] = -1;

    positions[cpIdx + 6] = -r;
    positions[cpIdx + 7] = r;
    positions[cpIdx + 8] = 0.03;
    uvs[cuIdx + 4] = -1;
    uvs[cuIdx + 5] = -1;

    positions[cpIdx + 9] = r;
    positions[cpIdx + 10] = r;
    positions[cpIdx + 11] = 0.03;
    uvs[cuIdx + 6] = -1;
    uvs[cuIdx + 7] = -1;

    indices.push(cBase, cBase + 1, cBase + 2, cBase + 1, cBase + 3, cBase + 2);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  private createMuzzleMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: 1 },
        uSeed: { value: 0 },
        uCoreHdr: { value: new THREE.Color(0.8, 0.96, 1.0) },
        uPlasmaHdr: { value: new THREE.Color(0.15, 0.68, 1.0) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vLocalPos;
        void main() {
          vUv = uv;
          vLocalPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uOpacity;
        uniform float uSeed;
        uniform vec3 uCoreHdr;
        uniform vec3 uPlasmaHdr;
        varying vec2 vUv;
        varying vec3 vLocalPos;
        ${SIMPLEX_NOISE_3D_GLSL}

        void main() {
          float intensity = 0.0;

          if (vUv.x < 0.0) {
            // Korona czołowa: gwiaździste promienie wokół osi lufy
            vec2 p = vLocalPos.xy / 0.42;
            float r = length(p);
            float angle = atan(p.y, p.x);
            float rays = 0.65 + 0.35 * cos(angle * 6.0 + uSeed * 4.0);
            float core = exp(-r * r * 6.5);
            float halo = smoothstep(1.0, 0.05, r) * rays * 0.65;
            intensity = core + halo;
          } else {
            // Płaszczyzny wzdłużne: stożkowy język ognia plazmowego
            float crossDist = abs(vUv.x * 2.0 - 1.0);
            float axial = vUv.y;
            float widthEnvelope = mix(1.0, 0.15, axial);
            float lateral = smoothstep(widthEnvelope, 0.0, crossDist);
            float n = snoise(vec3(axial * 7.5, crossDist * 3.0, uSeed)) * 0.5 + 0.5;
            float tipFade = smoothstep(1.0, 0.25, axial) * smoothstep(0.0, 0.05, axial);
            intensity = lateral * tipFade * (0.65 + 0.55 * n);
          }

          float alpha = intensity * uOpacity;
          if (alpha < 0.004) discard;
          vec3 col = mix(uPlasmaHdr, uCoreHdr, clamp(intensity * 0.95, 0.0, 1.0));
          gl_FragColor = vec4(col * intensity, alpha);
        }
      `),
    });
  }

  private acquireSlot(): MuzzleSlot {
    const free = this.slots.find((s) => !s.active);
    if (free) return free;

    const oldest = this.slots.reduce((prev, curr) => (curr.age > prev.age ? curr : prev));
    if (oldest.light) {
      oldest.light.userData.busy = false;
      oldest.light.intensity = 0;
      oldest.light = null;
    }
    return oldest;
  }

  private acquireLight(): THREE.PointLight | null {
    const free = this.lightPool.find((l) => !l.userData.busy);
    if (free) return free;

    let oldest: MuzzleSlot | null = null;
    for (const s of this.slots) {
      if (s.active && s.light && (!oldest || s.age > oldest.age)) {
        oldest = s;
      }
    }
    if (oldest && oldest.light) {
      const recycled = oldest.light;
      oldest.light = null;
      return recycled;
    }
    return null;
  }

  public spawn(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    style: LaserStyle = 'player',
    options?: MuzzleFlashOptions
  ): void {
    const slot = this.acquireSlot();
    const palette = LASER_PALETTES[style];
    const scale = options?.scale ?? (style === 'heavy' || style === 'overload' ? 1.35 : 0.95);

    slot.active = true;
    slot.age = 0;
    slot.duration = options?.duration ?? 0.095;
    slot.baseScale = scale;
    slot.seed = Math.random() * 100;

    if (direction.lengthSq() > 1e-6) {
      this.tmpDir.copy(direction).normalize();
    } else {
      this.tmpDir.set(0, 0, 1);
    }

    slot.mesh.position.copy(origin);
    slot.mesh.quaternion.setFromUnitVectors(UNIT_Z, this.tmpDir);
    this.tmpRollQuat.setFromAxisAngle(UNIT_Z, Math.random() * Math.PI * 2);
    slot.mesh.quaternion.multiply(this.tmpRollQuat);
    slot.mesh.scale.setScalar(scale);
    slot.mesh.visible = true;

    slot.material.uniforms.uOpacity.value = 1.0;
    slot.material.uniforms.uSeed.value = slot.seed;
    slot.material.uniforms.uCoreHdr.value.copy(palette.coreHdr);
    slot.material.uniforms.uPlasmaHdr.value.copy(palette.plasmaHdr);

    if (options?.withLight !== false) {
      const light = this.acquireLight();
      if (light) {
        light.color.copy(palette.lightColor);
        light.distance = 8.5 * scale;
        slot.baseLightIntensity = (14.0 * scale) * LIGHT_SCALE;
        light.intensity = slot.baseLightIntensity;
        light.position.copy(origin).addScaledVector(this.tmpDir, 0.22);
        light.userData.busy = true;
        slot.light = light;
      }
    }
  }

  public update(dt: number, elapsed: number): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;

      slot.age += dt;
      const t = THREE.MathUtils.clamp(slot.age / slot.duration, 0, 1);
      if (t >= 1) {
        slot.active = false;
        slot.mesh.visible = false;
        if (slot.light) {
          slot.light.userData.busy = false;
          slot.light.intensity = 0;
          slot.light = null;
        }
        continue;
      }

      const pulse = Math.sin(t * Math.PI * 0.85);
      slot.mesh.scale.setScalar(slot.baseScale * (0.75 + 0.45 * pulse));
      slot.material.uniforms.uOpacity.value = Math.pow(1 - t, 1.5);

      if (slot.light) {
        const flicker = 0.9 + 0.1 * Math.sin(elapsed * 75 + slot.seed);
        slot.light.intensity = slot.baseLightIntensity * Math.pow(1 - t, 2.4) * flicker;
      }
    }
  }

  public clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
      slot.mesh.visible = false;
      if (slot.light) {
        slot.light.userData.busy = false;
        slot.light.intensity = 0;
        slot.light = null;
      }
    }
  }

  public dispose(): void {
    this.clear();
    for (const light of this.lightPool) {
      this.scene.remove(light);
    }
    for (const slot of this.slots) {
      this.scene.remove(slot.mesh);
      slot.material.dispose();
    }
    this.sharedFlashGeo.dispose();
  }
}
