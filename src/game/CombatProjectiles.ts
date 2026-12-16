import { softShader } from '../graphics/effectIntensity';
import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { LightSource } from '../graphics/DynamicLightPool';
import type { ExplosiveVFXSystem } from '../graphics/ExplosiveVFXSystem';
import type { JuiceController } from '../graphics/JuiceController';
import type { LaserVFXSystem } from '../graphics/LaserVFXSystem';
import type { JoltContext } from '../physics';
import type { PlayerStats } from '../upgrades';
import type { EnemyManager } from './EnemyManager';
import type { PlayerController } from './PlayerController';
import {
  ARENA_HALF,
  type ArenaCollisionContext,
  type ArtilleryShellEntity,
  type EnemyLaserEntity,
  type MeleeTelegraphEntity,
  type PlayerLaserEntity,
  type RocketEntity,
  type SlashArcEntity,
} from './types';

/**
 * Zarządza pociskami laserowymi, rakietami, pociskami moździerzowymi,
 * wielowarstwowymi efektami cięć wręcz i eksplozjami.
 */
export class CombatProjectiles {
  private readonly scene: THREE.Scene;
  private readonly joltCtx: JoltContext;
  private readonly collision: ArenaCollisionContext;
  private readonly laserVFX: LaserVFXSystem;
  private readonly explosiveVFX: ExplosiveVFXSystem;
  private readonly juice: JuiceController;
  private readonly audio: SoundEngine;

  private readonly playerLasers: PlayerLaserEntity[] = [];
  private readonly rockets: RocketEntity[] = [];
  private readonly enemyLasers: EnemyLaserEntity[] = [];
  private readonly artilleryShells: ArtilleryShellEntity[] = [];
  private readonly slashes: SlashArcEntity[] = [];
  private readonly telegraphs: MeleeTelegraphEntity[] = [];

  private readonly targetRingGeo = new THREE.RingGeometry(0.86, 1.0, 36);
  private readonly blastFillGeo = new THREE.CircleGeometry(1.0, 36);
  private readonly slashPrimaryGeo = new THREE.RingGeometry(
    0.48,
    1.88,
    40,
    4,
    -Math.PI * 0.56,
    Math.PI * 1.12
  );
  private readonly slashOuterWaveGeo = new THREE.RingGeometry(
    0.92,
    2.22,
    36,
    2,
    -Math.PI * 0.52,
    Math.PI * 1.04
  );
  private readonly slashGroundGeo = new THREE.RingGeometry(
    0.65,
    2.05,
    32,
    1,
    -Math.PI * 0.5,
    Math.PI * 1.0
  );
  private readonly glintQuadGeo = new THREE.PlaneGeometry(1.15, 1.15);

  private readonly raycaster = new THREE.Raycaster();
  private readonly hitNormal = new THREE.Vector3();
  private readonly shellCurPos = new THREE.Vector3();
  private readonly shellArcDir = new THREE.Vector3();
  private readonly tmpCamQuat = new THREE.Quaternion();
  private slashAlternator = 1;

  constructor(
    scene: THREE.Scene,
    joltCtx: JoltContext,
    collision: ArenaCollisionContext,
    laserVFX: LaserVFXSystem,
    explosiveVFX: ExplosiveVFXSystem,
    juice: JuiceController,
    audio: SoundEngine
  ) {
    this.scene = scene;
    this.joltCtx = joltCtx;
    this.collision = collision;
    this.laserVFX = laserVFX;
    this.explosiveVFX = explosiveVFX;
    this.juice = juice;
    this.audio = audio;
  }

  /**
   * Telegraficzny błysk ostrza i łuk ostrzegawczy tuż przed zadaniem ciosu wręcz.
   */
  public spawnMeleeTelegraph(
    swingCenter: THREE.Vector3,
    bladeTip: THREE.Vector3,
    yaw: number,
    color: THREE.Color
  ): void {
    const coreHdr = new THREE.Color(1.0, 0.92, 0.72).multiplyScalar(3.6);
    const rimHdr = color.clone().multiplyScalar(2.6);

    const glintMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uProgress: { value: 0 },
        uCoreHdr: { value: coreHdr },
        uRimHdr: { value: rimHdr },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uProgress;
        uniform vec3 uCoreHdr;
        uniform vec3 uRimHdr;
        varying vec2 vUv;

        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;

          float env = sin(uProgress * 3.14159265);
          float core = exp(-r * r * 14.0);
          float hRay = exp(-abs(p.y) * 16.0) * exp(-abs(p.x) * 2.2);
          float vRay = exp(-abs(p.x) * 18.0) * exp(-abs(p.y) * 3.4);
          float diag = exp(-abs(p.x - p.y) * 16.0) * exp(-r * 3.5) * 0.55;

          float intensity = (core * 1.4 + hRay + vRay * 0.7 + diag) * env;
          if (intensity < 0.005) discard;

          vec3 col = mix(uRimHdr, uCoreHdr, clamp(core + hRay * 0.6, 0.0, 1.0));
          gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.0));
        }
      `),
    });

    const glintMesh = new THREE.Mesh(this.glintQuadGeo, glintMat);
    glintMesh.position.copy(bladeTip);
    glintMesh.renderOrder = 12;
    this.scene.add(glintMesh);

    const groundWarnMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uProgress: { value: 0 },
        uColor: { value: color.clone().multiplyScalar(1.85) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vPos;
        void main() {
          vPos = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uProgress;
        uniform vec3 uColor;
        varying vec2 vPos;

        void main() {
          float r = length(vPos);
          float normR = clamp((r - 0.65) / (2.05 - 0.65), 0.0, 1.0);
          float angle = atan(vPos.y, vPos.x);
          float angFade = 1.0 - smoothstep(0.32 * 3.14159, 0.5 * 3.14159, abs(angle));
          float outerRim = smoothstep(0.72, 0.96, normR) * (1.0 - smoothstep(0.96, 1.0, normR));
          float fillSweep = smoothstep(1.0 - uProgress, 1.0, normR) * 0.45;
          float env = sin(uProgress * 3.14159265);
          float alpha = (outerRim * 0.9 + fillSweep) * angFade * env * 0.75;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(uColor * (0.8 + outerRim), alpha);
        }
      `),
    });

    const groundWarnMesh = new THREE.Mesh(this.slashGroundGeo, groundWarnMat);
    groundWarnMesh.position.set(swingCenter.x, 0.078, swingCenter.z);
    groundWarnMesh.rotation.x = -Math.PI / 2;
    groundWarnMesh.rotation.z = yaw - Math.PI / 2;
    groundWarnMesh.renderOrder = 5;
    this.scene.add(groundWarnMesh);

    this.telegraphs.push({
      glintMesh,
      glintMat,
      groundWarnMesh,
      groundWarnMat,
      life: 0.2,
      maxLife: 0.2,
    });
  }

  /**
   * Wielowarstwowy, trójwymiarowy efekt cięcia bronią białą:
   * - Pochylona w 3D wstęga plazmowo-stalowa z dynamicznym przetarciem ostrza,
   * - Zewnętrzna fala uderzeniowa ścinająca powietrze,
   * - Poświata na kamiennej posadzce,
   * - Kierunkowy snop iskier i fala przy ziemi.
   */
  public spawnSlashArc(
    pos: THREE.Vector3,
    yaw: number,
    color: THREE.Color,
    bladeTip?: THREE.Vector3
  ): void {
    const swingDir = this.slashAlternator;
    this.slashAlternator *= -1;

    const coreHdr = new THREE.Color(1.0, 0.94, 0.78).multiplyScalar(3.4);
    const bladeHdr = color.clone().lerp(new THREE.Color(1.0, 0.35, 0.15), 0.35).multiplyScalar(2.6);
    const wakeCol = color.clone().multiplyScalar(0.55);

    const primaryMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uProgress: { value: 0 },
        uSwingDir: { value: swingDir },
        uSeed: { value: Math.random() * 100 },
        uCoreHdr: { value: coreHdr },
        uBladeHdr: { value: bladeHdr },
        uWakeCol: { value: wakeCol },
      },
      vertexShader: /* glsl */ `
        varying vec2 vPos;
        void main() {
          vPos = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uProgress;
        uniform float uSwingDir;
        uniform float uSeed;
        uniform vec3 uCoreHdr;
        uniform vec3 uBladeHdr;
        uniform vec3 uWakeCol;
        varying vec2 vPos;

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

        float fbm(vec2 p) {
          float s = 0.0;
          float a = 0.52;
          for (int i = 0; i < 4; i++) {
            s += a * vnoise(p);
            p = p * 2.05 + vec2(5.2, 9.1);
            a *= 0.5;
          }
          return s;
        }

        void main() {
          float r = length(vPos);
          float normR = clamp((r - 0.48) / (1.88 - 0.48), 0.0, 1.0);
          float angle = atan(vPos.y, vPos.x);
          float halfSpan = 0.56 * 3.14159265;
          // uAng in [0..1] wzdłuż kierunku zamachu
          float uAng = clamp((angle * uSwingDir + halfSpan) / (2.0 * halfSpan), 0.0, 1.0);

          // Czoło cięcia przelatuje po łuku w pierwszych 34% czasu życia
          float head = clamp(uProgress / 0.34, 0.0, 1.15);
          if (uAng > head) discard;

          // Długość śladu za ostrzem (zwęża się przy końcach łuku jak prawdziwy półksiężyc)
          float crescentTaper = sin(uAng * 3.14159265);
          float wakeLen = mix(0.68, 0.24, uProgress) * (0.45 + 0.55 * crescentTaper);
          float distBehind = head - uAng;
          float trailMask = 1.0 - smoothstep(0.0, wakeLen, distBehind);
          if (trailMask <= 0.002) discard;

          // Włókniste strugi energii i rozpad w iskry
          float streakNoise = fbm(vec2(normR * 13.0, uAng * 4.5 - uProgress * 7.0));
          float fineNoise = vnoise(vec2(normR * 26.0, uAng * 12.0 - uProgress * 11.0));

          // Ostra, rozżarzona krawędź zewnętrzna ostrza
          float innerFade = smoothstep(0.05, 0.42 + (1.0 - crescentTaper) * 0.25, normR);
          float outerCut = 1.0 - smoothstep(0.92, 1.0, normR + (streakNoise - 0.5) * 0.08);
          float razorEdge = exp(-pow((normR - 0.90) / 0.065, 2.0)) * crescentTaper;
          float tipHotspot = exp(-distBehind * 14.0) * smoothstep(0.45, 0.95, normR);

          // Rozpad smugi na drobne żarzące się drobiny pod koniec animacji
          float dissolve = smoothstep(0.38, 1.0, uProgress);
          float sparkFlecks = smoothstep(0.55 + dissolve * 0.32, 0.85, fineNoise) * dissolve;
          float bodyDensity = trailMask * innerFade * outerCut * (0.55 + 0.75 * streakNoise) * (1.0 - dissolve * 0.78);
          float totalMask = max(bodyDensity, sparkFlecks * innerFade * outerCut * 0.9);

          float fadeOut = 1.0 - smoothstep(0.62, 1.0, uProgress);
          float alpha = totalMask * fadeOut;
          if (alpha < 0.004) discard;

          float hotSignal = clamp(razorEdge * 1.15 + tipHotspot * 1.3 + sparkFlecks * 0.8, 0.0, 1.0);
          vec3 col = mix(uWakeCol, uBladeHdr, clamp(bodyDensity * 1.2 + razorEdge * 0.6, 0.0, 1.0));
          col = mix(col, uCoreHdr, hotSignal);

          gl_FragColor = vec4(col * (0.75 + 0.65 * hotSignal), clamp(alpha, 0.0, 1.0));
        }
      `),
    });

    const outerWaveMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uProgress: { value: 0 },
        uSwingDir: { value: swingDir },
        uColorHdr: { value: bladeHdr.clone().multiplyScalar(0.85) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vPos;
        void main() {
          vPos = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uProgress;
        uniform float uSwingDir;
        uniform vec3 uColorHdr;
        varying vec2 vPos;

        void main() {
          float r = length(vPos);
          float normR = clamp((r - 0.92) / (2.22 - 0.92), 0.0, 1.0);
          float angle = atan(vPos.y, vPos.x);
          float halfSpan = 0.52 * 3.14159265;
          float uAng = clamp((angle * uSwingDir + halfSpan) / (2.0 * halfSpan), 0.0, 1.0);

          float head = clamp(uProgress / 0.28, 0.0, 1.15);
          if (uAng > head) discard;

          float crescent = sin(uAng * 3.14159265);
          float rim = exp(-pow((normR - 0.84) / 0.11, 2.0)) * crescent;
          float trail = 1.0 - smoothstep(0.0, 0.55, head - uAng);
          float fade = pow(1.0 - uProgress, 1.75);
          float alpha = rim * trail * fade * 0.85;
          if (alpha < 0.004) discard;

          gl_FragColor = vec4(uColorHdr * (0.7 + 0.8 * rim), alpha);
        }
      `),
    });

    const groundArcMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uProgress: { value: 0 },
        uColorHdr: { value: color.clone().multiplyScalar(1.35) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vPos;
        void main() {
          vPos = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: softShader(`
        uniform float uProgress;
        uniform vec3 uColorHdr;
        varying vec2 vPos;

        void main() {
          float r = length(vPos);
          float normR = clamp((r - 0.65) / (2.05 - 0.65), 0.0, 1.0);
          float angle = atan(vPos.y, vPos.x);
          float angFade = 1.0 - smoothstep(0.28 * 3.14159, 0.5 * 3.14159, abs(angle));
          float band = smoothstep(0.15, 0.85, normR) * (1.0 - smoothstep(0.85, 1.0, normR));
          float fade = pow(1.0 - uProgress, 1.9);
          float alpha = band * angFade * fade * 0.52;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(uColorHdr, alpha);
        }
      `),
    });

    const group = new THREE.Group();
    group.position.set(pos.x, 1.18, pos.z);
    group.rotation.order = 'YXZ';
    group.rotation.y = yaw;
    // Dynamiczne pochylenie płaszczyzny cięcia w 3D (cięcie ukośne halabardą)
    group.rotation.x = 0.16;
    group.rotation.z = swingDir * 0.34;

    const primaryMesh = new THREE.Mesh(this.slashPrimaryGeo, primaryMat);
    primaryMesh.rotation.x = -Math.PI / 2;
    primaryMesh.rotation.z = -Math.PI / 2;
    primaryMesh.renderOrder = 11;

    const outerWaveMesh = new THREE.Mesh(this.slashOuterWaveGeo, outerWaveMat);
    outerWaveMesh.rotation.x = -Math.PI / 2;
    outerWaveMesh.rotation.z = -Math.PI / 2;
    outerWaveMesh.position.y = 0.04;
    outerWaveMesh.renderOrder = 11;

    group.add(primaryMesh, outerWaveMesh);
    this.scene.add(group);

    const groundArcMesh = new THREE.Mesh(this.slashGroundGeo, groundArcMat);
    groundArcMesh.position.set(pos.x, 0.082, pos.z);
    groundArcMesh.rotation.x = -Math.PI / 2;
    groundArcMesh.rotation.z = yaw - Math.PI / 2;
    groundArcMesh.renderOrder = 4;
    this.scene.add(groundArcMesh);

    const forwardDir = new THREE.Vector3(Math.sin(yaw), 0.15, Math.cos(yaw)).normalize();
    const sparkOrigin = bladeTip
      ? bladeTip.clone()
      : pos.clone().addScaledVector(forwardDir, 1.35);

    this.laserVFX.spawnSparks(sparkOrigin, forwardDir, 22, 'enemy', 1.2);
    this.explosiveVFX.spawnShockwave(
      new THREE.Vector3(pos.x + forwardDir.x * 0.85, 0.085, pos.z + forwardDir.z * 0.85),
      2.1,
      color
    );

    this.slashes.push({
      group,
      primaryMesh,
      primaryMat,
      outerWaveMesh,
      outerWaveMat,
      groundArcMesh,
      groundArcMat,
      lightPos: sparkOrigin.clone(),
      lightColorHex: color.getHex(),
      swingDir,
      life: 0.32,
      maxLife: 0.32,
    });
  }

  /**
   * Dodatkowy rozbłysk iskier i fali uderzeniowej, gdy cios wręcz trafi cel.
   */
  public spawnMeleeHitImpact(
    hitPos: THREE.Vector3,
    hitDir: THREE.Vector3,
    color: THREE.Color
  ): void {
    const normal = hitDir.clone().negate();
    normal.y = Math.max(0.25, normal.y);
    normal.normalize();

    this.laserVFX.spawnSparks(hitPos, normal, 26, 'enemy', 1.35);
    this.explosiveVFX.spawnBurstParticles(hitPos, 24, 'enemy', 1.9);
    this.explosiveVFX.spawnShockwave(
      new THREE.Vector3(hitPos.x, 0.12, hitPos.z),
      2.4,
      color
    );
  }

  public fireLaser(
    originVec3: THREE.Vector3,
    dirVec3: THREE.Vector3,
    isPlayerOwned: boolean,
    stats: PlayerStats,
    shooterCenterVec3?: THREE.Vector3
  ): void {
    const baseDir = dirVec3.clone();
    if (baseDir.lengthSq() < 1e-5) {
      baseDir.set(0, 0, 1);
    } else {
      baseDir.normalize();
    }

    if (isPlayerOwned) {
      baseDir.y = 0;
      baseDir.normalize();

      this.laserVFX.triggerMuzzleFlash('player', originVec3, baseDir);
      this.juice.onPlayerFire(baseDir);
      this.audio.play('laser_player', { position: originVec3 });

      if (shooterCenterVec3 && this.checkBarrelWallClip(shooterCenterVec3, originVec3, baseDir, 'player')) {
        return;
      }

      const count = stats.multishot;
      const spread = 0.1;
      const beamLength = 2.15;

      for (let i = 0; i < count; i++) {
        const offsetAngle = (i - (count - 1) / 2) * spread;
        const dir = baseDir
          .clone()
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), offsetAngle)
          .normalize();
        const beam = this.laserVFX.acquireBeam('player', originVec3, dir, beamLength);

        this.playerLasers.push({
          beam,
          pos: originVec3.clone(),
          dir: dir.clone(),
          vel: dir.multiplyScalar(stats.bulletSpeed),
          length: beamLength,
          damage: stats.damage,
          pierceLeft: stats.pierce,
          life: 1.5,
          hitIds: new Set(),
          bossHit: false,
        });
      }
    } else {
      this.laserVFX.triggerMuzzleFlash('enemy', originVec3, baseDir);
      this.audio.play('laser_enemy', { position: originVec3 });

      if (shooterCenterVec3 && this.checkBarrelWallClip(shooterCenterVec3, originVec3, baseDir, 'enemy')) {
        return;
      }

      const beamLength = 2.25;
      const beam = this.laserVFX.acquireBeam('enemy', originVec3, baseDir, beamLength);

      this.enemyLasers.push({
        beam,
        pos: originVec3.clone(),
        dir: baseDir.clone(),
        vel: baseDir.multiplyScalar(28),
        length: beamLength,
        damage: 16,
        life: 1.5,
      });
    }
  }

  private checkBarrelWallClip(
    shooterCenter: THREE.Vector3,
    muzzlePos: THREE.Vector3,
    fallbackDir: THREE.Vector3,
    owner: 'player' | 'enemy'
  ): boolean {
    const toMuzzle = muzzlePos.clone().sub(shooterCenter);
    const barrelDist = toMuzzle.length();
    if (barrelDist <= 0.05) return false;

    this.raycaster.set(shooterCenter, toMuzzle.divideScalar(barrelDist));
    this.raycaster.far = barrelDist;
    const wallBlock = this.raycaster.intersectObjects(this.collision.obstacleMeshes, false);
    if (wallBlock.length === 0) return false;

    const hit = wallBlock[0];
    if (hit.face) {
      this.hitNormal
        .copy(hit.face.normal)
        .transformDirection(hit.object.matrixWorld)
        .normalize();
    } else {
      this.hitNormal.copy(fallbackDir).negate();
    }
    this.laserVFX.triggerImpact(owner, hit.point, this.hitNormal, 'obstacle');
    return true;
  }

  public launchRocket(
    launchPos: THREE.Vector3,
    shoulderOrigin: THREE.Vector3,
    dir: THREE.Vector3,
    stats: PlayerStats,
    playerController: PlayerController,
    enemyManager: EnemyManager
  ): void {
    this.explosiveVFX.spawnBurstParticles(launchPos, 28, 'player', 2.0);

    const toLaunch = launchPos.clone().sub(shoulderOrigin);
    const launchDist = toLaunch.length();
    if (launchDist > 0.05) {
      this.raycaster.set(shoulderOrigin, toLaunch.divideScalar(launchDist));
      this.raycaster.far = launchDist;
      const wallHits = this.raycaster.intersectObjects(this.collision.obstacleMeshes, false);
      if (wallHits.length > 0) {
        this.triggerExplosion(
          wallHits[0].point,
          stats.rocketRadius,
          true,
          stats,
          playerController,
          enemyManager
        );
        return;
      }
    }

    const vfx = this.explosiveVFX.acquireProjectile('player', launchPos, dir);
    const whistle = this.audio.startLoop('rocket_whistle', launchPos);

    this.rockets.push({
      whistle,
      vfx,
      pos: launchPos.clone(),
      dir: dir.clone(),
      speed: 22,
      accel: 18,
      traveled: 0,
      maxRange: 34,
      radius: stats.rocketRadius,
      life: 2.2,
    });
  }

  public launchArtilleryShell(
    startPos: THREE.Vector3,
    playerPos: { x: number; z: number },
    playerVel: THREE.Vector3,
    damage: number
  ): THREE.Vector3 {
    const shellFlightDuration = 1.25;
    const leadFactor = 0.72;
    const predictedX = THREE.MathUtils.clamp(
      playerPos.x + playerVel.x * shellFlightDuration * leadFactor,
      -ARENA_HALF + 3.5,
      ARENA_HALF - 3.5
    );
    const predictedZ = THREE.MathUtils.clamp(
      playerPos.z + playerVel.z * shellFlightDuration * leadFactor,
      -ARENA_HALF + 3.5,
      ARENA_HALF - 3.5
    );

    const impactPos = new THREE.Vector3(predictedX, 0.08, predictedZ);
    const blastRadius = 3.4;

    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.9, 0.43, 0.14),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const ringMesh = new THREE.Mesh(this.targetRingGeo, ringMat);
    ringMesh.position.copy(impactPos);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.scale.setScalar(blastRadius);
    this.scene.add(ringMesh);

    const fillMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.0, 0.22, 0.08),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
    });
    const fillMesh = new THREE.Mesh(this.blastFillGeo, fillMat);
    fillMesh.position.set(impactPos.x, 0.07, impactPos.z);
    fillMesh.rotation.x = -Math.PI / 2;
    fillMesh.scale.setScalar(0.1);
    this.scene.add(fillMesh);

    const initialArcDir = new THREE.Vector3()
      .subVectors(impactPos, startPos)
      .add(new THREE.Vector3(0, 9.5 * Math.PI, 0))
      .normalize();
    const shellVfx = this.explosiveVFX.acquireProjectile('enemy', startPos, initialArcDir);
    this.audio.play('artillery_fire', { position: startPos });
    const whistle = this.audio.startLoop('rocket_whistle', startPos);

    this.artilleryShells.push({
      whistle,
      vfx: shellVfx,
      ringMesh,
      fillMesh,
      startPos: startPos.clone(),
      prevPos: startPos.clone(),
      targetPos: impactPos,
      elapsed: 0,
      duration: shellFlightDuration,
      damage,
      blastRadius,
    });
    this.explosiveVFX.spawnBurstParticles(startPos, 24, 'enemy', 1.9);
    return impactPos.clone();
  }

  public triggerExplosion(
    positionVec3: THREE.Vector3,
    radius: number,
    isPlayerOwned: boolean,
    stats: PlayerStats,
    playerController: PlayerController,
    enemyManager: EnemyManager,
    enemyDamage = 26
  ): void {
    const playerWorldPos = playerController.getPosition();
    this.explosiveVFX.triggerExplosion(
      positionVec3,
      radius,
      isPlayerOwned ? 'player' : 'enemy',
      this.juice,
      playerWorldPos
    );
    this.audio.explosion(positionVec3);

    if (isPlayerOwned) {
      const centerDamage = stats.damage * 3.5 * stats.rocketDamageMult;
      const effectiveRange = radius;
      const enemies = enemyManager.getEnemies();
      const bodyInterface = this.joltCtx.bodyInterface;
      const fallbackYaw = playerController.getAimYaw();

      for (let j = enemies.length - 1; j >= 0; j--) {
        const e = enemies[j];
        const ePos = bodyInterface.GetPosition(e.bodyId);
        const dx = ePos.GetX() - positionVec3.x;
        const dz = ePos.GetZ() - positionVec3.z;
        const dist = Math.hypot(dx, dz);

        if (dist <= effectiveRange + e.radius * 0.5) {
          const t = THREE.MathUtils.clamp(dist / effectiveRange, 0, 1);
          const falloff = THREE.MathUtils.lerp(1.0, 0.35, t);
          const dmg = Math.max(1, Math.round(centerDamage * falloff));

          const dirX = dist > 0.05 ? dx / dist : Math.sin(fallbackYaw);
          const dirZ = dist > 0.05 ? dz / dist : Math.cos(fallbackYaw);
          const knockbackForce = THREE.MathUtils.lerp(22, 9, t);
          e.vel.x += dirX * knockbackForce;
          e.vel.z += dirZ * knockbackForce;

          e.stunTimer = Math.max(e.stunTimer, 0.25);
          e.attackTimer = 0;
          e.attackDealt = false;

          enemyManager.damageAndKillEnemy(
            e,
            j,
            dmg,
            new THREE.Vector3(ePos.GetX(), 1.1, ePos.GetZ()),
            new THREE.Vector3(dirX, 0, dirZ),
            0.25,
            false
          );
        }
      }

      const bossPos = enemyManager.getBossPosition();
      if (bossPos) {
        const dx = bossPos.x - positionVec3.x;
        const dz = bossPos.z - positionVec3.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= effectiveRange + enemyManager.getBossRadius() * 0.5) {
          const falloff = THREE.MathUtils.lerp(1.0, 0.35, THREE.MathUtils.clamp(dist / effectiveRange, 0, 1));
          const dir = new THREE.Vector3(dx, 0.15, dz).normalize();
          enemyManager.damageBoss(Math.max(1, Math.round(centerDamage * falloff)), bossPos.clone().add(new THREE.Vector3(0, 2.5, 0)), dir);
        }
      }
    } else {
      const dx = playerWorldPos.x - positionVec3.x;
      const dz = playerWorldPos.z - positionVec3.z;
      const dPlayer = Math.hypot(dx, dz);

      if (dPlayer <= radius && !playerController.isInvulnerable()) {
        const t = THREE.MathUtils.clamp(dPlayer / radius, 0, 1);
        const falloff = THREE.MathUtils.lerp(1.0, 0.45, t);
        const artilleryDmg = Math.round(enemyDamage * falloff);
        const dirX = dPlayer > 0.05 ? dx / dPlayer : 0;
        const dirZ = dPlayer > 0.05 ? dz / dPlayer : 1;

        playerController.applyDamage(
          artilleryDmg,
          stats,
          new THREE.Vector3(dirX, 0, dirZ),
          12,
          0.48,
          0.28,
          true
        );
      }
    }
  }

  public update(
    dt: number,
    stats: PlayerStats,
    playerController: PlayerController,
    enemyManager: EnemyManager
  ): void {
    const bodyInterface = this.joltCtx.bodyInterface;
    const enemies = enemyManager.getEnemies();
    const playerWorldPos = playerController.getPosition();

    // 1. Pociski laserowe gracza
    for (let i = this.playerLasers.length - 1; i >= 0; i--) {
      const b = this.playerLasers[i];
      b.life -= dt;
      const step = b.vel.clone().multiplyScalar(dt);
      const stepLen = step.length();

      this.raycaster.set(b.pos, b.dir);
      this.raycaster.far = stepLen;
      const envHits = this.raycaster.intersectObjects(this.collision.environmentColliders, false);
      if (envHits.length > 0) {
        const hit = envHits[0];
        if (hit.face) {
          this.hitNormal
            .copy(hit.face.normal)
            .transformDirection(hit.object.matrixWorld)
            .normalize();
        } else {
          this.hitNormal.set(0, 1, 0);
        }
        const surface = hit.object === this.collision.floorMesh ? 'floor' : 'obstacle';
        this.laserVFX.triggerImpact('player', hit.point, this.hitNormal, surface);
        this.laserVFX.releaseBeam(b.beam);
        this.playerLasers.splice(i, 1);
        continue;
      }

      b.pos.add(step);
      this.laserVFX.updateBeam(b.beam, b.pos, b.dir, b.length);

      let destroyed = b.life <= 0;
      if (!destroyed) {
        for (let j = enemies.length - 1; j >= 0; j--) {
          const e = enemies[j];
          if (b.hitIds.has(e)) continue;
          const ePos = bodyInterface.GetPosition(e.bodyId);
          const dx = b.pos.x - ePos.GetX();
          const dz = b.pos.z - ePos.GetZ();
          if (dx * dx + dz * dz < (e.radius + 0.3) * (e.radius + 0.3)) {
            b.hitIds.add(e);

            this.hitNormal.set(dx, 0.25, dz);
            if (this.hitNormal.lengthSq() < 1e-5) {
              this.hitNormal.copy(b.dir).negate();
            } else {
              this.hitNormal.normalize();
            }
            this.laserVFX.triggerImpact('player', b.pos, this.hitNormal, 'character');

            enemyManager.damageAndKillEnemy(e, j, b.damage, b.pos, b.dir, 0.14, false);

            if (b.pierceLeft > 0) {
              b.pierceLeft--;
            } else {
              destroyed = true;
              break;
            }
          }
        }
      }

      if (!destroyed && !b.bossHit) {
        const bossPos = enemyManager.getBossPosition();
        if (bossPos) {
          const dx = b.pos.x - bossPos.x;
          const dz = b.pos.z - bossPos.z;
          const hitRadius = enemyManager.getBossRadius() + 0.42;
          if (dx * dx + dz * dz < hitRadius * hitRadius) {
            b.bossHit = true;
            const hitDir = new THREE.Vector3(dx, 0.2, dz).normalize();
            this.laserVFX.triggerImpact('player', b.pos, hitDir, 'character');
            enemyManager.damageBoss(b.damage, b.pos, b.dir);
            if (b.pierceLeft > 0) b.pierceLeft--;
            else destroyed = true;
          }
        }
      }

      if (destroyed) {
        this.laserVFX.releaseBeam(b.beam);
        this.playerLasers.splice(i, 1);
      }
    }

    // 2. Rakiety gracza
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const rkt = this.rockets[i];
      rkt.life -= dt;
      rkt.speed += rkt.accel * dt;
      const stepLen = rkt.speed * dt;
      const step = rkt.dir.clone().multiplyScalar(stepLen);

      this.raycaster.set(rkt.pos, rkt.dir);
      this.raycaster.far = stepLen + 0.25;
      const obsHits = this.raycaster.intersectObjects(this.collision.obstacleMeshes, false);

      let detonated = rkt.life <= 0;
      if (obsHits.length > 0) {
        rkt.pos.copy(obsHits[0].point);
        detonated = true;
      } else {
        rkt.pos.add(step);
        rkt.traveled += stepLen;
        rkt.whistle?.move(rkt.pos);
        this.explosiveVFX.updateProjectile(rkt.vfx, rkt.pos, rkt.dir, dt);

        if (rkt.traveled >= rkt.maxRange) {
          detonated = true;
        }

        if (!detonated) {
          const bossPos = enemyManager.getBossPosition();
          if (bossPos) {
            const dx = rkt.pos.x - bossPos.x;
            const dz = rkt.pos.z - bossPos.z;
            if (dx * dx + dz * dz < (enemyManager.getBossRadius() + 0.55) ** 2) detonated = true;
          }
        }

        if (!detonated) {
          for (let j = 0; j < enemies.length; j++) {
            const e = enemies[j];
            const ePos = bodyInterface.GetPosition(e.bodyId);
            const dx = rkt.pos.x - ePos.GetX();
            const dz = rkt.pos.z - ePos.GetZ();
            if (dx * dx + dz * dz < (e.radius + 0.48) ** 2) {
              detonated = true;
              break;
            }
          }
        }
      }

      if (detonated) {
        rkt.whistle?.stop();
        this.explosiveVFX.releaseProjectile(rkt.vfx, true);
        this.triggerExplosion(rkt.pos, rkt.radius, true, stats, playerController, enemyManager);
        this.rockets.splice(i, 1);
      }
    }

    // 3. Pociski laserowe wrogów
    for (let i = this.enemyLasers.length - 1; i >= 0; i--) {
      const lz = this.enemyLasers[i];
      lz.life -= dt;
      const step = lz.vel.clone().multiplyScalar(dt);
      this.raycaster.set(lz.pos, lz.dir);
      this.raycaster.far = step.length();
      const envHits = this.raycaster.intersectObjects(this.collision.environmentColliders, false);
      if (envHits.length > 0) {
        const hit = envHits[0];
        if (hit.face) {
          this.hitNormal
            .copy(hit.face.normal)
            .transformDirection(hit.object.matrixWorld)
            .normalize();
        } else {
          this.hitNormal.set(0, 1, 0);
        }
        const surface = hit.object === this.collision.floorMesh ? 'floor' : 'obstacle';
        this.laserVFX.triggerImpact('enemy', hit.point, this.hitNormal, surface);
        this.laserVFX.releaseBeam(lz.beam);
        this.enemyLasers.splice(i, 1);
        continue;
      }

      lz.pos.add(step);
      this.laserVFX.updateBeam(lz.beam, lz.pos, lz.dir, lz.length);

      const dPlayerSq = (lz.pos.x - playerWorldPos.x) ** 2 + (lz.pos.z - playerWorldPos.z) ** 2;
      if (dPlayerSq < 0.65 ** 2) {
        if (!playerController.isInvulnerable()) {
          playerController.applyDamage(lz.damage, stats, lz.dir, 0, 0.42, 0.25, false);
        }
        this.hitNormal.set(lz.pos.x - playerWorldPos.x, 0.25, lz.pos.z - playerWorldPos.z);
        if (this.hitNormal.lengthSq() < 1e-5) {
          this.hitNormal.copy(lz.dir).negate();
        } else {
          this.hitNormal.normalize();
        }
        this.laserVFX.triggerImpact('enemy', lz.pos, this.hitNormal, 'character');
        this.laserVFX.releaseBeam(lz.beam);
        this.enemyLasers.splice(i, 1);
        continue;
      }

      if (lz.life <= 0) {
        this.laserVFX.releaseBeam(lz.beam);
        this.enemyLasers.splice(i, 1);
      }
    }

    // 4. Pociski moździerzowe artylerii
    for (let i = this.artilleryShells.length - 1; i >= 0; i--) {
      const sh = this.artilleryShells[i];
      sh.elapsed += dt;
      const t = THREE.MathUtils.clamp(sh.elapsed / sh.duration, 0, 1);
      this.shellCurPos.lerpVectors(sh.startPos, sh.targetPos, t);
      this.shellCurPos.y += Math.sin(t * Math.PI) * 9.5;
      sh.whistle?.move(this.shellCurPos);

      this.shellArcDir.subVectors(this.shellCurPos, sh.prevPos);
      if (this.shellArcDir.lengthSq() > 1e-8) {
        this.shellArcDir.normalize();
      } else {
        this.shellArcDir.set(0, -1, 0);
      }
      this.explosiveVFX.updateProjectile(sh.vfx, this.shellCurPos, this.shellArcDir, dt);
      sh.prevPos.copy(this.shellCurPos);

      sh.fillMesh.scale.setScalar(Math.max(0.08, t) * sh.blastRadius);
      (sh.fillMesh.material as THREE.MeshBasicMaterial).opacity = 0.1 + t * 0.28;
      (sh.ringMesh.material as THREE.MeshBasicMaterial).opacity = 0.45 + t * 0.5;

      if (t >= 1) {
        sh.whistle?.stop();
        this.explosiveVFX.releaseProjectile(sh.vfx, true);
        this.triggerExplosion(
          sh.targetPos,
          sh.blastRadius,
          false,
          stats,
          playerController,
          enemyManager,
          sh.damage
        );
        this.scene.remove(sh.ringMesh);
        this.scene.remove(sh.fillMesh);
        (sh.ringMesh.material as THREE.Material).dispose();
        (sh.fillMesh.material as THREE.Material).dispose();
        this.artilleryShells.splice(i, 1);
      }
    }

    // 5. Telegraficzne błyski ostrzy wręcz
    if (this.telegraphs.length > 0) {
      // Ustawienie flary przodem do kamery (w przybliżeniu do izometrycznej kamery sceny)
      this.tmpCamQuat.setFromEuler(new THREE.Euler(-0.87, 0, 0));
      for (let i = this.telegraphs.length - 1; i >= 0; i--) {
        const tg = this.telegraphs[i];
        tg.life -= dt;
        const t = THREE.MathUtils.clamp(1 - tg.life / tg.maxLife, 0, 1);
        tg.glintMat.uniforms.uProgress.value = t;
        tg.glintMesh.quaternion.copy(this.tmpCamQuat);
        tg.glintMesh.scale.setScalar(0.65 + Math.sin(t * Math.PI) * 0.65);

        tg.groundWarnMat.uniforms.uProgress.value = t;

        if (tg.life <= 0) {
          this.scene.remove(tg.glintMesh);
          this.scene.remove(tg.groundWarnMesh);
          tg.glintMat.dispose();
          tg.groundWarnMat.dispose();
          this.telegraphs.splice(i, 1);
        }
      }
    }

    // 6. Wielowarstwowe łuki cięć wręcz
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      const sl = this.slashes[i];
      sl.life -= dt;
      const t = THREE.MathUtils.clamp(1 - sl.life / sl.maxLife, 0, 1);

      sl.primaryMat.uniforms.uProgress.value = t;
      sl.outerWaveMat.uniforms.uProgress.value = t;
      sl.groundArcMat.uniforms.uProgress.value = t;

      const primaryScale = 0.92 + (1 - Math.pow(1 - t, 3)) * 0.24;
      sl.primaryMesh.scale.setScalar(primaryScale);

      const waveScale = 0.85 + (1 - Math.pow(1 - t, 4)) * 0.58;
      sl.outerWaveMesh.scale.setScalar(waveScale);

      sl.groundArcMesh.scale.setScalar(0.95 + t * 0.28);

      if (sl.life <= 0) {
        this.scene.remove(sl.group);
        this.scene.remove(sl.groundArcMesh);
        sl.primaryMat.dispose();
        sl.outerWaveMat.dispose();
        sl.groundArcMat.dispose();
        this.slashes.splice(i, 1);
      }
    }
  }

  public appendLightSources(lightSources: LightSource[]): void {
    for (const b of this.playerLasers) {
      lightSources.push({ position: b.pos, color: 0xffc857, intensity: 9, distance: 8 });
    }
    for (const b of this.enemyLasers) {
      lightSources.push({ position: b.pos, color: 0xff2965, intensity: 9, distance: 8 });
    }
    for (const r of this.rockets) {
      lightSources.push({ position: r.pos, color: 0xffa63b, intensity: 24, distance: 13 });
    }
    for (const sh of this.artilleryShells) {
      lightSources.push({ position: sh.prevPos, color: 0xff3b24, intensity: 22, distance: 14 });
    }
    for (const sl of this.slashes) {
      const t = Math.max(0, sl.life / sl.maxLife);
      lightSources.push({
        position: sl.lightPos,
        color: sl.lightColorHex,
        intensity: 16 * t * t,
        distance: 9,
      });
    }
  }
}
