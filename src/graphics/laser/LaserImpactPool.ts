import { softShader, softColor } from '../effectIntensity';
import * as THREE from 'three';
import {
  LASER_PALETTES,
  SIMPLEX_NOISE_3D_GLSL,
  type LaserImpactOptions,
  type LaserImpactSurface,
  type LaserStyle,
} from './laserTypes';

const MAX_SPARKS = 512;
const MAX_DECALS = 48;

const SPARK_GRAVITY = 22.0;
const SPARK_DRAG = 2.2;
const FLOOR_Y = 0.025;

const UNIT_Y = new THREE.Vector3(0, 1, 0);
const UNIT_Z = new THREE.Vector3(0, 0, 1);

interface ScorchDecalSlot {
  active: boolean;
  age: number;
  duration: number;
  heatDuration: number;
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
}

export class LaserImpactPool {
  private readonly scene: THREE.Scene;

  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparkGeo: THREE.BoxGeometry;
  private readonly sparkMat: THREE.MeshBasicMaterial;
  private readonly sparkActive = new Uint8Array(MAX_SPARKS);
  private readonly sparkPx = new Float32Array(MAX_SPARKS);
  private readonly sparkPy = new Float32Array(MAX_SPARKS);
  private readonly sparkPz = new Float32Array(MAX_SPARKS);
  private readonly sparkVx = new Float32Array(MAX_SPARKS);
  private readonly sparkVy = new Float32Array(MAX_SPARKS);
  private readonly sparkVz = new Float32Array(MAX_SPARKS);
  private readonly sparkAge = new Float32Array(MAX_SPARKS);
  private readonly sparkLife = new Float32Array(MAX_SPARKS);
  private readonly sparkHotR = new Float32Array(MAX_SPARKS);
  private readonly sparkHotG = new Float32Array(MAX_SPARKS);
  private readonly sparkHotB = new Float32Array(MAX_SPARKS);
  private readonly sparkCoolR = new Float32Array(MAX_SPARKS);
  private readonly sparkCoolG = new Float32Array(MAX_SPARKS);
  private readonly sparkCoolB = new Float32Array(MAX_SPARKS);
  private readonly sparkScale = new Float32Array(MAX_SPARKS);
  private sparkCursor = 0;

  private readonly decals: ScorchDecalSlot[] = [];
  private readonly sharedDecalGeo: THREE.PlaneGeometry;
  private decalCursor = 0;

  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpVelDir = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.sparkGeo = new THREE.BoxGeometry(0.024, 0.024, 0.18);
    this.sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this.sparkMesh = new THREE.InstancedMesh(this.sparkGeo, this.sparkMat, MAX_SPARKS);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.count = 0;

    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkMesh.setColorAt(i, this.tmpColor.setRGB(1, 1, 1));
    }
    if (this.sparkMesh.instanceColor) {
      this.sparkMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    this.scene.add(this.sparkMesh);

    this.sharedDecalGeo = new THREE.PlaneGeometry(1, 1);
    this.sharedDecalGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < MAX_DECALS; i++) {
      const material = this.createDecalMaterial();
      const mesh = new THREE.Mesh(this.sharedDecalGeo, material);
      mesh.visible = false;
      this.scene.add(mesh);

      this.decals.push({
        active: false,
        age: 0,
        duration: 4.6,
        heatDuration: 1.5,
        mesh,
        material,
      });
    }
  }

  private createDecalMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      uniforms: {
        uOpacity: { value: 1 },
        uHeat: { value: 1 },
        uSeed: { value: 0 },
        uEmberHdr: { value: new THREE.Color(0.96, 0.56, 0.1) },
        uCoreHdr: { value: new THREE.Color(1.0, 0.93, 0.62) },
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
        uniform float uHeat;
        uniform float uSeed;
        uniform vec3 uEmberHdr;
        uniform vec3 uCoreHdr;
        varying vec2 vUv;
        ${SIMPLEX_NOISE_3D_GLSL}

        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;

          float n = fbm3(vec3(p * 3.8, uSeed)) * 0.5 + 0.5;
          float edgeMask = smoothstep(0.95, 0.32, r + (n - 0.5) * 0.34);
          if (edgeMask < 0.005) discard;

          vec3 charColor = vec3(0.025, 0.022, 0.024);
          float crackPattern = smoothstep(0.46, 0.78, n) * smoothstep(0.82, 0.05, r);
          float hotCenter = smoothstep(0.55, 0.0, r);

          float glowMask = (crackPattern * 0.85 + hotCenter * 0.65) * uHeat;
          vec3 glowCol = mix(uEmberHdr, uCoreHdr, clamp(uHeat * hotCenter, 0.0, 1.0));

          vec3 finalCol = mix(charColor, glowCol, clamp(glowMask, 0.0, 1.0));
          float alpha = edgeMask * uOpacity * (0.86 + 0.14 * glowMask);
          gl_FragColor = vec4(finalCol, alpha);
        }
      `),
    });
  }

  public spawnImpact(
    position: THREE.Vector3,
    normal?: THREE.Vector3,
    style: LaserStyle = 'player',
    surface?: LaserImpactSurface,
    options?: LaserImpactOptions
  ): void {
    const isCharacter = surface === 'character';
    const intensity = options?.intensity ?? (isCharacter ? 1.15 : 1.0);
    const sparkCount = options?.sparkCount ?? Math.round((isCharacter ? 18 : 14) * intensity);
    const decalRadius = options?.decalRadius ?? 0.52 * intensity;
    const shouldSpawnDecal = options?.withDecal ?? !isCharacter;

    if (normal && normal.lengthSq() > 1e-6) {
      this.tmpNormal.copy(normal).normalize();
    } else {
      this.tmpNormal.set(0, 1, 0);
    }

    this.spawnSparks(position, this.tmpNormal, sparkCount, style, intensity);

    if (shouldSpawnDecal) {
      this.spawnScorchDecal(position, this.tmpNormal, style, decalRadius);
    }
  }

  public spawnSparks(
    origin: THREE.Vector3,
    normal?: THREE.Vector3,
    count = 14,
    style: LaserStyle = 'player',
    speedScale = 1.0
  ): void {
    const palette = LASER_PALETTES[style];
    if (normal && normal.lengthSq() > 1e-6) {
      this.tmpNormal.copy(normal).normalize();
    } else {
      this.tmpNormal.set(0, 1, 0);
    }

    for (let n = 0; n < count; n++) {
      const idx = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;

      const theta = Math.random() * Math.PI * 2;
      const spread = 0.35 + Math.random() * 0.85;
      const rx = Math.cos(theta) * spread;
      const rz = Math.sin(theta) * spread;

      const speed = (4.5 + Math.random() * 8.5) * speedScale;
      const vx = (this.tmpNormal.x * (0.7 + Math.random() * 0.6) + rx) * speed;
      const vy = (Math.abs(this.tmpNormal.y) * (0.65 + Math.random() * 0.75) + 0.35) * speed;
      const vz = (this.tmpNormal.z * (0.7 + Math.random() * 0.6) + rz) * speed;

      this.sparkActive[idx] = 1;
      this.sparkPx[idx] = origin.x + (Math.random() - 0.5) * 0.06;
      this.sparkPy[idx] = Math.max(FLOOR_Y, origin.y + 0.03);
      this.sparkPz[idx] = origin.z + (Math.random() - 0.5) * 0.06;

      this.sparkVx[idx] = vx;
      this.sparkVy[idx] = vy;
      this.sparkVz[idx] = vz;

      this.sparkAge[idx] = 0;
      this.sparkLife[idx] = 0.28 + Math.random() * 0.38;
      this.sparkScale[idx] = 0.7 + Math.random() * 0.65;

      this.sparkHotR[idx] = palette.sparkHdr.r;
      this.sparkHotG[idx] = palette.sparkHdr.g;
      this.sparkHotB[idx] = palette.sparkHdr.b;

      this.sparkCoolR[idx] = palette.emberHdr.r;
      this.sparkCoolG[idx] = palette.emberHdr.g;
      this.sparkCoolB[idx] = palette.emberHdr.b;
    }
  }

  public spawnScorchDecal(
    position: THREE.Vector3,
    normal?: THREE.Vector3,
    style: LaserStyle = 'player',
    radius = 0.52
  ): void {
    const slotIdx = this.decalCursor;
    this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
    const slot = this.decals[slotIdx];

    if (normal && normal.lengthSq() > 1e-6) {
      this.tmpNormal.copy(normal).normalize();
    } else {
      this.tmpNormal.set(0, 1, 0);
    }

    const palette = LASER_PALETTES[style];
    slot.active = true;
    slot.age = 0;
    slot.duration = 4.6;
    slot.heatDuration = 1.45;

    const layerOffset = 0.014 + (slotIdx % 8) * 0.0012;
    slot.mesh.position.copy(position).addScaledVector(this.tmpNormal, layerOffset);
    slot.mesh.quaternion.setFromUnitVectors(UNIT_Y, this.tmpNormal);
    slot.mesh.rotateY(Math.random() * Math.PI * 2);
    slot.mesh.scale.setScalar(radius * 2.0);
    slot.mesh.visible = true;

    slot.material.uniforms.uOpacity.value = 0.95;
    slot.material.uniforms.uHeat.value = 1.0;
    slot.material.uniforms.uSeed.value = Math.random() * 100;
    slot.material.uniforms.uEmberHdr.value.copy(palette.emberHdr);
    slot.material.uniforms.uCoreHdr.value.copy(palette.coreHdr);
  }

  public update(dt: number): void {
    this.updateSparks(dt);
    this.updateDecals(dt);
  }

  private updateSparks(dt: number): void {
    const dragFactor = Math.exp(-SPARK_DRAG * dt);
    let visibleCount = 0;

    for (let i = 0; i < MAX_SPARKS; i++) {
      if (this.sparkActive[i] === 0) continue;

      const age = this.sparkAge[i] + dt;
      const life = this.sparkLife[i];
      if (age >= life) {
        this.sparkActive[i] = 0;
        continue;
      }
      this.sparkAge[i] = age;

      let vx = this.sparkVx[i] * dragFactor;
      let vy = (this.sparkVy[i] - SPARK_GRAVITY * dt) * dragFactor;
      let vz = this.sparkVz[i] * dragFactor;

      let px = this.sparkPx[i] + vx * dt;
      let py = this.sparkPy[i] + vy * dt;
      let pz = this.sparkPz[i] + vz * dt;

      if (py <= FLOOR_Y && vy < 0) {
        py = FLOOR_Y;
        vy = -vy * 0.46;
        vx *= 0.72;
        vz *= 0.72;
      }

      this.sparkPx[i] = px;
      this.sparkPy[i] = py;
      this.sparkPz[i] = pz;
      this.sparkVx[i] = vx;
      this.sparkVy[i] = vy;
      this.sparkVz[i] = vz;

      const t = age / life;
      const fade = 1.0 - t * t;
      const speedSq = vx * vx + vy * vy + vz * vz;
      const speed = Math.sqrt(speedSq);

      if (speed > 1e-4) {
        this.tmpVelDir.set(vx / speed, vy / speed, vz / speed);
        this.tmpQuat.setFromUnitVectors(UNIT_Z, this.tmpVelDir);
      } else {
        this.tmpQuat.identity();
      }

      const thickness = this.sparkScale[i] * fade;
      const stretch = THREE.MathUtils.clamp(speed * 0.085, 0.25, 2.4) * this.sparkScale[i] * fade;

      this.tmpPos.set(px, py, pz);
      this.tmpScale.set(thickness, thickness, stretch);
      this.tmpMat4.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.sparkMesh.setMatrixAt(visibleCount, this.tmpMat4);

      const coolT = THREE.MathUtils.smoothstep(t, 0.12, 0.85);
      const r = THREE.MathUtils.lerp(this.sparkHotR[i], this.sparkCoolR[i], coolT) * fade;
      const g = THREE.MathUtils.lerp(this.sparkHotG[i], this.sparkCoolG[i], coolT) * fade;
      const b = THREE.MathUtils.lerp(this.sparkHotB[i], this.sparkCoolB[i], coolT) * fade;

      this.tmpColor.setRGB(r, g, b);
      this.sparkMesh.setColorAt(visibleCount, softColor(this.tmpColor));

      visibleCount++;
    }

    this.sparkMesh.count = visibleCount;
    if (visibleCount > 0) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) {
        this.sparkMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private updateDecals(dt: number): void {
    for (const slot of this.decals) {
      if (!slot.active) continue;

      slot.age += dt;
      if (slot.age >= slot.duration) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      const heatT = THREE.MathUtils.clamp(slot.age / slot.heatDuration, 0, 1);
      slot.material.uniforms.uHeat.value = Math.pow(1 - heatT, 2.2);

      const fadeStart = slot.duration * 0.55;
      if (slot.age > fadeStart) {
        const fadeT = (slot.age - fadeStart) / (slot.duration - fadeStart);
        slot.material.uniforms.uOpacity.value = 0.95 * (1 - fadeT);
      }
    }
  }

  public clear(): void {
    this.sparkActive.fill(0);
    this.sparkMesh.count = 0;
    for (const decal of this.decals) {
      decal.active = false;
      decal.mesh.visible = false;
    }
  }

  public dispose(): void {
    this.clear();

    this.scene.remove(this.sparkMesh);
    this.sparkGeo.dispose();
    this.sparkMat.dispose();

    for (const decal of this.decals) {
      this.scene.remove(decal.mesh);
      decal.material.dispose();
    }
    this.sharedDecalGeo.dispose();
  }
}
