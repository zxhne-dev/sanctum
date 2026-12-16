import './style.css';
import './graphics/shaderOptimizations';
import * as THREE from 'three';
import { loadAllAssets, type LoadedAssets } from './assets';
import { SoundEngine } from './audio/SoundEngine';
import { CombatProjectiles } from './game/CombatProjectiles';
import { EnemyManager } from './game/EnemyManager';
import { PlayerController } from './game/PlayerController';
import {
  ARENA_HALF,
  VICTORY_TIME,
  type ArenaCollisionContext,
  type GameState,
} from './game/types';
import { XpOrbSystem } from './game/XpOrbSystem';
import { ArenaEnvironmentBuilder } from './graphics/ArenaEnvironmentBuilder';
import { ChiaroscuroLighting } from './graphics/ChiaroscuroLighting';
import { DynamicLightPool, type LightSource } from './graphics/DynamicLightPool';
import { EnemyDefeatVFXSystem } from './graphics/EnemyDefeatVFX';
import { ExplosiveVFXSystem } from './graphics/ExplosiveVFXSystem';
import { JuiceController } from './graphics/JuiceController';
import { LaserVFXSystem } from './graphics/LaserVFXSystem';
import { PostProcessingPipeline } from './graphics/PostProcessingPipeline';
import { createJoltWorld, type JoltContext } from './physics';
import { GameHUD } from './ui/GameHUD';
import type { PlayerStats } from './upgrades';

async function bootstrap() {
  const appEl = document.getElementById('app')!;
  const hud = new GameHUD();
  window.addEventListener('pagehide', () => hud.dispose(), { once: true });

  const renderer = new THREE.WebGLRenderer({
    powerPreference: 'high-performance',
    antialias: false,
    stencil: false,
  });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  appEl.appendChild(renderer.domElement);

  hud.setLoading(5, 'Inicjalizacja fizyki...');
  const joltCtx = await createJoltWorld();
  const assets = await loadAllAssets(renderer, (pct, label) => {
    hud.setLoading(pct, label);
  });

  hud.startGameplayHUD();
  startGame(renderer, assets, joltCtx, hud);
}

function startGame(
  renderer: THREE.WebGLRenderer,
  assets: LoadedAssets,
  joltCtx: JoltContext,
  hud: GameHUD
) {
  let state: GameState = 'playing';

  const scene = new THREE.Scene();
  scene.environment = assets.envMap;
  scene.environmentIntensity = 0.85;

  const camera = new THREE.PerspectiveCamera(
    40,
    window.innerWidth / window.innerHeight,
    0.5,
    180
  );
  const camOffset = new THREE.Vector3(0, 17.5, 14.5);
  const camBasePos = new THREE.Vector3(0, 17.5, 14.5);

  const lighting = new ChiaroscuroLighting(scene);
  const postProcessing = new PostProcessingPipeline(
    renderer,
    scene,
    camera,
    window.innerWidth,
    window.innerHeight
  );
  const juice = new JuiceController();
  const dynamicLights = new DynamicLightPool(scene);
  const laserVFX = new LaserVFXSystem(scene);
  const explosiveVFX = new ExplosiveVFXSystem(scene);
  const defeatVFX = new EnemyDefeatVFXSystem(scene, explosiveVFX, lighting);
  const audio = new SoundEngine();
  audio.setCamera(camera);
  laserVFX.audio = audio;

  const arena = ArenaEnvironmentBuilder.build(
    scene,
    joltCtx,
    assets.materials,
    lighting,
    ARENA_HALF
  );
  const collision: ArenaCollisionContext = {
    floorMesh: arena.floorMesh,
    obstacleMeshes: arena.obstacleMeshes,
    environmentColliders: [arena.floorMesh, ...arena.obstacleMeshes],
  };

  const stats: PlayerStats = {
    maxHp: 100,
    hp: 100,
    moveSpeed: 9.0,
    damage: 32,
    fireRate: 6.2,
    multishot: 1,
    pierce: 0,
    bulletSpeed: 50,
    pickupRadius: 5.5,
    dashCooldown: 2.2,
    maxAmmo: 14,
    reloadTime: 1.25,
    rocketDamageMult: 1.0,
    rocketRadius: 5.2,
    rocketCooldown: 15.0,
  };

  let xp = 0;
  let xpToNext = 45;
  let level = 1;
  let elapsed = 0;
  let matchTime = 0; // stoi podczas walki z bossem
  let wave = 1;
  let xpCombo = 0;
  let lastXpAt = 0;
  let hasWon = false;
  let bossIntroShown = false;

  const xpOrbs = new XpOrbSystem(scene);
  let combat!: CombatProjectiles;
  let enemyManager!: EnemyManager;

  const triggerGameOver = () => {
    state = 'gameover';
    playerController.isRocketArmed = false;
    audio.setLoopsPaused(true);
    audio.play('player_death');
    audio.play('game_over', { delay: 0.8 });
    hud.showGameOver(
      { hasWon, elapsed: matchTime, wave, level, kills: enemyManager.kills },
      () => window.location.reload()
    );
  };

  const triggerVictory = () => {
    hasWon = true;
    state = 'victory';
    playerController.clearInput();
    audio.setLoopsPaused(true);
    audio.play('victory');
    hud.showVictory(
      { wave, level, kills: enemyManager.kills },
      () => {
        playerController.clearInput();
        audio.setLoopsPaused(false);
        state = 'playing';
      },
      () => window.location.reload()
    );
  };

  const showUpgradeScreen = () => {
    state = 'upgrade';
    playerController.clearInput();
    audio.setLoopsPaused(true);
    audio.play('level_up');
    hud.showUpgradeScreen(level, (upg) => {
      upg.apply(stats);
      playerController.onUpgradeApplied(stats);
      audio.setLoopsPaused(false);
      state = 'playing';
    });
  };

  const playerController = new PlayerController(
    scene,
    renderer.domElement,
    joltCtx,
    assets.materials,
    stats,
    audio,
    juice,
    lighting,
    hud,
    () => state,
    triggerGameOver,
    () => combat,
    () => enemyManager
  );
  playerController.setDamageHooks(juice, audio, hud, triggerGameOver);

  combat = new CombatProjectiles(
    scene,
    joltCtx,
    collision,
    laserVFX,
    explosiveVFX,
    juice,
    audio
  );

  enemyManager = new EnemyManager(
    scene,
    joltCtx,
    assets.materials,
    collision,
    xpOrbs,
    defeatVFX,
    explosiveVFX,
    juice,
    audio
  );
  window.addEventListener('pagehide', () => enemyManager.disposeBossEncounter(), { once: true });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    const pixelRatio = Math.min(window.devicePixelRatio, 2);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    postProcessing.resize(window.innerWidth, window.innerHeight, pixelRatio);
  });

  const shockwaveCenterUv = new THREE.Vector2(0.5, 0.5);
  const shockwaveParamsVec = new THREE.Vector3(0, 0, 1);
  let lastTime = performance.now();

  const lightSources: LightSource[] = [];
  const desiredCamBase = new THREE.Vector3();

  function animate(now: number) {
    requestAnimationFrame(animate);
    const rawDt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    const dt = state === 'playing' ? juice.update(rawDt) : 0;
    hud.updateDamageFlash(rawDt);
    hud.updateBossIntro(rawDt);

    if (state === 'playing' && dt > 0) {
      elapsed += dt;
      if (!enemyManager.isBossActive) matchTime += dt;
      const nextWave = enemyManager.getCurrentWave(matchTime);
      if (nextWave > wave) audio.play('wave_start');
      wave = nextWave;

      arena.update(elapsed);
      hud.updateTimers(dt);

      const rocketWasCooling = playerController.rocketCooldownTimer > 0;
      playerController.update(dt, elapsed, now, camera, stats, combat, audio, arena);
      if (rocketWasCooling && playerController.rocketCooldownTimer <= 0) {
        audio.play('rocket_ready');
      }
      combat.update(dt, stats, playerController, enemyManager);
      enemyManager.update(dt, matchTime, wave, stats, playerController, combat);
      const bossHudState = enemyManager.getBossHudState();
      hud.updateBossHUD(bossHudState);
      if (bossHudState.active && !bossIntroShown) {
        bossIntroShown = true;
        hud.showBossIntro();
        audio.duck();
      }

      const pPos = playerController.getBodyPosition();
      const px = pPos.GetX();
      const pz = pPos.GetZ();

      xpOrbs.update(dt, elapsed, px, pz, stats.pickupRadius, camera.quaternion, (collectedXp) => {
        xp += collectedXp;
        // Kolejne szybko zebrane kule brzmią coraz wyżej
        xpCombo = elapsed - lastXpAt < 0.6 ? Math.min(12, xpCombo + 1) : 0;
        lastXpAt = elapsed;
        audio.play('xp_pickup', { rate: 2 ** (xpCombo / 12) });
        if (xp >= xpToNext) {
          xp -= xpToNext;
          level++;
          xpToNext = Math.round(xpToNext * 1.22);
          playerController.checkLevelUnlocks(level, explosiveVFX, juice, hud);
          showUpgradeScreen();
        }
      });

      lightSources.length = 0;
      combat.appendLightSources(lightSources);
      xpOrbs.appendLightSources(lightSources);
      dynamicLights.update(lightSources, px, pz);

      defeatVFX.update(dt, elapsed);
      laserVFX.update(dt);
      explosiveVFX.update(dt, elapsed, camera);
      lighting.update(px, pz, dt, now);

      desiredCamBase.set(px + camOffset.x, camOffset.y, pz + camOffset.z);
      camBasePos.lerp(desiredCamBase, 1 - Math.exp(-8 * dt));

      const shakeOffset = juice.getCameraOffset();
      camera.position.copy(camBasePos).add(shakeOffset);
      camera.lookAt(
        px + shakeOffset.x * 0.45,
        0.85 + shakeOffset.y * 0.45,
        pz + shakeOffset.z * 0.45
      );

      hud.updateHUD({
        stats,
        xp,
        xpToNext,
        level,
        wave,
        elapsed: matchTime,
        kills: enemyManager.kills,
        dashTimer: playerController.dashTimer,
        hasRocketLauncher: playerController.hasRocketLauncher,
        isRocketArmed: playerController.isRocketArmed,
        rocketCooldownTimer: playerController.rocketCooldownTimer,
        ammo: playerController.ammo,
        isReloading: playerController.isReloading,
        reloadProgress: playerController.reloadProgress,
      });

      if (!hasWon && matchTime >= VICTORY_TIME && state === 'playing') {
        triggerVictory();
      }
    } else if (state === 'playing') {
      playerController.syncMistPosition();
      const pPos = playerController.getBodyPosition();
      const px = pPos.GetX();
      const pz = pPos.GetZ();
      const shakeOffset = juice.getCameraOffset();
      camera.position.copy(camBasePos).add(shakeOffset);
      camera.lookAt(
        px + shakeOffset.x * 0.45,
        0.85 + shakeOffset.y * 0.45,
        pz + shakeOffset.z * 0.45
      );
    }

    const chrom = juice.getChromaticState();
    postProcessing.setChromaticAberration(chrom.offset, chrom.direction, chrom.radialBoost);

    explosiveVFX.getScreenShockwave(
      camera,
      camera.aspect,
      shockwaveCenterUv,
      shockwaveParamsVec
    );
    postProcessing.setShockwave(shockwaveCenterUv, shockwaveParamsVec);

    postProcessing.render(rawDt);
  }

  requestAnimationFrame(animate);
}

bootstrap().catch((err) => {
  const hud = new GameHUD();
  hud.showLoadingError(
    `Błąd inicjalizacji: ${err instanceof Error ? err.message : String(err)}`
  );
  console.error(err);
});
