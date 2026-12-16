import { pickRandomUpgrades, type PlayerStats } from '../upgrades';
import { ROCKET_UNLOCK_LEVEL, VICTORY_TIME } from '../game/types';

export type UpgradeOption = ReturnType<typeof pickRandomUpgrades>[number];

export interface HUDRenderState {
  stats: PlayerStats;
  xp: number;
  xpToNext: number;
  level: number;
  wave: number;
  elapsed: number;
  kills: number;
  dashTimer: number;
  hasRocketLauncher: boolean;
  isRocketArmed: boolean;
  rocketCooldownTimer: number;
  ammo: number;
  isReloading: boolean;
  reloadProgress: number;
}

/**
 * Zarządza elementami interfejsu użytkownika (HUD, paski stanu, powiadomienia, ekrany modalne).
 */
export class GameHUD {
  private readonly damageFlashEl = document.getElementById('damage-flash')!;
  private readonly loadingScreen = document.getElementById('loading-screen')!;
  private readonly loadingBar = document.getElementById('loading-bar')!;
  private readonly loadingText = document.getElementById('loading-text')!;
  private readonly hudEl = document.getElementById('hud')!;
  private readonly hpBar = document.getElementById('hp-bar')!;
  private readonly bossHudEl = document.getElementById('boss-hud')!;
  private readonly bossBarEl = document.getElementById('boss-bar')!;
  private readonly bossNameEl = document.getElementById('boss-name')!;
  private readonly bossPhaseEl = document.getElementById('boss-phase')!;
  private readonly hpText = document.getElementById('hp-text')!;
  private readonly xpBar = document.getElementById('xp-bar')!;
  private readonly lvlText = document.getElementById('lvl-text')!;
  private readonly waveText = document.getElementById('wave-text')!;
  private readonly statsText = document.getElementById('stats-text')!;
  private readonly unlockToastEl = document.getElementById('unlock-toast')!;
  private readonly dashText = document.getElementById('dash-text')!;
  private readonly rocketText = document.getElementById('rocket-text')!;
  private readonly ammoText = document.getElementById('ammo-text')!;
  private readonly ammoBar = document.getElementById('ammo-bar')!;
  private readonly reloadText = document.getElementById('reload-text')!;
  private readonly upgradeScreen = document.getElementById('upgrade-screen')!;
  private readonly upgradeCards = document.getElementById('upgrade-cards')!;
  private readonly gameoverScreen = document.getElementById('gameover-screen')!;
  private readonly gameoverStats = document.getElementById('gameover-stats')!;
  private readonly restartBtn = document.getElementById('restart-btn')!;
  private readonly victoryScreen = document.getElementById('victory-screen')!;
  private readonly victoryStats = document.getElementById('victory-stats')!;
  private readonly continueBtn = document.getElementById('continue-btn')!;
  private readonly victoryRestartBtn = document.getElementById('victory-restart-btn')!;

  private damageFlashAlpha = 0;
  private unlockToastTimer = 0;
  private bossIntroTimer = 0;
  private bossIntroEl: HTMLDivElement | null = null;

  /** Krótka, nieblokująca prezentacja wejścia bossa. */
  public showBossIntro(): void {
    if (!this.bossIntroEl) {
      const overlay = document.createElement('div');
      overlay.setAttribute('aria-live', 'assertive');
      overlay.style.cssText = [
        'position:fixed','inset:0','z-index:24','display:flex',
        'flex-direction:column','align-items:center','justify-content:center',
        'pointer-events:none','opacity:0','transform:scale(1.035)',
        'transition:opacity 420ms ease, transform 900ms cubic-bezier(.16,1,.3,1)',
        'background:radial-gradient(ellipse at center, rgba(20,3,14,.48), rgba(4,5,10,.08) 58%, transparent 76%)',
        'text-align:center'
      ].join(';');
      const title = document.createElement('div');
      title.textContent = 'VORATH';
      title.style.cssText = 'font:900 clamp(42px,8vw,92px)/.95 system-ui,sans-serif;letter-spacing:.18em;color:#ffe8f4;text-shadow:0 0 18px rgba(255,35,145,.9),0 0 54px rgba(255,0,110,.55)';
      const subtitle = document.createElement('div');
      subtitle.textContent = 'KRÓL ROZDARCIA';
      subtitle.style.cssText = 'margin-top:16px;font:700 clamp(12px,2vw,18px)/1.2 system-ui,sans-serif;letter-spacing:.42em;color:#ff6eae;text-shadow:0 0 18px rgba(255,0,110,.7)';
      const rule = document.createElement('div');
      rule.style.cssText = 'width:min(360px,62vw);height:1px;margin-top:22px;background:linear-gradient(90deg,transparent,#ff4b9b,transparent);box-shadow:0 0 14px #ff167f';
      overlay.append(title, subtitle, rule);
      document.body.appendChild(overlay);
      this.bossIntroEl = overlay;
    }
    this.bossIntroTimer = 4.2;
    this.bossIntroEl.style.opacity = '1';
    this.bossIntroEl.style.transform = 'scale(1)';
  }

  public clearBossIntro(): void {
    this.bossIntroTimer = 0;
    this.bossIntroEl?.remove();
    this.bossIntroEl = null;
  }

  public dispose(): void {
    this.clearBossIntro();
  }

  public updateBossIntro(dt: number): void {
    if (!this.bossIntroEl || this.bossIntroTimer <= 0) return;
    this.bossIntroTimer = Math.max(0, this.bossIntroTimer - dt);
    if (this.bossIntroTimer <= 0.8) {
      const fade = Math.max(0, this.bossIntroTimer / 0.8);
      this.bossIntroEl.style.opacity = String(fade);
      this.bossIntroEl.style.transform = `scale(${1 + (1 - fade) * 0.025})`;
    }
    if (this.bossIntroTimer <= 0) {
      this.bossIntroEl.remove();
      this.bossIntroEl = null;
    }
  }

  public setLoading(pct: number, label: string): void {
    this.loadingBar.style.width = `${Math.max(10, pct)}%`;
    this.loadingText.textContent = label;
  }

  public showLoadingError(message: string): void {
    this.loadingText.textContent = message;
  }

  public startGameplayHUD(): void {
    this.loadingScreen.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
  }

  public updateBossHUD(state: { active: boolean; name: string; hp: number; maxHp: number; phase: number }): void {
    this.bossHudEl.classList.toggle('hidden', !state.active);
    if (!state.active) return;
    this.setText(this.bossNameEl, state.name);
    this.setText(this.bossPhaseEl, state.phase === 2 ? 'FAZA II — ROZWŚCIECZONY' : 'FAZA I');
    this.setWidth(this.bossBarEl, `${Math.max(0, Math.min(100, (state.hp / state.maxHp) * 100))}%`);
  }

  public triggerDamageFlash(alpha = 0.85): void {
    this.damageFlashAlpha = Math.max(this.damageFlashAlpha, alpha);
  }

  public updateDamageFlash(rawDt: number): void {
    if (this.damageFlashAlpha > 0) {
      this.damageFlashAlpha = Math.max(0, this.damageFlashAlpha - rawDt * 2.8);
      this.damageFlashEl.style.opacity = `${this.damageFlashAlpha * 0.4}`;
    }
  }

  public showUnlockNotification(message: string): void {
    this.unlockToastEl.textContent = message;
    this.unlockToastEl.classList.remove('hidden');
    this.unlockToastTimer = 4.5;
  }

  public updateTimers(dt: number): void {
    if (this.unlockToastTimer > 0) {
      this.unlockToastTimer -= dt;
      if (this.unlockToastTimer <= 0) {
        this.unlockToastEl.classList.add('hidden');
      }
    }
  }

  // DOM aktualizujemy tylko przy faktycznej zmianie (mniej przeliczeń układu)
  private readonly domCache = new Map<HTMLElement, string>();

  private setText(el: HTMLElement, value: string): void {
    if (this.domCache.get(el) === value) return;
    this.domCache.set(el, value);
    el.textContent = value;
  }

  private setWidth(el: HTMLElement, value: string): void {
    if (el.style.width !== value) el.style.width = value;
  }

  public updateHUD(state: HUDRenderState): void {
    const {
      stats,
      xp,
      xpToNext,
      level,
      wave,
      elapsed,
      kills,
      dashTimer,
      hasRocketLauncher,
      isRocketArmed,
      rocketCooldownTimer,
      ammo,
      isReloading,
      reloadProgress,
    } = state;

    this.setWidth(this.hpBar, `${(stats.hp / stats.maxHp) * 100}%`);
    this.setText(this.hpText, `${Math.ceil(stats.hp)} / ${stats.maxHp}`);
    this.setWidth(this.xpBar, `${(xp / xpToNext) * 100}%`);
    this.setText(this.lvlText, `${level}`);
    this.setText(this.waveText, `FALA ${wave}`);

    const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
    const s = String(Math.floor(elapsed % 60)).padStart(2, '0');
    this.setText(this.statsText, `Pokonani: ${kills} • Czas: ${m}:${s}`);
    this.setText(this.dashText, dashTimer <= 0 ? 'UNIK [SPACJA]: GOTOWY' : `UNIK [SPACJA]: ${dashTimer.toFixed(1)}s`);

    if (!hasRocketLauncher) {
      this.rocketText.className = 'sub skill-locked';
      this.setText(this.rocketText, `RAKIETA [E]: ZABLOKOWANA (POZ. ${ROCKET_UNLOCK_LEVEL})`);
    } else if (isRocketArmed) {
      this.rocketText.className = 'sub skill-armed';
      this.setText(this.rocketText, 'RAKIETA [E]: UZBROJONA — KLIKNIJ [LPM]!');
    } else if (rocketCooldownTimer <= 0) {
      this.rocketText.className = 'sub skill-ready';
      this.setText(this.rocketText, 'RAKIETA [E]: GOTOWA');
    } else {
      this.rocketText.className = 'sub skill-cooldown';
      this.setText(this.rocketText, `RAKIETA [E]: ${rocketCooldownTimer.toFixed(1)}s`);
    }

    this.setText(this.ammoText, `${ammo} / ${stats.maxAmmo}`);
    if (isReloading) {
      const pct = Math.round(reloadProgress * 100);
      const rem = Math.max(0, (1 - reloadProgress) * stats.reloadTime);
      this.ammoBar.classList.add('reloading');
      this.setWidth(this.ammoBar, `${pct}%`);
      this.setText(this.reloadText, `PRZEŁADOWANIE... ${pct}% (${rem.toFixed(1)}s)`);
    } else {
      this.ammoBar.classList.remove('reloading');
      this.setWidth(this.ammoBar, `${(ammo / stats.maxAmmo) * 100}%`);
      this.setText(this.reloadText, ammo <= 4 ? 'NISKI STAN AMUNICJI — [R] PRZEŁADUJ' : '[R] PRZEŁADUJ');
    }
  }

  public showUpgradeScreen(level: number, onSelect: (upgrade: UpgradeOption) => void): void {
    this.clearBossIntro();
    this.upgradeCards.innerHTML = '';
    const choices = pickRandomUpgrades(3, level);

    for (const upg of choices) {
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `
        <div class="card-tag">${upg.tag}</div>
        <div class="card-title">${upg.title}</div>
        <div class="card-desc">${upg.description}</div>
      `;
      card.addEventListener('click', () => {
        this.upgradeScreen.classList.add('hidden');
        onSelect(upg);
      });
      this.upgradeCards.appendChild(card);
    }

    this.upgradeScreen.classList.remove('hidden');
  }

  public showVictory(
    params: { wave: number; level: number; kills: number },
    onContinue: () => void,
    onRestart: () => void
  ): void {
    this.clearBossIntro();
    const mins = Math.round(VICTORY_TIME / 60);
    this.victoryStats.textContent = `Przetrwałeś ${mins} minut! Fala ${params.wave} • Poziom ${params.level} • Pokonani: ${params.kills}`;
    this.victoryScreen.classList.remove('hidden');

    this.continueBtn.onclick = () => {
      this.victoryScreen.classList.add('hidden');
      onContinue();
    };
    this.victoryRestartBtn.onclick = onRestart;
  }

  public showGameOver(
    params: { hasWon: boolean; elapsed: number; wave: number; level: number; kills: number },
    onRestart: () => void
  ): void {
    this.clearBossIntro();
    const mins = Math.floor(params.elapsed / 60);
    const secs = Math.floor(params.elapsed % 60);
    this.gameoverStats.textContent = `${params.hasWon ? 'Zwycięstwo zdobyte! ' : ''}Przetrwałeś ${mins}m ${secs}s • Fala ${params.wave} • Poziom ${params.level} • Pokonani: ${params.kills}`;
    this.gameoverScreen.classList.remove('hidden');
    this.restartBtn.onclick = onRestart;
  }
}
