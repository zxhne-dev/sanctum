export interface PlayerStats {
  maxHp: number;
  hp: number;
  moveSpeed: number;
  damage: number;
  fireRate: number;
  multishot: number;
  pierce: number;
  bulletSpeed: number;
  pickupRadius: number;
  dashCooldown: number;
  maxAmmo: number;
  reloadTime: number;
  rocketDamageMult: number;
  rocketRadius: number;
  rocketCooldown: number;
}

export interface UpgradeOption {
  id: string;
  tag: string;
  title: string;
  description: string;
  minLevel?: number;
  apply: (stats: PlayerStats) => void;
}

export const UPGRADE_POOL: UpgradeOption[] = [
  {
    id: 'multishot',
    tag: 'Uzbrojenie',
    title: 'Rozszczepienie Wiązki (+1)',
    description: 'Karabin laserowy wystrzeliwuje dodatkowy promień w stożku przy każdym strzale.',
    apply: (s) => {
      s.multishot += 1;
    },
  },
  {
    id: 'firerate',
    tag: 'Szybkostrzelność',
    title: 'Przeciążenie Kondensatora (+25%)',
    description: 'Zwiększa szybkostrzelność karabinu laserowego o 25%.',
    apply: (s) => {
      s.fireRate *= 1.25;
    },
  },
  {
    id: 'damage',
    tag: 'Siła Ognia',
    title: 'Fokus Termiczny (+35%)',
    description: 'Zwiększa obrażenia wiązki laserowej o 35% (wzmacnia też przelicznik rakiety).',
    apply: (s) => {
      s.damage = Math.round(s.damage * 1.35);
    },
  },
  {
    id: 'rocket',
    tag: 'Wyrzutnia Rakiet',
    title: 'Głowice Termobaryczne (+25% DMG, -20% CD)',
    description: 'Zwiększa obrażenia rakiety [E+LPM] o 25%, promień wybuchu o 15% i skraca odnowienie.',
    minLevel: 10,
    apply: (s) => {
      s.rocketDamageMult *= 1.25;
      s.rocketRadius *= 1.15;
      s.rocketCooldown = Math.max(6.0, s.rocketCooldown * 0.8);
    },
  },
  {
    id: 'magazine',
    tag: 'Karabin Laserowy',
    title: 'Ogniwo Wysokiej Pojemności (+6 Strzałów)',
    description: 'Zwiększa pojemność magazynka o 6 strzałów i skraca przeładowanie o 15%.',
    apply: (s) => {
      s.maxAmmo += 6;
      s.reloadTime = Math.max(0.55, s.reloadTime * 0.85);
    },
  },
  {
    id: 'pierce',
    tag: 'Penetracja',
    title: 'Przebicie Pancerza (+1)',
    description: 'Wiązki laserowe przebijają dodatkowego przeciwnika przed rozproszeniem.',
    apply: (s) => {
      s.pierce += 1;
    },
  },
  {
    id: 'speed',
    tag: 'Mobilność',
    title: 'Zwinność Taktyczna (+15%)',
    description: 'Zwiększa prędkość ruchu o 15% i skraca odnowienie uniku.',
    apply: (s) => {
      s.moveSpeed *= 1.15;
      s.dashCooldown = Math.max(0.8, s.dashCooldown * 0.85);
    },
  },
  {
    id: 'vitality',
    tag: 'Pancerz',
    title: 'Wzmocnienie Pancerza (+35 HP)',
    description: 'Zwiększa maksymalne zdrowie o 35 i natychmiast leczy 50 HP.',
    apply: (s) => {
      s.maxHp += 35;
      s.hp = Math.min(s.maxHp, s.hp + 50);
    },
  },
  {
    id: 'magnet',
    tag: 'Technologia',
    title: 'Pole Magnetyczne (+60%)',
    description: 'Zwiększa zasięg przyciągania rdzeni XP o 60%.',
    apply: (s) => {
      s.pickupRadius *= 1.6;
    },
  },
];

export function pickRandomUpgrades(count = 3, playerLevel = 1): UpgradeOption[] {
  const eligible = UPGRADE_POOL.filter((u) => (u.minLevel ?? 1) <= playerLevel);
  for (let i = eligible.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [eligible[i], eligible[j]] = [eligible[j], eligible[i]];
  }
  return eligible.slice(0, count);
}