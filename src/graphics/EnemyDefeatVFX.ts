import { softShader } from './effectIntensity';
import * as THREE from 'three';
import type { ExplosiveVFXSystem } from './ExplosiveVFXSystem';
import type { ChiaroscuroLighting } from './ChiaroscuroLighting';
import type {
  CharacterArchetype,
  ProceduralCharacterRig,
} from './ProceduralCharacterRig';

interface DyingCorpse {
  rig: ProceduralCharacterRig;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  localHitX: number;
  localHitZ: number;
  emberColor: THREE.Color;
  elapsed: number;
  duration: number;
}

interface ArmorShard {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  baseScale: THREE.Vector3;
  elapsed: number;
  duration: number;
}

interface ScorchDecal {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  elapsed: number;
  duration: number;
}

/**
 * Wieloetapowy system efektów pokonania przeciwnika:
 * 1) Fizyczny odrzut, ugięcie nóg i upadek sylwetki z wypalaniem w żarzący się popiół (shader).
 * 2) Rozrzut metalicznych odłamków pancerza i brązu odbijających się od kamiennej posadzki.
 * 3) Wypalony ślad sadzy na posadzce + rozbłysk dynamicznego światła + fale uderzeniowe archetypu.
 */
export class EnemyDefeatVFXSystem {
  private readonly scene: THREE.Scene;
  private readonly explosiveVFX: ExplosiveVFXSystem;
  private readonly lighting: ChiaroscuroLighting;

  private readonly corpses: DyingCorpse[] = [];
  private readonly shards: ArmorShard[] = [];
  private readonly decals: ScorchDecal[] = [];

  private readonly plateGeo = new THREE.BoxGeometry(0.16, 0.032, 0.14);
  private readonly splinterGeo = new THREE.ConeGeometry(0.036, 0.17, 5);
  private readonly decalGeo = new THREE.PlaneGeometry(2.3, 2.3);

  private readonly steelMat = new THREE.MeshPhysicalMaterial({
    color: 0x9aa3ae,
    metalness: 0.9,
    roughness: 0.25,
    clearcoat: 0.35,
    envMapIntensity: 1.6,
  });

  private readonly bronzeMat = new THREE.MeshPhysicalMaterial({
    color: 0x9a5c34,
    metalness: 0.88,
    roughness: 0.28,
    clearcoat: 0.35,
    envMapIntensity: 1.6,
  });

  private readonly brassMat = new THREE.MeshPhysicalMaterial({
    color: 0xc49841,
    metalness: 0.92,
    roughness: 0.24,
    envMapIntensity: 1.65,
  });

  constructor(
    scene: THREE.Scene,
    explosiveVFX: ExplosiveVFXSystem,
    lighting: ChiaroscuroLighting
  ) {
    this.scene = scene;
    this.explosiveVFX = explosiveVFX;
    this.lighting = lighting;
  }

  public spawnDefeat(options: {
    rig: ProceduralCharacterRig;
    archetype: CharacterArchetype;
    position: THREE.Vector3;
    impactDir: THREE.Vector3;
    bodyYaw: number;
    velocity: THREE.Vector3;
  }): void {
    const { rig, archetype, position, impactDir, bodyYaw, velocity } = options;

    const dir = impactDir.clone();
    dir.y = 0;
    if (dir.lengthSq() < 1e-5) {
      dir.set(Math.sin(bodyYaw), 0, Math.cos(bodyYaw));
    } else {
      dir.normalize();
    }

    const emberColor =
      archetype === 'artillery'
        ? new THREE.Color(0xff7a1a)
        : archetype === 'laser'
          ? new THREE.Color(0x38bdf8)
          : new THREE.Color(0xf43f5e);

    const lightColorHex =
      archetype === 'artillery'
        ? 0xff7a1a
        : archetype === 'laser'
          ? 0x38bdf8
          : 0xf43f5e;

    const burstCenter = new THREE.Vector3(position.x, 1.05, position.z);
    const groundCenter = new THREE.Vector3(position.x, 0.14, position.z);

    // 1. Wyładowanie i fala uderzeniowa zależna od archetypu
    if (archetype === 'artillery') {
      this.explosiveVFX.spawnShockwave(groundCenter, 3.6, new THREE.Color(0xff8c2b));
      this.explosiveVFX.spawnBurstParticles(burstCenter, 46, 'enemy', 2.4);
      this.lighting.triggerFlash(burstCenter, 22, lightColorHex);
    } else if (archetype === 'laser') {
      this.explosiveVFX.spawnShockwave(groundCenter, 2.8, new THREE.Color(0x38bdf8));
      this.explosiveVFX.spawnBurstParticles(burstCenter, 38, 'player', 2.1);
      this.lighting.triggerFlash(burstCenter, 18, lightColorHex);
    } else {
      this.explosiveVFX.spawnShockwave(groundCenter, 2.4, new THREE.Color(0xf43f5e));
      this.explosiveVFX.spawnBurstParticles(burstCenter, 34, 'player', 2.0);
      this.lighting.triggerFlash(burstCenter, 16, lightColorHex);
    }

    // 2. Przejęcie szkieletu postaci do animacji upadku i spopielenia
    const sinB = Math.sin(bodyYaw);
    const cosB = Math.cos(bodyYaw);
    const localHitZ = dir.x * sinB + dir.z * cosB;
    const localHitX = dir.x * cosB - dir.z * sinB;

    const corpseVel = velocity
      .clone()
      .multiplyScalar(0.35)
      .addScaledVector(dir, archetype === 'artillery' ? 4.2 : 5.6);
    corpseVel.y = 0;

    rig.setDissolve(0.01, emberColor);
    this.corpses.push({
      rig,
      pos: new THREE.Vector3(position.x, 0, position.z),
      vel: corpseVel,
      localHitX,
      localHitZ,
      emberColor,
      elapsed: 0,
      duration: archetype === 'artillery' ? 0.95 : 0.82,
    });

    // 3. Odłamki pancerza odbijające się od posadzki
    const shardCount = archetype === 'artillery' ? 12 : 9;
    const primaryShardMat =
      archetype === 'artillery' ? this.bronzeMat : this.steelMat;

    for (let i = 0; i < shardCount; i++) {
      const isSplinter = i % 3 === 0;
      const mat =
        i % 4 === 0 ? this.brassMat : primaryShardMat;
      const mesh = new THREE.Mesh(
        isSplinter ? this.splinterGeo : this.plateGeo,
        mat
      );
      mesh.castShadow = true;

      const spreadYaw = (Math.random() - 0.5) * 2.4;
      const launchDir = dir
        .clone()
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), spreadYaw)
        .normalize();

      const speed = 3.2 + Math.random() * 5.8;
      const vel = new THREE.Vector3(
        launchDir.x * speed + (Math.random() - 0.5) * 2.0,
        3.6 + Math.random() * 4.4,
        launchDir.z * speed + (Math.random() - 0.5) * 2.0
      );

      mesh.position.set(
        position.x + (Math.random() - 0.5) * 0.45,
        0.75 + Math.random() * 0.85,
        position.z + (Math.random() - 0.5) * 0.45
      );
      mesh.rotation.set(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2
      );

      const s = 0.75 + Math.random() * 0.65;
      const baseScale = new THREE.Vector3(s, s, s);
      mesh.scale.copy(baseScale);
      this.scene.add(mesh);

      this.shards.push({
        mesh,
        vel,
        angVel: new THREE.Vector3(
          (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 18
        ),
        baseScale,
        elapsed: 0,
        duration: 1.15 + Math.random() * 0.45,
      });
    }

    // 4. Wypalony ślad sadzy i żaru na kamiennej posadzce
    const scorchMat = new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: 0.72 },
        uEmberHeat: { value: 1.0 },
        uEmberColor: { value: emberColor.clone() },
        uSeed: { value: Math.random() * 100.0 },
      },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uOpacity;
        uniform float uEmberHeat;
        uniform vec3 uEmberColor;
        uniform float uSeed;
        varying vec2 vUv;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7) + uSeed);
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float n = vnoise(p * 3.8) * 0.65 + vnoise(p * 8.2) * 0.35;
          float r = length(p) + (n - 0.5) * 0.32;
          if (r > 0.92) discard;

          float mask = smoothstep(0.92, 0.25, r);
          float emberRing = smoothstep(0.55, 0.2, abs(r - 0.38)) * uEmberHeat * n;
          vec3 sootCol = vec3(0.025, 0.022, 0.02);
          vec3 col = mix(sootCol, uEmberColor * 1.4, emberRing * 0.85);
          gl_FragColor = vec4(col, mask * uOpacity);
        }
      `),
    });

    const decalMesh = new THREE.Mesh(this.decalGeo, scorchMat);
    decalMesh.rotation.x = -Math.PI / 2;
    decalMesh.rotation.z = Math.random() * Math.PI * 2;
    decalMesh.position.set(position.x, 0.048, position.z);
    const decalScale = archetype === 'artillery' ? 1.28 : 1.0;
    decalMesh.scale.setScalar(decalScale);
    decalMesh.renderOrder = 2;
    this.scene.add(decalMesh);

    this.decals.push({
      mesh: decalMesh,
      mat: scorchMat,
      elapsed: 0,
      duration: 5.5,
    });
  }

  public update(dt: number, elapsedTime: number): void {
    // 1. Aktualizacja upadku i rozpadu pokonanych wrogów
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const c = this.corpses[i];
      c.elapsed += dt;
      const t = THREE.MathUtils.clamp(c.elapsed / c.duration, 0, 1);

      c.pos.addScaledVector(c.vel, dt);
      c.vel.multiplyScalar(Math.exp(-6.5 * dt));
      c.rig.root.position.copy(c.pos);

      c.rig.updateCollapsePose(dt, elapsedTime, t, c.localHitX, c.localHitZ);
      c.rig.setDissolve(t, c.emberColor);

      if (t >= 1) {
        this.scene.remove(c.rig.root);
        c.rig.dispose();
        this.corpses.splice(i, 1);
      }
    }

    // 2. Aktualizacja fizyki odłamków pancerza
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      s.elapsed += dt;
      const t = THREE.MathUtils.clamp(s.elapsed / s.duration, 0, 1);

      s.vel.y -= 23.0 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);

      if (s.mesh.position.y <= 0.045) {
        s.mesh.position.y = 0.045;
        if (s.vel.y < 0) {
          s.vel.y = -s.vel.y * 0.42;
          s.vel.x *= 0.68;
          s.vel.z *= 0.68;
          s.angVel.multiplyScalar(0.62);
        }
      }

      s.mesh.rotation.x += s.angVel.x * dt;
      s.mesh.rotation.y += s.angVel.y * dt;
      s.mesh.rotation.z += s.angVel.z * dt;

      if (t > 0.65) {
        const shrink = Math.max(0.001, 1 - (t - 0.65) / 0.35);
        s.mesh.scale.copy(s.baseScale).multiplyScalar(shrink);
      }

      if (t >= 1) {
        this.scene.remove(s.mesh);
        this.shards.splice(i, 1);
      }
    }

    // 3. Wygaszanie śladów sadzy na posadzce
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i];
      d.elapsed += dt;
      const t = THREE.MathUtils.clamp(d.elapsed / d.duration, 0, 1);

      d.mat.uniforms.uEmberHeat.value = Math.max(0, 1 - t * 3.8);
      d.mat.uniforms.uOpacity.value = 0.72 * (1 - t * t);

      if (t >= 1) {
        this.scene.remove(d.mesh);
        d.mat.dispose();
        this.decals.splice(i, 1);
      }
    }
  }

  public dispose(): void {
    for (const c of this.corpses) {
      this.scene.remove(c.rig.root);
      c.rig.dispose();
    }
    this.corpses.length = 0;

    for (const s of this.shards) {
      this.scene.remove(s.mesh);
    }
    this.shards.length = 0;

    for (const d of this.decals) {
      this.scene.remove(d.mesh);
      d.mat.dispose();
    }
    this.decals.length = 0;

    this.plateGeo.dispose();
    this.splinterGeo.dispose();
    this.decalGeo.dispose();
    this.steelMat.dispose();
    this.bronzeMat.dispose();
    this.brassMat.dispose();
  }
}
