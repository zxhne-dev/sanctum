import { softShader, softColor } from '../effectIntensity';
import * as THREE from 'three';
import {
  EXPLOSIVE_PALETTES,
  ownerToExplosiveStyle,
  SIMPLEX_NOISE_3D_GLSL,
  type ExplosiveOwner,
  type ExplosiveProjectileHandle,
  type ExplosiveStyle,
  type WarheadHandle,
  type WarheadSpawnOptions,
} from './explosiveTypes';

const MAX_WARHEADS = 24;
const TRAIL_SEGMENTS = 26;

interface WarheadSlot {
  id: number;
  active: boolean;
  manual: boolean;
  fadingTrail: boolean;
  fadeTimer: number;
  fadeDuration: number;
  age: number;
  maxLifetime: number;
  gravity: number;
  style: ExplosiveStyle;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  onImpact?: (pos: THREE.Vector3) => void;

  mesh: THREE.Group;
  thrusterMat: THREE.MeshBasicMaterial;
  trailMesh: THREE.Mesh;
  trailGeo: THREE.BufferGeometry;
  trailMat: THREE.ShaderMaterial;
  trailPositions: Float32Array;
  trailUvs: Float32Array;
  history: THREE.Vector3[];
  sampleAccum: number;
}

export class ExplosiveWarheadPool {
  private readonly scene: THREE.Scene;
  private readonly slots: WarheadSlot[] = [];
  private readonly onTriggerExplosion: (pos: THREE.Vector3, style: ExplosiveStyle) => void;
  private nextId = 1;

  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpTangent = new THREE.Vector3();
  private readonly tmpToCam = new THREE.Vector3();
  private readonly tmpSide = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    onTriggerExplosion: (pos: THREE.Vector3, style: ExplosiveStyle) => void
  ) {
    this.scene = scene;
    this.onTriggerExplosion = onTriggerExplosion;

    const bodyGeo = new THREE.CylinderGeometry(0.032, 0.044, 0.28, 8);
    bodyGeo.rotateX(Math.PI / 2);
    const noseGeo = new THREE.ConeGeometry(0.032, 0.11, 8);
    noseGeo.rotateX(Math.PI / 2);
    const thrusterGeo = new THREE.SphereGeometry(0.046, 8, 8);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x242834,
      metalness: 0.85,
      roughness: 0.28,
    });
    const noseMat = new THREE.MeshStandardMaterial({
      color: 0xb88635,
      metalness: 0.9,
      roughness: 0.22,
    });

    for (let i = 0; i < MAX_WARHEADS; i++) {
      const mesh = new THREE.Group();
      mesh.visible = false;

      const body = new THREE.Mesh(bodyGeo, bodyMat);
      const nose = new THREE.Mesh(noseGeo, noseMat);
      nose.position.z = 0.195;

      const thrusterMat = new THREE.MeshBasicMaterial({
        color: 0xffaa33,
      });
      const thruster = new THREE.Mesh(thrusterGeo, thrusterMat);
      thruster.position.z = -0.15;
      thruster.scale.set(0.9, 0.9, 1.8);

      mesh.add(body, nose, thruster);
      this.scene.add(mesh);

      const { trailMesh, trailGeo, trailMat, trailPositions, trailUvs } =
        this.createRibbonMesh();
      this.scene.add(trailMesh);

      const history: THREE.Vector3[] = [];
      for (let p = 0; p < TRAIL_SEGMENTS; p++) {
        history.push(new THREE.Vector3());
      }

      this.slots.push({
        id: 0,
        active: false,
        manual: false,
        fadingTrail: false,
        fadeTimer: 0,
        fadeDuration: 0.45,
        age: 0,
        maxLifetime: 3.0,
        gravity: 0,
        style: 'rocket',
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        mesh,
        thrusterMat,
        trailMesh,
        trailGeo,
        trailMat,
        trailPositions,
        trailUvs,
        history,
        sampleAccum: 0,
      });
    }
  }

  private createRibbonMesh(): {
    trailMesh: THREE.Mesh;
    trailGeo: THREE.BufferGeometry;
    trailMat: THREE.ShaderMaterial;
    trailPositions: Float32Array;
    trailUvs: Float32Array;
  } {
    const vertCount = TRAIL_SEGMENTS * 2;
    const trailPositions = new Float32Array(vertCount * 3);
    const trailUvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let i = 0; i < TRAIL_SEGMENTS; i++) {
      const u = i / (TRAIL_SEGMENTS - 1);
      trailUvs[i * 4] = u;
      trailUvs[i * 4 + 1] = 0;
      trailUvs[i * 4 + 2] = u;
      trailUvs[i * 4 + 3] = 1;

      if (i < TRAIL_SEGMENTS - 1) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
    trailGeo.setAttribute('uv', new THREE.BufferAttribute(trailUvs, 2));
    trailGeo.setIndex(indices);

    const trailMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 1 },
        uFlameHdr: { value: new THREE.Color(1, 0.5, 0.15) },
        uSmokeColor: { value: new THREE.Color(0.15, 0.14, 0.13) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uFlameHdr;
        uniform vec3 uSmokeColor;
        varying vec2 vUv;
        ${SIMPLEX_NOISE_3D_GLSL}

        void main() {
          float crossEdge = 1.0 - abs(vUv.y * 2.0 - 1.0);
          float softEdge = smoothstep(0.0, 0.55, crossEdge);
          float n = snoise(vec3(vUv.x * 9.0 - uTime * 7.5, vUv.y * 3.5, uTime * 1.4)) * 0.5 + 0.5;
          float coreHot = smoothstep(0.32, 0.0, vUv.x) * softEdge;
          float lengthFade = smoothstep(1.0, 0.08, vUv.x) * smoothstep(0.0, 0.03, vUv.x);

          vec3 col = mix(uSmokeColor * (0.75 + 0.45 * n), uFlameHdr, coreHot);
          float alpha = softEdge * lengthFade * (0.42 + 0.38 * n + coreHot * 0.5) * uOpacity;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `),
    });

    const trailMesh = new THREE.Mesh(trailGeo, trailMat);
    trailMesh.visible = false;
    trailMesh.frustumCulled = false;

    return { trailMesh, trailGeo, trailMat, trailPositions, trailUvs };
  }

  private allocateSlot(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    style: ExplosiveStyle,
    manual: boolean
  ): WarheadSlot {
    const slot =
      this.slots.find((s) => !s.active && !s.fadingTrail) ??
      this.slots.find((s) => !s.active) ??
      this.slots[0];

    const palette = EXPLOSIVE_PALETTES[style];
    slot.id = this.nextId++;
    slot.active = true;
    slot.manual = manual;
    slot.fadingTrail = false;
    slot.fadeTimer = 0;
    slot.age = 0;
    slot.style = style;
    slot.position.copy(origin);
    slot.sampleAccum = 0;

    for (let i = 0; i < TRAIL_SEGMENTS; i++) {
      slot.history[i].copy(origin);
    }

    softColor(slot.thrusterMat.color.copy(palette.coreHdr));
    slot.trailMat.uniforms.uFlameHdr.value.copy(palette.trailHdr);
    slot.trailMat.uniforms.uSmokeColor.value.copy(palette.smokeColor);
    slot.trailMat.uniforms.uOpacity.value = 1.0;

    slot.mesh.position.copy(origin);
    if (direction.lengthSq() > 1e-6) {
      this.tmpForward.copy(direction).normalize();
      slot.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.tmpForward);
    }
    slot.mesh.visible = true;
    slot.trailMesh.visible = true;

    return slot;
  }

  public acquireProjectile(
    owner: ExplosiveOwner,
    origin: THREE.Vector3,
    direction: THREE.Vector3
  ): ExplosiveProjectileHandle {
    const style = ownerToExplosiveStyle(owner);
    const slot = this.allocateSlot(origin, direction, style, true);
    slot.velocity.copy(direction).normalize().multiplyScalar(24);
    slot.maxLifetime = 10;
    slot.gravity = 0;
    slot.onImpact = undefined;

    return {
      id: slot.id,
      owner,
      active: true,
    };
  }

  public updateProjectile(
    handle: ExplosiveProjectileHandle,
    position: THREE.Vector3,
    direction: THREE.Vector3,
    dt: number
  ): void {
    if (!handle.active) return;
    const slot = this.slots.find((s) => s.active && s.id === handle.id);
    if (!slot) return;

    slot.age += dt;
    slot.position.copy(position);
    slot.mesh.position.copy(position);

    if (direction.lengthSq() > 1e-6) {
      this.tmpForward.copy(direction).normalize();
      slot.velocity.copy(this.tmpForward).multiplyScalar(24);
      slot.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.tmpForward);
    }

    slot.history[0].copy(position);
    slot.sampleAccum += dt;
    if (slot.sampleAccum >= 0.014) {
      slot.sampleAccum = 0;
      for (let i = TRAIL_SEGMENTS - 1; i >= 1; i--) {
        slot.history[i].copy(slot.history[i - 1]);
      }
    }
  }

  public releaseProjectile(handle: ExplosiveProjectileHandle, _detonate = false): void {
    if (!handle.active) return;
    handle.active = false;
    const slot = this.slots.find((s) => s.active && s.id === handle.id);
    if (slot) {
      slot.active = false;
      slot.manual = false;
      slot.fadingTrail = true;
      slot.fadeTimer = 0;
      slot.mesh.visible = false;
    }
  }

  public spawn(options: WarheadSpawnOptions): WarheadHandle {
    const style = options.style ?? 'rocket';
    const slot = this.allocateSlot(options.origin, options.direction, style, false);
    const id = slot.id;

    slot.maxLifetime = options.maxLifetime ?? 3.2;
    slot.gravity = options.gravity ?? 0;
    slot.velocity.copy(options.direction).normalize().multiplyScalar(options.speed);
    slot.onImpact = options.onImpact;

    return {
      id,
      position: slot.position,
      velocity: slot.velocity,
      get active() {
        return slot.active && slot.id === id;
      },
      detonate: () => {
        if (slot.active && slot.id === id) {
          this.detonateSlot(slot);
        }
      },
      cancel: () => {
        if (slot.active && slot.id === id) {
          slot.active = false;
          slot.fadingTrail = true;
          slot.fadeTimer = 0;
          slot.mesh.visible = false;
        }
      },
    };
  }

  private detonateSlot(slot: WarheadSlot): void {
    slot.active = false;
    slot.manual = false;
    slot.fadingTrail = true;
    slot.fadeTimer = 0;
    slot.mesh.visible = false;

    const impactPos = slot.position.clone();
    this.onTriggerExplosion(impactPos, slot.style);
    slot.onImpact?.(impactPos);
  }

  public update(dt: number, elapsed: number, cameraPosition: THREE.Vector3): void {
    for (const slot of this.slots) {
      if (!slot.active && !slot.fadingTrail) continue;

      slot.trailMat.uniforms.uTime.value = elapsed;

      if (slot.active && !slot.manual) {
        slot.age += dt;
        slot.velocity.y -= slot.gravity * dt;
        slot.position.addScaledVector(slot.velocity, dt);

        slot.mesh.position.copy(slot.position);
        const speedSq = slot.velocity.lengthSq();
        if (speedSq > 1e-4) {
          this.tmpForward.copy(slot.velocity).normalize();
          slot.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.tmpForward);
        }

        slot.history[0].copy(slot.position);
        slot.sampleAccum += dt;
        if (slot.sampleAccum >= 0.014) {
          slot.sampleAccum = 0;
          for (let i = TRAIL_SEGMENTS - 1; i >= 1; i--) {
            slot.history[i].copy(slot.history[i - 1]);
          }
        }

        if (slot.position.y <= 0.05 || slot.age >= slot.maxLifetime) {
          if (slot.position.y <= 0.05) slot.position.y = 0.05;
          this.detonateSlot(slot);
        }
      } else if (slot.fadingTrail) {
        slot.fadeTimer += dt;
        const fadeT = THREE.MathUtils.clamp(slot.fadeTimer / slot.fadeDuration, 0, 1);
        slot.trailMat.uniforms.uOpacity.value = 1 - fadeT;
        if (fadeT >= 1) {
          slot.fadingTrail = false;
          slot.trailMesh.visible = false;
          continue;
        }
      }

      this.rebuildRibbonGeometry(slot, cameraPosition);
    }
  }

  private rebuildRibbonGeometry(slot: WarheadSlot, cameraPosition: THREE.Vector3): void {
    const posArr = slot.trailPositions;
    const baseWidth = slot.style === 'artillery' ? 0.14 : 0.095;

    for (let i = 0; i < TRAIL_SEGMENTS; i++) {
      const pCurr = slot.history[i];
      const pPrev = slot.history[Math.max(0, i - 1)];
      const pNext = slot.history[Math.min(TRAIL_SEGMENTS - 1, i + 1)];

      this.tmpTangent.subVectors(pPrev, pNext);
      if (this.tmpTangent.lengthSq() < 1e-6) {
        this.tmpTangent.copy(slot.velocity);
      }
      if (this.tmpTangent.lengthSq() < 1e-6) {
        this.tmpTangent.set(0, 0, 1);
      } else {
        this.tmpTangent.normalize();
      }

      this.tmpToCam.subVectors(cameraPosition, pCurr);
      if (this.tmpToCam.lengthSq() < 1e-6) {
        this.tmpToCam.set(0, 1, 0);
      } else {
        this.tmpToCam.normalize();
      }

      this.tmpSide.crossVectors(this.tmpTangent, this.tmpToCam);
      if (this.tmpSide.lengthSq() < 1e-6) {
        this.tmpSide.set(1, 0, 0);
      } else {
        this.tmpSide.normalize();
      }

      const ageFrac = i / (TRAIL_SEGMENTS - 1);
      const halfWidth = baseWidth * (0.45 + ageFrac * 1.85);

      const vIdx = i * 6;
      posArr[vIdx] = pCurr.x - this.tmpSide.x * halfWidth;
      posArr[vIdx + 1] = pCurr.y - this.tmpSide.y * halfWidth;
      posArr[vIdx + 2] = pCurr.z - this.tmpSide.z * halfWidth;

      posArr[vIdx + 3] = pCurr.x + this.tmpSide.x * halfWidth;
      posArr[vIdx + 4] = pCurr.y + this.tmpSide.y * halfWidth;
      posArr[vIdx + 5] = pCurr.z + this.tmpSide.z * halfWidth;
    }

    const posAttr = slot.trailGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
  }

  public clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
      slot.manual = false;
      slot.fadingTrail = false;
      slot.mesh.visible = false;
      slot.trailMesh.visible = false;
    }
  }

  public dispose(): void {
    for (const slot of this.slots) {
      this.scene.remove(slot.mesh);
      this.scene.remove(slot.trailMesh);
      slot.thrusterMat.dispose();
      slot.trailGeo.dispose();
      slot.trailMat.dispose();
    }
  }
}
