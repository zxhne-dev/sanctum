import * as THREE from 'three';
import { ARENA_HALF } from '../types';
import type { PlayerStats } from '../../upgrades';
import type { PlayerController } from '../PlayerController';

interface VorathSpikeHazard {
  position: THREE.Vector3;
  warning: THREE.Mesh;
  spike: THREE.Group;
  age: number;
  hit: boolean;
}

interface ConeLaserBeam {
  root: THREE.Group;
  coreMesh: THREE.Mesh;
  plasmaMesh: THREE.Mesh;
  groundGlowMesh: THREE.Mesh;
  rings: THREE.Mesh[];
  startPoint: THREE.Vector3;
  endPoint: THREE.Vector3;
  angle: number;
}

const CONE_START_HALF_ANGLE = THREE.MathUtils.degToRad(74);
const CONE_END_HALF_ANGLE = THREE.MathUtils.degToRad(15);
const BEAM_ORIGIN_HEIGHT = 1.24;
const BEAM_HIT_RADIUS = 0.68;
const RINGS_PER_BEAM = 6;
const MAX_STEAM_PARTICLES = 540;

export class VorathBossHazards {
  private readonly scene: THREE.Scene;
  private readonly warningGeo = new THREE.RingGeometry(0.88, 1, 48);
  private readonly warningFillGeo = new THREE.CircleGeometry(1, 48);
  private warningMesh: THREE.Mesh | null = null;
  private warningFill: THREE.Mesh | null = null;
  private warningMat: THREE.MeshBasicMaterial | null = null;
  private warningFillMat: THREE.MeshBasicMaterial | null = null;
  private warningLife = 0;
  private warningDuration = 1;

  // --- Stożkowe wiązki lasera + unosząca się para ---
  private readonly coneGroup = new THREE.Group();
  private readonly beams: [ConeLaserBeam, ConeLaserBeam];
  private readonly beamCoreGeo: THREE.CylinderGeometry;
  private readonly beamPlasmaGeo: THREE.CylinderGeometry;
  private readonly beamGroundGeo: THREE.PlaneGeometry;
  private readonly beamRingGeo: THREE.RingGeometry;
  private readonly beamCoreMat: THREE.MeshBasicMaterial;
  private readonly beamPlasmaMat: THREE.ShaderMaterial;
  private readonly beamRingMat: THREE.MeshBasicMaterial;

  private readonly steamGeo = new THREE.BufferGeometry();
  private readonly steamMat: THREE.ShaderMaterial;
  private readonly steamPoints: THREE.Points;
  private readonly steamPos = new Float32Array(MAX_STEAM_PARTICLES * 3);
  private readonly steamVel = new Float32Array(MAX_STEAM_PARTICLES * 3);
  private readonly steamLife = new Float32Array(MAX_STEAM_PARTICLES);
  private readonly steamMaxLife = new Float32Array(MAX_STEAM_PARTICLES);
  private readonly steamSize = new Float32Array(MAX_STEAM_PARTICLES);
  private steamCursor = 0;

  private sweepTimer = 0;
  private sweepCenterAngle = 0;
  private sweepHalfAngle = CONE_START_HALF_ANGLE;
  private sweepActive = false;
  private sweepTelegraphActive = false;
  private sweepClock = 0;

  // --- Ciernie ---
  private readonly spikeWarningGeometry = new THREE.RingGeometry(0.82, 1, 32);
  private readonly spikeGeometry = new THREE.ConeGeometry(0.62, 2.8, 7).translate(0, 1.4, 0);
  private readonly spikeGlowMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3, 0.15, 1),
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly spikeWarningMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.4, 0.04, 0.42),
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private readonly spikeMaterial = new THREE.MeshStandardMaterial({
    color: 0x24101f,
    emissive: 0xc01862,
    emissiveIntensity: 2.1,
    roughness: 0.32,
    metalness: 0.48,
  });

  private readonly spikeHazards: VorathSpikeHazard[] = [];
  private disposed = false;
  public onSpikeErupt?: (position: THREE.Vector3) => void;

  public get angle(): number {
    return this.sweepCenterAngle;
  }

  public get hasSpikes(): boolean {
    return this.spikeHazards.length > 0;
  }

  public get isSweepActive(): boolean {
    return this.sweepActive;
  }

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // Geometrie wiązek (rozciągane wzdłuż osi +Z od 0 do dystansu ściany areny)
    this.beamCoreGeo = new THREE.CylinderGeometry(0.15, 0.15, 1, 12, 1, true);
    this.beamCoreGeo.rotateX(Math.PI / 2);
    this.beamCoreGeo.translate(0, 0, 0.5);

    this.beamPlasmaGeo = new THREE.CylinderGeometry(0.52, 0.62, 1, 18, 1, true);
    this.beamPlasmaGeo.rotateX(Math.PI / 2);
    this.beamPlasmaGeo.translate(0, 0, 0.5);

    this.beamGroundGeo = new THREE.PlaneGeometry(1.65, 1);
    this.beamGroundGeo.rotateX(-Math.PI / 2);
    this.beamGroundGeo.translate(0, 0, 0.5);

    this.beamRingGeo = new THREE.RingGeometry(0.46, 0.66, 28);

    // Rdzeń HDR pod post-processing bloom
    this.beamCoreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(4.8, 2.6, 4.4),
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Plazmowa otoczka z falującymi pasmami energii
    this.beamPlasmaMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 1.0 },
        uColorInner: { value: new THREE.Color(2.8, 1.1, 3.2) },
        uColorOuter: { value: new THREE.Color(1.6, 0.14, 2.4) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        uniform vec3 uColorInner;
        uniform vec3 uColorOuter;
        varying vec2 vUv;

        void main() {
          float pulseWave = sin(vUv.x * 34.0 - uTime * 24.0) * 0.5 + 0.5;
          float spiralWave = sin(vUv.x * 72.0 - uTime * 40.0 + vUv.y * 6.2831853) * 0.5 + 0.5;
          float radial = sin(vUv.y * 3.14159265);
          float ends = smoothstep(0.0, 0.025, vUv.x) * (1.0 - smoothstep(0.96, 1.0, vUv.x));

          vec3 col = mix(uColorOuter, uColorInner, pow(radial, 1.65) * (0.6 + 0.4 * pulseWave));
          float alpha = radial * (0.52 + 0.32 * pulseWave + 0.16 * spiralWave) * ends * uIntensity;
          gl_FragColor = vec4(col * uIntensity, clamp(alpha, 0.0, 1.0));
        }
      `,
    });

    this.beamRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.2, 1.3, 3.6),
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.beams = [this.createConeBeam(), this.createConeBeam()];
    this.coneGroup.add(this.beams[0].root, this.beams[1].root);
    this.coneGroup.visible = false;

    // System cząsteczek unoszącej się pary z wiązek lasera
    for (let i = 0; i < MAX_STEAM_PARTICLES; i++) {
      this.steamPos[i * 3 + 1] = -999;
    }
    this.steamGeo.setAttribute('position', new THREE.BufferAttribute(this.steamPos, 3));
    this.steamGeo.setAttribute('aLife', new THREE.BufferAttribute(this.steamLife, 1));
    this.steamGeo.setAttribute('aMaxLife', new THREE.BufferAttribute(this.steamMaxLife, 1));
    this.steamGeo.setAttribute('aSize', new THREE.BufferAttribute(this.steamSize, 1));

    this.steamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uSteamColor: { value: new THREE.Color(0xd8c6ea) },
      },
      vertexShader: /* glsl */ `
        attribute float aLife;
        attribute float aMaxLife;
        attribute float aSize;
        varying float vAlpha;

        void main() {
          float t = clamp(aLife / max(aMaxLife, 0.0001), 0.0, 1.0);
          vAlpha = smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(0.42, 1.0, t)) * 0.36;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          float scale = mix(0.65, 2.35, t);
          gl_PointSize = (aSize * scale * 280.0) / max(-mvPos.z, 0.6);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSteamColor;
        varying float vAlpha;

        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float r = length(uv) * 2.0;
          if (r > 1.0) discard;
          float cloud = pow(1.0 - r, 2.15);
          gl_FragColor = vec4(uSteamColor, cloud * vAlpha);
        }
      `,
    });

    this.steamPoints = new THREE.Points(this.steamGeo, this.steamMat);
    this.steamPoints.frustumCulled = false;
    this.steamPoints.renderOrder = 6;

    this.scene.add(this.coneGroup, this.steamPoints);
  }

  private createConeBeam(): ConeLaserBeam {
    const root = new THREE.Group();
    const coreMesh = new THREE.Mesh(this.beamCoreGeo, this.beamCoreMat);
    const plasmaMesh = new THREE.Mesh(this.beamPlasmaGeo, this.beamPlasmaMat);
    const groundGlowMesh = new THREE.Mesh(this.beamGroundGeo, this.beamPlasmaMat);
    root.add(coreMesh, plasmaMesh, groundGlowMesh);

    const rings: THREE.Mesh[] = [];
    for (let i = 0; i < RINGS_PER_BEAM; i++) {
      const ring = new THREE.Mesh(this.beamRingGeo, this.beamRingMat);
      root.add(ring);
      rings.push(ring);
    }

    return {
      root,
      coreMesh,
      plasmaMesh,
      groundGlowMesh,
      rings,
      startPoint: new THREE.Vector3(),
      endPoint: new THREE.Vector3(),
      angle: 0,
    };
  }

  public updateWarning(dt: number): void {
    if (this.warningLife <= 0) return;
    this.warningLife = Math.max(0, this.warningLife - dt);
    const progress = 1 - this.warningLife / this.warningDuration;
    if (this.warningMat) this.warningMat.opacity = 0.42 + progress * 0.5;
    if (this.warningFillMat) this.warningFillMat.opacity = 0.08 + progress * 0.18;
    if (this.warningLife <= 0) this.clearWarning();
  }

  public startSweep(): void {
    this.sweepTelegraphActive = false;
    this.sweepActive = true;
    this.sweepTimer = 0;
    this.sweepHalfAngle = CONE_START_HALF_ANGLE;
    this.coneGroup.visible = true;
    this.beamCoreMat.opacity = 0.96;
    this.beamPlasmaMat.uniforms.uIntensity.value = 1.25;
  }

  public clearWarning(): void {
    if (this.warningMesh) this.scene.remove(this.warningMesh);
    if (this.warningFill) this.scene.remove(this.warningFill);
    this.warningMat?.dispose();
    this.warningFillMat?.dispose();
    this.warningMesh = null;
    this.warningFill = null;
    this.warningMat = null;
    this.warningFillMat = null;
    this.warningLife = 0;
  }

  public clearSweep(): void {
    this.sweepActive = false;
    this.sweepTelegraphActive = false;
    this.sweepTimer = 0;
    this.coneGroup.visible = false;
  }

  public clearSpikes(): void {
    for (const hazard of this.spikeHazards) this.scene.remove(hazard.warning, hazard.spike);
    this.spikeHazards.length = 0;
  }

  /**
   * Rozpoczyna telegrafowanie stożkowych wiązek lasera ograniczających pole całej areny.
   */
  public beginSweep(bossPos: THREE.Vector3, playerPos: THREE.Vector3): number {
    this.clearSweep();
    this.sweepCenterAngle = Math.atan2(playerPos.x - bossPos.x, playerPos.z - bossPos.z);
    this.sweepHalfAngle = CONE_START_HALF_ANGLE;
    this.sweepTelegraphActive = true;
    this.coneGroup.visible = true;
    this.beamCoreMat.opacity = 0.35;
    this.beamPlasmaMat.uniforms.uIntensity.value = 0.32;
    this.syncConeBeamsGeometry(bossPos, this.sweepHalfAngle, 0.24, false);
    return 0.95;
  }

  /** Zwraca aktualne punkty końcowe wiązek na ścianach areny (do iskrzenia przy kontakcie). */
  public getSweepBeamEndpoints(): [THREE.Vector3, THREE.Vector3] | null {
    if (!this.sweepActive) return null;
    return [this.beams[0].endPoint, this.beams[1].endPoint];
  }

  public updateSweep(
    dt: number,
    player: PlayerController,
    stats: PlayerStats,
    bossPos: THREE.Vector3,
    phaseTwo: boolean,
    windup: number
  ): void {
    this.sweepClock += dt;
    this.beamPlasmaMat.uniforms.uTime.value = this.sweepClock;
    this.updateSteamParticles(dt);

    if (!this.sweepActive && !this.sweepTelegraphActive) return;

    // Faza zapowiedzi (cienkie promienie celownicze na granicach stożka)
    if (!this.sweepActive && this.sweepTelegraphActive) {
      const pulse = 0.28 + Math.sin(windup * 26) * 0.1;
      this.beamCoreMat.opacity = 0.32 + Math.sin(windup * 26) * 0.12;
      this.beamPlasmaMat.uniforms.uIntensity.value = pulse;
      this.syncConeBeamsGeometry(bossPos, this.sweepHalfAngle, 0.22, false);
      return;
    }

    // Faza aktywnego lasera: dwie wiązki zacieśniają stożek przez całą arenę
    this.sweepTimer += dt;
    const duration = phaseTwo ? 2.45 : 2.95;
    const progress = THREE.MathUtils.clamp(this.sweepTimer / duration, 0, 1);

    // Płynne zamykanie stożka (easeInOutCubic)
    const eased =
      progress < 0.5
        ? 4 * progress * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 3) / 2;

    this.sweepHalfAngle = THREE.MathUtils.lerp(
      CONE_START_HALF_ANGLE,
      CONE_END_HALF_ANGLE,
      eased
    );

    const fadeOut = progress > 0.9 ? (1 - progress) / 0.1 : 1;
    this.beamCoreMat.opacity = 0.96 * fadeOut;
    this.beamPlasmaMat.uniforms.uIntensity.value = 1.28 * fadeOut;

    this.syncConeBeamsGeometry(bossPos, this.sweepHalfAngle, 1.0, true);
    this.emitSteamFromBeams(dt);

    // Detekcja kolizji gracza z dowolną z dwóch wiązek lasera
    const p = player.getPosition();
    const hitRadiusSq = Math.pow(BEAM_HIT_RADIUS + 0.45, 2);

    for (let i = 0; i < 2; i++) {
      const beam = this.beams[i];
      const distSq = distToSegmentSq2D(
        p.x,
        p.z,
        beam.startPoint.x,
        beam.startPoint.z,
        beam.endPoint.x,
        beam.endPoint.z
      );

      if (distSq <= hitRadiusSq) {
        // Kierunek odepchnięcia do wnętrza bezpiecznego stożka
        const inwardSign = i === 0 ? 1 : -1;
        const normalX = Math.cos(beam.angle) * inwardSign;
        const normalZ = -Math.sin(beam.angle) * inwardSign;
        const knockDir = new THREE.Vector3(normalX, 0, normalZ).normalize();

        // Wywołuje applyDamage, które obsługuje także parowanie (PPM) i efekt pękającego szkła
        player.applyDamage(
          phaseTwo ? 28 : 22,
          stats,
          knockDir,
          6.5,
          0.45,
          0.22,
          false
        );
        break;
      }
    }

    if (progress >= 1) {
      this.clearSweep();
    }
  }

  private syncConeBeamsGeometry(
    bossPos: THREE.Vector3,
    halfAngle: number,
    thicknessScale: number,
    showRings: boolean
  ): void {
    const angles: [number, number] = [
      this.sweepCenterAngle - halfAngle,
      this.sweepCenterAngle + halfAngle,
    ];
    const wallLimit = ARENA_HALF - 0.55;

    for (let i = 0; i < 2; i++) {
      const beam = this.beams[i];
      const angle = angles[i];
      beam.angle = angle;

      const dirX = Math.sin(angle);
      const dirZ = Math.cos(angle);
      const length = computeRayToSquareArenaEdge(
        bossPos.x,
        bossPos.z,
        dirX,
        dirZ,
        wallLimit
      );

      beam.startPoint.set(bossPos.x, BEAM_ORIGIN_HEIGHT, bossPos.z);
      beam.endPoint.set(
        bossPos.x + dirX * length,
        BEAM_ORIGIN_HEIGHT,
        bossPos.z + dirZ * length
      );

      beam.root.position.copy(beam.startPoint);
      beam.root.rotation.y = angle;

      beam.coreMesh.scale.set(thicknessScale, thicknessScale, length);
      beam.plasmaMesh.scale.set(thicknessScale, thicknessScale, length);
      beam.groundGlowMesh.position.y = -BEAM_ORIGIN_HEIGHT + 0.04;
      beam.groundGlowMesh.scale.set(thicknessScale, 1, length);

      // Pierścienie fali biegnące wzdłuż wiązki lasera
      for (let r = 0; r < beam.rings.length; r++) {
        const ring = beam.rings[r];
        ring.visible = showRings;
        if (!showRings) continue;

        const phase = (this.sweepClock * 0.75 + r / beam.rings.length) % 1;
        ring.position.set(0, 0, phase * length);
        const ringScale = (1.15 - phase * 0.45) * thicknessScale;
        ring.scale.set(ringScale, ringScale, 1);
      }
    }
  }

  private emitSteamFromBeams(dt: number): void {
    const spawnCount = Math.max(4, Math.min(28, Math.round(dt * 280)));
    for (let s = 0; s < spawnCount; s++) {
      const beam = this.beams[s % 2];
      const t = Math.random();
      const idx = this.steamCursor;
      this.steamCursor = (this.steamCursor + 1) % MAX_STEAM_PARTICLES;

      const px = THREE.MathUtils.lerp(beam.startPoint.x, beam.endPoint.x, t);
      const pz = THREE.MathUtils.lerp(beam.startPoint.z, beam.endPoint.z, t);

      this.steamPos[idx * 3] = px + (Math.random() - 0.5) * 0.85;
      this.steamPos[idx * 3 + 1] = 0.08 + Math.random() * 0.65;
      this.steamPos[idx * 3 + 2] = pz + (Math.random() - 0.5) * 0.85;

      // Para unosi się znad lasera i lekko rozchodzi na boki
      this.steamVel[idx * 3] = (Math.random() - 0.5) * 0.65;
      this.steamVel[idx * 3 + 1] = 1.05 + Math.random() * 1.35;
      this.steamVel[idx * 3 + 2] = (Math.random() - 0.5) * 0.65;

      this.steamLife[idx] = 0.001;
      this.steamMaxLife[idx] = 0.85 + Math.random() * 0.95;
      this.steamSize[idx] = 0.75 + Math.random() * 0.95;
    }
  }

  private updateSteamParticles(dt: number): void {
    let dirty = false;
    for (let i = 0; i < MAX_STEAM_PARTICLES; i++) {
      if (this.steamMaxLife[i] <= 0) continue;

      this.steamLife[i] += dt;
      if (this.steamLife[i] >= this.steamMaxLife[i]) {
        this.steamMaxLife[i] = 0;
        this.steamPos[i * 3 + 1] = -999;
        dirty = true;
        continue;
      }

      this.steamPos[i * 3] += this.steamVel[i * 3] * dt;
      this.steamPos[i * 3 + 1] += this.steamVel[i * 3 + 1] * dt;
      this.steamPos[i * 3 + 2] += this.steamVel[i * 3 + 2] * dt;
      this.steamVel[i * 3 + 1] *= Math.pow(0.62, dt);
      dirty = true;
    }

    if (dirty) {
      (this.steamGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.steamGeo.getAttribute('aLife') as THREE.BufferAttribute).needsUpdate = true;
      (this.steamGeo.getAttribute('aMaxLife') as THREE.BufferAttribute).needsUpdate = true;
      (this.steamGeo.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public beginSpikes(playerPos: THREE.Vector3, bossPos: THREE.Vector3, phaseTwo: boolean): void {
    this.clearSpikes();
    const towardBoss = new THREE.Vector3(
      bossPos.x - playerPos.x,
      0,
      bossPos.z - playerPos.z
    ).normalize();
    const across = new THREE.Vector3(towardBoss.z, 0, -towardBoss.x);
    const count = phaseTwo ? 7 : 5;
    const spacing = phaseTwo ? 2.05 : 2.25;
    for (let i = 0; i < count; i++) {
      const offset = (i - (count - 1) * 0.5) * spacing;
      const stagger = i % 2 === 0 ? 0.55 : -0.55;
      const pos = new THREE.Vector3(
        THREE.MathUtils.clamp(
          playerPos.x + across.x * offset + towardBoss.x * stagger,
          -ARENA_HALF + 2,
          ARENA_HALF - 2
        ),
        0,
        THREE.MathUtils.clamp(
          playerPos.z + across.z * offset + towardBoss.z * stagger,
          -ARENA_HALF + 2,
          ARENA_HALF - 2
        )
      );
      const warning = new THREE.Mesh(this.spikeWarningGeometry, this.spikeWarningMaterial);
      warning.position.set(pos.x, 0.092, pos.z);
      warning.rotation.x = -Math.PI / 2;
      warning.scale.setScalar(1.05);
      const spike = new THREE.Group();
      spike.add(new THREE.Mesh(this.spikeGeometry, this.spikeMaterial));
      const core = new THREE.Mesh(this.spikeGeometry, this.spikeGlowMaterial);
      core.scale.set(0.55, 1.15, 0.55);
      spike.add(core);
      for (let k = 0; k < 5; k++) {
        const angle = (k / 5) * Math.PI * 2 + i;
        const shard = new THREE.Mesh(this.spikeGeometry, this.spikeMaterial);
        shard.position.set(Math.cos(angle) * 0.5, 0, Math.sin(angle) * 0.5);
        shard.rotation.set(Math.sin(angle) * 0.5, 0, -Math.cos(angle) * 0.5);
        shard.scale.set(0.45, 0.4 + (k % 3) * 0.14, 0.45);
        spike.add(shard);
      }
      spike.position.set(pos.x, 0, pos.z);
      spike.visible = false;
      this.scene.add(warning, spike);
      this.spikeHazards.push({ position: pos, warning, spike, age: 0, hit: false });
    }
  }

  public updateSpikes(
    dt: number,
    player: PlayerController,
    stats: PlayerStats,
    phaseTwo: boolean
  ): void {
    for (let i = this.spikeHazards.length - 1; i >= 0; i--) {
      const hazard = this.spikeHazards[i];
      if (hazard.age < 0.62 && hazard.age + dt >= 0.62) this.onSpikeErupt?.(hazard.position);
      hazard.age += dt;
      const rise = THREE.MathUtils.clamp((hazard.age - 0.62) / 0.2, 0, 1);
      const sink = THREE.MathUtils.clamp((hazard.age - 1.35) / 0.27, 0, 1);
      hazard.spike.visible = rise > 0;
      hazard.spike.scale.set(
        1,
        Math.max(0.01, (rise + Math.sin(rise * Math.PI) * 0.35) * (1 - sink)),
        1
      );
      this.spikeWarningMaterial.opacity =
        hazard.age < 0.62 ? 0.45 + Math.sin(hazard.age * 20) * 0.25 : 0.12;
      if (!hazard.hit && hazard.age >= 0.78 && hazard.age <= 1.42) {
        const p = player.getPosition();
        const dx = p.x - hazard.position.x;
        const dz = p.z - hazard.position.z;
        if (dx * dx + dz * dz < 1.05 * 1.05) {
          hazard.hit = true;
          player.applyDamage(
            phaseTwo ? 23 : 18,
            stats,
            new THREE.Vector3(dx, 0, dz).normalize(),
            4.2,
            0.68,
            0.2,
            false
          );
        }
      }
      if (hazard.age >= 1.62) {
        this.scene.remove(hazard.warning, hazard.spike);
        this.spikeHazards.splice(i, 1);
      }
    }
  }

  public createWarning(position: THREE.Vector3, radius: number, duration: number): void {
    this.clearWarning();
    this.warningMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 0.08, 0.62),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.warningFillMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.8, 0.015, 0.18),
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.warningMesh = new THREE.Mesh(this.warningGeo, this.warningMat);
    this.warningMesh.position.set(position.x, 0.09, position.z);
    this.warningMesh.rotation.x = -Math.PI / 2;
    this.warningMesh.scale.setScalar(radius);
    this.warningFill = new THREE.Mesh(this.warningFillGeo, this.warningFillMat);
    this.warningFill.position.set(position.x, 0.075, position.z);
    this.warningFill.rotation.x = -Math.PI / 2;
    this.warningFill.scale.setScalar(radius);
    this.scene.add(this.warningMesh, this.warningFill);
    this.warningLife = duration;
    this.warningDuration = duration;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearWarning();
    this.clearSweep();
    this.clearSpikes();
    this.scene.remove(this.coneGroup, this.steamPoints);
    this.beamCoreGeo.dispose();
    this.beamPlasmaGeo.dispose();
    this.beamGroundGeo.dispose();
    this.beamRingGeo.dispose();
    this.beamCoreMat.dispose();
    this.beamPlasmaMat.dispose();
    this.beamRingMat.dispose();
    this.steamGeo.dispose();
    this.steamMat.dispose();
    this.warningGeo.dispose();
    this.warningFillGeo.dispose();
    this.spikeWarningGeometry.dispose();
    this.spikeGeometry.dispose();
    this.spikeWarningMaterial.dispose();
    this.spikeMaterial.dispose();
    this.spikeGlowMaterial.dispose();
  }
}

/** Oblicza dokładną odległość od pozycji bossa do krawędzi kwadratowej areny [-half, half]. */
function computeRayToSquareArenaEdge(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  half: number
): number {
  let maxDist = half * 2.8;
  if (Math.abs(dx) > 1e-5) {
    const tx = dx > 0 ? (half - ox) / dx : (-half - ox) / dx;
    if (tx > 0 && tx < maxDist) maxDist = tx;
  }
  if (Math.abs(dz) > 1e-5) {
    const tz = dz > 0 ? (half - oz) / dz : (-half - oz) / dz;
    if (tz > 0 && tz < maxDist) maxDist = tz;
  }
  return Math.max(1.5, maxDist);
}

/** Kwadrat odległości punktu (px, pz) od odcinka 2D [A, B]. */
function distToSegmentSq2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;

  const c1 = wx * vx + wz * vz;
  if (c1 <= 0) return wx * wx + wz * wz;

  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) {
    const dx = px - bx;
    const dz = pz - bz;
    return dx * dx + dz * dz;
  }

  const t = c1 / c2;
  const projX = ax + t * vx;
  const projZ = az + t * vz;
  const dx = px - projX;
  const dz = pz - projZ;
  return dx * dx + dz * dz;
}
