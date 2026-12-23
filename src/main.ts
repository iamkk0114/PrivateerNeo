import './styles.css';
import { InputManager } from './input/input_manager.ts';
import { SpaceRenderer } from './render/space_renderer.ts';
import { addCargo } from './sim/cargo.ts';
import { DataDB } from './sim/data_db.ts';
import { loadGameData } from './sim/data_manifest.ts';
import { createShipInstance } from './sim/ship_instance.ts';
import type { GameDataBundle } from './sim/types.ts';
import { WorldSim } from './sim/world_sim.ts';
import { ControlsModal } from './ui/controls_modal.ts';
import { DebugPanel } from './ui/debug_panel.ts';
import { HudView } from './ui/hud.ts';

/** 從專案根目錄 data/ 讀取全部 JSON（加時間戳防止瀏覽器快取，支援按 R 熱重載） */
async function fetchGameDataBundle(): Promise<GameDataBundle> {
  const bust = `?t=${Date.now()}`;
  const load = async (path: string): Promise<unknown> => {
    const res = await fetch(`/data/${path}${bust}`, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`無法讀取 /data/${path} (${res.status})`);
    }
    return res.json();
  };

  return loadGameData(load);
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hudLayer = document.getElementById('hud-layer') as HTMLElement;
  const debugLayer = document.getElementById('debug-layer') as HTMLElement;

  const initialBundle = await fetchGameDataBundle();
  const db = new DataDB(initialBundle);
  const startShip = createShipInstance(db, 'hauler_starter');
  addCargo(db, startShip, 'food', 10);
  const world = new WorldSim(db, 42, startShip);
  const renderer = new SpaceRenderer(canvas, world);
  const input = new InputManager();
  const hud = new HudView(hudLayer, (command) => runCommand(command));

  const runCommand = (command: string): void => {
    if (command === 'comply') world.complyWithHail();
    else if (command === 'refuse') world.refuseHail();
    else if (command === 'jettison') world.jettisonOne();
    else if (command.startsWith('nav:')) world.selectNav(command.slice(4));
  };

  const reloadData = async (): Promise<void> => {
    try {
      const nextBundle = await fetchGameDataBundle();
      db.replaceBundle(nextBundle);
      renderer.rebuildEffects(world);
      debugPanel.setStatus(`已重新載入 JSON (${new Date().toLocaleTimeString()})`);
    } catch (err) {
      debugPanel.setStatus(`熱重載失敗：${String(err)}`);
    }
  };

  const spawnTarget = (): void => {
    const distanceM = db.getTargetPractice().spawn_distance_m;
    const t = world.spawnTargetAhead(distanceM);
    debugPanel.setStatus(`已於前方 ${distanceM}m 生成 ${t.id}`);
  };

  const toggleOrbit = (): void => {
    world.targetOrbitEnabled = !world.targetOrbitEnabled;
    debugPanel.setStatus(`靶船繞圈巡航：${world.targetOrbitEnabled ? '開啟' : '關閉（靜止）'}`);
  };

  const toggleCamera = (): void => {
    const mode = renderer.toggleCameraMode();
    debugPanel.setStatus(`切換視角：${mode === 'cockpit' ? '駕駛艙內視角' : '後方追尾視角'}`);
  };

  const controlsModal = new ControlsModal(debugLayer, input);

  const debugPanel = new DebugPanel(debugLayer, {
    onReloadData: () => void reloadData(),
    onSpawnTarget: spawnTarget,
    onToggleOrbit: toggleOrbit,
    onToggleCamera: toggleCamera,
    onSpawnPirate: () => world.spawnPirates(1),
    onOpenControls: () => controlsModal.toggle(),
  });

  // 固定時間步長 60Hz（避免不同螢幕更新率造成物理與耗電偏差）
  const FIXED_DT = 1 / 60;
  let accumulator = 0;
  let lastTimeMs = performance.now();
  let fpsSmooth = 60;

  const frame = (nowMs: number): void => {
    const rawDt = Math.min((nowMs - lastTimeMs) / 1000, 0.1);
    lastTimeMs = nowMs;
    if (rawDt > 0) {
      fpsSmooth = fpsSmooth * 0.9 + (1 / rawDt) * 0.1;
    }

    const debugActions = input.sampleDebugActions();
    if (debugActions.reloadDataJustPressed) void reloadData();
    if (debugActions.spawnTargetJustPressed) spawnTarget();
    if (debugActions.toggleOrbitJustPressed) toggleOrbit();
    if (debugActions.toggleCameraJustPressed) toggleCamera();
    if (input.consumePressed('cycle_priority_mode')) world.player.power.cyclePriorityMode();
    if (input.consumePressed('cycle_left_mfd')) hud.leftMfd.cycle();
    if (input.consumePressed('cycle_right_mfd')) hud.rightMfd.cycle();
    if (input.consumePressed('jump_drive')) world.pressJump();
    if (input.consumePressed('cycle_nav')) world.cycleNav();
    if (input.consumePressed('comply_hail')) runCommand('comply');
    if (input.consumePressed('refuse_hail')) runCommand('refuse');
    if (input.consumePressed('jettison_cargo')) runCommand('jettison');
    if (input.consumePressed('debug_spawn_pirate')) world.spawnPirates(1);
    if (input.consumePressed('toggle_shield')) world.player.toggleShield();

    // 開著設定視窗時暫停模擬，避免改按鍵時被打爆
    if (!input.paused) accumulator += rawDt;
    while (accumulator >= FIXED_DT) {
      const shipInput = input.sampleShipInput();
      world.step(FIXED_DT, shipInput);
      accumulator -= FIXED_DT;
    }
    input.commitGamepadFrame();

    renderer.render(world, rawDt);
    hud.update(
      world,
      renderer.cameraMode,
      renderer.getAimScreenPercent(),
      renderer.getTargetOverlayState(world),
      renderer.projectMarker(world, world.getSelectedNav().position_m),
    );
    debugPanel.update(world, fpsSmooth);

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);

  window.addEventListener('beforeunload', () => {
    input.dispose();
    renderer.dispose();
  });
}

bootstrap().catch((err) => {
  console.error('Privateer Neo 啟動失敗:', err);
  document.body.innerHTML = `<pre style="color:#ff8080;padding:24px;">啟動失敗：${String(err)}</pre>`;
});
