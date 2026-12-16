import * as THREE from 'three';

const BASE = import.meta.env.BASE_URL;

// Ścieżki względem public/ (z obsługą BASE_URL). Brakujący plik = dany wariant jest pomijany.
const v = (name: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${BASE}audio/${name}_${i + 1}.ogg`);

export const AUDIO_MANIFEST = {
  laser_player: v('laser', 3),
  laser_enemy: v('laser_enemy', 3),
  laser_impact: v('impact', 3),
  laser_hit: v('hit', 3),
  ricochet: v('ricochet', 3),
  rocket_launch: v('rocket_launch', 2),
  rocket_whistle: v('whistle', 2),
  sub_impact: v('sub_impact', 3),
  explosion_debris: v('explosion_debris', 3),
  enemy_charge: v('charge', 2),
  footstep: v('step', 4),
  enemy_death: v('enemy_death', 3),
  melee_windup: v('melee_windup', 2),
  melee_swing: v('melee_swing', 3),
  artillery_fire: v('artillery', 1),
  player_hurt: v('hurt', 3),
  player_death: v('death', 1),
  dash: v('dash', 2),
  reload_start: v('reload_start', 1),
  reload_end: v('reload_end', 1),
  rocket_arm: v('rocket_arm', 1),
  rocket_ready: v('rocket_ready', 1),
  xp_pickup: v('xp', 1),
  level_up: v('level_up', 1),
  unlock: v('unlock', 1),
  wave_start: v('wave', 1),
  victory: v('victory', 1),
  game_over: v('game_over', 1),
  ui_hover: v('ui_hover', 1),
  ui_select: v('ui_select', 1),
};

/** Ścieżki muzyki w kolejności preferencji (pierwsza działająca wygrywa). */
export const MUSIC_SOURCES = [
  `${BASE}audio/soundtrack.ogg`,
  `${BASE}audio/soundtrack.mp3`,
  `${BASE}assets/audio/soundtrack.ogg`,
  `${BASE}assets/audio/soundtrack.mp3`,
];

export type SfxKey = keyof typeof AUDIO_MANIFEST;

/** Bazowa głośność i minimalny odstęp (s) między kolejnymi odtworzeniami. */
const MIX: Record<SfxKey, [gain: number, cooldown: number]> = {
  laser_player: [0.5, 0.03], laser_enemy: [0.45, 0.04], laser_impact: [0.35, 0.04],
  laser_hit: [0.45, 0.04], ricochet: [0.35, 0.05], rocket_launch: [0.8, 0.05],
  rocket_whistle: [0.45, 0], sub_impact: [1.0, 0.05], explosion_debris: [0.8, 0.05],
  enemy_charge: [0.4, 0.08], footstep: [0.16, 0.06],
  enemy_death: [0.5, 0.05], melee_windup: [0.3, 0.08], melee_swing: [0.45, 0.06],
  artillery_fire: [0.55, 0.08], player_hurt: [0.7, 0.15], player_death: [0.9, 0],
  dash: [0.55, 0], reload_start: [0.45, 0], reload_end: [0.5, 0], rocket_arm: [0.5, 0.1],
  rocket_ready: [0.45, 0], xp_pickup: [0.22, 0.05], level_up: [0.6, 0], unlock: [0.6, 0],
  wave_start: [0.55, 0], victory: [0.8, 0], game_over: [0.8, 0], ui_hover: [0.2, 0.03],
  ui_select: [0.35, 0.05],
};

/** Sygnały o stałej wysokości (bez losowego odstrojenia). */
const FIXED_PITCH = new Set<SfxKey>([
  'rocket_ready', 'xp_pickup', 'level_up', 'unlock', 'wave_start', 'victory', 'game_over',
  'ui_hover', 'ui_select',
]);

const MAX_VOICES = 40;
const OPEN_HZ = 20000;

export interface PlayOptions {
  position?: THREE.Vector3;
  rate?: number;
  gain?: number;
  /** Opóźnienie startu w sekundach. */
  delay?: number;
}

export interface LoopHandle {
  move(position: THREE.Vector3): void;
  stop(): void;
}

export class SoundEngine {
  private ctx = new AudioContext();
  private master = this.ctx.createGain();
  private sfxBus = this.ctx.createGain();
  private loopBus = this.ctx.createGain();
  private musicFilter = this.ctx.createBiquadFilter();
  private duckGain = this.ctx.createGain();
  private music = new Audio();
  private buffers = new Map<SfxKey, AudioBuffer[]>();
  private lastPlayed = new Map<SfxKey, number>();
  private lastVariant = new Map<SfxKey, number>();
  private voices = 0;
  private camera: THREE.Camera | null = null;
  private listener = new THREE.Vector3();
  private projected = new THREE.Vector3();
  private volume = 0.8;
  private muted = false;
  private musicIndex = 0;

  constructor() {
    const ctx = this.ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 4;
    limiter.ratio.value = 16;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.22;

    // SFX ─┐
    //       ├─> limiter ─> master ─> wyjście
    // muzyka ─> lowpass ─> ducking ─┘
    this.sfxBus.connect(limiter);
    this.loopBus.connect(this.sfxBus);
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = this.openHz();
    this.duckGain.connect(limiter);
    this.musicFilter.connect(this.duckGain);
    limiter.connect(this.master);
    this.master.connect(ctx.destination);

    const musicLevel = ctx.createGain();
    musicLevel.gain.value = 0.45;
    ctx.createMediaElementSource(this.music).connect(musicLevel).connect(this.musicFilter);
    this.music.loop = true;
    this.music.preload = 'auto';
    this.music.addEventListener('error', () => this.loadMusic(this.musicIndex + 1));
    this.loadMusic(0);

    this.restoreSettings();
    this.installUnlock();
    this.mountControls();
    this.installUiSounds();
    void this.preload();
  }

  private openHz() {
    return Math.min(OPEN_HZ, this.ctx.sampleRate / 2);
  }

  private loadMusic(index: number) {
    if (index >= MUSIC_SOURCES.length) return;
    this.musicIndex = index;
    this.music.src = MUSIC_SOURCES[index];
    if (this.ctx.state === 'running') void this.music.play().catch(() => {});
  }

  private async fetchAndDecode(url: string): Promise<AudioBuffer> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await this.ctx.decodeAudioData(await res.arrayBuffer());
  }

  private async preload() {
    const jobs = (Object.keys(AUDIO_MANIFEST) as SfxKey[]).map(async (key) => {
      const loaded = await Promise.all(
        AUDIO_MANIFEST[key].map(async (url) => {
          try {
            return await this.fetchAndDecode(url);
          } catch {
            // Fallback do public/assets/audio/
            const altUrl = url.replace(`${BASE}audio/`, `${BASE}assets/audio/`);
            try {
              return await this.fetchAndDecode(altUrl);
            } catch (err) {
              console.warn(`[SoundEngine] pominięto ${url}`, err);
              return null;
            }
          }
        })
      );
      this.buffers.set(key, loaded.filter((b): b is AudioBuffer => b !== null));
    });
    await Promise.all(jobs);
  }

  private installUnlock() {
    const events = ['pointerdown', 'keydown', 'touchend'];
    const unlock = async () => {
      try {
        await this.ctx.resume();
        void this.music.play().catch(() => {});
      } catch {
        return; // spróbujemy przy następnym geście
      }
      if (this.ctx.state === 'running') {
        events.forEach((e) => window.removeEventListener(e, unlock, true));
      }
    };
    events.forEach((e) => window.addEventListener(e, unlock, true));
  }

  /** Dźwięki kart ulepszeń i przycisków w menu. */
  private installUiSounds() {
    const selector = '.card, .btn-primary';
    const target = (e: Event) => (e.target as Element).closest?.(selector);
    document.addEventListener('mouseover', (e) => {
      const el = target(e);
      if (el && !el.contains(e.relatedTarget as Node | null)) this.play('ui_hover');
    });
    document.addEventListener('click', (e) => {
      if (target(e)) this.play('ui_select');
    }, true);
  }

  setCamera(camera: THREE.Camera) {
    this.camera = camera;
  }

  setListener(x: number, z: number) {
    this.listener.set(x, 0, z);
  }

  /** Panorama z pozycji X na ekranie oraz tłumienie z odległością od gracza. */
  private spatial(position?: THREE.Vector3): { pan: number; atten: number } {
    if (!position || !this.camera) return { pan: 0, atten: 1 };
    const x = this.projected.copy(position).project(this.camera).x;
    const pan = THREE.MathUtils.clamp(x, -1, 1) * 0.85;
    const dist = Math.hypot(position.x - this.listener.x, position.z - this.listener.z);
    return { pan, atten: 1 / (1 + Math.max(0, dist - 6) * 0.07) };
  }

  private createVoice(key: SfxKey, opts: PlayOptions, bus: AudioNode) {
    const pool = this.buffers.get(key);
    if (this.ctx.state !== 'running' || !pool?.length || this.voices >= MAX_VOICES) return null;

    // Losowy wariant, nigdy dwa razy z rzędu ten sam
    let i = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && i === this.lastVariant.get(key)) i = (i + 1) % pool.length;
    this.lastVariant.set(key, i);

    const src = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    const panner = this.ctx.createStereoPanner();
    const { pan, atten } = this.spatial(opts.position);
    const level = MIX[key][0] * (opts.gain ?? 1) * (0.9 + Math.random() * 0.2);
    src.buffer = pool[i];
    src.playbackRate.value = (opts.rate ?? 1) * (FIXED_PITCH.has(key) ? 1 : 0.92 + Math.random() * 0.16);
    gain.gain.value = level * atten;
    panner.pan.value = pan;
    src.connect(gain).connect(panner).connect(bus);
    this.voices++;
    src.onended = () => {
      this.voices--;
      src.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
    return { src, gain, panner, level };
  }

  play(key: SfxKey, opts: PlayOptions = {}) {
    const now = this.ctx.currentTime;
    if (now - (this.lastPlayed.get(key) ?? -1) < MIX[key][1]) return;
    const voice = this.createVoice(key, opts, this.sfxBus);
    if (!voice) return;
    this.lastPlayed.set(key, now);
    voice.src.start(now + (opts.delay ?? 0));
  }

  startLoop(key: SfxKey, position: THREE.Vector3): LoopHandle | null {
    const voice = this.createVoice(key, { position }, this.loopBus);
    if (!voice) return null;
    const { src, gain, panner, level } = voice;
    src.loop = true;
    src.start();
    return {
      move: (p) => {
        const { pan, atten } = this.spatial(p);
        panner.pan.setTargetAtTime(pan, this.ctx.currentTime, 0.03);
        gain.gain.setTargetAtTime(level * atten, this.ctx.currentTime, 0.03);
      },
      stop: () => {
        gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
        src.stop(this.ctx.currentTime + 0.1);
      },
    };
  }

  /** Wycisza pętle (świsty), gdy gra stoi: ulepszenia, koniec gry. */
  setLoopsPaused(paused: boolean) {
    this.loopBus.gain.setTargetAtTime(paused ? 0 : 1, this.ctx.currentTime, 0.03);
  }

  explosion(position: THREE.Vector3) {
    this.play('sub_impact', { position });
    this.play('explosion_debris', { position });
    this.duck();
  }

  /** Kinowy sidechain: lowpass do 350 Hz i przyciszenie na ok. 0,5 s. */
  duck() {
    const now = this.ctx.currentTime;
    const ramp = (p: AudioParam, low: number, normal: number) => {
      const current = p.value;
      p.cancelScheduledValues(now);
      p.setValueAtTime(current, now);
      p.exponentialRampToValueAtTime(low, now + 0.05);
      p.setValueAtTime(low, now + 0.5);
      p.exponentialRampToValueAtTime(normal, now + 1.4);
    };
    ramp(this.musicFilter.frequency, 350, this.openHz());
    ramp(this.duckGain.gain, 0.4, 1);
  }

  private restoreSettings() {
    try {
      const s = JSON.parse(localStorage.getItem('audio-settings') ?? '{}');
      if (Number.isFinite(s.volume)) this.volume = THREE.MathUtils.clamp(s.volume, 0, 1);
      this.muted = s.muted === true;
    } catch {
      /* brak dostępu do pamięci: wartości domyślne */
    }
    this.master.gain.value = this.muted ? 0 : this.volume;
  }

  private applyVolume() {
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    try {
      localStorage.setItem('audio-settings', JSON.stringify({ volume: this.volume, muted: this.muted }));
    } catch {
      /* ignorujemy */
    }
  }

  private mountControls() {
    const box = document.createElement('div');
    box.style.cssText =
      'position:fixed;right:8px;bottom:8px;z-index:30;display:flex;gap:6px;align-items:center;' +
      'padding:4px 8px;border-radius:8px;background:rgba(10,14,22,.6);opacity:.65';
    const button = document.createElement('button');
    button.type = 'button';
    button.style.cssText = 'all:unset;cursor:pointer;font-size:16px';
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '1';
    slider.step = '0.05';
    slider.value = String(this.volume);
    slider.setAttribute('aria-label', 'Głośność');
    slider.style.width = '80px';

    const render = () => {
      button.textContent = this.muted ? '🔇' : '🔊';
      button.title = this.muted ? 'Włącz dźwięk' : 'Wycisz';
    };
    button.onclick = () => {
      this.muted = !this.muted;
      render();
      this.applyVolume();
    };
    slider.oninput = () => {
      this.volume = Number(slider.value);
      this.muted = false;
      render();
      this.applyVolume();
    };
    // Kliknięcia w panel nie strzelają, a fokus nie przechwytuje strzałek ani spacji
    box.addEventListener('mousedown', (e) => e.stopPropagation());
    button.addEventListener('mousedown', (e) => e.preventDefault());
    slider.addEventListener('change', () => slider.blur());
    slider.addEventListener('pointerup', () => slider.blur());

    render();
    box.append(button, slider);
    document.body.appendChild(box);
  }
}
