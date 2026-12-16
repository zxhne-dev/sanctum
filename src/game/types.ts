import type * as THREE from 'three';
import type JoltNS from 'jolt-physics';
import type { ExplosiveProjectileHandle } from '../graphics/ExplosiveVFXSystem';
import type { LaserBeamHandle } from '../graphics/LaserVFXSystem';
import type { ProceduralCharacterRig } from '../graphics/ProceduralCharacterRig';
import type { EnemyWeaponRig } from '../weapons';

export type GameState = 'loading' | 'playing' | 'upgrade' | 'victory' | 'gameover';
export type EnemyArchetype = 'melee' | 'laser' | 'artillery';

export const ARENA_HALF = 44;
export const ROCKET_UNLOCK_LEVEL = 10;
export const VICTORY_TIME = 10 * 60; // sekundy rozgrywki potrzebne do wygranej

export interface ArenaCollisionContext {
  floorMesh: THREE.Mesh;
  obstacleMeshes: THREE.Mesh[];
  environmentColliders: THREE.Object3D[];
}

export interface EnemyEntity {
  archetype: EnemyArchetype;
  rig: ProceduralCharacterRig;
  weapon: EnemyWeaponRig;
  mesh: THREE.Object3D;
  bodyId: JoltNS.BodyID;
  aimBeam: THREE.Mesh | null;
  vel: THREE.Vector3;
  yawRate: number;
  strafeSign: number;
  strafeChangeTimer: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  xpValue: number;
  radius: number;
  hitFlash: number;
  hitStagger: number;
  stunTimer: number;
  attackTimer: number;
  attackDuration: number;
  attackCooldown: number;
  attackDealt: boolean;
  telegraphSpawned: boolean;
  lockedAimDir: THREE.Vector3;
  glowColor: THREE.Color;
}

export interface PlayerLaserEntity {
  beam: LaserBeamHandle;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  vel: THREE.Vector3;
  length: number;
  damage: number;
  pierceLeft: number;
  life: number;
  hitIds: Set<EnemyEntity>;
  bossHit: boolean;
}

export interface RocketEntity {
  whistle: { move: (pos: THREE.Vector3) => void; stop: () => void } | null;
  vfx: ExplosiveProjectileHandle;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  accel: number;
  traveled: number;
  maxRange: number;
  radius: number;
  life: number;
}

export interface EnemyLaserEntity {
  beam: LaserBeamHandle;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  vel: THREE.Vector3;
  length: number;
  damage: number;
  life: number;
}

export interface ArtilleryShellEntity {
  whistle: { move: (pos: THREE.Vector3) => void; stop: () => void } | null;
  vfx: ExplosiveProjectileHandle;
  ringMesh: THREE.Mesh;
  fillMesh: THREE.Mesh;
  startPos: THREE.Vector3;
  prevPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  elapsed: number;
  duration: number;
  damage: number;
  blastRadius: number;
}

export interface SlashArcEntity {
  group: THREE.Group;
  primaryMesh: THREE.Mesh;
  primaryMat: THREE.ShaderMaterial;
  outerWaveMesh: THREE.Mesh;
  outerWaveMat: THREE.ShaderMaterial;
  groundArcMesh: THREE.Mesh;
  groundArcMat: THREE.ShaderMaterial;
  lightPos: THREE.Vector3;
  lightColorHex: number;
  swingDir: number;
  life: number;
  maxLife: number;
}

export interface MeleeTelegraphEntity {
  glintMesh: THREE.Mesh;
  glintMat: THREE.ShaderMaterial;
  groundWarnMesh: THREE.Mesh;
  groundWarnMat: THREE.ShaderMaterial;
  life: number;
  maxLife: number;
}

export function shortestAngleDiff(a: number, b: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}