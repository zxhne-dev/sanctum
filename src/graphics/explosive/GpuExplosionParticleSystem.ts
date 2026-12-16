import { softShader } from '../effectIntensity';
import * as THREE from 'three';
import { EXPLOSIVE_PALETTES, type ExplosiveStyle } from './explosiveTypes';

export const GPU_EXPLOSION_PARTICLE_COUNT = 16384;

export class GpuExplosionParticleSystem {
  private readonly scene: THREE.Scene;
  private readonly mesh: THREE.InstancedMesh;
  private aliveUntil = 0;
  private readonly material: THREE.ShaderMaterial;

  private readonly startPosAttr: THREE.InstancedBufferAttribute;
  private readonly velocityAttr: THREE.InstancedBufferAttribute;
  private readonly lifeDataAttr: THREE.InstancedBufferAttribute; // (spawnTime, duration, scale, restitution)
  private readonly colorHdrAttr: THREE.InstancedBufferAttribute;
  private readonly particleTypeAttr: THREE.InstancedBufferAttribute; // 0 = supersonic spark, 1 = molten debris, 2 = buoyant ember

  private cursor = 0;
  private currentTime = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // Wydłużony diament/odłamek 3D (6 wierzchołków)
    const baseGeo = new THREE.OctahedronGeometry(0.048, 0);
    baseGeo.scale(0.58, 2.25, 0.58);

    const startPosArr = new Float32Array(GPU_EXPLOSION_PARTICLE_COUNT * 3);
    const velocityArr = new Float32Array(GPU_EXPLOSION_PARTICLE_COUNT * 3);
    const lifeDataArr = new Float32Array(GPU_EXPLOSION_PARTICLE_COUNT * 4);
    const colorHdrArr = new Float32Array(GPU_EXPLOSION_PARTICLE_COUNT * 3);
    const typeArr = new Float32Array(GPU_EXPLOSION_PARTICLE_COUNT);

    for (let i = 0; i < GPU_EXPLOSION_PARTICLE_COUNT; i++) {
      lifeDataArr[i * 4] = -100;
      lifeDataArr[i * 4 + 1] = 0;
    }

    this.startPosAttr = new THREE.InstancedBufferAttribute(startPosArr, 3);
    this.velocityAttr = new THREE.InstancedBufferAttribute(velocityArr, 3);
    this.lifeDataAttr = new THREE.InstancedBufferAttribute(lifeDataArr, 4);
    this.colorHdrAttr = new THREE.InstancedBufferAttribute(colorHdrArr, 3);
    this.particleTypeAttr = new THREE.InstancedBufferAttribute(typeArr, 1);

    baseGeo.setAttribute('aStartPos', this.startPosAttr);
    baseGeo.setAttribute('aVelocity', this.velocityAttr);
    baseGeo.setAttribute('aLifeData', this.lifeDataAttr);
    baseGeo.setAttribute('aColorHdr', this.colorHdrAttr);
    baseGeo.setAttribute('aParticleType', this.particleTypeAttr);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uGravity: { value: 18.0 },
        uDrag: { value: 1.75 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aStartPos;
        attribute vec3 aVelocity;
        attribute vec4 aLifeData; // x = spawnTime, y = duration, z = baseScale, w = restitution
        attribute vec3 aColorHdr;
        attribute float aParticleType;

        uniform float uTime;
        uniform float uGravity;
        uniform float uDrag;

        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          float age = uTime - aLifeData.x;
          float duration = aLifeData.y;

          if (duration <= 0.0 || age < 0.0 || age >= duration) {
            gl_Position = vec4(0.0, 0.0, 0.0, 0.0);
            vAlpha = 0.0;
            vColor = vec3(0.0);
            return;
          }

          float t = age / duration;
          bool isDebris = aParticleType > 0.5 && aParticleType < 1.5;
          bool isEmber = aParticleType >= 1.5;

          float k = isEmber ? 2.4 : (isDebris ? 1.25 : max(0.05, uDrag));
          float grav = isEmber ? -1.45 : (isDebris ? uGravity * 1.32 : uGravity);

          float expTerm = exp(-k * age);
          float dragFactor = (1.0 - expTerm) / k;

          vec3 pos = aStartPos + aVelocity * dragFactor;
          pos.y -= 0.5 * grav * age * age;

          // Prądy konwekcyjne dla unoszącego się żaru
          if (isEmber) {
            float seed = aLifeData.x * 13.7 + aVelocity.x * 3.1;
            pos.x += sin(age * 4.5 + seed) * 0.45 * t;
            pos.z += cos(age * 4.1 + seed * 1.3) * 0.45 * t;
          }

          vec3 instVel = aVelocity * expTerm;
          instVel.y -= grav * age;

          // Odbicie od kamiennej posadzki areny (y = 0.03)
          float floorY = 0.03;
          if (pos.y < floorY) {
            float pen = floorY - pos.y;
            float bounce = aLifeData.w;
            pos.y = floorY + pen * bounce;
            instVel.y = abs(instVel.y) * bounce;
            instVel.xz *= isDebris ? 0.78 : 0.70;
          }

          float speed = length(instVel);
          vec3 upDir = speed > 0.05 ? instVel / speed : vec3(0.0, 1.0, 0.0);
          vec3 ref = abs(upDir.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 rightDir = normalize(cross(ref, upDir));
          vec3 fwdDir = cross(upDir, rightDir);

          float scale = aLifeData.z * (1.0 - t * 0.58);
          vec3 local = position;

          if (isDebris) {
            // Wirowanie rozżarzonego odłamka w 3D
            float spin = age * (14.0 + aLifeData.w * 12.0) + aVelocity.z;
            float cs = cos(spin);
            float sn = sin(spin);
            local.xy = mat2(cs, -sn, sn, cs) * local.xy;
            local.xz *= scale * 1.55;
            local.y *= scale * 0.95;
          } else if (isEmber) {
            local.xz *= scale * 1.15;
            local.y *= scale * 0.55;
          } else {
            // Naddźwiękowa iskra rozciągnięta wzdłuż wektora prędkości
            float stretch = 1.0 + min(8.2, speed * 0.30);
            local.xz *= scale * 0.85;
            local.y *= scale * stretch;
          }

          vec3 worldPos = pos + rightDir * local.x + upDir * local.y + fwdDir * local.z;

          float heatBoost = isEmber
            ? (0.75 + 0.35 * sin(age * 16.0 + aLifeData.x * 9.0))
            : mix(1.55, 0.42, t);
          vColor = aColorHdr * heatBoost;
          vAlpha = smoothstep(0.0, 0.04, t) * (1.0 - smoothstep(0.58, 1.0, t));

          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
      fragmentShader: softShader(`
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          if (vAlpha < 0.005) discard;
          gl_FragColor = vec4(vColor * vAlpha, vAlpha);
        }
      `),
    });

    this.mesh = new THREE.InstancedMesh(baseGeo, this.material, GPU_EXPLOSION_PARTICLE_COUNT);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  public emitBurst(
    origin: THREE.Vector3,
    radius = 3.2,
    style: ExplosiveStyle = 'rocket',
    count = 420
  ): void {
    const palette = EXPLOSIVE_PALETTES[style];
    const startArr = this.startPosAttr.array as Float32Array;
    const velArr = this.velocityAttr.array as Float32Array;
    const lifeArr = this.lifeDataAttr.array as Float32Array;
    const colArr = this.colorHdrAttr.array as Float32Array;
    const typeArr = this.particleTypeAttr.array as Float32Array;

    for (let i = 0; i < count; i++) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % GPU_EXPLOSION_PARTICLE_COUNT;

      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      const sinPhi = Math.sin(phi);

      const dx = sinPhi * Math.cos(theta);
      const dy = Math.abs(Math.cos(phi)) * 0.88 + 0.14;
      const dz = sinPhi * Math.sin(theta);

      // Podział na 3 klasy cząsteczek: 45% naddźwiękowe iskry, 30% rozżarzone odłamki, 25% unoszący się żar
      const roll = Math.random();
      const pType = roll < 0.45 ? 0 : roll < 0.75 ? 1 : 2;
      typeArr[idx] = pType;

      let speed: number;
      let duration: number;
      let scale: number;
      let restitution: number;
      let c: THREE.Color;

      if (pType === 0) {
        speed = (12.0 + Math.random() * 24.0) * (0.8 + radius * 0.12);
        duration = 0.42 + Math.random() * 0.65;
        scale = 0.65 + Math.random() * 0.95;
        restitution = 0.42 + Math.random() * 0.34;
        c = Math.random() > 0.55 ? palette.coreHdr : palette.sparkHdr;
      } else if (pType === 1) {
        speed = (7.5 + Math.random() * 16.5) * (0.78 + radius * 0.11);
        duration = 0.72 + Math.random() * 0.85;
        scale = 1.15 + Math.random() * 1.25;
        restitution = 0.32 + Math.random() * 0.28;
        c = Math.random() > 0.35 ? palette.flameHdr : palette.sparkHdr;
      } else {
        speed = (2.5 + Math.random() * 7.5) * (0.7 + radius * 0.1);
        duration = 1.15 + Math.random() * 1.15;
        scale = 0.7 + Math.random() * 0.85;
        restitution = 0.25;
        c = Math.random() > 0.4 ? palette.sparkHdr : palette.coreHdr;
      }

      const i3 = idx * 3;
      const i4 = idx * 4;

      startArr[i3] = origin.x + dx * 0.22;
      startArr[i3 + 1] = Math.max(0.1, origin.y + dy * 0.22);
      startArr[i3 + 2] = origin.z + dz * 0.22;

      velArr[i3] = dx * speed;
      velArr[i3 + 1] = dy * speed;
      velArr[i3 + 2] = dz * speed;

      lifeArr[i4] = this.currentTime;
      lifeArr[i4 + 1] = duration;
      this.aliveUntil = Math.max(this.aliveUntil, this.currentTime + duration);
      lifeArr[i4 + 2] = scale;
      lifeArr[i4 + 3] = restitution;

      colArr[i3] = c.r;
      colArr[i3 + 1] = c.g;
      colArr[i3 + 2] = c.b;
    }

    this.startPosAttr.needsUpdate = true;
    this.velocityAttr.needsUpdate = true;
    this.lifeDataAttr.needsUpdate = true;
    this.colorHdrAttr.needsUpdate = true;
    this.particleTypeAttr.needsUpdate = true;
  }

  public update(elapsed: number): void {
    // Gdy żadna cząstka nie żyje, GPU nie przetwarza 16 tys. pustych instancji
    this.mesh.count = elapsed <= this.aliveUntil + 0.1 ? GPU_EXPLOSION_PARTICLE_COUNT : 0;
    this.currentTime = elapsed;
    this.material.uniforms.uTime.value = elapsed;
  }

  public clear(): void {
    const lifeArr = this.lifeDataAttr.array as Float32Array;
    for (let i = 0; i < GPU_EXPLOSION_PARTICLE_COUNT; i++) {
      lifeArr[i * 4 + 1] = 0;
    }
    this.lifeDataAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
