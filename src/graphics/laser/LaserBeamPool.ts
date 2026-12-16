import { softShader } from '../effectIntensity';
import * as THREE from 'three';
import {
  LASER_PALETTES,
  ownerToLaserStyle,
  SIMPLEX_NOISE_3D_GLSL,
  type LaserBeamHandle,
  type LaserBeamOptions,
  type LaserOwner,
  type LaserStyle,
} from './laserTypes';

const MAX_BEAMS = 48;
const UNIT_Z = new THREE.Vector3(0, 0, 1);

interface BeamSlot {
  id: number;
  active: boolean;
  manual: boolean;
  age: number;
  duration: number;
  length: number;
  baseThickness: number;
  seed: number;

  group: THREE.Group;
  coreMesh: THREE.Mesh;
  coreMat: THREE.ShaderMaterial;
  plasmaMesh: THREE.Mesh;
  plasmaMat: THREE.ShaderMaterial;
}

export class LaserBeamPool {
  private readonly scene: THREE.Scene;
  private readonly slots: BeamSlot[] = [];
  private readonly sharedCoreGeo: THREE.BufferGeometry;
  private readonly sharedPlasmaGeo: THREE.BufferGeometry;
  private readonly tmpDir = new THREE.Vector3();
  private nextId = 1;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.sharedCoreGeo = this.createStarBeamGeometry(0.068);
    this.sharedPlasmaGeo = this.createStarBeamGeometry(0.24);

    for (let i = 0; i < MAX_BEAMS; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const coreMat = this.createCoreMaterial();
      const coreMesh = new THREE.Mesh(this.sharedCoreGeo, coreMat);
      coreMesh.frustumCulled = false;

      const plasmaMat = this.createPlasmaMaterial();
      const plasmaMesh = new THREE.Mesh(this.sharedPlasmaGeo, plasmaMat);
      plasmaMesh.frustumCulled = false;

      group.add(plasmaMesh, coreMesh);
      this.scene.add(group);

      this.slots.push({
        id: 0,
        active: false,
        manual: false,
        age: 0,
        duration: 0.16,
        length: 1,
        baseThickness: 1,
        seed: 0,
        group,
        coreMesh,
        coreMat,
        plasmaMesh,
        plasmaMat,
      });
    }
  }

  private createStarBeamGeometry(width: number): THREE.BufferGeometry {
    const halfW = width * 0.5;
    const planeCount = 3;
    const positions = new Float32Array(planeCount * 4 * 3);
    const uvs = new Float32Array(planeCount * 4 * 2);
    const indices: number[] = [];

    for (let p = 0; p < planeCount; p++) {
      const angle = (p * Math.PI) / planeCount;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      const ox = cosA * halfW;
      const oy = sinA * halfW;

      const vBase = p * 4;
      const pIdx = vBase * 3;
      const uIdx = vBase * 2;

      positions[pIdx] = -ox;
      positions[pIdx + 1] = -oy;
      positions[pIdx + 2] = 0;
      uvs[uIdx] = 0;
      uvs[uIdx + 1] = 0;

      positions[pIdx + 3] = ox;
      positions[pIdx + 4] = oy;
      positions[pIdx + 5] = 0;
      uvs[uIdx + 2] = 1;
      uvs[uIdx + 3] = 0;

      positions[pIdx + 6] = -ox;
      positions[pIdx + 7] = -oy;
      positions[pIdx + 8] = 1;
      uvs[uIdx + 4] = 0;
      uvs[uIdx + 5] = 1;

      positions[pIdx + 9] = ox;
      positions[pIdx + 10] = oy;
      positions[pIdx + 11] = 1;
      uvs[uIdx + 6] = 1;
      uvs[uIdx + 7] = 1;

      indices.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  private createCoreMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: 1 },
        uTime: { value: 0 },
        uLength: { value: 1 },
        uCoreHdr: { value: new THREE.Color(0.8, 0.96, 1.0) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uOpacity;
        uniform float uTime;
        uniform float uLength;
        uniform vec3 uCoreHdr;
        varying vec2 vUv;

        void main() {
          float crossDist = abs(vUv.x * 2.0 - 1.0);
          float radial = exp(-crossDist * crossDist * 5.2);
          float endTaper = smoothstep(0.0, 0.02, vUv.y) * smoothstep(1.0, 0.96, vUv.y);
          float pulse = 0.88 + 0.12 * sin(vUv.y * uLength * 3.5 - uTime * 42.0);
          float alpha = radial * endTaper * uOpacity;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(uCoreHdr * pulse * radial, alpha);
        }
      `),
    });
  }

  private createPlasmaMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uOpacity: { value: 1 },
        uTime: { value: 0 },
        uLength: { value: 1 },
        uSeed: { value: 0 },
        uPlasmaHdr: { value: new THREE.Color(0.15, 0.68, 1.0) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uOpacity;
        uniform float uTime;
        uniform float uLength;
        uniform float uSeed;
        uniform vec3 uPlasmaHdr;
        varying vec2 vUv;
        ${SIMPLEX_NOISE_3D_GLSL}

        void main() {
          float crossDist = abs(vUv.x * 2.0 - 1.0);
          float softEdge = smoothstep(1.0, 0.12, crossDist);
          float uvScroll = vUv.y * max(1.0, uLength * 0.55) - uTime * 16.0;
          float n1 = snoise(vec3(uvScroll * 2.4, vUv.x * 2.8, uSeed)) * 0.5 + 0.5;
          float n2 = snoise(vec3(uvScroll * 5.2 + 3.1, vUv.x * 4.5, uSeed * 1.7)) * 0.5 + 0.5;
          float plasmaRibbon = mix(0.45, 1.25, n1 * 0.65 + n2 * 0.35);

          float endTaper = smoothstep(0.0, 0.035, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
          float alpha = softEdge * endTaper * plasmaRibbon * uOpacity * 0.78;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(uPlasmaHdr * plasmaRibbon, alpha);
        }
      `),
    });
  }

  private acquireSlot(): BeamSlot {
    const free = this.slots.find((s) => !s.active);
    if (free) return free;
    const nonManual = this.slots.filter((s) => !s.manual);
    const pool = nonManual.length > 0 ? nonManual : this.slots;
    return pool.reduce((prev, curr) => (curr.age > prev.age ? curr : prev));
  }

  private configureSlot(
    slot: BeamSlot,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    length: number,
    style: LaserStyle,
    manual: boolean,
    options?: LaserBeamOptions
  ): void {
    const palette = LASER_PALETTES[style];
    const thickness =
      options?.thickness ?? (style === 'heavy' || style === 'overload' ? 1.45 : 1.0);

    if (direction.lengthSq() > 1e-6) {
      this.tmpDir.copy(direction).normalize();
    } else {
      this.tmpDir.set(0, 0, 1);
    }

    slot.id = this.nextId++;
    slot.active = true;
    slot.manual = manual;
    slot.age = 0;
    slot.duration = options?.duration ?? (style === 'heavy' ? 0.24 : 0.16);
    slot.length = Math.max(0.02, length);
    slot.baseThickness = thickness;
    slot.seed = Math.random() * 100;

    slot.group.position.copy(origin);
    slot.group.quaternion.setFromUnitVectors(UNIT_Z, this.tmpDir);
    slot.group.scale.set(thickness, thickness, slot.length);
    slot.coreMesh.scale.set(1, 1, 1);
    slot.plasmaMesh.scale.set(1, 1, 1);
    slot.group.visible = true;

    slot.coreMat.uniforms.uOpacity.value = 1.0;
    slot.coreMat.uniforms.uLength.value = slot.length;
    slot.coreMat.uniforms.uCoreHdr.value.copy(palette.coreHdr);

    slot.plasmaMat.uniforms.uOpacity.value = 1.0;
    slot.plasmaMat.uniforms.uLength.value = slot.length;
    slot.plasmaMat.uniforms.uSeed.value = slot.seed;
    slot.plasmaMat.uniforms.uPlasmaHdr.value.copy(palette.plasmaHdr);
  }

  public acquireBeam(
    owner: LaserOwner,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    length: number,
    options?: LaserBeamOptions
  ): LaserBeamHandle {
    const slot = this.acquireSlot();
    const style = options?.style ?? ownerToLaserStyle(owner);
    this.configureSlot(slot, origin, direction, length, style, true, options);

    return {
      id: slot.id,
      owner,
      active: true,
    };
  }

  public updateBeam(
    handle: LaserBeamHandle,
    position: THREE.Vector3,
    direction: THREE.Vector3,
    length: number
  ): void {
    if (!handle.active) return;
    const slot = this.slots.find((s) => s.active && s.id === handle.id);
    if (!slot) return;

    slot.length = Math.max(0.02, length);
    slot.group.position.copy(position);

    if (direction.lengthSq() > 1e-6) {
      this.tmpDir.copy(direction).normalize();
      slot.group.quaternion.setFromUnitVectors(UNIT_Z, this.tmpDir);
    }

    slot.group.scale.set(slot.baseThickness, slot.baseThickness, slot.length);
    slot.coreMat.uniforms.uLength.value = slot.length;
    slot.plasmaMat.uniforms.uLength.value = slot.length;
  }

  public releaseBeam(handle: LaserBeamHandle): void {
    if (!handle.active) return;
    handle.active = false;
    const slot = this.slots.find((s) => s.active && s.id === handle.id);
    if (slot) {
      slot.manual = false;
      slot.age = 0;
      slot.duration = 0.045;
    }
  }

  public spawn(
    start: THREE.Vector3,
    end: THREE.Vector3,
    style: LaserStyle = 'player',
    options?: LaserBeamOptions
  ): void {
    this.tmpDir.subVectors(end, start);
    const length = this.tmpDir.length();
    if (length < 0.02) return;
    this.tmpDir.divideScalar(length);

    const slot = this.acquireSlot();
    this.configureSlot(slot, start, this.tmpDir, length, style, false, options);
  }

  public update(dt: number, elapsed: number): void {
    for (const slot of this.slots) {
      if (!slot.active) continue;

      slot.coreMat.uniforms.uTime.value = elapsed;
      slot.plasmaMat.uniforms.uTime.value = elapsed;

      if (slot.manual) {
        slot.age += dt;
        const pulse = 0.94 + 0.06 * Math.sin(elapsed * 55 + slot.seed);
        slot.coreMat.uniforms.uOpacity.value = pulse;
        slot.plasmaMat.uniforms.uOpacity.value = 0.92;
        continue;
      }

      slot.age += dt;
      const t = THREE.MathUtils.clamp(slot.age / slot.duration, 0, 1);
      if (t >= 1) {
        slot.active = false;
        slot.group.visible = false;
        continue;
      }

      const fade = Math.pow(1 - t, 1.65);
      const coreWidth = slot.baseThickness * (1.0 - t * 0.65);
      const plasmaWidth = slot.baseThickness * (1.0 + t * 0.45);

      slot.coreMesh.scale.set(coreWidth / slot.baseThickness, coreWidth / slot.baseThickness, 1);
      slot.plasmaMesh.scale.set(
        plasmaWidth / slot.baseThickness,
        plasmaWidth / slot.baseThickness,
        1
      );

      slot.coreMat.uniforms.uOpacity.value = fade;
      slot.plasmaMat.uniforms.uOpacity.value = fade * 0.9;
    }
  }

  public clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
      slot.manual = false;
      slot.group.visible = false;
    }
  }

  public dispose(): void {
    this.clear();
    for (const slot of this.slots) {
      this.scene.remove(slot.group);
      slot.coreMat.dispose();
      slot.plasmaMat.dispose();
    }
    this.sharedCoreGeo.dispose();
    this.sharedPlasmaGeo.dispose();
  }
}
