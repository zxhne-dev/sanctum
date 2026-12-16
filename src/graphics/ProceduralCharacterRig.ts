import * as THREE from 'three';
import type { PBRMaterialSet } from '../assets';
import type {
  EnemyWeaponRig,
  RifleRig,
  RocketLauncherRig,
  WeaponModel,
} from '../weapons';
import { buildCharacterMeshes } from './character/CharacterMeshBuilder';
import type { EmissiveEntry } from './character/CharacterPhysicalMaterial';
import {
  shortestAngleDiff,
  smoothstep,
  solveTwoBoneIK,
} from './character/characterIK';
import {
  ARCHETYPE_PALETTES,
  type CharacterAnimationInput,
  type CharacterArchetype,
  type CoatShaderUniforms,
  type DissolveShaderUniforms,
} from './character/characterTypes';

export type { CharacterAnimationInput, CharacterArchetype };

/**
 * Hierarchiczny, proceduralny szkielet postaci 3D (PBR / MeshPhysicalMaterial) z obsługą
 * chwytu oburącz (Two-Bone IK), wieloetapowej animacji przeładowania, sprężyny odrzutu,
 * symulacji płaszcza w Vertex Shaderze oraz rozpadu w żarzący się popiół po pokonaniu.
 */
export class ProceduralCharacterRig {
  public readonly root = new THREE.Group();
  public readonly archetype: CharacterArchetype;

  // Hierarchia szkieletowa
  public readonly pelvis = new THREE.Group();
  public readonly spine = new THREE.Group();
  public readonly chest = new THREE.Group();
  public readonly neck = new THREE.Group();
  public readonly head = new THREE.Group();

  public readonly leftShoulder = new THREE.Group();
  public readonly leftElbow = new THREE.Group();
  public readonly leftHand = new THREE.Group();

  public readonly rightShoulder = new THREE.Group();
  public readonly rightElbow = new THREE.Group();
  public readonly rightHand = new THREE.Group();

  public readonly leftHip = new THREE.Group();
  public readonly leftKnee = new THREE.Group();
  public readonly leftFoot = new THREE.Group();

  public readonly rightHip = new THREE.Group();
  public readonly rightKnee = new THREE.Group();
  public readonly rightFoot = new THREE.Group();

  // Punkty montażowe ekwipunku i przeładowania
  public readonly weaponMount = new THREE.Group();
  public readonly shoulderMount = new THREE.Group();
  public readonly hipPouchPoint = new THREE.Object3D();

  public weapon: WeaponModel | null = null;
  public rocketLauncher: RocketLauncherRig | null = null;

  private readonly accentGlow: THREE.Color;
  private readonly upperArmLen: number;
  private readonly forearmLen: number;
  private readonly thighLen: number;
  private readonly shinLen: number;
  private readonly hipHeight: number;
  private readonly baseScale: number;

  // Fizyka sprężyny odrzutu broni (Recoil Spring)
  private recoilPos = 0;
  private recoilVel = 0;
  private recoilPitch = 0;
  private recoilPitchVel = 0;
  private magInsertBump = 0;

  // Wygładzone pochylanie ciała (Banking / Lean)
  private smoothLeanRoll = 0;
  private smoothLeanPitch = 0;
  private stridePhase = 0;
  /** Wywoływane w chwili zetknięcia stopy z podłożem. */
  public onFootstep?: (foot: 'left' | 'right', speedRatio: number) => void;
  private rocketDeploy = 0;

  private aimOffsetYaw = 0;
  private enemyReload = 1;
  private reloadCell: THREE.Mesh | null = null;
  private readonly weaponWorldQuat = new THREE.Quaternion();

  // Materiały per-instancja (MeshPhysicalMaterial z GI bounce + dissolve shader)
  private readonly instanceMaterials: THREE.MeshPhysicalMaterial[] = [];
  private readonly coatUniforms: CoatShaderUniforms;
  private readonly dissolveUniforms: DissolveShaderUniforms;
  private readonly baseEmissives: EmissiveEntry[] = [];

  // Buforowane wektory pomocnicze
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpPole = new THREE.Vector3();

  constructor(
    archetype: CharacterArchetype,
    materials: PBRMaterialSet,
    accentGlow = new THREE.Color(0xfbbf24),
    scaleMultiplier = 1.0
  ) {
    this.archetype = archetype;
    this.accentGlow = accentGlow.clone();

    const archetypeScale =
      archetype === 'artillery'
        ? 1.24
        : archetype === 'laser'
          ? 1.07
          : archetype === 'melee'
            ? 1.05
            : 1.0;
    this.baseScale = archetypeScale * scaleMultiplier;
    this.root.scale.setScalar(this.baseScale);

    this.thighLen = 0.43;
    this.shinLen = 0.43;
    this.hipHeight = this.thighLen + this.shinLen + 0.08;
    this.upperArmLen = archetype === 'artillery' ? 0.34 : 0.31;
    this.forearmLen = archetype === 'artillery' ? 0.32 : 0.29;

    const palette = ARCHETYPE_PALETTES[archetype];

    this.coatUniforms = {
      uTime: { value: 0 },
      uSpeed: { value: 0 },
      uLocalVel: { value: new THREE.Vector3() },
      uTurnRate: { value: 0 },
      uClothAmp: {
        value:
          archetype === 'laser'
            ? 1.18
            : archetype === 'player'
              ? 1.02
              : archetype === 'melee'
                ? 0.92
                : 0.68,
      },
    };

    this.dissolveUniforms = {
      uDissolve: { value: 0.0 },
      uEmberColor: { value: accentGlow.clone() },
      uRimTint: { value: new THREE.Color(palette.rimBounceTint) },
      uMicroDetail: { value: archetype === 'player' ? 0.05 : 0.09 },
    };

    // Budowa drzewa transformacji szkieletu (+Z = przód, -X = prawa strona, +X = lewa strona)
    this.pelvis.position.set(0, this.hipHeight, 0);
    this.root.add(this.pelvis);

    this.spine.position.set(0, 0.08, 0);
    this.pelvis.add(this.spine);

    this.chest.position.set(0, 0.22, 0);
    this.spine.add(this.chest);

    this.neck.position.set(0, 0.34, 0.01);
    this.chest.add(this.neck);

    this.head.position.set(0, 0.09, 0.01);
    this.neck.add(this.head);

    const shoulderHalfSpan =
      archetype === 'artillery' ? 0.27 : archetype === 'melee' ? 0.24 : 0.215;

    // Prawe ramię (-X)
    this.rightShoulder.position.set(-shoulderHalfSpan, 0.28, 0);
    this.chest.add(this.rightShoulder);

    this.rightElbow.position.set(0, -this.upperArmLen, 0);
    this.rightShoulder.add(this.rightElbow);

    this.rightHand.position.set(0, -this.forearmLen, 0);
    this.rightElbow.add(this.rightHand);

    this.chest.add(this.weaponMount);

    // Lewe ramię (+X)
    this.leftShoulder.position.set(shoulderHalfSpan, 0.28, 0);
    this.chest.add(this.leftShoulder);

    this.leftElbow.position.set(0, -this.upperArmLen, 0);
    this.leftShoulder.add(this.leftElbow);

    this.leftHand.position.set(0, -this.forearmLen, 0);
    this.leftElbow.add(this.leftHand);

    // Punkt wyrzutni rakiet na prawym ramieniu / plecach
    this.shoulderMount.position.set(-shoulderHalfSpan * 0.85, 0.35, -0.06);
    this.chest.add(this.shoulderMount);

    // Ładownica na lewym biodrze
    this.hipPouchPoint.position.set(0.22, -0.02, 0.07);
    this.pelvis.add(this.hipPouchPoint);

    // Nogi (lewa +X, prawa -X)
    const hipHalfSpan = archetype === 'artillery' ? 0.135 : 0.108;
    this.leftHip.position.set(hipHalfSpan, -0.02, 0);
    this.pelvis.add(this.leftHip);
    this.leftKnee.position.set(0, -this.thighLen, 0);
    this.leftHip.add(this.leftKnee);
    this.leftFoot.position.set(0, -this.shinLen, 0);
    this.leftKnee.add(this.leftFoot);

    this.rightHip.position.set(-hipHalfSpan, -0.02, 0);
    this.pelvis.add(this.rightHip);
    this.rightKnee.position.set(0, -this.thighLen, 0);
    this.rightHip.add(this.rightKnee);
    this.rightFoot.position.set(0, -this.shinLen, 0);
    this.rightKnee.add(this.rightFoot);

    const built = buildCharacterMeshes({
      archetype,
      joints: {
        pelvis: this.pelvis,
        spine: this.spine,
        chest: this.chest,
        neck: this.neck,
        head: this.head,
        leftShoulder: this.leftShoulder,
        leftElbow: this.leftElbow,
        leftHand: this.leftHand,
        rightShoulder: this.rightShoulder,
        rightElbow: this.rightElbow,
        rightHand: this.rightHand,
        leftHip: this.leftHip,
        leftKnee: this.leftKnee,
        leftFoot: this.leftFoot,
        rightHip: this.rightHip,
        rightKnee: this.rightKnee,
        rightFoot: this.rightFoot,
        hipPouchPoint: this.hipPouchPoint,
      },
      limbs: {
        upperArmLen: this.upperArmLen,
        forearmLen: this.forearmLen,
        thighLen: this.thighLen,
        shinLen: this.shinLen,
      },
      materials,
      accentGlow: this.accentGlow,
      coatUniforms: this.coatUniforms,
      dissolveUniforms: this.dissolveUniforms,
      instanceMaterials: this.instanceMaterials,
      baseEmissives: this.baseEmissives,
    });
    this.reloadCell = built.reloadCell;

    this.root.updateMatrixWorld(true);
  }

  public attachWeapon(weapon: WeaponModel): void {
    if (this.weapon && this.weapon.root.parent) {
      this.weapon.root.parent.remove(this.weapon.root);
    }
    this.weapon = weapon;
    this.weaponMount.add(weapon.root);
  }

  public attachRocketLauncher(launcher: RocketLauncherRig): void {
    if (this.rocketLauncher && this.rocketLauncher.root.parent) {
      this.rocketLauncher.root.parent.remove(this.rocketLauncher.root);
    }
    this.rocketLauncher = launcher;
    this.shoulderMount.add(launcher.root);
  }

  public triggerRecoil(strength = 1.0): void {
    this.recoilVel += 4.2 * strength;
    this.recoilPitchVel += 6.5 * strength;
    if (this.archetype === 'laser' || this.archetype === 'artillery') {
      this.enemyReload = -0.2;
    }
  }

  /**
   * Ustawia postęp rozpadu postaci w żarzący się popiół (0.0 = nienaruszona, 1.0 = spopielona).
   */
  public setDissolve(progress: number, emberColor?: THREE.Color): void {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    this.dissolveUniforms.uDissolve.value = p;
    if (emberColor) {
      this.dissolveUniforms.uEmberColor.value.copy(emberColor);
    }
    if (this.weapon) {
      const weaponScale = Math.max(0.001, 1 - smoothstep(0.35, 0.95, p));
      this.weapon.root.scale.setScalar(weaponScale);
    }
  }

  /**
   * Animuje upadek pokonanego przeciwnika (ugięcie nóg, odrzut tułowia i opadanie na ziemię).
   */
  public updateCollapsePose(
    dt: number,
    elapsed: number,
    progress: number,
    localHitX: number,
    localHitZ: number
  ): void {
    const t = smoothstep(0, 1, THREE.MathUtils.clamp(progress, 0, 1));
    this.coatUniforms.uTime.value = elapsed;
    this.coatUniforms.uSpeed.value = (1 - t) * 4.5;

    // Opadanie miednicy ku posadzce
    this.pelvis.position.y = THREE.MathUtils.lerp(this.hipHeight, 0.24, t * t);
    // Odchylenie w kierunku przeciwnym do ciosu
    const fallBack = localHitZ >= 0 ? -1.18 : 1.05;
    const fallSide = THREE.MathUtils.clamp(-localHitX * 0.65, -0.55, 0.55);
    this.pelvis.rotation.x = fallBack * t;
    this.pelvis.rotation.z = fallSide * t;

    // Zginanie kolan i rozchylenie nóg przy upadku
    this.leftHip.rotation.set(-0.65 * t, 0, 0.18 * t);
    this.leftKnee.rotation.set(1.45 * t, 0, 0);
    this.rightHip.rotation.set(-0.45 * t, 0, -0.22 * t);
    this.rightKnee.rotation.set(1.25 * t, 0, 0);

    // Bezwładne odchylenie klatki piersiowej, głowy i ramion
    this.spine.rotation.set(-0.35 * t, 0.18 * t, fallSide * 0.4 * t);
    this.chest.rotation.set(-0.32 * t, -0.15 * t, 0);
    this.head.rotation.set(-0.55 * t, 0.25 * t, fallSide * 0.5 * t);

    this.leftShoulder.rotation.set(-0.4 * t, 0, 0.65 * t);
    this.leftElbow.rotation.set(0.55 * t, 0, 0);
    this.rightShoulder.rotation.set(-0.3 * t, 0, -0.72 * t);
    this.rightElbow.rotation.set(0.6 * t, 0, 0);

    this.root.updateMatrixWorld(true);
    void dt;
  }

  public update(input: CharacterAnimationInput): void {
    const {
      dt,
      elapsed,
      velocity,
      maxSpeed,
      bodyYaw,
      aimYaw,
      yawRate,
      isDashing = false,
      hitStagger = 0,
      hitFlash = 0,
      isReloading = false,
      reloadProgress = 0,
      hasRocketLauncher = false,
      isRocketArmed = false,
      attackState = 'idle',
      attackProgress = 0,
    } = input;

    // 1. Aktualizacja sprężyny odrzutu
    const stiffness = 240;
    const damping = 22;
    const posAcc = -stiffness * this.recoilPos - damping * this.recoilVel;
    this.recoilVel += posAcc * dt;
    this.recoilPos = Math.max(0, this.recoilPos + this.recoilVel * dt);

    const pitchAcc = -210 * this.recoilPitch - 19 * this.recoilPitchVel;
    this.recoilPitchVel += pitchAcc * dt;
    this.recoilPitch = Math.max(0, this.recoilPitch + this.recoilPitchVel * dt);

    if (this.magInsertBump > 0) {
      this.magInsertBump = Math.max(0, this.magInsertBump - dt * 6.5);
    }

    // 2. Rozkład prędkości w przestrzeni lokalnej postaci + Banking / Lean
    const speed = Math.hypot(velocity.x, velocity.z);
    const speedRatio = THREE.MathUtils.clamp(speed / Math.max(0.1, maxSpeed), 0, 1.35);

    const sinB = Math.sin(bodyYaw);
    const cosB = Math.cos(bodyYaw);
    const localForwardSpeed = velocity.x * sinB + velocity.z * cosB;
    const localLeftSpeed = velocity.x * cosB - velocity.z * sinB;
    const isMovingBackward = speedRatio > 0.12 && localForwardSpeed < -0.25;

    this.coatUniforms.uTime.value = elapsed;
    this.coatUniforms.uSpeed.value = speed;
    this.coatUniforms.uLocalVel.value.set(localLeftSpeed, velocity.y, localForwardSpeed);
    this.coatUniforms.uTurnRate.value = THREE.MathUtils.clamp(yawRate, -6, 6);

    const targetLeanRoll = THREE.MathUtils.clamp(
      -yawRate * 0.045 * Math.min(1, speedRatio + 0.35) - (localLeftSpeed / Math.max(1, maxSpeed)) * 0.14,
      -0.26,
      0.26
    );
    const targetLeanPitch = isDashing
      ? 0.32
      : THREE.MathUtils.clamp((localForwardSpeed / Math.max(1, maxSpeed)) * 0.16, -0.12, 0.22);

    const leanAlpha = 1 - Math.exp(-12 * dt);
    this.smoothLeanRoll += (targetLeanRoll - this.smoothLeanRoll) * leanAlpha;
    this.smoothLeanPitch += (targetLeanPitch - this.smoothLeanPitch) * leanAlpha;

    // 3. Cykl biegu i chodu
    const strideFreq = 2.6 + speedRatio * 7.8;
    const strideDir = isMovingBackward ? -1 : 1;
    if (speedRatio > 0.05 && !isDashing) {
      const prevCos = Math.cos(this.stridePhase);
      this.stridePhase += dt * strideFreq * strideDir;
      const nextCos = Math.cos(this.stridePhase);
      if (speedRatio > 0.2) {
        if (prevCos > 0 && nextCos <= 0) this.onFootstep?.('left', speedRatio);
        else if (prevCos < 0 && nextCos >= 0) this.onFootstep?.('right', speedRatio);
      }
    } else {
      this.stridePhase *= Math.exp(-10 * dt);
    }

    const activeAmp = isDashing ? 0.15 : Math.min(1, speedRatio * 1.15);
    const leftSwing = Math.sin(this.stridePhase) * activeAmp;
    const rightSwing = Math.sin(this.stridePhase + Math.PI) * activeAmp;
    const leftLift = Math.max(0, Math.cos(this.stridePhase)) * activeAmp;
    const rightLift = Math.max(0, Math.cos(this.stridePhase + Math.PI)) * activeAmp;

    const idleBreath = Math.sin(elapsed * 2.4) * 0.012;
    const strideBounce = Math.abs(Math.sin(this.stridePhase)) * 0.042 * activeAmp;
    this.pelvis.position.y = this.hipHeight - strideBounce + idleBreath;
    this.pelvis.rotation.x = this.smoothLeanPitch * 0.65;
    this.pelvis.rotation.z = this.smoothLeanRoll;
    this.pelvis.rotation.y = Math.sin(this.stridePhase) * 0.11 * activeAmp;

    const hipAmplitude = this.archetype === 'artillery' ? 0.56 : 0.72;
    const leftHipPitch = -leftSwing * hipAmplitude + (isDashing ? -0.35 : 0);
    const rightHipPitch = -rightSwing * hipAmplitude + (isDashing ? 0.45 : 0);

    const leftKneeBend =
      0.12 * activeAmp + leftLift * 0.92 + Math.max(0, -leftSwing) * 0.28 + (isDashing ? 0.65 : 0);
    const rightKneeBend =
      0.12 * activeAmp + rightLift * 0.92 + Math.max(0, -rightSwing) * 0.28 + (isDashing ? 0.25 : 0);

    this.leftHip.rotation.set(leftHipPitch, 0, -this.smoothLeanRoll * 0.45);
    this.leftKnee.rotation.set(leftKneeBend, 0, 0);
    this.leftFoot.rotation.set(-(leftHipPitch + leftKneeBend) * 0.85, 0, 0);

    this.rightHip.rotation.set(rightHipPitch, 0, -this.smoothLeanRoll * 0.45);
    this.rightKnee.rotation.set(rightKneeBend, 0, 0);
    this.rightFoot.rotation.set(-(rightHipPitch + rightKneeBend) * 0.85, 0, 0);

    // 4. Niezależne celowanie górnej części ciała
    const aimYawDiff = THREE.MathUtils.clamp(
      shortestAngleDiff(bodyYaw, aimYaw),
      -1.15,
      1.15
    );
    const staggerBack = hitStagger > 0 ? Math.sin(hitStagger * Math.PI) * 0.45 : 0;

    this.spine.rotation.set(
      this.smoothLeanPitch * 0.45 - staggerBack * 0.5,
      aimYawDiff * 0.42 - this.pelvis.rotation.y * 0.55,
      this.smoothLeanRoll * 0.35
    );
    this.chest.rotation.set(
      -this.recoilPitch * 0.16 - staggerBack * 0.5,
      aimYawDiff * 0.58,
      0
    );
    this.head.rotation.set(
      -this.smoothLeanPitch * 0.4 - staggerBack * 0.35,
      THREE.MathUtils.clamp(aimYawDiff * 0.25, -0.45, 0.45),
      -this.smoothLeanRoll * 0.4
    );

    // 5. Wyrzutnia rakiet gracza
    const holdingRocket =
      this.archetype === 'player' &&
      Boolean(this.rocketLauncher) &&
      hasRocketLauncher &&
      isRocketArmed;

    if (this.rocketLauncher) {
      this.rocketLauncher.root.visible = hasRocketLauncher;
      const targetDeploy = holdingRocket ? 1.0 : 0.0;
      const deploySpeed = holdingRocket ? 16 : 11;
      this.rocketDeploy += (targetDeploy - this.rocketDeploy) * (1 - Math.exp(-deploySpeed * dt));
      this.rocketLauncher.setDeployment(this.rocketDeploy);
    }

    this.aimOffsetYaw = aimYawDiff;
    if (this.archetype !== 'melee') {
      this.chest.rotation.y -= 0.35;
      this.head.rotation.y += 0.3;
    }

    // 6. Animacja broni, ramion i przeładowania / walki
    if (this.archetype === 'player') {
      if (holdingRocket) {
        this.updatePlayerRocketLauncher();
      } else {
        this.updatePlayerCombatAndReload(isReloading, reloadProgress);
      }
    } else {
      this.updateEnemyCombatPose(dt, attackState, attackProgress, activeAmp);
    }

    // 7. Błysk trafienia (tylko podczas krótkiego impulsu obrażeń)
    if (hitFlash > 0) {
      const intensity = Math.min(1, hitFlash) * 0.72;
      for (const entry of this.baseEmissives) {
        entry.mat.emissive.copy(this.accentGlow);
        entry.mat.emissiveIntensity = intensity;
      }
    } else {
      for (const entry of this.baseEmissives) {
        entry.mat.emissive.copy(entry.color);
        entry.mat.emissiveIntensity = entry.intensity;
      }
    }
  }

  private poseWeapon(
    x: number,
    y: number,
    z: number,
    pitch: number,
    yaw: number,
    roll: number
  ): void {
    this.root.updateMatrixWorld(true);
    this.root.getWorldQuaternion(this.weaponWorldQuat);
    const aimQuat = this.weaponWorldQuat.multiply(
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, this.aimOffsetYaw, 0))
    );
    const offset = new THREE.Vector3(x, y, z).applyQuaternion(aimQuat);
    aimQuat.multiply(
      new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'))
    );

    const chestInverse = this.chest.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.weaponMount.position.copy(offset.applyQuaternion(chestInverse));
    this.weaponMount.quaternion.copy(chestInverse).multiply(aimQuat);
    this.weaponMount.updateMatrixWorld(true);
  }

  private wristFor(point: THREE.Object3D, target: THREE.Vector3): THREE.Vector3 {
    point.getWorldPosition(target);
    return target.add(this.handOffset(0, 0.02, -0.01));
  }

  private handOffset(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x, y, z)
      .multiplyScalar(this.baseScale)
      .applyQuaternion(this.weaponWorldQuat);
  }

  private reach(side: 'left' | 'right', target: THREE.Vector3): void {
    const left = side === 'left';
    const shoulder = left ? this.leftShoulder : this.rightShoulder;
    const elbow = left ? this.leftElbow : this.rightElbow;
    const hand = left ? this.leftHand : this.rightHand;

    this.tmpPole.set(left ? 0.65 : -0.7, -0.7, -0.35);
    this.chest.localToWorld(this.tmpPole);
    solveTwoBoneIK(
      this.chest,
      shoulder,
      elbow,
      this.upperArmLen,
      this.forearmLen,
      target,
      this.tmpPole
    );
    elbow.updateWorldMatrix(true, false);
    hand.quaternion
      .copy(elbow.getWorldQuaternion(new THREE.Quaternion()).invert())
      .multiply(this.weaponWorldQuat);
  }

  private updatePlayerRocketLauncher(): void {
    const launcher = this.rocketLauncher;
    if (!launcher) return;

    // Przewieszenie karabinu na plecy na czas trzymania wyrzutni rakiet
    if (this.weapon && this.weapon.root.parent !== this.chest) {
      this.chest.add(this.weapon.root);
      this.weapon.root.position.set(0.03, 0.16, -0.15);
      this.weapon.root.rotation.set(0.15, Math.PI, 0.48);
    }

    // Przeniesienie wyrzutni do uchwytu broni trzymanego przez postać
    if (launcher.root.parent !== this.weaponMount) {
      this.weaponMount.add(launcher.root);
      launcher.root.position.set(0, 0, 0);
      launcher.root.rotation.set(0, 0, 0);
    }

    const recoilBack = this.recoilPos * 0.13;
    this.poseWeapon(
      -0.16,
      0.24,
      0.16 - recoilBack,
      -this.recoilPitch * 0.15,
      0,
      0
    );

    const launcherWithGrips = launcher as RocketLauncherRig & {
      gripPoint?: THREE.Object3D;
      foregripPoint?: THREE.Object3D;
    };

    const rightTarget = launcherWithGrips.gripPoint
      ? this.wristFor(launcherWithGrips.gripPoint, this.tmpVecA)
      : this.weaponMount
          .localToWorld(this.tmpVecA.set(0.0, -0.07, 0.12))
          .add(this.handOffset(0, 0.02, -0.01));

    const rawLeftTarget = launcherWithGrips.foregripPoint
      ? this.wristFor(launcherWithGrips.foregripPoint, this.tmpVecB)
      : this.weaponMount
          .localToWorld(this.tmpVecB.set(0.03, -0.06, 0.3))
          .add(this.handOffset(0, 0.02, -0.01));

    const leftShoulderWorld = this.leftShoulder.getWorldPosition(this.tmpVecC);
    const maxLeftReach = (this.upperArmLen + this.forearmLen - 0.015) * this.baseScale;
    const leftTarget = rawLeftTarget.clone();
    const toLeftTarget = leftTarget.sub(leftShoulderWorld);
    const leftDist = toLeftTarget.length();
    if (leftDist > maxLeftReach && leftDist > 1e-5) {
      toLeftTarget.multiplyScalar(maxLeftReach / leftDist);
    }
    leftTarget.copy(leftShoulderWorld).add(toLeftTarget);

    this.reach('right', rightTarget);
    this.reach('left', leftTarget);
  }

  private updatePlayerCombatAndReload(
    isReloading: boolean,
    reloadProgress: number
  ): void {
    const rifle = this.weapon as RifleRig | null;
    if (!rifle || !rifle.gripPoint) return;

    // Powrót wyrzutni na plecy/ramię i karabinu do rąk
    if (this.rocketLauncher && this.rocketLauncher.root.parent !== this.shoulderMount) {
      this.shoulderMount.add(this.rocketLauncher.root);
      this.rocketLauncher.root.position.set(0, 0, 0);
      this.rocketLauncher.root.rotation.set(0, 0, 0);
    }

    if (rifle.root.parent !== this.weaponMount) {
      this.weaponMount.add(rifle.root);
      rifle.root.position.set(0, 0, 0);
      rifle.root.rotation.set(0, 0, 0);
    }

    const t = THREE.MathUtils.clamp(reloadProgress, 0, 1);

    const cant = isReloading ? smoothstep(0, 0.15, t) * (1 - smoothstep(0.85, 1, t)) : 0;
    const bump = Math.sin(this.magInsertBump * Math.PI);
    const recoilBack = this.recoilPos * 0.095;

    this.poseWeapon(
      -0.11 + 0.03 * cant,
      0.13 + 0.02 * cant + 0.02 * bump,
      0.14 + 0.05 * cant - recoilBack,
      -this.recoilPitch * 0.12 - 0.28 * cant - 0.08 * bump,
      0,
      0.5 * cant
    );

    let boltPull = Math.min(1, this.recoilPos * 1.4);
    if (isReloading && t >= 0.8 && t <= 0.95) {
      boltPull = Math.max(
        boltPull,
        smoothstep(0.8, 0.88, t) * (1 - smoothstep(0.88, 0.94, t))
      );
    }
    rifle.setBoltPull(boltPull);
    this.weaponMount.updateMatrixWorld(true);

    this.reach('right', this.wristFor(rifle.gripPoint, this.tmpVecA));

    const foregrip = this.wristFor(rifle.foregripPoint, new THREE.Vector3());
    const well = rifle.magazineWellPoint
      .getWorldPosition(new THREE.Vector3())
      .add(this.handOffset(0, -0.048, 0));
    const drop = well.clone().add(this.handOffset(0.06, -0.18, -0.04));
    const approach = well.clone().add(this.handOffset(0.02, -0.13, 0.01));
    const pouch = this.hipPouchPoint.getWorldPosition(new THREE.Vector3());

    const target = foregrip.clone();
    let magInHand = false;
    let charge = 1.0;

    if (isReloading) {
      if (t < 0.12) {
        target.lerpVectors(foregrip, well, smoothstep(0, 0.12, t));
        charge = 0.15;
      } else if (t < 0.25) {
        target.lerpVectors(well, drop, smoothstep(0.12, 0.25, t));
        magInHand = true;
        charge = 0.12;
      } else if (t < 0.42) {
        target.lerpVectors(drop, pouch, smoothstep(0.25, 0.42, t));
        magInHand = true;
        charge = 0.1;
      } else if (t < 0.55) {
        target.lerpVectors(pouch, approach, smoothstep(0.42, 0.55, t));
        magInHand = true;
      } else if (t < 0.72) {
        target.lerpVectors(approach, well, smoothstep(0.55, 0.72, t));
        magInHand = true;
      } else {
        if (t < 0.74) this.magInsertBump = 1.0;
        const bolt = this.wristFor(rifle.boltPoint, new THREE.Vector3());
        if (t < 0.8) {
          target.lerpVectors(well, bolt, smoothstep(0.72, 0.8, t));
        } else {
          target.lerpVectors(bolt, foregrip, smoothstep(0.92, 1.0, t));
        }
      }
    }

    this.reach('left', target);

    const magParent = magInHand ? this.leftHand : rifle.magazineWellPoint;
    if (rifle.magazine.parent !== magParent) magParent.add(rifle.magazine);
    rifle.magazine.position.set(0, magInHand ? 0.048 : 0, 0);
    rifle.magazine.rotation.set(0, 0, 0);
    rifle.setMagazineCharge(charge);
  }

  private updateEnemyCombatPose(
    dt: number,
    attackState: NonNullable<CharacterAnimationInput['attackState']>,
    attackProgress: number,
    moveAmp: number
  ): void {
    const weapon = this.weapon as EnemyWeaponRig | null;
    if (!weapon || !weapon.gripPoint) return;
    const bob = Math.sin(this.stridePhase) * 0.02 * moveAmp;

    if (this.archetype === 'melee') {
      let windup = 0;
      let slash = 0;
      if (attackState === 'windup') {
        windup = smoothstep(0, 1, attackProgress);
        weapon.setChargeLevel(windup);
      } else if (attackState === 'strike') {
        slash = smoothstep(0, 1, attackProgress);
        windup = 1 - slash;
        weapon.setChargeLevel(1.0 - slash * 0.6);
      } else {
        weapon.setChargeLevel(0.15);
      }

      this.chest.rotation.y += -0.35 * windup + 0.68 * slash;
      this.chest.rotation.x += -0.25 * windup + 0.34 * slash;

      this.poseWeapon(
        -0.1 - 0.02 * windup + 0.08 * slash,
        0.03 + 0.22 * windup - 0.02 * slash + bob,
        0.2 - 0.14 * windup + 0.1 * slash,
        -0.35 - 0.85 * windup + 0.8 * slash,
        0.2 - 0.7 * windup + 0.4 * slash,
        0
      );
      this.reach('right', this.wristFor(weapon.gripPoint, this.tmpVecA));
      const front = this.wristFor(weapon.foregripPoint, this.tmpVecB);
      const rear = this.wristFor(weapon.gripPoint, this.tmpVecC);
      const shoulder = this.leftShoulder.getWorldPosition(new THREE.Vector3());
      const maxReach = (this.upperArmLen + this.forearmLen - 0.01) * this.baseScale;
      const target = front.clone();
      for (let i = 1; i <= 8 && target.distanceTo(shoulder) > maxReach; i++) {
        target.lerpVectors(front, rear, i * 0.1);
      }
      this.reach('left', target);
      return;
    }

    const artillery = this.archetype === 'artillery';
    const reloadTime = artillery ? 1.5 : 1.0;
    if (this.enemyReload < 1) this.enemyReload += dt / reloadTime;
    const t = THREE.MathUtils.clamp(this.enemyReload, 0, 1);
    const reloading = this.enemyReload > 0 && this.enemyReload < 1;
    const cant = reloading ? Math.sin(t * Math.PI) : 0;

    const charge = attackState === 'charging' ? smoothstep(0, 1, attackProgress) : 0;
    weapon.setChargeLevel(Math.max(0.15, charge));

    const recoilBack = this.recoilPos * (artillery ? 0.14 : 0.11);
    this.poseWeapon(
      artillery ? -0.12 : -0.11,
      (artillery ? -0.02 : 0.13) + bob,
      (artillery ? 0.1 : 0.14) - recoilBack,
      (artillery ? -0.4 * charge : 0) - this.recoilPitch * 0.14 + 0.3 * cant,
      0,
      0.4 * cant
    );
    this.reach('right', this.wristFor(weapon.gripPoint, this.tmpVecA));

    const foregrip = this.wristFor(weapon.foregripPoint, new THREE.Vector3());
    const target = foregrip.clone();
    let cellInHand = false;

    if (reloading) {
      const breech = weapon.root.localToWorld(
        new THREE.Vector3(artillery ? 0.02 : 0, artillery ? 0.14 : 0.11, artillery ? 0.02 : 0.12)
      );
      const pouch = this.hipPouchPoint.getWorldPosition(new THREE.Vector3());
      if (t < 0.35) {
        target.lerpVectors(foregrip, pouch, smoothstep(0, 0.35, t));
      } else if (t < 0.7) {
        target.lerpVectors(pouch, breech, smoothstep(0.35, 0.7, t));
        cellInHand = true;
      } else if (t < 0.8) {
        target.copy(breech);
        cellInHand = true;
      } else {
        target.lerpVectors(breech, foregrip, smoothstep(0.8, 1, t));
      }
    }

    this.reach('left', target);
    if (this.reloadCell) this.reloadCell.visible = cellInHand;
  }

  public dispose(): void {
    this.weapon?.dispose?.();
    this.rocketLauncher?.dispose?.();
    this.root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        if (m.material instanceof THREE.MeshBasicMaterial) {
          m.material.dispose();
        }
      }
    });
    for (const mat of this.instanceMaterials) {
      mat.dispose();
    }
  }
}
