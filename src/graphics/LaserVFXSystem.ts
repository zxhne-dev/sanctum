import type { SoundEngine } from '../audio/SoundEngine';
import * as THREE from 'three';
import { LaserBeamPool } from './laser/LaserBeamPool';
import { LaserImpactPool } from './laser/LaserImpactPool';
import {
  ownerToLaserStyle,
  type LaserBeamHandle,
  type LaserBeamOptions,
  type LaserImpactOptions,
  type LaserImpactSurface,
  type LaserOwner,
  type LaserStyle,
  type MuzzleFlashOptions,
} from './laser/laserTypes';
import { MuzzleFlashPool } from './laser/MuzzleFlashPool';

export type {
  LaserBeamHandle,
  LaserBeamOptions,
  LaserImpactOptions,
  LaserImpactSurface,
  LaserOwner,
  LaserStyle,
  MuzzleFlashOptions,
};

export class LaserVFXSystem {
  private readonly beams: LaserBeamPool;
  private readonly muzzleFlashes: MuzzleFlashPool;
  private readonly impacts: LaserImpactPool;
  private readonly tmpDir = new THREE.Vector3();
  private internalElapsed = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public audio: SoundEngine | null = null;

  constructor(scene: THREE.Scene) {
    this.beams = new LaserBeamPool(scene);
    this.muzzleFlashes = new MuzzleFlashPool(scene);
    this.impacts = new LaserImpactPool(scene);
  }

  public triggerMuzzleFlash(
    owner: LaserOwner,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    options?: MuzzleFlashOptions
  ): void {
    const style = options?.style ?? ownerToLaserStyle(owner);
    this.muzzleFlashes.spawn(origin, direction, style, options);
  }

  public acquireBeam(
    owner: LaserOwner,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    length: number,
    options?: LaserBeamOptions
  ): LaserBeamHandle {
    return this.beams.acquireBeam(owner, origin, direction, length, options);
  }

  public updateBeam(
    handle: LaserBeamHandle,
    position: THREE.Vector3,
    direction: THREE.Vector3,
    length: number
  ): void {
    this.beams.updateBeam(handle, position, direction, length);
  }

  public releaseBeam(handle: LaserBeamHandle): void {
    this.beams.releaseBeam(handle);
  }

  public triggerImpact(
    owner: LaserOwner,
    position: THREE.Vector3,
    normal?: THREE.Vector3,
    surface?: LaserImpactSurface,
    options?: LaserImpactOptions
  ): void {
    const style = options?.style ?? ownerToLaserStyle(owner);
    this.impacts.spawnImpact(position, normal, style, surface, options);
    if (surface === 'character') {
      this.audio?.play('laser_hit', { position });
    } else {
      // Ściany i przeszkody czasem dają rykoszet zamiast zwykłego trafienia
      const ricochet = surface === 'obstacle' && Math.random() < 0.35;
      this.audio?.play(ricochet ? 'ricochet' : 'laser_impact', { position });
    }
  }

  public fireLaser(
    start: THREE.Vector3,
    end: THREE.Vector3,
    ownerOrStyle: LaserOwner | LaserStyle = 'player',
    hitNormal?: THREE.Vector3,
    hasImpact = true
  ): void {
    const style = ownerToLaserStyle(ownerOrStyle);
    this.tmpDir.subVectors(end, start);
    if (this.tmpDir.lengthSq() > 1e-6) {
      this.tmpDir.normalize();
    } else {
      this.tmpDir.set(0, 0, 1);
    }

    this.muzzleFlashes.spawn(start, this.tmpDir, style);
    this.beams.spawn(start, end, style);

    if (hasImpact) {
      this.impacts.spawnImpact(end, hitNormal, style);
    }
  }

  public spawnBeam(
    start: THREE.Vector3,
    end: THREE.Vector3,
    ownerOrStyle: LaserOwner | LaserStyle = 'player',
    options?: LaserBeamOptions
  ): void {
    this.beams.spawn(start, end, ownerToLaserStyle(ownerOrStyle), options);
  }

  public spawnMuzzleFlash(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    ownerOrStyle: LaserOwner | LaserStyle = 'player',
    options?: MuzzleFlashOptions
  ): void {
    this.muzzleFlashes.spawn(origin, direction, ownerToLaserStyle(ownerOrStyle), options);
  }

  public spawnImpact(
    position: THREE.Vector3,
    normal?: THREE.Vector3,
    ownerOrStyle: LaserOwner | LaserStyle = 'player',
    options?: LaserImpactOptions
  ): void {
    this.impacts.spawnImpact(position, normal, ownerToLaserStyle(ownerOrStyle), undefined, options);
  }

  public spawnSparks(
    origin: THREE.Vector3,
    normal?: THREE.Vector3,
    count = 14,
    ownerOrStyle: LaserOwner | LaserStyle = 'player',
    speedScale = 1.0
  ): void {
    this.impacts.spawnSparks(origin, normal, count, ownerToLaserStyle(ownerOrStyle), speedScale);
  }

  public spawnScorchDecal(
    position: THREE.Vector3,
    normal?: THREE.Vector3,
    ownerOrStyle: LaserOwner | LaserStyle = 'player',
    radius = 0.52
  ): void {
    this.impacts.spawnScorchDecal(position, normal, ownerToLaserStyle(ownerOrStyle), radius);
  }

  public update(dt: number, elapsed?: number): void {
    this.internalElapsed += dt;
    const time = elapsed ?? this.internalElapsed;

    this.beams.update(dt, time);
    this.muzzleFlashes.update(dt, time);
    this.impacts.update(dt);
  }

  public clear(): void {
    this.beams.clear();
    this.muzzleFlashes.clear();
    this.impacts.clear();
  }

  public dispose(): void {
    this.beams.dispose();
    this.muzzleFlashes.dispose();
    this.impacts.dispose();
  }
}
