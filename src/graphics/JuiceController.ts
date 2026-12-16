import * as THREE from 'three';

export interface ChromaticState {
  offset: number;
  direction: THREE.Vector2;
  radialBoost: number;
}

export class JuiceController {
  private trauma = 0;
  private shakeTime = 0;
  private readonly directionalImpulse = new THREE.Vector3();
  private readonly directionalVelocity = new THREE.Vector3();
  private readonly computedOffset = new THREE.Vector3();

  private chromaticImpulse = 0;
  private chromaticRadialBoost = 0;
  private readonly chromaticDir = new THREE.Vector2(1, 0);

  private hitstopTimer = 0;
  private hitstopCooldown = 0;

  /**
   * Advances JuiceController in unscaled real-time seconds and returns
   * the effective simulation delta time (0 during active hitstop freeze).
   */
  public update(rawDt: number): number {
    this.shakeTime += rawDt;

    if (this.hitstopCooldown > 0) {
      this.hitstopCooldown = Math.max(0, this.hitstopCooldown - rawDt);
    }

    let simDt = rawDt;
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - rawDt);
      simDt = 0;
    }

    // Smooth non-linear trauma decay
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - rawDt * 1.85);
    }

    // Damped spring-oscillator for directional recoil/impact kick
    const stiffness = 360;
    const damping = 18;
    const ax = -stiffness * this.directionalImpulse.x - damping * this.directionalVelocity.x;
    const ay = -stiffness * this.directionalImpulse.y - damping * this.directionalVelocity.y;
    const az = -stiffness * this.directionalImpulse.z - damping * this.directionalVelocity.z;

    this.directionalVelocity.x += ax * rawDt;
    this.directionalVelocity.y += ay * rawDt;
    this.directionalVelocity.z += az * rawDt;

    this.directionalImpulse.x += this.directionalVelocity.x * rawDt;
    this.directionalImpulse.y += this.directionalVelocity.y * rawDt;
    this.directionalImpulse.z += this.directionalVelocity.z * rawDt;

    // Multi-frequency deterministic trigonometric noise (smooth across 60-144Hz)
    const shakeMag = this.trauma * this.trauma * 0.65;
    const t = this.shakeTime;
    const noiseX =
      (Math.sin(t * 53.0) * 0.55 + Math.sin(t * 97.0 + 1.3) * 0.3 + Math.cos(t * 149.0) * 0.15) *
      shakeMag;
    const noiseY =
      (Math.cos(t * 47.0 + 0.7) * 0.5 + Math.sin(t * 89.0 + 2.1) * 0.35 + Math.sin(t * 137.0) * 0.15) *
      shakeMag *
      0.75;
    const noiseZ =
      (Math.sin(t * 61.0 + 1.9) * 0.55 + Math.cos(t * 103.0) * 0.3 + Math.sin(t * 157.0 + 0.4) * 0.15) *
      shakeMag;

    this.computedOffset.set(
      this.directionalImpulse.x + noiseX,
      this.directionalImpulse.y + noiseY,
      this.directionalImpulse.z + noiseZ
    );

    // Exponential decay for chromatic aberration spike
    const chromDecay = Math.exp(-14.0 * rawDt);
    this.chromaticImpulse *= chromDecay;
    this.chromaticRadialBoost *= chromDecay;
    if (this.chromaticImpulse < 1e-5) this.chromaticImpulse = 0;
    if (this.chromaticRadialBoost < 1e-5) this.chromaticRadialBoost = 0;

    return simDt;
  }

  public getCameraOffset(): THREE.Vector3 {
    // Camera shake is intentionally disabled globally.
    return this.computedOffset.set(0, 0, 0);
  }

  public getChromaticState(): ChromaticState {
    return {
      offset: this.chromaticImpulse,
      direction: this.chromaticDir,
      radialBoost: this.chromaticRadialBoost,
    };
  }

  public addShake(
    traumaAmount: number,
    direction?: THREE.Vector3,
    directionalStrength = 0.25
  ): void {
    // Preserve existing combat call sites without moving the camera.
    void traumaAmount;
    void direction;
    void directionalStrength;
  }

  public addChromaticSpike(
    amount: number,
    worldDir?: THREE.Vector3,
    radialAmount = 0.012
  ): void {
    this.chromaticImpulse = Math.min(0.025, Math.max(this.chromaticImpulse, amount));
    this.chromaticRadialBoost = Math.min(0.035, Math.max(this.chromaticRadialBoost, radialAmount));
    if (worldDir && (worldDir.x * worldDir.x + worldDir.z * worldDir.z) > 1e-5) {
      this.chromaticDir.set(worldDir.x, -worldDir.z).normalize();
    }
  }

  public triggerHitstop(durationSeconds: number, bypassCooldown = false): void {
    if (!bypassCooldown && this.hitstopCooldown > 0) return;
    this.hitstopTimer = Math.max(this.hitstopTimer, durationSeconds);
    this.hitstopCooldown = durationSeconds + 0.075;
  }

  public onPlayerFire(shootDir: THREE.Vector3): void {
    const recoilDir = shootDir.clone().negate();
    this.addShake(0.16, recoilDir, 0.09);
    this.addChromaticSpike(0.0016, shootDir, 0.002);
  }

  public onRocketLaunch(launchDir: THREE.Vector3): void {
    const recoilDir = launchDir.clone().negate();
    this.addShake(0.36, recoilDir, 0.28);
    this.addChromaticSpike(0.0055, launchDir, 0.01);
  }

  public onEnemyHit(hitDir: THREE.Vector3, isKill: boolean): void {
    if (isKill) {
      this.addShake(0.24, hitDir, 0.16);
      this.addChromaticSpike(0.0032, hitDir, 0.006);
      this.triggerHitstop(0.026);
    } else {
      this.addShake(0.09, hitDir, 0.06);
    }
  }

  public onExplosion(
    explosionPos: THREE.Vector3,
    listenerPos: THREE.Vector3,
    radius: number,
    isPlayerOwned: boolean
  ): void {
    const awayDir = new THREE.Vector3().subVectors(listenerPos, explosionPos);
    awayDir.y = 0;
    const dist = awayDir.length();
    if (dist > 1e-4) {
      awayDir.divideScalar(dist);
    } else {
      awayDir.set(0, 0, 1);
    }

    const proximity = THREE.MathUtils.clamp(1.25 - dist / (radius * 5.6), 0.3, 1.0);
    const baseTrauma = isPlayerOwned ? 0.92 : 0.76;
    this.addShake(baseTrauma * proximity, awayDir, (isPlayerOwned ? 0.72 : 0.56) * proximity);
    this.addChromaticSpike(
      (isPlayerOwned ? 0.022 : 0.017) * proximity,
      awayDir,
      0.032 * proximity
    );
    this.triggerHitstop(isPlayerOwned ? 0.058 : 0.045, true);
  }

  public onPlayerDamaged(damageDir: THREE.Vector3): void {
    this.addShake(0.65, damageDir, 0.48);
    this.addChromaticSpike(0.016, damageDir, 0.028);
    this.triggerHitstop(0.058, true);
  }

  public onPlayerDash(dashDir: THREE.Vector3): void {
    this.addShake(0.18, dashDir, 0.14);
    this.addChromaticSpike(0.0045, dashDir, 0.011);
  }
}