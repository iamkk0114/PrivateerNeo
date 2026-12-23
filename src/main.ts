import './styles.css';
import { InputManager } from './input/input_manager.ts';
import { SpaceRenderer } from './render/space_renderer.ts';
import { DataDB } from './sim/data_db.ts';
import type { GameDataBundle } from './sim/types.ts';
import { WorldSim } from './sim/world_sim.ts';
import { ControlsModal } from './ui/controls_modal.ts';
import { DebugPanel } from './ui/debug_panel.ts';
import { HudView } from './ui/hud.ts';

/** 從專案根目錄 data/ 讀取全部 JSON（加時間戳防止瀏覽器快取，支援按 R 熱重載） */
async function fetchGameDataBundle(): Promise<GameDataBundle> {
  const bust = `?t=${Date.now()}`;
  const load = async (path: string) => {
    const res = await fetch(`/data/${path}${bust}`, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`無法讀取 /data/${path} (${res.status})`);
    }
    return res.json();
  };

  const [hauler, pirate, weapons, equipment, power, effects, targetPractice] = await Promise.all([
    load('ships/hauler_starter.json'),
    load('ships/pirate_basic.json'),
    load('weapons.json'),
    load('equipment.json'),
    load('power.json'),
    load('effects.json'),
    load('target_practice.json'),
  ]);

  return {
    ships: {
      hauler_starter: hauler,
      pirate_basic: pirate,
    },
    weapons,
    equipment,
    power,
    effects,
    target_practice: targetPractice,
  };
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hudLayer = document.getElementById('hud-layer') as HTMLElement;
  const debugLayer = document.getElementById('debug-layer') as HTMLElement;

  const initialBundle = await fetchGameDataBundle();
  const db = new DataDB(initialBundle);
  const world = new WorldSim(db, 42);
  const renderer = new SpaceRenderer(canvas, world);
  const input = new InputManager();
  const hud = new HudView(hudLayer);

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

    accumulator += rawDt;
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
