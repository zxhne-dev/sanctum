import * as THREE from 'three';
import { DetonationBlastPool } from './explosive/DetonationBlastPool';
import { ExplosiveWarheadPool } from './explosive/ExplosiveWarheadPool';
import {
  ownerToExplosiveStyle,
  type ExplosiveOwner,
  type ExplosiveProjectileHandle,
  type ExplosiveStyle,
  type WarheadHandle,
  type WarheadSpawnOptions,
} from './explosive/explosiveTypes';
import { GpuExplosionParticleSystem } from './explosive/GpuExplosionParticleSystem';
import type { JuiceController } from './JuiceController';

export type {
  ExplosiveOwner,
  ExplosiveProjectileHandle,
  ExplosiveStyle,
  WarheadHandle,
  WarheadSpawnOptions,
};

interface ScreenShockwaveSlot {
  active: boolean;
  worldPos: THREE.Vector3;
  age: number;
  duration: number;
  maxScreenRadius: number;
  strength: number;
}

const MAX_SCREEN_SHOCKWAVES = 4;

export class ExplosiveVFXSystem {
  private readonly warheads: ExplosiveWarheadPool;
  private readonly blasts: DetonationBlastPool;
  private readonly particles: GpuExplosionParticleSystem;
  private readonly screenShockwaves: ScreenShockwaveSlot[] = [];
  private readonly tmpProj = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.blasts = new DetonationBlastPool(scene);
    this.particles = new GpuExplosionParticleSystem(scene);
    this.warheads = new ExplosiveWarheadPool(scene, (pos, style) => {
      this.spawnExplosion(pos, style === 'artillery' ? 4.4 : 3.2, style);
    });

    for (let i = 0; i < MAX_SCREEN_SHOCKWAVES; i++) {
      this.screenShockwaves.push({
        active: false,
        worldPos: new THREE.Vector3(),
        age: 0,
        duration: 0.58,
        maxScreenRadius: 0.62,
        strength: 0.085,
      });
    }
  }

  public spawnWarhead(options: WarheadSpawnOptions): WarheadHandle {
    return this.warheads.spawn(options);
  }

  public acquireProjectile(
    owner: ExplosiveOwner,
    origin: THREE.Vector3,
    direction: THREE.Vector3
  ): ExplosiveProjectileHandle {
    return this.warheads.acquireProjectile(owner, origin, direction);
  }

  public updateProjectile(
    handle: ExplosiveProjectileHandle,
    position: THREE.Vector3,
    direction: THREE.Vector3,
    dt: number
  ): void {
    this.warheads.updateProjectile(handle, position, direction, dt);
  }

  public releaseProjectile(handle: ExplosiveProjectileHandle, detonate = false): void {
    this.warheads.releaseProjectile(handle, detonate);
  }

  public spawnExplosion(
    position: THREE.Vector3,
    radius = 3.2,
    style: ExplosiveStyle = 'rocket'
  ): void {
    this.blasts.spawn(position, radius, style);
    const burstCount = Math.round(THREE.MathUtils.clamp(radius * 165, 280, 920));
    this.particles.emitBurst(position, radius, style, burstCount);
    this.registerScreenShockwave(position, radius);
  }

  public triggerExplosion(
    position: THREE.Vector3,
    radius: number,
    owner: ExplosiveOwner,
    juice?: JuiceController,
    listenerPos?: THREE.Vector3
  ): void {
    const style = ownerToExplosiveStyle(owner);
    this.spawnExplosion(position, radius, style);
    if (juice && listenerPos) {
      juice.onExplosion(position, listenerPos, radius, owner === 'player');
    }
  }

  public spawnShockwave(
    position: THREE.Vector3,
    radius: number,
    color: THREE.Color
  ): void {
    this.blasts.spawnShockwaveRing(position, radius, color);
  }

  public spawnBurstParticles(
    origin: THREE.Vector3,
    count: number,
    owner: ExplosiveOwner = 'player',
    speedScale = 1.0
  ): void {
    const style = ownerToExplosiveStyle(owner);
    this.particles.emitBurst(origin, speedScale * 1.4, style, count);
  }

  private registerScreenShockwave(position: THREE.Vector3, radius: number): void {
    const slot =
      this.screenShockwaves.find((s) => !s.active) ??
      this.screenShockwaves.reduce((prev, curr) => (curr.age > prev.age ? curr : prev));

    slot.active = true;
    slot.worldPos.copy(position);
    slot.age = 0;
    slot.duration = 0.58;
    slot.maxScreenRadius = THREE.MathUtils.clamp(0.42 + radius * 0.068, 0.5, 0.88);
    slot.strength = THREE.MathUtils.clamp(0.052 + radius * 0.011, 0.065, 0.12);
  }

  public getScreenShockwave(
    camera: THREE.Camera,
    aspect: number,
    outCenterUv: THREE.Vector2,
    outParams: THREE.Vector3
  ): void {
    let best: ScreenShockwaveSlot | null = null;
    let bestStrength = 0;

    for (const slot of this.screenShockwaves) {
      if (!slot.active) continue;
      const t = THREE.MathUtils.clamp(slot.age / slot.duration, 0, 1);
      const curStrength = slot.strength * (1 - t) * (1 - t);
      if (curStrength > bestStrength) {
        bestStrength = curStrength;
        best = slot;
      }
    }

    if (!best || bestStrength <= 1e-5) {
      outCenterUv.set(0.5, 0.5);
      outParams.set(0, 0, aspect);
      return;
    }

    this.tmpProj.copy(best.worldPos).project(camera);
    outCenterUv.set(this.tmpProj.x * 0.5 + 0.5, this.tmpProj.y * 0.5 + 0.5);

    const t = THREE.MathUtils.clamp(best.age / best.duration, 0, 1);
    const ease = 1 - Math.pow(1 - t, 3);
    outParams.set(best.maxScreenRadius * ease, bestStrength, aspect);
  }

  public update(dt: number, elapsed: number, camera: THREE.Camera): void {
    for (const slot of this.screenShockwaves) {
      if (!slot.active) continue;
      slot.age += dt;
      if (slot.age >= slot.duration) {
        slot.active = false;
      }
    }

    this.warheads.update(dt, elapsed, camera.position);
    this.blasts.update(dt, elapsed, camera.quaternion);
    this.particles.update(elapsed);
  }

  public clear(): void {
    for (const slot of this.screenShockwaves) {
      slot.active = false;
    }
    this.warheads.clear();
    this.blasts.clear();
    this.particles.clear();
  }

  public dispose(): void {
    this.warheads.dispose();
    this.blasts.dispose();
    this.particles.dispose();
  }
}