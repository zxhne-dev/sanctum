import * as THREE from 'three';
import { ARENA_HALF, VICTORY_TIME, type EnemyArchetype } from './types';

export type SpawnPattern = 'annulus' | 'cluster' | 'ring' | 'directional';
export type EnemyTier = 1 | 2 | 3;

export interface SpawnTrack {
  id: string;
  startT: number;
  endT: number;
  archetype: EnemyArchetype;
  tier: EnemyTier;
  pattern: SpawnPattern;
  baseInterval: number;
  batchSize: number;
  localHpMult: number;
  localSpeedMult: number;
  localDamageMult: number;
  priority: number;
  isElite?: boolean;
  /** Jednorazowe zdarzenie wyzwalane dokładnie przy przekroczeniu progu t */
  oneShotAtT?: number;
  timer: number;
  triggered: boolean;
}

export interface SpawnRequest {
  archetype: EnemyArchetype;
  tier: EnemyTier;
  isElite: boolean;
  position: THREE.Vector3;
  hpMultiplier: number;
  speedMultiplier: number;
  damageMultiplier: number;
  scaleMultiplier: number;
  xpMultiplier: number;
}

interface StaticBox2D {
  x: number;
  z: number;
  hx: number;
  hz: number;
}

// Dokładne przeszkody z ArenaEnvironmentBuilder.ts (8 filarów + 4 balustrady)
const ARENA_OBSTACLES_2D: StaticBox2D[] = [
  { x: -12, z: -10, hx: 1.4, hz: 1.4 },
  { x: 12, z: -10, hx: 1.4, hz: 1.4 },
  { x: -12, z: 10, hx: 1.4, hz: 1.4 },
  { x: 12, z: 10, hx: 1.4, hz: 1.4 },
  { x: -24, z: -22, hx: 1.6, hz: 1.6 },
  { x: 24, z: -22, hx: 1.6, hz: 1.6 },
  { x: -24, z: 22, hx: 1.6, hz: 1.6 },
  { x: 24, z: 22, hx: 1.6, hz: 1.6 },
  { x: 0, z: -20, hx: 3.0, hz: 0.9 },
  { x: 0, z: 20, hx: 3.0, hz: 0.9 },
  { x: -22, z: 0, hx: 0.9, hz: 3.0 },
  { x: 22, z: 0, hx: 0.9, hz: 3.0 },
];

const TIER_STATS: Record<
  EnemyTier,
  { hp: number; speed: number; damage: number; scale: number; xp: number }
> = {
  1: { hp: 1.0, speed: 1.0, damage: 1.0, scale: 1.0, xp: 1.0 },
  2: { hp: 2.4, speed: 1.14, damage: 1.25, scale: 1.08, xp: 1.55 },
  3: { hp: 5.2, speed: 1.26, damage: 1.5, scale: 1.16, xp: 2.35 },
};

/**
 * Deterministyczny, wielotorowy reżyser fal (Multi-Track Timeline Spawner)
 * znormalizowany pod 10-minutową sesję (VICTORY_TIME = 600s).
 */
export class WaveDirector {
  // Promień widoczności kamery izometrycznej na płaszczyźnie podłogi
  public static readonly VIEW_RADIUS = 19.5;
  public static readonly SPAWN_MIN_RADIUS = WaveDirector.VIEW_RADIUS * 1.18; // ~23.0m
  public static readonly SPAWN_MAX_RADIUS = WaveDirector.VIEW_RADIUS * 1.55; // ~30.2m
  public static readonly DESPAWN_RADIUS = WaveDirector.VIEW_RADIUS * 2.05; // ~40.0m

  public readonly softEnemyCap = 101;
  public readonly hardEnemyCap = 51;

  private readonly tracks: SpawnTrack[];
  private overtimeCycleIndex = 0;

  constructor() {
    this.tracks = this.createTimelineTracks();
  }

  private track(
    id: string,
    startT: number,
    endT: number,
    archetype: EnemyArchetype,
    tier: EnemyTier,
    pattern: SpawnPattern,
    baseInterval: number,
    batchSize: number,
    opts?: {
      hp?: number;
      speed?: number;
      dmg?: number;
      priority?: number;
      isElite?: boolean;
      oneShotAtT?: number;
      initialDelay?: number;
    }
  ): SpawnTrack {
    return {
      id,
      startT,
      endT,
      archetype,
      tier,
      pattern,
      baseInterval,
      batchSize,
      localHpMult: opts?.hp ?? 1.0,
      localSpeedMult: opts?.speed ?? 1.0,
      localDamageMult: opts?.dmg ?? 1.0,
      priority: opts?.priority ?? 2,
      isElite: opts?.isElite ?? false,
      oneShotAtT: opts?.oneShotAtT,
      timer: opts?.initialDelay ?? 0.25,
      triggered: false,
    };
  }

  /**
   * 10-minutowy harmonogram fal (t = 0.0 -> 0:00, t = 1.0 -> 10:00).
   * Nakładające się ścieżki zapewniają ciągłą eskalację i miksowanie ról przestrzennych.
   */
  private createTimelineTracks(): SpawnTrack[] {
    return [
      // === FAZA WCZESNA (0:00 - 3:48, t: 0.00 - 0.38) ===
      this.track('t1_melee_stream', 0.0, 0.36, 'melee', 1, 'annulus', 1.45, 2, {
        priority: 1,
        initialDelay: 0.1,
      }),
      this.track('t1_melee_packs', 0.08, 0.38, 'melee', 1, 'cluster', 5.2, 5, {
        priority: 2,
        initialDelay: 3.0,
      }),
      this.track('t1_laser_flank', 0.06, 0.38, 'laser', 1, 'annulus', 3.4, 1, {
        priority: 3,
        initialDelay: 4.5,
      }),
      this.track('t1_artillery_intro', 0.18, 0.42, 'artillery', 1, 'annulus', 6.8, 1, {
        priority: 3,
        initialDelay: 6.0,
      }),

      // === FAZA ŚRODKOWA (3:00 - 7:12, t: 0.30 - 0.72) ===
      this.track('t2_melee_stream', 0.3, 0.72, 'melee', 2, 'annulus', 1.35, 3, {
        priority: 1,
        initialDelay: 0.5,
      }),
      this.track('t2_melee_sweep', 0.34, 0.7, 'melee', 2, 'directional', 5.8, 6, {
        priority: 3,
        initialDelay: 2.5,
      }),
      this.track('t2_laser_squad', 0.32, 0.72, 'laser', 2, 'cluster', 4.4, 3, {
        priority: 3,
        initialDelay: 2.0,
      }),
      this.track('t2_artillery_battery', 0.36, 0.72, 'artillery', 2, 'annulus', 4.9, 2, {
        priority: 4,
        initialDelay: 3.5,
      }),

      // === FAZA PÓŹNA / FINAŁOWA (6:12 - 10:00+, t: 0.62 - 1.00) ===
      this.track('t3_melee_horde', 0.62, 1.0, 'melee', 3, 'annulus', 1.25, 4, {
        priority: 1,
        initialDelay: 0.4,
      }),
      this.track('t3_melee_ambush', 0.66, 1.0, 'melee', 3, 'directional', 4.6, 8, {
        priority: 3,
        initialDelay: 1.5,
      }),
      this.track('t3_laser_crossfire', 0.64, 1.0, 'laser', 3, 'cluster', 3.8, 4, {
        priority: 4,
        initialDelay: 1.2,
      }),
      this.track('t3_artillery_siege', 0.68, 1.0, 'artillery', 3, 'annulus', 4.1, 2, {
        priority: 4,
        initialDelay: 2.0,
      }),
      // Końcowy nawał w ostatnich 90 sekundach (8:30 - 10:00)
      this.track('final_onslaught_surge', 0.85, 1.0, 'melee', 3, 'cluster', 3.4, 9, {
        hp: 1.15,
        speed: 1.08,
        priority: 5,
        initialDelay: 0.5,
      }),

      // === ZDARZENIA DETERMINISTYCZNE: PIERŚCIENIE I MINI-BOSSOWIE ===
      // 01:15 (t = 0.125) — Pierwszy pierścień nacisku
      this.track('event_ring_1', 0.125, 1.0, 'melee', 1, 'ring', 0, 12, {
        oneShotAtT: 0.125,
        priority: 8,
      }),

      // 02:30 (t = 0.250) — Vorath encounter is spawned by EnemyManager.

      // 03:45 (t = 0.375) — Pluton egzekucyjny laserów Tier II przed graczem
      this.track('event_laser_wall', 0.375, 1.0, 'laser', 2, 'directional', 0, 6, {
        hp: 1.25,
        oneShotAtT: 0.375,
        priority: 8,
      }),

      // 05:00 (t = 0.500) — Połowa czasu: Podwójny Mini-Boss #2 + pierścień Tier II
      this.track('boss_2_inquisitor', 0.5, 1.0, 'laser', 2, 'annulus', 0, 1, {
        hp: 14.0,
        speed: 1.12,
        dmg: 1.5,
        isElite: true,
        oneShotAtT: 0.5,
        priority: 10,
      }),
      this.track('boss_2_vanguard', 0.5, 1.0, 'melee', 2, 'annulus', 0, 1, {
        hp: 13.0,
        speed: 1.22,
        dmg: 1.5,
        isElite: true,
        oneShotAtT: 0.5,
        priority: 10,
      }),
      this.track('event_ring_3', 0.5, 1.0, 'melee', 2, 'ring', 0, 16, {
        oneShotAtT: 0.5,
        priority: 8,
      }),

      // 06:30 (t = 0.650) — Zmasowany ostrzał artyleryjski Tier III
      this.track('event_artillery_barrage', 0.65, 1.0, 'artillery', 3, 'ring', 0, 6, {
        hp: 1.2,
        oneShotAtT: 0.65,
        priority: 8,
      }),

      // 07:30 (t = 0.750) — Mini-Boss #3 (Oblężniczy Moździerz) + pierścień Tier III
      this.track('boss_3_siege', 0.75, 1.0, 'artillery', 3, 'annulus', 0, 1, {
        hp: 13.5,
        speed: 1.08,
        dmg: 1.55,
        isElite: true,
        oneShotAtT: 0.75,
        priority: 10,
      }),
      this.track('event_ring_4', 0.75, 1.0, 'melee', 3, 'ring', 0, 18, {
        oneShotAtT: 0.75,
        priority: 8,
      }),

      // 08:45 (t = 0.875) — Finałowa Próba: Bliźniacze Elity + Pierścień Zamykający
      this.track('boss_4_abyssal_knight', 0.875, 1.0, 'melee', 3, 'annulus', 0, 1, {
        hp: 14.5,
        speed: 1.24,
        dmg: 1.65,
        isElite: true,
        oneShotAtT: 0.875,
        priority: 10,
      }),
      this.track('boss_4_abyssal_marksman', 0.875, 1.0, 'laser', 3, 'annulus', 0, 1, {
        hp: 13.5,
        speed: 1.15,
        dmg: 1.6,
        isElite: true,
        oneShotAtT: 0.875,
        priority: 10,
      }),
      this.track('event_ring_final', 0.875, 1.0, 'melee', 3, 'ring', 0, 22, {
        oneShotAtT: 0.875,
        priority: 9,
      }),
    ];
  }

  /**
   * Krzywa piłokształtna (Sawtooth Pacing Curve):
   * 8 cykli po 75s -> narastanie presji -> szczyt hordy -> krótkie okno oddechu po mini-bossie.
   */
  public evaluateSawtoothPacing(t: number): number {
    const cyclePhase = (t * 8.0) % 1.0;
    if (cyclePhase < 0.68) {
      // Stopniowe zagęszczanie fali: 1.12 -> 0.68
      return THREE.MathUtils.lerp(1.12, 0.68, cyclePhase / 0.68);
    }
    if (cyclePhase < 0.86) {
      // Szczyt hordy (Swarm Surge) tuż przed znacznikami czasowymi
      return 0.4;
    }
    // Okno oddechu po szczycie / mini-bossie
    return 1.22;
  }

  /**
   * Krzywa efektywnego HP: uwzględnia wariant (Tier), lokalny mnożnik ścieżki
   * oraz sześcienny wzrost wytrzymałości w końcowej fazie sesji.
   */
  public evaluateHpMultiplier(
    t: number,
    overtime: number,
    tier: EnemyTier,
    localHpMult: number
  ): number {
    const tierMult = TIER_STATS[tier].hp;
    const timeCurve = 1.0 + 1.4 * t + 2.6 * Math.pow(t, 3);
    const overtimeCurve = overtime > 0 ? 1.0 + overtime * 2.8 + Math.pow(overtime, 2) * 3.5 : 1.0;
    return tierMult * localHpMult * timeCurve * overtimeCurve;
  }

  public getWaveNumber(elapsed: number): number {
    // 24 fale w 10 minut (co 25s), zsynchronizowane z HUD-em
    return 1 + Math.floor(elapsed / 25);
  }

  public tick(
    dt: number,
    elapsed: number,
    activeEnemyCount: number,
    playerPos: THREE.Vector2,
    playerVel: THREE.Vector3
  ): SpawnRequest[] {
    const rawT = elapsed / VICTORY_TIME;
    const t = THREE.MathUtils.clamp(rawT, 0, 1);
    const overtime = Math.max(0, rawT - 1.0);

    const pacingMod = this.evaluateSawtoothPacing(rawT);
    const globalDensityScale = 1.0 + 2.35 * Math.pow(t, 1.45) + overtime * 1.4;
    const out: SpawnRequest[] = [];

    for (let i = 0; i < this.tracks.length; i++) {
      const tr = this.tracks[i];

      // W trybie overtime (po 10:00) ścieżki końcowe pozostają aktywne
      const effectiveEndT = tr.endT >= 0.99 ? Infinity : tr.endT;
      if (rawT < tr.startT || rawT > effectiveEndT) continue;

      // Jednorazowe zdarzenia deterministyczne (pierścienie, mini-bossowie)
      if (tr.oneShotAtT !== undefined) {
        if (!tr.triggered && rawT >= tr.oneShotAtT) {
          tr.triggered = true;
          this.emitBatch(tr, t, overtime, playerPos, playerVel, activeEnemyCount + out.length, out);
        }
        continue;
      }

      // Miękki limit jednostek wstrzymuje ścieżki niskiego priorytetu
      const totalProjected = activeEnemyCount + out.length;
      if (totalProjected >= this.hardEnemyCap) continue;
      if (totalProjected >= this.softEnemyCap && tr.priority < 7) continue;

      tr.timer -= dt;
      if (tr.timer <= 0) {
        this.emitBatch(tr, t, overtime, playerPos, playerVel, totalProjected, out);
        const effectiveInterval = (tr.baseInterval * pacingMod) / globalDensityScale;
        tr.timer = Math.max(0.18, effectiveInterval);
      }
    }

    // Dodatkowe cykliczne eskalacje co 60s w trybie Overtime (po wygranej w 10:00)
    if (overtime > 0) {
      const nextCycle = Math.floor((elapsed - VICTORY_TIME) / 60) + 1;
      if (nextCycle > this.overtimeCycleIndex) {
        this.overtimeCycleIndex = nextCycle;
        const otEliteTrack = this.track(
          `ot_elite_${nextCycle}`,
          0,
          99,
          nextCycle % 2 === 0 ? 'artillery' : 'melee',
          3,
          'annulus',
          0,
          1,
          { hp: 15.0 + nextCycle * 2.5, speed: 1.25, dmg: 1.65, isElite: true, priority: 10 }
        );
        const otRingTrack = this.track(
          `ot_ring_${nextCycle}`,
          0,
          99,
          'melee',
          3,
          'ring',
          0,
          Math.min(26, 18 + nextCycle * 2),
          { priority: 9 }
        );
        this.emitBatch(otEliteTrack, 1, overtime, playerPos, playerVel, activeEnemyCount + out.length, out);
        this.emitBatch(otRingTrack, 1, overtime, playerPos, playerVel, activeEnemyCount + out.length, out);
      }
    }

    return out;
  }

  private emitBatch(
    tr: SpawnTrack,
    t: number,
    overtime: number,
    playerPos: THREE.Vector2,
    playerVel: THREE.Vector3,
    currentCount: number,
    out: SpawnRequest[]
  ): void {
    const remainingHardCap = Math.max(0, this.hardEnemyCap - currentCount);
    const count = Math.min(tr.batchSize, remainingHardCap);
    if (count <= 0) return;

    const positions = this.generatePatternPositions(tr.pattern, count, playerPos, playerVel);
    const tierData = TIER_STATS[tr.tier];
    const hpMult = this.evaluateHpMultiplier(t, overtime, tr.tier, tr.localHpMult);
    const speedMult = tierData.speed * tr.localSpeedMult * (1 + t * 0.14 + overtime * 0.08);
    const dmgMult = tierData.damage * tr.localDamageMult * (1 + t * 0.25 + overtime * 0.2);
    const scaleMult = tr.isElite ? tierData.scale * 1.32 : tierData.scale;
    const xpMult = tr.isElite ? tierData.xp * 2.6 : tierData.xp;

    for (let i = 0; i < positions.length; i++) {
      out.push({
        archetype: tr.archetype,
        tier: tr.tier,
        isElite: tr.isElite ?? false,
        position: positions[i],
        hpMultiplier: hpMult,
        speedMultiplier: speedMult,
        damageMultiplier: dmgMult,
        scaleMultiplier: scaleMult,
        xpMultiplier: xpMult,
      });
    }
  }

  private generatePatternPositions(
    pattern: SpawnPattern,
    count: number,
    playerPos: THREE.Vector2,
    playerVel: THREE.Vector3
  ): THREE.Vector3[] {
    const result: THREE.Vector3[] = [];
    const rMin = WaveDirector.SPAWN_MIN_RADIUS;
    const rMax = WaveDirector.SPAWN_MAX_RADIUS;

    if (pattern === 'annulus') {
      for (let i = 0; i < count; i++) {
        const theta = Math.random() * Math.PI * 2;
        const r = rMin + Math.random() * (rMax - rMin);
        result.push(this.resolveSafeArenaPoint(playerPos, theta, r));
      }
      return result;
    }

    if (pattern === 'cluster') {
      const baseTheta = Math.random() * Math.PI * 2;
      const baseR = rMin + Math.random() * (rMax - rMin) * 0.6;
      for (let i = 0; i < count; i++) {
        const theta = baseTheta + (Math.random() - 0.5) * 0.42;
        const r = baseR + Math.random() * (WaveDirector.VIEW_RADIUS * 0.16);
        result.push(this.resolveSafeArenaPoint(playerPos, theta, r));
      }
      return result;
    }

    if (pattern === 'ring') {
      const startTheta = Math.random() * Math.PI * 2;
      const ringRadius = WaveDirector.SPAWN_MIN_RADIUS + 1.5;
      for (let i = 0; i < count; i++) {
        const theta = startTheta + (i / count) * Math.PI * 2;
        result.push(this.resolveSafeArenaPoint(playerPos, theta, ringRadius));
      }
      return result;
    }

    // 'directional': linia odcinająca drogę przed wektorem ruchu gracza
    const speedSq = playerVel.x * playerVel.x + playerVel.z * playerVel.z;
    const forwardTheta =
      speedSq > 0.25 ? Math.atan2(playerVel.z, playerVel.x) : Math.random() * Math.PI * 2;
    const arcSpan = Math.min(Math.PI * 0.85, 0.24 * count);

    for (let i = 0; i < count; i++) {
      const norm = count === 1 ? 0 : i / (count - 1) - 0.5;
      const theta = forwardTheta + norm * arcSpan;
      const r = rMin + Math.abs(norm) * 2.5;
      result.push(this.resolveSafeArenaPoint(playerPos, theta, r));
    }
    return result;
  }

  /**
   * Wyznacza bezpieczny punkt na arenie:
   * 1) Jeśli gracz stoi przy ścianie i klasyczny pierścień wyszedłby poza ARENA_HALF,
   *    kieruje spawn w głąb areny z zachowaniem minimalnego dystansu od gracza (nie respi na głowie).
   * 2) Wypycha punkt poza statyczne filary i balustrady z ArenaEnvironmentBuilder.
   */
  public resolveSafeArenaPoint(
    playerPos: THREE.Vector2,
    theta: number,
    radius: number
  ): THREE.Vector3 {
    const wallMargin = ARENA_HALF - 2.2;
    const minSafeDistFromPlayer = 16.5;

    let x = playerPos.x + Math.cos(theta) * radius;
    let z = playerPos.y + Math.sin(theta) * radius;

    if (Math.abs(x) > wallMargin || Math.abs(z) > wallMargin) {
      x = THREE.MathUtils.clamp(x, -wallMargin, wallMargin);
      z = THREE.MathUtils.clamp(z, -wallMargin, wallMargin);

      // Jeśli przycięcie do ściany przybliżyło wroga zbyt blisko gracza, odbij kąt w stronę środka areny
      const distAfterClamp = Math.hypot(x - playerPos.x, z - playerPos.y);
      if (distAfterClamp < minSafeDistFromPlayer) {
        const toCenterTheta = Math.atan2(-playerPos.y, -playerPos.x);
        const jitter = (Math.random() - 0.5) * 1.1;
        const inwardTheta = toCenterTheta + jitter;
        x = THREE.MathUtils.clamp(
          playerPos.x + Math.cos(inwardTheta) * radius,
          -wallMargin,
          wallMargin
        );
        z = THREE.MathUtils.clamp(
          playerPos.y + Math.sin(inwardTheta) * radius,
          -wallMargin,
          wallMargin
        );
      }
    }

    // Wypychanie poza filary i balustrady
    const clearance = 1.15;
    for (let i = 0; i < ARENA_OBSTACLES_2D.length; i++) {
      const obs = ARENA_OBSTACLES_2D[i];
      const dx = x - obs.x;
      const dz = z - obs.z;
      const limX = obs.hx + clearance;
      const limZ = obs.hz + clearance;

      if (Math.abs(dx) < limX && Math.abs(dz) < limZ) {
        const penX = limX - Math.abs(dx);
        const penZ = limZ - Math.abs(dz);
        if (penX < penZ) {
          x = obs.x + (dx >= 0 ? limX : -limX);
        } else {
          z = obs.z + (dz >= 0 ? limZ : -limZ);
        }
      }
    }

    x = THREE.MathUtils.clamp(x, -wallMargin, wallMargin);
    z = THREE.MathUtils.clamp(z, -wallMargin, wallMargin);
    return new THREE.Vector3(x, 0, z);
  }
}
