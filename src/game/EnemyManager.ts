import * as THREE from 'three';
import type JoltNS from 'jolt-physics';
import type { PBRMaterialSet } from '../assets';
import type { SoundEngine } from '../audio/SoundEngine';
import type { EnemyDefeatVFXSystem } from '../graphics/EnemyDefeatVFX';
import type { ExplosiveVFXSystem } from '../graphics/ExplosiveVFXSystem';
import type { JuiceController } from '../graphics/JuiceController';
import { ProceduralCharacterRig } from '../graphics/ProceduralCharacterRig';
import { addDynamicCapsule, type JoltContext } from '../physics';
import type { PlayerStats } from '../upgrades';
import {
  createEnemyHalberd,
  createEnemyLaserMusket,
  createEnemyMortarCannon,
} from '../weapons';
import type { CombatProjectiles } from './CombatProjectiles';
import type { PlayerController } from './PlayerController';
import {
  shortestAngleDiff,
  type ArenaCollisionContext,
  type EnemyArchetype,
  type EnemyEntity,
} from './types';
import { WaveDirector, type EnemyTier, type SpawnRequest } from './WaveDirector';
import type { XpOrbSystem } from './XpOrbSystem';
import { VorathBoss, type BossHudState } from './VorathBoss';

const SPATIAL_CELL_SIZE = 2.4;

/**
 * Zarządza falą przeciwników: wielotorowym reżyserem fal (WaveDirector),
 * sztuczną inteligencją 3 archetypów, recyklingiem oddalonych jednostek,
 * separacją tłumu opartą na siatce przestrzennej oraz efektami pokonania.
 */
export class EnemyManager {
  private readonly scene: THREE.Scene;
  private readonly joltCtx: JoltContext;
  private readonly materials: PBRMaterialSet;
  private readonly collision: ArenaCollisionContext;
  private readonly xpOrbs: XpOrbSystem;
  private readonly defeatVFX: EnemyDefeatVFXSystem;
  private readonly explosiveVFX: ExplosiveVFXSystem;
  private readonly juice: JuiceController;
  private readonly audio: SoundEngine;

  private readonly waveDirector = new WaveDirector();
  private readonly enemies: EnemyEntity[] = [];
  private vorath: VorathBoss | null = null;
  private vorathSpawned = false;
  private swarmHeld = false;
  private clock = 0;
  /** Dopóki boss żyje, zegar meczu i licznik fal stoją. */
  public get isBossActive(): boolean { return this.vorath !== null; }
  private readonly aimBeamGeo = new THREE.BoxGeometry(0.035, 0.035, 1.0);
  private readonly spatialGrid = new Map<number, number[]>();
  private readonly playerPos2D = new THREE.Vector2();
  private readonly joltWarpPos: JoltNS.RVec3;

  public kills = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly desiredVel = new THREE.Vector3();
  private readonly steerDir = new THREE.Vector3();
  private readonly strafeVec = new THREE.Vector3();
  private readonly sepForce = new THREE.Vector3();
  private readonly avoidForce = new THREE.Vector3();
  private readonly tempVec = new THREE.Vector3();
  private readonly shooterCenter = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    joltCtx: JoltContext,
    materials: PBRMaterialSet,
    collision: ArenaCollisionContext,
    xpOrbs: XpOrbSystem,
    defeatVFX: EnemyDefeatVFXSystem,
    explosiveVFX: ExplosiveVFXSystem,
    juice: JuiceController,
    audio: SoundEngine
  ) {
    this.scene = scene;
    this.joltCtx = joltCtx;
    this.materials = materials;
    this.collision = collision;
    this.xpOrbs = xpOrbs;
    this.defeatVFX = defeatVFX;
    this.explosiveVFX = explosiveVFX;
    this.juice = juice;
    this.audio = audio;
    this.joltWarpPos = new joltCtx.Jolt.RVec3(0, 0, 0);
  }

  public disposeBossEncounter(): void {
    this.vorath?.dispose();
    this.vorath = null;
  }

  public getEnemies(): EnemyEntity[] {
    return this.enemies;
  }

  public getBossHudState(): BossHudState {
    return this.vorath?.getHudState() ?? { active: false, name: 'VORATH — KRÓL ROZDARCIA', hp: 0, maxHp: 1, phase: 1 };
  }

  public getBossPosition(): THREE.Vector3 | null {
    return this.vorath?.getPosition() ?? null;
  }

  public getBossRadius(): number {
    return this.vorath?.radius ?? 0;
  }

  public damageBoss(amount: number, hitPos: THREE.Vector3, hitDir: THREE.Vector3): void {
    if (!this.vorath) return;
    const lethal = this.vorath.getHudState().hp <= amount;
    this.explosiveVFX.spawnBurstParticles(hitPos, 10, 'player', 0.9);
    this.juice.onEnemyHit(hitDir, lethal);
    this.vorath.damage(amount);
  }

  public getCurrentWave(elapsed: number): number {
    return this.waveDirector.getWaveNumber(elapsed);
  }

  private getGlowColor(archetype: EnemyArchetype, tier: EnemyTier, isElite: boolean): THREE.Color {
    if (isElite) {
      return new THREE.Color(0xfacc15); // Złocisty żar Elit / Mini-Bossów
    }
    if (archetype === 'artillery') {
      return tier === 3
        ? new THREE.Color(0xff3d00)
        : tier === 2
          ? new THREE.Color(0xfb923c)
          : new THREE.Color(0xf97316);
    }
    if (archetype === 'laser') {
      return tier === 3
        ? new THREE.Color(0xc026d3)
        : tier === 2
          ? new THREE.Color(0xf43f5e)
          : new THREE.Color(0xe11d48);
    }
    return tier === 3
      ? new THREE.Color(0x991b1b)
      : tier === 2
        ? new THREE.Color(0xdc2626)
        : new THREE.Color(0xef4444);
  }

  public spawnFromRequest(req: SpawnRequest): void {
    const { archetype, tier, isElite, position } = req;
    const glowColor = this.getGlowColor(archetype, tier, isElite);

    const rig = new ProceduralCharacterRig(
      archetype,
      this.materials,
      glowColor,
      req.scaleMultiplier
    );
    const weapon =
      archetype === 'artillery'
        ? createEnemyMortarCannon(this.materials, glowColor)
        : archetype === 'laser'
          ? createEnemyLaserMusket(this.materials, glowColor)
          : createEnemyHalberd(this.materials, glowColor);

    rig.attachWeapon(weapon);
    rig.root.position.set(position.x, 0, position.z);
    this.scene.add(rig.root);

    let aimBeam: THREE.Mesh | null = null;
    if (archetype === 'laser') {
      const beamMat = new THREE.MeshBasicMaterial({
        color: isElite ? new THREE.Color(2.2, 1.4, 0.25) : new THREE.Color(1.8, 0.17, 0.7),
        transparent: true,
        opacity: 0.0,
      });
      aimBeam = new THREE.Mesh(this.aimBeamGeo, beamMat);
      aimBeam.visible = false;
      this.scene.add(aimBeam);
    }

    const basePhysScale =
      archetype === 'artillery' ? 1.24 : archetype === 'laser' ? 1.07 : 1.05;
    const physScale = basePhysScale * req.scaleMultiplier;
    const radius = 0.45 * physScale;
    const bodyId = addDynamicCapsule(
      this.joltCtx,
      position.x,
      1.0 * physScale,
      position.z,
      0.45 * physScale,
      radius
    );

    const baseHp = archetype === 'artillery' ? 88 : archetype === 'laser' ? 56 : 68;
    const baseSpeed = archetype === 'artillery' ? 3.8 : archetype === 'laser' ? 4.8 : 5.6;
    const baseDamage = archetype === 'artillery' ? 26 : archetype === 'laser' ? 16 : 14;
    const baseXp = archetype === 'artillery' ? 26 : archetype === 'laser' ? 18 : 14;

    const finalHp = Math.round(baseHp * req.hpMultiplier);

    this.enemies.push({
      archetype,
      rig,
      weapon,
      mesh: rig.root,
      bodyId,
      aimBeam,
      vel: new THREE.Vector3(),
      yawRate: 0,
      strafeSign: Math.random() < 0.5 ? 1 : -1,
      strafeChangeTimer: 1.8 + Math.random() * 1.8,
      hp: finalHp,
      maxHp: finalHp,
      speed: Math.min(9.2, baseSpeed * req.speedMultiplier),
      damage: Math.round(baseDamage * req.damageMultiplier),
      xpValue: Math.round(baseXp * req.xpMultiplier),
      radius,
      hitFlash: 0,
      hitStagger: 0,
      stunTimer: 0,
      attackTimer: 0,
      attackDuration: 0,
      attackCooldown: archetype === 'melee' ? 0 : 0.75,
      attackDealt: false,
      telegraphSpawned: false,
      lockedAimDir: new THREE.Vector3(0, 0, 1),
      glowColor,
    });
  }

  public damageAndKillEnemy(
    e: EnemyEntity,
    index: number,
    amount: number,
    hitPos: THREE.Vector3,
    hitDir?: THREE.Vector3,
    staggerDuration = 0.16,
    spawnBurst = true
  ): void {
    e.hp -= amount;
    e.hitFlash = 0.12;
    e.hitStagger = Math.max(e.hitStagger, staggerDuration);
    if (spawnBurst) {
      this.explosiveVFX.spawnBurstParticles(hitPos, 24, 'player', 2.2);
    }

    const isKill = e.hp <= 0;
    const impactDir = hitDir ?? new THREE.Vector3(0, 0, 1);
    this.juice.onEnemyHit(impactDir, isKill);

    if (isKill) {
      this.kills++;
      this.audio.play('enemy_death', { position: e.mesh.position });
      const bodyInterface = this.joltCtx.bodyInterface;
      const ePos = bodyInterface.GetPosition(e.bodyId);
      const deathPos = new THREE.Vector3(ePos.GetX(), 0, ePos.GetZ());

      this.xpOrbs.spawn(deathPos, e.xpValue);

      if (e.aimBeam) {
        this.scene.remove(e.aimBeam);
        (e.aimBeam.material as THREE.Material).dispose();
        e.aimBeam = null;
      }

      this.defeatVFX.spawnDefeat({
        rig: e.rig,
        archetype: e.archetype,
        position: deathPos,
        impactDir,
        bodyYaw: e.mesh.rotation.y,
        velocity: e.vel,
      });

      bodyInterface.RemoveBody(e.bodyId);
      bodyInterface.DestroyBody(e.bodyId);
      this.enemies.splice(index, 1);
    }
  }

  /** Wejście bossa: drobni przeciwnicy znikają, zostawiając swoje XP. */
  private banishSwarm(): void {
    const bodyInterface = this.joltCtx.bodyInterface;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      this.damageAndKillEnemy(e, i, e.hp, e.mesh.position.clone(), undefined, 0, false);
      this.kills--;
    }
  }

  private cellKey(cx: number, cz: number): number {
    return ((cx + 512) << 12) | (cz + 512);
  }

  private rebuildSpatialGrid(bodyInterface: JoltNS.BodyInterface): void {
    this.spatialGrid.clear();
    for (let i = 0; i < this.enemies.length; i++) {
      const p = bodyInterface.GetPosition(this.enemies[i].bodyId);
      const cx = Math.floor(p.GetX() / SPATIAL_CELL_SIZE);
      const cz = Math.floor(p.GetZ() / SPATIAL_CELL_SIZE);
      const key = this.cellKey(cx, cz);
      let bucket = this.spatialGrid.get(key);
      if (!bucket) {
        bucket = [];
        this.spatialGrid.set(key, bucket);
      }
      bucket.push(i);
    }
  }

  public update(
    dt: number,
    elapsed: number,
    _wave: number,
    stats: PlayerStats,
    playerController: PlayerController,
    combat: CombatProjectiles
  ): void {
    this.clock += dt;
    const bodyInterface = this.joltCtx.bodyInterface;
    const pPos = playerController.getBodyPosition();
    const px = pPos.GetX();
    const pz = pPos.GetZ();
    const playerVel = playerController.getVelocity();
    this.playerPos2D.set(px, pz);

    // 02:30 — dedicated boss encounter, independent from the regular swarm cap.
    if (!this.vorathSpawned && elapsed >= 150) {
      this.vorathSpawned = true;
      this.banishSwarm();
      this.swarmHeld = true;
      const theta = Math.atan2(-pz, -px) + (Math.random() - 0.5) * 0.7;
      const spawn = this.waveDirector.resolveSafeArenaPoint(this.playerPos2D, theta, 17);
      this.vorath = new VorathBoss(this.scene, this.joltCtx, this.materials, spawn, (position) => {
        this.kills++;
        this.xpOrbs.spawn(position, 420);
        this.audio.play('enemy_death', { position });
        this.explosiveVFX.spawnBurstParticles(position.clone().add(new THREE.Vector3(0, 2, 0)), 72, 'player', 3.2);
        this.juice.onEnemyHit(new THREE.Vector3(0, 1, 0), true);
        this.vorath = null;
      }, (key, position) => this.audio.play(key, { position }));
      this.audio.play('wave_start');
    }
    this.vorath?.update(dt, elapsed, stats, playerController, combat, this);

    // Rój wraca dopiero pod koniec II fazy Voratha (lub po jego śmierci).
    // Reżyser fal nie jest w tym czasie taktowany, więc zdarzenia nie przepadają.
    const holdSwarm = this.vorath?.holdsSwarm ?? false;
    if (this.swarmHeld && !holdSwarm) this.audio.play('wave_start');
    this.swarmHeld = holdSwarm;
    if (!holdSwarm) {
      // 1. Reżyser Fal (Multi-Track Timeline Spawner)
      const spawnRequests = this.waveDirector.tick(
        dt,
        elapsed,
        this.enemies.length,
        this.playerPos2D,
        playerVel
      );
      for (let i = 0; i < spawnRequests.length; i++) {
        this.spawnFromRequest(spawnRequests[i]);
      }
    }

    // 2. Zawijanie ekranowe (Screen-Edge Wrapping) oddalonych jednostek z zachowaniem HP
    const despawnSq = WaveDirector.DESPAWN_RADIUS * WaveDirector.DESPAWN_RADIUS;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const ePos = bodyInterface.GetPosition(e.bodyId);
      const dx = ePos.GetX() - px;
      const dz = ePos.GetZ() - pz;
      const distSq = dx * dx + dz * dz;
      if (distSq > despawnSq) {
        // Odbicie pozycji po przeciwnej stronie gracza na promień spawnu
        const oppositeTheta = Math.atan2(-dz, -dx) + (Math.random() - 0.5) * 0.4;
        const wrapped = this.waveDirector.resolveSafeArenaPoint(
          this.playerPos2D,
          oppositeTheta,
          WaveDirector.SPAWN_MIN_RADIUS + 1.0
        );
        this.joltWarpPos.Set(wrapped.x, ePos.GetY(), wrapped.z);
        bodyInterface.SetPosition(
          e.bodyId,
          this.joltWarpPos,
          this.joltCtx.Jolt.EActivation_Activate
        );
        e.mesh.position.set(wrapped.x, 0, wrapped.z);
      }
    }

    // 3. Budowa siatki przestrzennej O(N) do separacji tłumów
    this.rebuildSpatialGrid(bodyInterface);
    const joltVel = new this.joltCtx.Jolt.Vec3(0, 0, 0);

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const ePos = bodyInterface.GetPosition(e.bodyId);
      const ex = ePos.GetX();
      const ez = ePos.GetZ();
      const dx = px - ex;
      const dz = pz - ez;
      const dist = Math.hypot(dx, dz) || 1;
      const toPlayerX = dx / dist;
      const toPlayerZ = dz / dist;
      const targetYaw = Math.atan2(dx, dz);

      let attackState: 'idle' | 'windup' | 'strike' | 'aiming' | 'charging' = 'idle';
      let attackProgress = 0;

      if (e.attackCooldown > 0) e.attackCooldown = Math.max(0, e.attackCooldown - dt);
      if (e.stunTimer > 0) e.stunTimer = Math.max(0, e.stunTimer - dt);

      if (e.stunTimer > 0) {
        e.attackTimer = 0;
        e.attackDealt = false;
        e.telegraphSpawned = false;
        if (e.aimBeam) e.aimBeam.visible = false;
        e.vel.lerp(this.desiredVel.set(0, 0, 0), 1 - Math.exp(-8 * dt));
      } else {
        // Miękka separacja tłumu z wykorzystaniem sąsiednich komórek siatki przestrzennej
        this.sepForce.set(0, 0, 0);
        const cx = Math.floor(ex / SPATIAL_CELL_SIZE);
        const cz = Math.floor(ez / SPATIAL_CELL_SIZE);
        for (let oxCell = -1; oxCell <= 1; oxCell++) {
          for (let ozCell = -1; ozCell <= 1; ozCell++) {
            const bucket = this.spatialGrid.get(this.cellKey(cx + oxCell, cz + ozCell));
            if (!bucket) continue;
            for (let bIdx = 0; bIdx < bucket.length; bIdx++) {
              const j = bucket[bIdx];
              if (i === j) continue;
              const oPos = bodyInterface.GetPosition(this.enemies[j].bodyId);
              const ox = ex - oPos.GetX();
              const oz = ez - oPos.GetZ();
              const dSq = ox * ox + oz * oz;
              const minSep = e.radius + this.enemies[j].radius + 0.55;
              if (dSq > 0.001 && dSq < minSep * minSep) {
                const dLen = Math.sqrt(dSq);
                this.sepForce.x += (ox / dLen) * ((minSep - dLen) / minSep);
                this.sepForce.z += (oz / dLen) * ((minSep - dLen) / minSep);
              }
            }
          }
        }

        if (e.archetype === 'melee') {
          const meleeRange = e.radius + 1.45;
          const telegraphTime = 0.42;
          const totalSwingTime = 0.66;

          if (dist <= meleeRange && e.attackTimer <= 0 && e.attackCooldown <= 0) {
            e.attackTimer = totalSwingTime;
            e.attackDuration = totalSwingTime;
            e.attackCooldown = 1.05;
            e.attackDealt = false;
            e.telegraphSpawned = false;
          }

          if (dist <= meleeRange || e.attackTimer > 0) {
            this.desiredVel.set(0, 0, 0);
            e.vel.lerp(this.desiredVel, 1 - Math.exp(-15 * dt));
          } else {
            this.steerDir.set(toPlayerX, 0, toPlayerZ);
            this.avoidForce.set(0, 0, 0);
            this.tempVec.set(ex, 1.0, ez);
            this.raycaster.set(this.tempVec, this.steerDir);
            this.raycaster.far = 2.6;
            const obsAvoid = this.raycaster.intersectObjects(this.collision.obstacleMeshes, false);
            if (obsAvoid.length > 0 && obsAvoid[0].face) {
              const n = obsAvoid[0].face.normal;
              this.avoidForce.set(n.x, 0, n.z).multiplyScalar(1.8);
              this.avoidForce.x += -this.steerDir.z * e.strafeSign * 1.4;
              this.avoidForce.z += this.steerDir.x * e.strafeSign * 1.4;
            }
            this.steerDir.addScaledVector(this.sepForce, 1.35).add(this.avoidForce);
            if (this.steerDir.lengthSq() > 0.001) this.steerDir.normalize();
            this.desiredVel.copy(this.steerDir).multiplyScalar(e.speed);
            e.vel.lerp(this.desiredVel, 1 - Math.exp(-9 * dt));
          }

          if (e.attackTimer > 0) {
            e.attackTimer -= dt;
            const elapsedAttack = e.attackDuration - Math.max(0, e.attackTimer);
            if (elapsedAttack < telegraphTime) {
              attackState = 'windup';
              attackProgress = elapsedAttack / telegraphTime;

              if (!e.telegraphSpawned && attackProgress >= 0.56) {
                e.telegraphSpawned = true;
                const bladeTip = e.weapon.getMuzzleWorldPosition();
                this.audio.play('melee_windup', { position: e.mesh.position });
                combat.spawnMeleeTelegraph(
                  new THREE.Vector3(ex, 1.18, ez),
                  bladeTip,
                  targetYaw,
                  e.glowColor
                );
              }
            } else {
              attackState = 'strike';
              attackProgress =
                (elapsedAttack - telegraphTime) / (e.attackDuration - telegraphTime);

              if (!e.attackDealt) {
                e.attackDealt = true;
                const bladeTip = e.weapon.getMuzzleWorldPosition();
                const swingCenter = new THREE.Vector3(ex, 1.18, ez);
                combat.spawnSlashArc(swingCenter, targetYaw, e.glowColor, bladeTip);
                this.audio.play('melee_swing', { position: swingCenter });

                if (dist <= meleeRange + 0.5 && !playerController.isInvulnerable()) {
                  const hitDir = new THREE.Vector3(toPlayerX, 0, toPlayerZ);
                  const hitPos = new THREE.Vector3(
                    px - toPlayerX * 0.35,
                    1.12,
                    pz - toPlayerZ * 0.35
                  );
                  combat.spawnMeleeHitImpact(hitPos, hitDir, e.glowColor);
                  playerController.applyDamage(
                    e.damage,
                    stats,
                    hitDir,
                    0,
                    0.48,
                    0.28,
                    false
                  );
                }
              }
            }
          }
        } else if (e.archetype === 'laser') {
          const minRange = 10.0;
          const maxRange = 16.0;
          const telegraphTime = 0.6;

          this.tempVec.set(ex, 1.15, ez);
          this.raycaster.set(this.tempVec, this.steerDir.set(toPlayerX, 0, toPlayerZ));
          this.raycaster.far = Math.max(0.5, dist - 0.8);
          const hasClearShot =
            this.raycaster.intersectObjects(this.collision.obstacleMeshes, false).length === 0;

          e.strafeChangeTimer -= dt;
          if (e.strafeChangeTimer <= 0) {
            e.strafeSign *= -1;
            e.strafeChangeTimer = 2.0 + Math.random() * 1.6;
          }

          let radialSpeed = 0;
          if (dist > maxRange || !hasClearShot) {
            radialSpeed = 1.0;
          } else if (dist < minRange) {
            radialSpeed = -0.85;
          }

          this.strafeVec.set(-toPlayerZ * e.strafeSign, 0, toPlayerX * e.strafeSign);
          this.tempVec.set(ex, 1.0, ez);
          this.raycaster.set(this.tempVec, this.strafeVec);
          this.raycaster.far = 2.0;
          if (this.raycaster.intersectObjects(this.collision.obstacleMeshes, false).length > 0) {
            e.strafeSign *= -1;
            this.strafeVec.negate();
          }

          this.steerDir
            .set(toPlayerX * radialSpeed, 0, toPlayerZ * radialSpeed)
            .addScaledVector(this.strafeVec, 0.72)
            .addScaledVector(this.sepForce, 1.3);

          if (radialSpeed > 0) {
            this.tempVec.set(ex, 1.0, ez);
            this.raycaster.set(this.tempVec, this.steerDir.clone().normalize());
            this.raycaster.far = 2.4;
            const obsAvoid = this.raycaster.intersectObjects(this.collision.obstacleMeshes, false);
            if (obsAvoid.length > 0 && obsAvoid[0].face) {
              const n = obsAvoid[0].face.normal;
              this.steerDir.x += n.x * 1.6;
              this.steerDir.z += n.z * 1.6;
            }
          }

          if (this.steerDir.lengthSq() > 0.001) {
            this.steerDir.normalize();
            const strafeMoveMult = e.attackTimer > 0 ? 0.55 : 1.0;
            this.desiredVel.copy(this.steerDir).multiplyScalar(e.speed * strafeMoveMult);
          } else {
            this.desiredVel.set(0, 0, 0);
          }
          e.vel.lerp(this.desiredVel, 1 - Math.exp(-9 * dt));

          if (dist <= maxRange + 1.5 && hasClearShot && e.attackTimer <= 0 && e.attackCooldown <= 0) {
            e.attackTimer = telegraphTime;
            e.attackDuration = telegraphTime;
            e.attackCooldown = 2.1;
            e.attackDealt = false;
            this.audio.play('enemy_charge', { position: e.mesh.position });
          }

          const isCharging = e.attackTimer > 0;
          const chargeProgress = isCharging
            ? 1 - Math.max(0, e.attackTimer) / telegraphTime
            : 0;

          attackState = isCharging ? 'charging' : 'aiming';
          attackProgress = chargeProgress;

          const musketMuzzle = e.weapon.getMuzzleWorldPosition();
          if (e.aimBeam) {
            if (isCharging) {
              const beamDx = px - musketMuzzle.x;
              const beamDz = pz - musketMuzzle.z;
              const beamLen = Math.max(0.5, Math.hypot(beamDx, beamDz));
              e.aimBeam.visible = true;
              e.aimBeam.position.set(
                (musketMuzzle.x + px) * 0.5,
                1.22,
                (musketMuzzle.z + pz) * 0.5
              );
              e.aimBeam.rotation.y = Math.atan2(beamDx, beamDz);
              e.aimBeam.scale.set(
                0.55 + chargeProgress * 1.5,
                0.55 + chargeProgress * 1.5,
                beamLen
              );
              (e.aimBeam.material as THREE.MeshBasicMaterial).opacity =
                0.25 + chargeProgress * 0.68;
            } else {
              e.aimBeam.visible = false;
            }
          }

          if (isCharging) {
            e.attackTimer -= dt;
            if (!e.attackDealt && e.attackTimer <= 0.04) {
              e.attackDealt = true;
              e.rig.triggerRecoil(0.95);
              const dirX = Math.sin(e.mesh.rotation.y);
              const dirZ = Math.cos(e.mesh.rotation.y);
              const muzzleOrigin = e.weapon.getMuzzleWorldPosition();
              muzzleOrigin.y = 1.22;
              this.shooterCenter.set(ex, 1.22, ez);
              const shotDir = new THREE.Vector3(dirX, -0.032, dirZ).normalize();
              combat.fireLaser(muzzleOrigin, shotDir, false, stats, this.shooterCenter);
            }
          }
        } else {
          // Artylerzysta
          const minRange = 15.0;
          const maxRange = 25.0;
          const chargeDuration = 0.8;

          let radialSpeed = 0;
          if (dist > maxRange) {
            radialSpeed = 1.0;
          } else if (dist < minRange) {
            radialSpeed = -0.85;
          }

          if (radialSpeed !== 0) {
            this.steerDir
              .set(toPlayerX * radialSpeed, 0, toPlayerZ * radialSpeed)
              .addScaledVector(this.sepForce, 1.3);
            if (this.steerDir.lengthSq() > 0.001) this.steerDir.normalize();
            this.desiredVel.copy(this.steerDir).multiplyScalar(e.speed);
          } else {
            this.desiredVel.set(0, 0, 0);
          }
          e.vel.lerp(this.desiredVel, 1 - Math.exp(-10 * dt));

          if (dist <= maxRange + 2.0 && e.attackTimer <= 0 && e.attackCooldown <= 0) {
            e.attackTimer = chargeDuration;
            e.attackDuration = chargeDuration;
            e.attackCooldown = 3.1;
            e.attackDealt = false;
            this.audio.play('enemy_charge', { position: e.mesh.position });
          }

          const isCharging = e.attackTimer > 0;
          const chargeProgress = isCharging
            ? 1 - Math.max(0, e.attackTimer) / chargeDuration
            : 0;

          attackState = isCharging ? 'charging' : 'idle';
          attackProgress = chargeProgress;

          if (isCharging) {
            e.attackTimer -= dt;
            if (!e.attackDealt && e.attackTimer <= 0.05) {
              e.attackDealt = true;
              e.rig.triggerRecoil(1.35);
              const startPos = e.weapon.getMuzzleWorldPosition();
              combat.launchArtilleryShell(startPos, { x: px, z: pz }, playerVel, e.damage);
            }
          }
        }
      }

      joltVel.Set(e.vel.x, 0, e.vel.z);
      bodyInterface.SetLinearVelocity(e.bodyId, joltVel);

      e.mesh.position.set(ex, 0, ez);
      const eYawStep = shortestAngleDiff(e.mesh.rotation.y, targetYaw) * (1 - Math.exp(-10 * dt));
      e.mesh.rotation.y += eYawStep;
      e.yawRate = eYawStep / Math.max(1e-4, dt);

      if (e.hitStagger > 0) e.hitStagger = Math.max(0, e.hitStagger - dt);
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);

      e.rig.update({
        dt,
        elapsed: this.clock,
        velocity: e.vel,
        maxSpeed: e.speed,
        bodyYaw: e.mesh.rotation.y,
        aimYaw: targetYaw,
        yawRate: e.yawRate,
        hitStagger: e.hitStagger / 0.25,
        hitFlash: e.hitFlash / 0.12,
        attackState,
        attackProgress,
      });
    }
  }
}
