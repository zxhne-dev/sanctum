import * as THREE from 'three';
import type JoltNS from 'jolt-physics';
import type { PBRMaterialSet } from '../assets';
import type { JoltContext } from '../physics';
import { addDynamicCapsule } from '../physics';
import type { PlayerStats } from '../upgrades';
import type { SfxKey } from '../audio/SoundEngine';
import type { CombatProjectiles } from './CombatProjectiles';
import type { PlayerController } from './PlayerController';
import type { EnemyManager } from './EnemyManager';
import { createVorathBossModel, type VorathBossModel } from '../graphics/VorathBossModel';
import { VorathBossParticles } from './VorathBossParticles';
import { VorathWhip } from '../graphics/VorathWhip';
import { VorathAttackVFX } from '../graphics/VorathAttackVFX';
import { VorathBossHazards } from './vorath/VorathBossHazards';

export interface BossHudState {
  active: boolean;
  name: string;
  hp: number;
  maxHp: number;
  phase: number;
}

/**
 * Pierwszy pełnoprawny boss Sanctum. Ruch oparty na istniejącym Jolt,
 * ataki wykorzystują istniejący system pocisków, eksplozji i stożkowych wiązek lasera.
 */
export class VorathBoss {
  private readonly scene: THREE.Scene;
  private readonly jolt: JoltContext;
  private readonly model: VorathBossModel;
  private readonly bodyId: ReturnType<typeof addDynamicCapsule>;
  private readonly joltVelocity: JoltNS.Vec3;
  private readonly onDefeated: (position: THREE.Vector3) => void;
  private readonly onSound: (key: SfxKey, position: THREE.Vector3) => void;
  private hp = 15_000;
  private readonly maxHp = 15_000;
  private attackCooldown = 2.4;
  private windup = 0;
  private attackKind: 'slam' | 'artillery' | 'volley' | 'sweep' | 'spikes' = 'slam';
  private lockedTarget = new THREE.Vector3();
  private volleyTimer = 0;
  private volleyShots = 0;
  private defeated = false;
  private introTimer = 3.1;
  private deathTimer = 0;
  private deathCallbackSent = false;
  private bodyReleased = false;
  private visualsReleased = false;
  private disposed = false;
  private phaseTwoStarted = false;
  private phaseTransitionTimer = 0;
  private phaseTwoFinisherPending = false;
  private phaseTwoFinisherQueued = false;
  private phaseTwoFinisherTimer = 0;
  private readonly velocity = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly hazards: VorathBossHazards;
  private readonly particles: VorathBossParticles;

  private readonly fx: VorathAttackVFX;
  private beamWallSparkTimer = 0;
  private readonly whip: VorathWhip;
  private whipSide = 1;
  private tipTimer = 0;
  private clock = 0;

  public readonly radius = 1.65;

  constructor(
    scene: THREE.Scene,
    jolt: JoltContext,
    materials: PBRMaterialSet,
    spawn: THREE.Vector3,
    onDefeated: (position: THREE.Vector3) => void,
    onSound: (key: SfxKey, position: THREE.Vector3) => void
  ) {
    this.scene = scene;
    this.jolt = jolt;
    this.onDefeated = onDefeated;
    this.onSound = onSound;
    this.model = createVorathBossModel(materials);
    this.particles = new VorathBossParticles(scene);
    this.hazards = new VorathBossHazards(scene);
    this.fx = new VorathAttackVFX(scene);
    this.whip = new VorathWhip(scene);
    this.hazards.onSpikeErupt = (position) => this.fx.eruption(position);
    this.model.root.scale.setScalar(1.25);
    this.model.root.position.set(spawn.x, -4.2, spawn.z);
    scene.add(this.model.root);
    this.bodyId = addDynamicCapsule(jolt, spawn.x, 3.1, spawn.z, 1.35, this.radius);
    this.joltVelocity = new jolt.Jolt.Vec3(0, 0, 0);
  }

  public getPosition(): THREE.Vector3 {
    return this.model.root.position.clone();
  }

  public getHudState(): BossHudState {
    return {
      active: !this.defeated,
      name: 'VORATH — KRÓL ROZDARCIA',
      hp: Math.max(0, this.hp),
      maxHp: this.maxHp,
      phase: this.hp <= this.maxHp * 0.5 ? 2 : 1,
    };
  }

  /** Rój czeka, aż Vorath spadnie do 15% HP (końcówka fazy II). */
  public get holdsSwarm(): boolean {
    return !this.defeated && this.hp > this.maxHp * 0.15;
  }

  public damage(amount: number): void {
    if (this.defeated) return;
    this.hp = Math.max(0, this.hp - Math.max(0, amount));
    this.model.hitReact();
    this.particles.emit(this.getPosition().add(new THREE.Vector3(0, 2.7, 0)), 9, 0.75);
    if (this.hp <= 0) this.defeat();
  }

  private defeat(): void {
    if (this.defeated) return;
    this.defeated = true;
    this.deathTimer = 0;
    this.particles.emit(this.getPosition().add(new THREE.Vector3(0, 2.5, 0)), 64, 1.8);
    this.fx.nova(this.getPosition());
    this.whip.clear();
    this.releasePhysicsBody();
    this.hazards.clearWarning();
    this.hazards.clearSweep();
    this.hazards.clearSpikes();
  }

  private finishDefeat(): void {
    if (this.deathCallbackSent) return;
    this.deathCallbackSent = true;
    const pos = this.getPosition();
    this.releaseVisualResources();
    this.onDefeated(pos);
  }

  private releasePhysicsBody(): void {
    if (this.bodyReleased) return;
    this.bodyReleased = true;
    this.jolt.bodyInterface.RemoveBody(this.bodyId);
    this.jolt.bodyInterface.DestroyBody(this.bodyId);
    this.jolt.Jolt.destroy(this.joltVelocity);
  }

  private releaseVisualResources(): void {
    if (this.visualsReleased) return;
    this.visualsReleased = true;
    this.hazards.dispose();
    this.fx.dispose();
    this.whip.dispose();
    this.scene.remove(this.model.root);
    this.particles.dispose();
    this.model.dispose();
  }

  public update(
    dt: number,
    _matchTime: number,
    stats: PlayerStats,
    player: PlayerController,
    combat: CombatProjectiles,
    enemyManager: EnemyManager
  ): void {
    // Zegar meczu stoi w czasie walki, więc animacje mają własny.
    this.clock += dt;
    const elapsed = this.clock;
    if (this.defeated) {
      this.deathTimer += dt;
      this.particles.update(dt);
      this.fx.update(dt);
      const progress = THREE.MathUtils.clamp(this.deathTimer / 2.15, 0, 1);
      this.model.update(dt, elapsed, true, progress);
      if (progress >= 1) this.finishDefeat();
      return;
    }

    this.particles.update(dt);
    this.fx.update(dt);
    const playerPos = player.getPosition();
    const bossPos = this.model.root.position;
    const dx = playerPos.x - bossPos.x;
    const dz = playerPos.z - bossPos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const phaseTwo = this.hp <= this.maxHp * 0.5;

    if (phaseTwo && !this.phaseTwoStarted) {
      this.phaseTwoStarted = true;
      this.phaseTransitionTimer = 1.35;
      this.attackCooldown = Math.max(this.attackCooldown, 1.35);
      this.windup = 0;
      this.volleyShots = 0;
      this.phaseTwoFinisherPending = false;
      this.phaseTwoFinisherQueued = false;
      this.phaseTwoFinisherTimer = 0;
      this.hazards.clearWarning();
      this.hazards.clearSweep();
      this.hazards.clearSpikes();
      this.model.phaseShift();
      this.whip.clear();
      this.fx.nova(this.getPosition());
      this.particles.emit(this.getPosition().add(new THREE.Vector3(0, 2.5, 0)), 64, 2.2);
      this.model.setAttackPose('idle');
    }

    this.direction.set(dx / dist, 0, dz / dist);

    // Boss powoli naciska, ale stoi stabilnie podczas strzału stożkowymi laserami
    const isConeLaserActive =
      this.hazards.isSweepActive || (this.windup > 0 && this.attackKind === 'sweep');
    const desiredSpeed = isConeLaserActive
      ? 0
      : dist > 8.5
        ? phaseTwo
          ? 2.8
          : 1.9
        : dist < 5.2
          ? -1.1
          : 0;
    this.velocity.copy(this.direction).multiplyScalar(desiredSpeed);
    if (this.windup > 0) this.velocity.multiplyScalar(0.15);
    this.joltVelocity.Set(this.velocity.x, 0, this.velocity.z);
    this.jolt.bodyInterface.SetLinearVelocity(this.bodyId, this.joltVelocity);
    const bodyPos = this.jolt.bodyInterface.GetPosition(this.bodyId);
    bossPos.set(bodyPos.GetX(), 0, bodyPos.GetZ());

    // Podczas ataku stożkowego Vorath patrzy dokładnie wzdłuż osi symetrii laserów
    this.model.root.rotation.y = isConeLaserActive ? this.hazards.angle : Math.atan2(dx, dz);
    this.model.update(
      dt,
      elapsed,
      phaseTwo,
      0,
      this.windup > 0 || this.introTimer > 0 || this.phaseTransitionTimer > 0 || isConeLaserActive
        ? 0
        : Math.abs(desiredSpeed)
    );

    if (this.introTimer > 0) {
      this.introTimer = Math.max(0, this.introTimer - dt);
      const progress = 1 - this.introTimer / 3.1;
      const eased = progress * progress * (3 - 2 * progress);
      this.model.root.position.y = -4.2 + eased * 4.48;
      this.model.root.scale.setScalar(1.25 * (0.82 + eased * 0.18));
      this.joltVelocity.Set(0, 0, 0);
      this.jolt.bodyInterface.SetLinearVelocity(this.bodyId, this.joltVelocity);
      return;
    }

    if (this.phaseTransitionTimer > 0) {
      this.phaseTransitionTimer = Math.max(0, this.phaseTransitionTimer - dt);
      this.joltVelocity.Set(0, 0, 0);
      this.jolt.bodyInterface.SetLinearVelocity(this.bodyId, this.joltVelocity);
      this.model.setAttackPose('idle');
      return;
    }

    this.hazards.updateSweep(dt, player, stats, bossPos, phaseTwo, this.windup);
    this.hazards.updateSpikes(dt, player, stats, phaseTwo);

    // Iskry w punktach uderzenia wiązek lasera w ściany areny
    if (this.hazards.isSweepActive && (this.beamWallSparkTimer -= dt) <= 0) {
      this.beamWallSparkTimer = 0.055;
      const endpoints = this.hazards.getSweepBeamEndpoints();
      if (endpoints) {
        this.fx.sparkle(endpoints[0], 5);
        this.fx.sparkle(endpoints[1], 5);
      }
    }

    // Faza II: po erupcji cierni Vorath dobija pozycję gracza ostrzałem.
    if (this.phaseTwoFinisherPending && !this.hazards.hasSpikes) {
      this.phaseTwoFinisherPending = false;
      this.phaseTwoFinisherQueued = true;
      this.phaseTwoFinisherTimer = 0.88;
      this.model.setAttackPose('artillery');
      this.hazards.createWarning(playerPos, 3.4, this.phaseTwoFinisherTimer);
      this.fx.charge(bossPos.clone().setY(5.2), 4, this.phaseTwoFinisherTimer);
    }
    if (this.phaseTwoFinisherQueued) {
      this.phaseTwoFinisherTimer = Math.max(0, this.phaseTwoFinisherTimer - dt);
      if (this.phaseTwoFinisherTimer <= 0) {
        this.phaseTwoFinisherQueued = false;
        this.hazards.clearWarning();
        const origin = bossPos.clone().add(new THREE.Vector3(0, 4.2, 0));
        this.onSound('artillery_fire', bossPos);
        this.model.strike();
        this.fx.muzzle(origin, 1.6);
        this.fx.meteor(
          combat.launchArtilleryShell(
            origin,
            { x: playerPos.x, z: playerPos.z },
            player.getVelocity(),
            23
          ),
          1.25
        );
        this.attackCooldown = 2.35;
      }
      return;
    }

    if (
      this.windup <= 0 &&
      !this.hazards.isSweepActive &&
      !this.hazards.hasSpikes &&
      this.volleyShots === 0 &&
      !this.whip.active
    ) {
      this.model.setAttackPose('idle');
    }

    this.hazards.updateWarning(dt);

    const whipOrigin = bossPos.clone().add(new THREE.Vector3(0, 3.6, 0));
    if (this.volleyShots > 0) {
      this.volleyTimer -= dt;
      if (this.volleyTimer <= 0) {
        this.whipSide = -this.whipSide;
        this.whip.crack(whipOrigin, playerPos, this.whipSide);
        this.model.strike();
        this.onSound('melee_swing', bossPos);
        this.volleyShots--;
        this.volleyTimer = phaseTwo ? 0.72 : 0.9;
      }
    }
    if (this.whip.active) {
      if (this.whip.update(dt, whipOrigin, playerPos) && !player.isInvulnerable()) {
        player.applyDamage(
          phaseTwo ? 20 : 15,
          stats,
          new THREE.Vector3(dx, 0, dz).normalize(),
          4,
          0.5,
          0.25,
          false
        );
      }
      this.fx.sparkle(this.whip.tip, 3);
    }

    // Iskry z końcówek macek podczas ataków.
    if ((this.windup > 0 || this.whip.active) && (this.tipTimer -= dt) <= 0) {
      this.tipTimer = 0.06;
      const tip = this.model.tips[Math.floor(Math.random() * this.model.tips.length)];
      this.fx.sparkle(tip.getWorldPosition(new THREE.Vector3()), 6);
    }

    if (this.windup > 0) {
      this.windup -= dt;
      if (this.windup <= 0) {
        this.model.strike();
        if (this.attackKind === 'slam') {
          const impact = this.lockedTarget.clone();
          this.onSound('melee_swing', bossPos);
          this.fx.slam(impact, phaseTwo ? 4.6 : 3.8);
          combat.triggerExplosion(
            impact,
            phaseTwo ? 4.6 : 3.8,
            false,
            stats,
            player,
            enemyManager
          );
        } else if (this.attackKind === 'artillery') {
          const origin = bossPos.clone().add(new THREE.Vector3(0, 4.2, 0));
          this.onSound('artillery_fire', bossPos);
          this.fx.muzzle(origin, phaseTwo ? 1.4 : 1);
          this.fx.meteor(
            combat.launchArtilleryShell(
              origin,
              { x: playerPos.x, z: playerPos.z },
              player.getVelocity(),
              phaseTwo ? 25 : 19
            ),
            1.25
          );
        } else if (this.attackKind === 'volley') {
          this.volleyShots = phaseTwo ? 3 : 2;
          this.volleyTimer = 0;
        } else if (this.attackKind === 'sweep') {
          this.hazards.startSweep();
          this.fx.muzzle(bossPos.clone().setY(1.24), 1.85);
          this.onSound('laser_enemy', bossPos);
        } else if (this.attackKind === 'spikes') {
          // Pozycje cierni zostały utworzone podczas przygotowania ataku.
        }
        this.attackCooldown = phaseTwo ? 1.45 : 2.25;
      }
      return;
    }

    if (
      this.hazards.isSweepActive ||
      this.hazards.hasSpikes ||
      this.volleyShots > 0 ||
      this.whip.active
    ) {
      return;
    }

    this.attackCooldown -= dt;
    if (this.attackCooldown > 0) return;

    if (dist < 7.5 && Math.random() < 0.52) {
      this.attackKind = 'slam';
      this.onSound('melee_windup', bossPos);
      this.model.setAttackPose('slam');
      this.lockedTarget.set(playerPos.x, 0, playerPos.z);
      this.hazards.createWarning(this.lockedTarget, phaseTwo ? 4.6 : 3.8, 0.82);
      this.windup = 0.82;
      this.fx.charge(this.lockedTarget.clone().setY(0.6), 5, this.windup);
    } else if (phaseTwo && Math.random() < 0.26) {
      this.attackKind = 'spikes';
      this.onSound('melee_windup', bossPos);
      this.model.setAttackPose('spikes');
      this.hazards.beginSpikes(playerPos, bossPos, phaseTwo);
      this.phaseTwoFinisherPending = true;
      this.windup = 0.62;
      this.fx.charge(bossPos.clone().setY(0.4), 4, this.windup);
      this.hazards.createWarning(playerPos, 3.8, this.windup);
    } else if (Math.random() < (phaseTwo ? 0.42 : 0.28)) {
      this.attackKind = 'sweep';
      this.onSound('enemy_charge', bossPos);
      this.model.setAttackPose('sweep');
      this.windup = this.hazards.beginSweep(bossPos, playerPos);
      this.fx.charge(bossPos.clone().setY(1.24), 5.2, this.windup);
    } else if (Math.random() < 0.55) {
      this.attackKind = 'artillery';
      this.onSound('enemy_charge', bossPos);
      this.model.setAttackPose('artillery');
      this.hazards.createWarning(playerPos, 3.4, 0.95);
      this.windup = 0.95;
      this.fx.charge(bossPos.clone().setY(5.2), 3.5, this.windup);
    } else {
      this.attackKind = 'volley';
      this.onSound('enemy_charge', bossPos);
      this.model.setAttackPose('volley');
      this.windup = phaseTwo ? 0.55 : 0.72;
      this.fx.charge(bossPos.clone().setY(5.1), 2.6, this.windup);
      this.hazards.createWarning(playerPos, 2.4, this.windup);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.defeated = true;
    this.releasePhysicsBody();
    this.releaseVisualResources();
  }
}
