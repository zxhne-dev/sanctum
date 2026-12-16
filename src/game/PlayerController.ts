import * as THREE from 'three';
import type JoltNS from 'jolt-physics';
import type { PBRMaterialSet } from '../assets';
import type { SoundEngine } from '../audio/SoundEngine';
import type { ArenaEnvironmentBuilder } from '../graphics/ArenaEnvironmentBuilder';
import type { ChiaroscuroLighting } from '../graphics/ChiaroscuroLighting';
import type { ExplosiveVFXSystem } from '../graphics/ExplosiveVFXSystem';
import type { JuiceController } from '../graphics/JuiceController';
import { ProceduralCharacterRig } from '../graphics/ProceduralCharacterRig';
import { addDynamicCapsule, type JoltContext } from '../physics';
import type { PlayerStats } from '../upgrades';
import type { GameHUD } from '../ui/GameHUD';
import {
  createRocketLauncher,
  createTacticalRifle,
  type RifleRig,
  type RocketLauncherRig,
} from '../weapons';
import type { CombatProjectiles } from './CombatProjectiles';
import type { EnemyManager } from './EnemyManager';
import { ROCKET_UNLOCK_LEVEL, shortestAngleDiff, type GameState } from './types';

type ArenaInstance = ReturnType<typeof ArenaEnvironmentBuilder.build>;

interface GlassShard {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
  active: boolean;
}

const PARRY_WINDOW = 0.22; // czas aktywnej gardy po kliknięciu PPM (s)
const PARRY_WHIFF_COOLDOWN = 0.52; // kara czasowa przy zbyt wczesnym kliknięciu
const PARRY_SUCCESS_INVULN = 0.42; // klatki nieśmiertelności po udanym parowaniu
const GLASS_SHARD_POOL_SIZE = 72;

/**
 * Zarządza postacią gracza: wejściem (klawiatura/mysz), ruchem fizycznym,
 * celownikiem naziemnym, unikiem, parowaniem pod PPM (z efektem pękającego szkła),
 * karabinem oraz wyrzutnią rakiet.
 */
export class PlayerController {
  public readonly rig: ProceduralCharacterRig;
  private readonly rifle: RifleRig;
  private readonly rocketLauncher: RocketLauncherRig;
  private readonly bodyId: JoltNS.BodyID;
  private readonly joltCtx: JoltContext;
  private readonly joltVel: JoltNS.Vec3;

  private readonly reticle: THREE.Mesh;
  private readonly reticleMat: THREE.MeshBasicMaterial;
  private readonly mistMarker: THREE.Mesh;
  private readonly mistUniforms = {
    uTime: { value: 0 },
    uDash: { value: 0 },
  };

  // --- Efekt pękającego szkła po parowaniu ---
  private readonly glassGroup = new THREE.Group();
  private readonly glassShards: GlassShard[] = [];
  private readonly glassShardGeos: THREE.BufferGeometry[] = [];
  private readonly glassShardMat: THREE.MeshPhysicalMaterial;
  private readonly parryShockRing: THREE.Mesh;
  private readonly parryShockRingGeo: THREE.RingGeometry;
  private readonly parryShockRingMat: THREE.MeshBasicMaterial;
  private parryRingLife = 0;
  private readonly parryRingMaxLife = 0.3;

  private parryActiveTimer = 0;
  private parryCooldownTimer = 0;

  private readonly vel = new THREE.Vector3();
  private readonly sfx: SoundEngine;
  private readonly lighting: ChiaroscuroLighting;
  private readonly dashDir = new THREE.Vector3();
  private readonly aimPoint = new THREE.Vector3();
  private readonly muzzleWorld = new THREE.Vector3();
  private readonly shooterCenter = new THREE.Vector3();
  private readonly desiredVel = new THREE.Vector3();

  private bodyYaw = 0;
  private aimYaw = 0;
  private yawRate = 0;

  public ammo: number;
  public isReloading = false;
  public reloadProgress = 0.0;
  public hasRocketLauncher = false;
  public isRocketArmed = false;
  public rocketCooldownTimer = 0;
  public dashTimer = 0;

  private dashActiveTimer = 0;
  private invulnTimer = 0;
  private fireTimer = 0;
  private hitStagger = 0;

  private readonly keys = new Set<string>();
  private mouseDown = false;
  private readonly mouseNdc = new THREE.Vector2();
  private readonly raycaster = new THREE.Raycaster();
  private readonly aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.25);

  constructor(
    scene: THREE.Scene,
    rendererDomElement: HTMLElement,
    joltCtx: JoltContext,
    materials: PBRMaterialSet,
    stats: PlayerStats,
    audio: SoundEngine,
    juice: JuiceController,
    lighting: ChiaroscuroLighting,
    hud: GameHUD,
    getState: () => GameState,
    onGameOver: () => void,
    combatRef: () => CombatProjectiles,
    enemyManagerRef: () => EnemyManager
  ) {
    this.joltCtx = joltCtx;
    this.joltVel = new joltCtx.Jolt.Vec3(0, 0, 0);
    this.ammo = stats.maxAmmo;
    this.lighting = lighting;

    // Celownik naziemny
    this.reticleMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.5, 1.05, 0.4),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.8,
      depthTest: false,
      depthWrite: false,
    });
    this.reticle = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.38, 24), this.reticleMat);
    this.reticle.rotation.x = -Math.PI / 2;
    this.reticle.position.y = 0.075;
    this.reticle.renderOrder = 10;
    scene.add(this.reticle);

    // Mglisty znacznik pod graczem
    const mistMat = new THREE.ShaderMaterial({
      uniforms: this.mistUniforms,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uDash;
        varying vec2 vUv;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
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
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            s += a * vnoise(p);
            p = p * 2.05 + vec2(9.2, 5.7);
            a *= 0.5;
          }
          return s;
        }

        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;

          float c1 = cos(uTime * 0.35);
          float s1 = sin(uTime * 0.35);
          vec2 rotP = vec2(c1 * p.x - s1 * p.y, s1 * p.x + c1 * p.y);

          float n1 = fbm(rotP * 2.3 + vec2(uTime * 0.18, -uTime * 0.14));
          float n2 = fbm(p * 3.6 - vec2(uTime * 0.24, uTime * 0.21));
          float mist = n1 * 0.58 + n2 * 0.42;

          float outerFade = pow(max(0.0, 1.0 - r), 2.15);
          float innerCushion = exp(-r * r * 4.5) * 0.68;
          float wispHalo = exp(-pow((r - 0.42) / 0.28, 2.0)) * (0.45 + 0.8 * mist);

          float pulse = 0.93 + 0.07 * sin(uTime * 2.4);
          float dashBoost = 1.0 + uDash * 0.35;
          float alpha = (innerCushion + wispHalo) * outerFade * (0.55 + 0.65 * mist) * 0.44 * pulse * dashBoost;
          alpha = clamp(alpha, 0.0, 0.55);
          if (alpha <= 0.004) discard;

          vec3 warmCoreCol = vec3(1.05, 0.88, 0.54);
          vec3 coolMistCol = vec3(0.64, 0.78, 0.95);
          vec3 col = mix(warmCoreCol, coolMistCol, smoothstep(0.14, 0.72, r));

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.mistMarker = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 3.3), mistMat);
    this.mistMarker.rotation.x = -Math.PI / 2;
    this.mistMarker.position.set(0, 0.071, 0);
    this.mistMarker.renderOrder = 3;
    scene.add(this.mistMarker);

    // Pula 3D ostrych odłamków szkła na potrzeby parowania (PPM)
    this.glassShardGeos = [
      this.createGlassShardGeometry(0.16, 0.28, 0.018),
      this.createGlassShardGeometry(0.12, 0.23, 0.015),
      this.createGlassShardGeometry(0.21, 0.15, 0.016),
    ];
    this.glassShardMat = new THREE.MeshPhysicalMaterial({
      color: 0xe6f8ff,
      emissive: 0x7dd3fc,
      emissiveIntensity: 0.65,
      roughness: 0.06,
      metalness: 0.15,
      reflectivity: 1.0,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });

    for (let i = 0; i < GLASS_SHARD_POOL_SIZE; i++) {
      const geo = this.glassShardGeos[i % this.glassShardGeos.length];
      const mesh = new THREE.Mesh(geo, this.glassShardMat);
      mesh.visible = false;
      this.glassGroup.add(mesh);
      this.glassShards.push({
        mesh,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        baseScale: 1,
        active: false,
      });
    }

    this.parryShockRingGeo = new THREE.RingGeometry(0.24, 0.44, 28);
    this.parryShockRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.9, 2.6, 3.2),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.parryShockRing = new THREE.Mesh(this.parryShockRingGeo, this.parryShockRingMat);
    this.parryShockRing.visible = false;
    this.glassGroup.add(this.parryShockRing);
    scene.add(this.glassGroup);

    // Hierarchiczny model PBR gracza + uzbrojenie
    this.rig = new ProceduralCharacterRig('player', materials, new THREE.Color(0xfbbf24));
    this.rifle = createTacticalRifle(materials);
    this.rocketLauncher = createRocketLauncher(materials);
    this.rig.attachWeapon(this.rifle);
    this.rig.attachRocketLauncher(this.rocketLauncher);
    this.sfx = audio;
    this.rig.onFootstep = (_foot, speedRatio) => {
      audio.play('footstep', {
        position: this.rig.root.position,
        gain: Math.min(1, speedRatio),
      });
    };
    scene.add(this.rig.root);

    this.bodyId = addDynamicCapsule(joltCtx, 0, 1.0, 0, 0.5, 0.45);

    this.bindEvents(
      rendererDomElement,
      stats,
      audio,
      juice,
      lighting,
      hud,
      getState,
      onGameOver,
      combatRef,
      enemyManagerRef
    );
  }

  private createGlassShardGeometry(w: number, h: number, thickness: number): THREE.BufferGeometry {
    const shape = new THREE.Shape();
    shape.moveTo(0, h * 0.62);
    shape.lineTo(-w * 0.55, -h * 0.34);
    shape.lineTo(w * 0.14, -h * 0.52);
    shape.lineTo(w * 0.52, -h * 0.08);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: false,
    });
    geo.center();
    return geo;
  }

  /** Aktywuje krótkie okno parowania po naciśnięciu Prawego Przycisku Myszy (PPM). */
  public triggerParry(): boolean {
    if (this.parryCooldownTimer > 0 || this.parryActiveTimer > 0) {
      return false;
    }
    this.parryActiveTimer = PARRY_WINDOW;
    this.parryCooldownTimer = PARRY_WHIFF_COOLDOWN;
    this.rig.triggerRecoil(0.55);
    this.sfx.play('ui_hover', { rate: 1.55, gain: 0.7 });
    return true;
  }

  public isParrying(): boolean {
    return this.parryActiveTimer > 0;
  }

  /** Wyzwala wybuch odłamków pękającego szkła sypiących się z postaci gracza. */
  public spawnParryGlassShatter(count = 56): void {
    const pPos = this.joltCtx.bodyInterface.GetPosition(this.bodyId);
    const origin = new THREE.Vector3(pPos.GetX(), pPos.GetY() + 0.18, pPos.GetZ());

    this.parryShockRing.position.copy(origin);
    this.parryShockRing.rotation.set(
      (Math.random() - 0.5) * 0.55,
      Math.random() * Math.PI * 2,
      (Math.random() - 0.5) * 0.55
    );
    this.parryShockRing.scale.setScalar(0.35);
    this.parryShockRing.visible = true;
    this.parryRingLife = 0.001;

    let spawned = 0;
    for (const shard of this.glassShards) {
      if (shard.active) continue;

      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.25) * Math.PI * 0.65;
      const speed = 3.4 + Math.random() * 6.2;

      shard.mesh.position.set(
        origin.x + (Math.random() - 0.5) * 0.5,
        origin.y + (Math.random() - 0.5) * 0.72,
        origin.z + (Math.random() - 0.5) * 0.5
      );

      shard.vel.set(
        Math.cos(theta) * Math.cos(phi) * speed,
        Math.abs(Math.sin(phi)) * speed + 2.1 + Math.random() * 2.6,
        Math.sin(theta) * Math.cos(phi) * speed
      );

      shard.angVel.set(
        (Math.random() - 0.5) * 26,
        (Math.random() - 0.5) * 26,
        (Math.random() - 0.5) * 26
      );

      shard.baseScale = 0.68 + Math.random() * 0.88;
      shard.mesh.scale.setScalar(shard.baseScale);
      shard.mesh.rotation.set(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2
      );

      shard.life = 0;
      shard.maxLife = 0.58 + Math.random() * 0.45;
      shard.active = true;
      shard.mesh.visible = true;

      spawned++;
      if (spawned >= count) break;
    }
  }

  private updateGlassShatterVFX(dt: number): void {
    if (this.parryShockRing.visible) {
      this.parryRingLife += dt;
      const t = Math.min(this.parryRingLife / this.parryRingMaxLife, 1);
      this.parryShockRing.scale.setScalar(0.35 + t * 3.4);
      this.parryShockRingMat.opacity = (1 - t) * 0.9;
      if (t >= 1) this.parryShockRing.visible = false;
    }

    const gravity = -20.5;
    for (const shard of this.glassShards) {
      if (!shard.active) continue;

      shard.life += dt;
      if (shard.life >= shard.maxLife) {
        shard.active = false;
        shard.mesh.visible = false;
        continue;
      }

      shard.vel.y += gravity * dt;
      shard.mesh.position.addScaledVector(shard.vel, dt);

      // Odbicie od kamiennej posadzki areny
      if (shard.mesh.position.y < 0.035) {
        shard.mesh.position.y = 0.035;
        shard.vel.y = Math.abs(shard.vel.y) * 0.36;
        shard.vel.x *= 0.72;
        shard.vel.z *= 0.72;
      }

      shard.mesh.rotation.x += shard.angVel.x * dt;
      shard.mesh.rotation.y += shard.angVel.y * dt;
      shard.mesh.rotation.z += shard.angVel.z * dt;

      const t = shard.life / shard.maxLife;
      const scaleMult = t > 0.62 ? 1 - (t - 0.62) / 0.38 : 1;
      shard.mesh.scale.setScalar(Math.max(0.01, shard.baseScale * scaleMult));
    }
  }

  private bindEvents(
    rendererDomElement: HTMLElement,
    stats: PlayerStats,
    audio: SoundEngine,
    juice: JuiceController,
    lighting: ChiaroscuroLighting,
    _hud: GameHUD,
    getState: () => GameState,
    _onGameOver: () => void,
    combatRef: () => CombatProjectiles,
    enemyManagerRef: () => EnemyManager
  ): void {
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      this.keys.add(k);

      if (k === 'r' && getState() === 'playing' && !this.isRocketArmed) {
        this.startReload(stats);
      }

      if (k === 'e' && getState() === 'playing') {
        if (this.hasRocketLauncher && this.rocketCooldownTimer <= 0) {
          this.isRocketArmed = !this.isRocketArmed;
          audio.play('rocket_arm', { rate: this.isRocketArmed ? 1 : 0.8 });
          if (this.isRocketArmed && this.isReloading) {
            this.isReloading = false;
            this.reloadProgress = 0.0;
          }
        }
      }

      if (k === ' ' && getState() === 'playing' && this.dashTimer <= 0) {
        this.dashTimer = stats.dashCooldown;
        this.dashActiveTimer = 0.18;
        this.invulnTimer = 0.28;
        this.dashDir.set(
          (this.keys.has('d') || this.keys.has('arrowright') ? 1 : 0) -
            (this.keys.has('a') || this.keys.has('arrowleft') ? 1 : 0),
          0,
          (this.keys.has('s') || this.keys.has('arrowdown') ? 1 : 0) -
            (this.keys.has('w') || this.keys.has('arrowup') ? 1 : 0)
        );
        if (this.dashDir.lengthSq() === 0) {
          this.dashDir.set(Math.sin(this.aimYaw), 0, Math.cos(this.aimYaw));
        } else {
          this.dashDir.normalize();
        }
        juice.onPlayerDash(this.dashDir);
        audio.play('dash');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase());

    const onMouseMove = (e: MouseEvent) => {
      this.mouseNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.mouseNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
    };

    const onMouseDown = (e: MouseEvent) => {
      // Prawy Przycisk Myszy (PPM): Parowanie ataków przeciwnika (szczególnie laserów)
      if (e.button === 2) {
        if (getState() === 'playing') {
          this.triggerParry();
        }
        return;
      }

      if (e.button !== 0) return;

      if (
        getState() === 'playing' &&
        this.hasRocketLauncher &&
        this.isRocketArmed &&
        this.rocketCooldownTimer <= 0
      ) {
        this.rig.root.updateMatrixWorld(true);
        const launchPos = this.rocketLauncher.getMuzzleWorldPosition();
        launchPos.y = 1.48;

        this.isRocketArmed = false;
        this.rocketCooldownTimer = stats.rocketCooldown;
        this.rig.triggerRecoil(1.45);

        const pPos = this.joltCtx.bodyInterface.GetPosition(this.bodyId);
        const shoulderOrigin = new THREE.Vector3(pPos.GetX(), 1.48, pPos.GetZ());

        const dir = new THREE.Vector3(
          this.aimPoint.x - launchPos.x,
          0,
          this.aimPoint.z - launchPos.z
        );
        if (dir.lengthSq() < 0.05) {
          dir.set(Math.sin(this.aimYaw), 0, Math.cos(this.aimYaw));
        } else {
          dir.normalize();
        }

        audio.play('rocket_launch', { position: launchPos });
        lighting.triggerFlash(launchPos, 18, 0xff9a2e);
        juice.onRocketLaunch(dir);

        combatRef().launchRocket(
          launchPos,
          shoulderOrigin,
          dir,
          stats,
          this,
          enemyManagerRef()
        );
        return;
      }

      this.mouseDown = true;
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) this.mouseDown = false;
    };

    window.addEventListener('contextmenu', onContextMenu);
    rendererDomElement.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('blur', () => this.clearInput());
  }

  public clearInput(): void {
    this.keys.clear();
    this.mouseDown = false;
  }

  public startReload(stats: PlayerStats): void {
    if (this.isReloading || this.ammo >= stats.maxAmmo) return;
    this.isReloading = true;
    this.sfx.play('reload_start');
    this.reloadProgress = 0.0;
  }

  public onUpgradeApplied(stats: PlayerStats): void {
    if (!this.isReloading) {
      this.ammo = Math.min(stats.maxAmmo, this.ammo + 4);
    }
  }

  public checkLevelUnlocks(
    level: number,
    explosiveVFX: ExplosiveVFXSystem,
    juice: JuiceController,
    hud: GameHUD
  ): void {
    if (!this.hasRocketLauncher && level >= ROCKET_UNLOCK_LEVEL) {
      this.hasRocketLauncher = true;
      this.sfx.play('unlock', { delay: 0.9 });
      hud.showUnlockNotification(
        'ODBLOKOWANO: WYRZUTNIA RAKIET! Naciśnij [E], aby rozłożyć moduł, i [LPM], aby wystrzelić.'
      );
      const pPos = this.joltCtx.bodyInterface.GetPosition(this.bodyId);
      const center = new THREE.Vector3(pPos.GetX(), 0.25, pPos.GetZ());
      explosiveVFX.spawnShockwave(center, 3.8, new THREE.Color(0xf59e0b));
      explosiveVFX.spawnBurstParticles(center, 42, 'player', 2.6);
      juice.addShake(0.32, new THREE.Vector3(0, 1, 0), 0.22);
      juice.addChromaticSpike(0.008, new THREE.Vector3(0, 0, 1), 0.015);
    }
  }

  public getPosition(): THREE.Vector3 {
    const p = this.joltCtx.bodyInterface.GetPosition(this.bodyId);
    return new THREE.Vector3(p.GetX(), p.GetY(), p.GetZ());
  }

  public getBodyPosition(): JoltNS.RVec3 {
    return this.joltCtx.bodyInterface.GetPosition(this.bodyId);
  }

  public getVelocity(): THREE.Vector3 {
    return this.vel;
  }

  public getAimYaw(): number {
    return this.aimYaw;
  }

  public isInvulnerable(): boolean {
    return this.invulnTimer > 0;
  }

  private onDamagedHooks?: {
    juice: JuiceController;
    audio: SoundEngine;
    hud: GameHUD;
    onDeath: () => void;
  };

  public setDamageHooks(
    juice: JuiceController,
    audio: SoundEngine,
    hud: GameHUD,
    onDeath: () => void
  ): void {
    this.onDamagedHooks = { juice, audio, hud, onDeath };
  }

  /**
   * Aplikuje obrażenia graczowi lub — jeśli gracz aktywował parowanie PPM —
   * paruje atak, wyzwala odłamki pękającego szkła i zwraca `true`.
   */
  public applyDamage(
    amount: number,
    stats: PlayerStats,
    knockbackDir: THREE.Vector3,
    knockbackForce: number,
    invulnDuration: number,
    staggerDuration: number,
    duckAudio: boolean
  ): boolean {
    // Sprawdzenie aktywnego parowania pod Prawym Przyciskiem Myszy
    if (this.parryActiveTimer > 0) {
      this.parryActiveTimer = 0;
      this.parryCooldownTimer = 0.08; // niemal natychmiastowy reset pod kolejne parowanie
      this.invulnTimer = Math.max(this.invulnTimer, PARRY_SUCCESS_INVULN);

      this.spawnParryGlassShatter(58);
      this.rig.triggerRecoil(1.2);

      // Lekkie wytracenie pędu i stabilizacja pozycji przy bloku
      this.vel.multiplyScalar(0.25);
      if (knockbackForce > 0) {
        this.vel.x += knockbackDir.x * Math.min(knockbackForce * 0.45, 3.2);
        this.vel.z += knockbackDir.z * Math.min(knockbackForce * 0.45, 3.2);
      }

      const playerPos = this.getPosition();
      this.lighting.triggerFlash(playerPos, 16, 0x9be8ff);

      if (this.onDamagedHooks) {
        this.onDamagedHooks.audio.play('ricochet', {
          position: playerPos,
          rate: 1.18,
          gain: 1.35,
        });
        this.onDamagedHooks.audio.play('laser_impact', {
          position: playerPos,
          rate: 1.35,
          gain: 0.95,
        });
        this.onDamagedHooks.juice.addChromaticSpike(0.018, knockbackDir, 0.028);
        this.onDamagedHooks.juice.triggerHitstop(0.055, true);
      }
      return true;
    }

    if (this.invulnTimer > 0) return false;

    stats.hp -= amount;
    this.invulnTimer = invulnDuration;
    this.hitStagger = staggerDuration;
    this.vel.x += knockbackDir.x * knockbackForce;
    this.vel.z += knockbackDir.z * knockbackForce;

    if (this.onDamagedHooks) {
      this.onDamagedHooks.hud.triggerDamageFlash(0.85);
      this.onDamagedHooks.juice.onPlayerDamaged(knockbackDir);
      if (stats.hp > 0) this.onDamagedHooks.audio.play('player_hurt');
      if (duckAudio) {
        this.onDamagedHooks.audio.duck();
      }
      if (stats.hp <= 0) {
        stats.hp = 0;
        this.onDamagedHooks.onDeath();
      }
    }
    return false;
  }

  public update(
    dt: number,
    elapsed: number,
    now: number,
    camera: THREE.PerspectiveCamera,
    stats: PlayerStats,
    combat: CombatProjectiles,
    audio: SoundEngine,
    arena: ArenaInstance
  ): void {
    if (this.parryActiveTimer > 0) {
      this.parryActiveTimer = Math.max(0, this.parryActiveTimer - dt);
    }
    if (this.parryCooldownTimer > 0) {
      this.parryCooldownTimer = Math.max(0, this.parryCooldownTimer - dt);
    }
    if (this.dashTimer > 0) this.dashTimer = Math.max(0, this.dashTimer - dt);
    if (this.dashActiveTimer > 0) this.dashActiveTimer = Math.max(0, this.dashActiveTimer - dt);
    if (this.rocketCooldownTimer > 0) {
      this.rocketCooldownTimer = Math.max(0, this.rocketCooldownTimer - dt);
    }
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.fireTimer > 0) this.fireTimer = Math.max(0, this.fireTimer - dt);
    if (this.hitStagger > 0) this.hitStagger = Math.max(0, this.hitStagger - dt);

    this.updateGlassShatterVFX(dt);

    if (this.isReloading) {
      this.reloadProgress = Math.min(1.0, this.reloadProgress + dt / stats.reloadTime);
      if (this.reloadProgress >= 1.0) {
        this.isReloading = false;
        this.reloadProgress = 0.0;
        this.ammo = stats.maxAmmo;
        audio.play('reload_end');
      }
    }

    const inputVec = new THREE.Vector3(
      (this.keys.has('d') || this.keys.has('arrowright') ? 1 : 0) -
        (this.keys.has('a') || this.keys.has('arrowleft') ? 1 : 0),
      0,
      (this.keys.has('s') || this.keys.has('arrowdown') ? 1 : 0) -
        (this.keys.has('w') || this.keys.has('arrowup') ? 1 : 0)
    );

    if (this.dashActiveTimer > 0) {
      this.vel.copy(this.dashDir).multiplyScalar(25);
    } else if (inputVec.lengthSq() > 0) {
      inputVec.normalize();
      this.desiredVel.copy(inputVec).multiplyScalar(stats.moveSpeed);
      this.vel.lerp(this.desiredVel, 1 - Math.exp(-11 * dt));
    } else {
      this.vel.lerp(this.desiredVel.set(0, 0, 0), 1 - Math.exp(-13 * dt));
    }

    this.joltVel.Set(this.vel.x, 0, this.vel.z);
    this.joltCtx.bodyInterface.SetLinearVelocity(this.bodyId, this.joltVel);

    this.joltCtx.jolt.Step(dt, 1);

    const pPos = this.joltCtx.bodyInterface.GetPosition(this.bodyId);
    const px = pPos.GetX();
    const py = pPos.GetY();
    const pz = pPos.GetZ();
    this.rig.root.position.set(px, py - 0.95, pz);
    this.mistMarker.position.set(px, 0.071, pz);
    this.mistUniforms.uTime.value = elapsed;
    this.mistUniforms.uDash.value = this.dashActiveTimer > 0 ? 1.0 : 0.0;
    audio.setListener(px, pz);
    arena.updateWallFade(px, pz, dt);

    this.raycaster.setFromCamera(this.mouseNdc, camera);
    const targetAimDir = new THREE.Vector3(Math.sin(this.aimYaw), 0, Math.cos(this.aimYaw));
    if (this.raycaster.ray.intersectPlane(this.aimPlane, this.aimPoint)) {
      this.reticle.position.set(this.aimPoint.x, 0.075, this.aimPoint.z);
      const dx = this.aimPoint.x - px;
      const dz = this.aimPoint.z - pz;
      if (dx * dx + dz * dz > 0.05) {
        this.aimYaw = Math.atan2(dx, dz);
        targetAimDir.set(dx, 0, dz).normalize();
      }
    }

    if (this.parryActiveTimer > 0) {
      this.reticle.scale.setScalar(1.32);
      this.reticleMat.color.setRGB(0.85, 1.95, 2.4);
    } else if (this.isRocketArmed) {
      const pulse = 1.55 + Math.sin(now * 0.015) * 0.18;
      this.reticle.scale.setScalar(pulse);
      this.reticleMat.color.setRGB(1.9, 0.5, 0.15);
    } else {
      this.reticle.scale.setScalar(1.0);
      this.reticleMat.color.setRGB(1.5, 1.05, 0.4);
    }

    const speed = this.vel.length();
    const speedRatio = THREE.MathUtils.clamp(speed / stats.moveSpeed, 0, 1);
    const forwardDot =
      speed > 0.05
        ? (this.vel.x / speed) * targetAimDir.x + (this.vel.z / speed) * targetAimDir.z
        : 1;
    const isMovingBackward = speedRatio > 0.12 && forwardDot < -0.2;

    const targetBodyYaw = isMovingBackward
      ? this.aimYaw
      : speedRatio > 0.35
        ? Math.atan2(
            THREE.MathUtils.lerp(Math.sin(this.aimYaw), this.vel.x / (speed || 1), 0.35),
            THREE.MathUtils.lerp(Math.cos(this.aimYaw), this.vel.z / (speed || 1), 0.35)
          )
        : this.aimYaw;

    const yawDiff = shortestAngleDiff(this.bodyYaw, targetBodyYaw);
    const yawStep = yawDiff * (1 - Math.exp(-12 * dt));
    this.bodyYaw += yawStep;
    this.yawRate = yawStep / Math.max(1e-4, dt);
    this.rig.root.rotation.y = this.bodyYaw;

    this.rig.update({
      dt,
      elapsed,
      velocity: this.vel,
      maxSpeed: stats.moveSpeed,
      bodyYaw: this.bodyYaw,
      aimYaw: this.aimYaw,
      yawRate: this.yawRate,
      isDashing: this.dashActiveTimer > 0,
      hitStagger: this.hitStagger / 0.28,
      isReloading: this.isReloading,
      reloadProgress: this.reloadProgress,
      hasRocketLauncher: this.hasRocketLauncher,
      isRocketArmed: this.isRocketArmed,
    });

    if (this.mouseDown && this.fireTimer <= 0 && !this.isReloading && !this.isRocketArmed) {
      if (this.ammo > 0) {
        this.fireTimer = 1 / stats.fireRate;
        this.ammo = Math.max(0, this.ammo - 1);
        this.rig.triggerRecoil(1.0);
        if (this.ammo <= 0) {
          this.startReload(stats);
        }

        this.rifle.getMuzzleWorldPosition(this.muzzleWorld);
        const shootDir = new THREE.Vector3(
          this.aimPoint.x - this.muzzleWorld.x,
          0,
          this.aimPoint.z - this.muzzleWorld.z
        );
        if (shootDir.lengthSq() < 0.1) shootDir.copy(targetAimDir);
        shootDir.normalize();
        this.muzzleWorld.y = 1.26;
        this.shooterCenter.set(px, 1.26, pz);
        combat.fireLaser(this.muzzleWorld.clone(), shootDir, true, stats, this.shooterCenter);
      } else {
        this.startReload(stats);
      }
    }
  }

  public syncMistPosition(): void {
    const pPos = this.joltCtx.bodyInterface.GetPosition(this.bodyId);
    this.mistMarker.position.set(pPos.GetX(), 0.071, pPos.GetZ());
  }
}
