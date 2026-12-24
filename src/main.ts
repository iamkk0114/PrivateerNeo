import './styles.css';
import { InputManager } from './input/input_manager.ts';
import { SpaceRenderer, type CameraMode } from './render/space_renderer.ts';
import { DataDB } from './sim/data_db.ts';
import { loadGameData } from './sim/data_manifest.ts';
import { GameSession } from './sim/game_session.ts';
import { TAG_WANTED } from './sim/station_control.ts';
import type { GameDataBundle } from './sim/types.ts';
import type { WorldSim } from './sim/world_sim.ts';
import { ControlsModal } from './ui/controls_modal.ts';
import { DebugPanel } from './ui/debug_panel.ts';
import { GameOverView } from './ui/game_over.ts';
import { HudView } from './ui/hud.ts';
import { StationView } from './ui/station/station_app.tsx';

/** 固定時間步長 60Hz（避免不同螢幕更新率造成物理與耗電偏差） */
const FIXED_DT = 1 / 60;
const DEBUG_MONEY_CR = 1_000_000;

/** 從專案根目錄 data/ 讀取全部 JSON（加時間戳防止瀏覽器快取，支援按 R 熱重載） */
async function fetchGameDataBundle(): Promise<GameDataBundle> {
  const bust = `?t=${Date.now()}`;
  return loadGameData(async (path) => {
    const res = await fetch(`/data/${path}${bust}`, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`無法讀取 /data/${path} (${res.status})`);
    }
    return res.json();
  });
}

function requireElement(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`index.html 缺少 #${id}`);
  return el;
}

async function bootstrap(): Promise<void> {
  const viewport = requireElement('viewport');
  const hudLayer = requireElement('hud-layer');
  const debugLayer = requireElement('debug-layer');

  const db = new DataDB(await fetchGameDataBundle());
  const session = new GameSession(db, Date.now());
  const input = new InputManager();
  const hud = new HudView(hudLayer, (command) => runCommand(command));
  const stationView = new StationView(requireElement('station-layer'));
  const gameOver = new GameOverView(
    requireElement('app'),
    () => {
      session.restoreFromPort();
      enterStation();
    },
    () => {
      session.restartNewGame();
      enterStation();
    },
  );

  /** 只有飛行中才存在；進站時釋放所有 WebGL 資源 */
  let renderer: SpaceRenderer | null = null;
  let cameraMode: CameraMode = 'cockpit';

  function disposeRenderer(): void {
    renderer?.dispose();
    renderer = null;
    viewport.replaceChildren();
  }

  function enterStation(): void {
    gameOver.setVisible(false);
    disposeRenderer();
    hudLayer.hidden = true;
    debugPanel.setFlightMode(false);
    stationView.show(db, session, launch);
  }

  function launch(): void {
    stationView.hide();
    const world = session.launch();
    // 每次起飛用全新的 canvas，避免沿用已釋放的 WebGL context
    const canvas = document.createElement('canvas');
    canvas.className = 'game-canvas';
    viewport.replaceChildren(canvas);
    renderer = new SpaceRenderer(canvas, world);
    renderer.cameraMode = cameraMode;
    hudLayer.hidden = false;
    hud.reset();
    debugPanel.setFlightMode(true);
    input.clearJustPressed();
  }

  function runCommand(command: string): void {
    const { world } = session;
    if (!world || !world.player.alive) return;
    if (command.startsWith('nav:')) world.selectNav(command.slice(4));
    switch (command) {
      case 'comply':
        return world.complyWithHail();
      case 'refuse':
        return world.refuseHail();
      case 'jettison':
        return world.jettisonOne();
      case 'dock':
        return world.requestDock();
      case 'pay_fine':
        return world.station?.payFine();
      case 'jump':
        return world.pressJump();
    }
  }

  const reloadData = async (): Promise<void> => {
    try {
      db.replaceBundle(await fetchGameDataBundle());
      if (session.world) {
        renderer?.rebuildEffects(session.world);
        renderer?.rebuildShips(session.world);
      }
      if (session.mode === 'docked') stationView.show(db, session, launch);
      debugPanel.setStatus(`已重新載入 JSON (${new Date().toLocaleTimeString()})`);
    } catch (err) {
      debugPanel.setStatus(`熱重載失敗：${String(err)}`);
    }
  };

  const spawnTarget = (): void => {
    if (!session.world) return;
    session.world.spawnTargetAhead();
    debugPanel.setStatus('已在前方生成練習靶船');
  };

  const toggleOrbit = (): void => {
    const { world } = session;
    if (!world) return;
    world.targetOrbitEnabled = !world.targetOrbitEnabled;
    debugPanel.setStatus(`靶船繞圈巡航：${world.targetOrbitEnabled ? '開啟' : '關閉（靜止）'}`);
  };

  const toggleCamera = (): void => {
    if (!renderer) return;
    cameraMode = renderer.toggleCameraMode();
    debugPanel.setStatus(`切換視角：${cameraMode === 'cockpit' ? '駕駛艙內視角' : '後方追尾視角'}`);
  };

  const toggleWanted = (): void => {
    const { state } = session;
    const wanted = state.tags.includes(TAG_WANTED);
    state.tags = wanted ? state.tags.filter((t) => t !== TAG_WANTED) : [...state.tags, TAG_WANTED];
    debugPanel.setStatus(`通緝犯標籤：${wanted ? '移除' : '加上'}`);
  };

  const giveMoney = (): void => {
    session.state.moneyCr += DEBUG_MONEY_CR;
    if (session.mode === 'docked') stationView.show(db, session, launch);
    debugPanel.setStatus(`資金 +${DEBUG_MONEY_CR.toLocaleString()} Cr`);
  };

  const controlsModal = new ControlsModal(requireElement('modal-layer'), input);

  const debugPanel = new DebugPanel(debugLayer, {
    onReloadData: () => void reloadData(),
    onSpawnTarget: spawnTarget,
    onSpawnPirate: () => session.world?.spawnPirates(1),
    onToggleOrbit: toggleOrbit,
    onToggleCamera: toggleCamera,
    onToggleWanted: toggleWanted,
    onGiveMoney: giveMoney,
    onOpenControls: () => controlsModal.toggle(),
  });

  /** 單發按鍵；開火、轉向等持續輸入由 sampleShipInput 處理 */
  function handleFlightKeys(world: WorldSim): void {
    if (input.consumePressed('toggle_camera_view')) toggleCamera();
    if (input.consumePressed('debug_spawn_target')) spawnTarget();
    if (input.consumePressed('debug_toggle_orbit')) toggleOrbit();
    if (input.consumePressed('debug_spawn_pirate')) world.spawnPirates(1);
    if (input.consumePressed('cycle_left_mfd')) hud.leftMfd.cycle();
    if (input.consumePressed('cycle_right_mfd')) hud.rightMfd.cycle();
    if (!world.player.alive) return;
    if (input.consumePressed('cycle_priority_mode')) world.player.power.cyclePriorityMode();
    if (input.consumePressed('toggle_shield')) world.player.toggleShield();
    if (input.consumePressed('cycle_nav')) world.cycleNav();
    if (input.consumePressed('jump_drive')) runCommand('jump');
    if (input.consumePressed('request_dock')) runCommand('dock');
    if (input.consumePressed('pay_fine')) runCommand('pay_fine');
    if (input.consumePressed('comply_hail')) runCommand('comply');
    if (input.consumePressed('refuse_hail')) runCommand('refuse');
    if (input.consumePressed('jettison_cargo')) runCommand('jettison');
  }

  let accumulator = 0;
  let lastTimeMs = performance.now();
  let fpsSmooth = 60;

  const frame = (nowMs: number): void => {
    requestAnimationFrame(frame);
    const rawDt = Math.min((nowMs - lastTimeMs) / 1000, 0.1);
    lastTimeMs = nowMs;
    if (rawDt > 0) fpsSmooth = fpsSmooth * 0.9 + (1 / rawDt) * 0.1;

    if (input.consumePressed('debug_reload_data')) void reloadData();
    if (session.world) handleFlightKeys(session.world);

    // 開著設定視窗時暫停模擬，避免改按鍵時被打爆
    if (session.mode === 'flight' && !input.paused) accumulator += rawDt;
    while (accumulator >= FIXED_DT) {
      session.step(FIXED_DT, input.sampleShipInput());
      accumulator -= FIXED_DT;
    }
    input.commitGamepadFrame();

    if (session.mode === 'docked') {
      if (renderer) enterStation();
      return;
    }
    if (session.mode === 'dead') gameOver.setVisible(true);

    const { world } = session;
    if (!world || !renderer) return;
    renderer.render(world, rawDt);
    hud.update(
      world,
      renderer.cameraMode,
      renderer.getAimScreenPercent(),
      renderer.getTargetOverlayState(world),
      renderer.projectMarker(world, world.getSelectedNav().position_m),
    );
    debugPanel.update(world, fpsSmooth);
  };

  enterStation();
  requestAnimationFrame(frame);

  window.addEventListener('beforeunload', () => {
    input.dispose();
    disposeRenderer();
  });
}

bootstrap().catch((err) => {
  console.error('Privateer Neo 啟動失敗:', err);
  document.body.innerHTML = `<pre style="color:#ff8080;padding:24px;">啟動失敗：${String(err)}</pre>`;
});
