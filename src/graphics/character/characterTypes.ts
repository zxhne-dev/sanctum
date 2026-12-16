import * as THREE from 'three';

export type CharacterArchetype = 'player' | 'melee' | 'laser' | 'artillery';

export interface CharacterAnimationInput {
  dt: number;
  elapsed: number;
  velocity: THREE.Vector3;
  maxSpeed: number;
  bodyYaw: number;
  aimYaw: number;
  yawRate: number;
  isDashing?: boolean;
  hitStagger?: number;
  hitFlash?: number;
  // Stan przeładowania i wyrzutni gracza
  isReloading?: boolean;
  reloadProgress?: number; // 0.0 -> 1.0
  hasRocketLauncher?: boolean;
  isRocketArmed?: boolean;
  // Stan walki wrogów
  attackState?: 'idle' | 'windup' | 'strike' | 'aiming' | 'charging';
  attackProgress?: number; // 0.0 -> 1.0
}

export interface CoatShaderUniforms {
  uTime: { value: number };
  uSpeed: { value: number };
  uLocalVel: { value: THREE.Vector3 };
  uTurnRate: { value: number };
  uClothAmp: { value: number };
}

export interface DissolveShaderUniforms {
  uDissolve: { value: number };
  uEmberColor: { value: THREE.Color };
  uRimTint: { value: THREE.Color };
  uMicroDetail: { value: number };
}

export interface ArchetypePalette {
  coatTint: number;
  coatSheen: number;
  primaryClothTint: number;
  primaryClothSheen: number;
  secondaryClothTint: number;
  secondaryClothSheen: number;
  armorTint: number;
  armorMetalness: number;
  armorRoughness: number;
  armorClearcoat: number;
  trimMetalTint: number;
  rimBounceTint: number;
}

export const ARCHETYPE_PALETTES: Record<CharacterArchetype, ArchetypePalette> = {
  player: {
    coatTint: 0x1a1d2e,
    coatSheen: 0x3b4266,
    primaryClothTint: 0x202438,
    primaryClothSheen: 0x454d75,
    secondaryClothTint: 0x282d44,
    secondaryClothSheen: 0x525b88,
    armorTint: 0x181b28,
    armorMetalness: 0.55,
    armorRoughness: 0.32,
    armorClearcoat: 0.25,
    trimMetalTint: 0xc99a3e,
    rimBounceTint: 0x36415c,
  },
  melee: {
    // Hiperrealistyczny: wenecka oksydowana czerwień wełny + kość słoniowa + hartowana stal
    coatTint: 0x731620,
    coatSheen: 0xc44552,
    primaryClothTint: 0x821b26,
    primaryClothSheen: 0xd1525f,
    secondaryClothTint: 0xc8b89e,
    secondaryClothSheen: 0xede2cf,
    armorTint: 0x9aa3ae,
    armorMetalness: 0.9,
    armorRoughness: 0.25,
    armorClearcoat: 0.38,
    trimMetalTint: 0xb88938,
    rimBounceTint: 0x593a3e,
  },
  laser: {
    // Hiperrealistyczny: pruski łupkowy błękit wełny + srebrzysty jedwab + szczotkowany nikiel
    coatTint: 0x1c4c61,
    coatSheen: 0x569bb8,
    primaryClothTint: 0x235c75,
    primaryClothSheen: 0x67aec9,
    secondaryClothTint: 0xb6c2ce,
    secondaryClothSheen: 0xe3ebf2,
    armorTint: 0xabb5c0,
    armorMetalness: 0.92,
    armorRoughness: 0.22,
    armorClearcoat: 0.42,
    trimMetalTint: 0xbd9142,
    rimBounceTint: 0x3a5466,
  },
  artillery: {
    // Hiperrealistyczny: woskowane płótno w odcieniu surowej ochry + niebielone konopie + kuty brąz
    coatTint: 0x7a511e,
    coatSheen: 0xc78f46,
    primaryClothTint: 0x8c5e24,
    primaryClothSheen: 0xd69d52,
    secondaryClothTint: 0xb5a384,
    secondaryClothSheen: 0xdfd2ba,
    armorTint: 0x945832,
    armorMetalness: 0.89,
    armorRoughness: 0.29,
    armorClearcoat: 0.36,
    trimMetalTint: 0xc49841,
    rimBounceTint: 0x5c4936,
  },
};