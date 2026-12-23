import './stress.css';
import { StressScene } from './render/stress/stress_scene.ts';
import { SHIP_STYLES, type StressConfig, type StressSetup } from './render/stress/stress_types.ts';
import type { Vec3 } from './sim/types.ts';
import { StressRunner } from './stress_runner.ts';
import { STYLE_LABEL, StressPanel, type StressCell, type StressTable } from './ui/stress_panel.ts';

/** 壓力測試頁進入點：和遊戲完全分開，只共用天空盒與海盜船的受擊範圍尺寸 */
function start(cfg: StressConfig, shipHalfExtents: Vec3): void {
  const canvas = document.getElementById('stress-canvas') as HTMLCanvasElement;
  const uiRoot = document.getElementById('stress-ui') as HTMLElement;

  const scene = new StressScene(canvas, cfg, shipHalfExtents);
  const runner = new StressRunner(scene, cfg, refresh);
  let closeUp = false;
  let manual: StressSetup = { style: 'model', batched: false, count: cfg.ship_counts[0] };

  const drawLabel = (batched: boolean) => (batched ? '合批' : '逐架');
  const envText = () =>
    [
      `顯示卡：${scene.gpuName}`,
      `繪製解析度：${scene.resolution}`,
      scene.gpuTimer.supported
        ? 'FPS 最高只會到螢幕更新率；要看還剩多少餘裕，請看 GPU 毫秒（60 FPS 的預算是 16.7 ms）。'
        : '這個瀏覽器不提供 GPU 計時，只能看 FPS；建議改用 Chrome 或 Edge。',
      '只量畫敵機的成本，不含 AI、彈道與爆炸。',
    ].join('\n');

  const panel = new StressPanel(uiRoot, cfg.ship_counts, SHIP_STYLES, envText(), {
    onManual(style, batched, count) {
      manual = { style, batched, count };
      closeUp = false;
      scene.setFleet(manual);
      refresh();
    },
    onCloseUp() {
      closeUp = true;
      scene.setCloseUp();
      refresh();
    },
    onRun(findLimit) {
      closeUp = false;
      runner.start(findLimit);
    },
    onStop() {
      scene.setFleet(manual);
      runner.stop();
    },
    onCopy: () => navigator.clipboard.writeText(resultsAsText()),
  });

  function describe(s: StressSetup): string {
    const tris = scene.assets.trianglesPerShip(s.style);
    const calls = s.batched ? 1 : s.count;
    const mb = s.style === 'model' ? 0 : scene.assets.textureBytes[s.style] / 1048576;
    return (
      `${STYLE_LABEL[s.style]}，${s.count} 架：每架 ${tris.toLocaleString()} 面，` +
      `共 ${(tris * s.count).toLocaleString()} 面，繪製 ${calls.toLocaleString()} 次` +
      (mb > 0 ? `，圖集 ${mb.toFixed(0)} MB` : '')
    );
  }

  function buildTable(): StressTable {
    const results = [...runner.results.values()];
    const counts = [...new Set(results.map((r) => r.count))].sort((a, b) => a - b);
    const rows = SHIP_STYLES.flatMap((style) =>
      [false, true].map((batched) => ({
        label: `${STYLE_LABEL[style]}・${drawLabel(batched)}`,
        cells: counts.map((count): StressCell | null => {
          const r = runner.results.get(StressRunner.key({ style, batched, count }));
          if (!r) return null;
          const gpu = r.gpuMs === null ? '' : `GPU ${r.gpuMs.toFixed(1)} · `;
          return {
            fps: r.fps.toFixed(0),
            detail: `${gpu}CPU ${r.cpuMs.toFixed(1)} ms`,
            pass: r.fps >= cfg.pass_fps,
          };
        }),
      })),
    ).filter((r) => r.cells.some(Boolean));
    return { counts, rows };
  }

  function resultsAsText(): string {
    const { counts, rows } = buildTable();
    const lines = [
      `顯示卡：${scene.gpuName}`,
      `解析度：${scene.resolution}；模型每架 ${scene.assets.trianglesPerShip('model')} 面`,
      '',
      `| FPS | ${counts.map((c) => `${c} 架`).join(' | ')} |`,
      `|---|${counts.map(() => '---').join('|')}|`,
      ...rows.map(
        (r) =>
          `| ${r.label} | ${r.cells.map((c) => (c ? `${c.fps}（${c.detail}）` : '–')).join(' | ')} |`,
      ),
    ];
    const slow = [...runner.results.values()].sort((a, b) => b.p95Ms - a.p95Ms)[0];
    if (slow) {
      lines.push(
        '',
        `最慢 5% 幀：${slow.p95Ms.toFixed(1)} ms（${STYLE_LABEL[slow.style]}・${drawLabel(slow.batched)} ${slow.count} 架）`,
      );
    }
    return lines.join('\n');
  }

  function refresh(): void {
    const active = runner.current;
    panel.setRunning(runner.running, runner.results.size > 0);
    panel.setCloseUp(closeUp);
    panel.setTable(buildTable());
    panel.setDescription(
      closeUp ? '同一艘船的三種畫法，同步旋轉，看輪廓、光影與轉向跳格的差別。' : describe(active ?? manual),
    );
    if (active) {
      panel.setStatus(`測試中 ${runner.doneSteps + 1}／${runner.totalSteps}，請不要切換分頁或縮放視窗。`);
    } else if (runner.results.size > 0) {
      panel.setStatus(
        runner.doneSteps === runner.totalSteps ? '測完了。' : '已停止，以下是停止前的結果。',
      );
    } else {
      panel.setStatus('');
    }
  }

  // 即時 FPS：每半秒更新一次
  let last = performance.now();
  let liveFrames = 0;
  let liveSince = last;

  function frame(now: number): void {
    const frameMs = now - last;
    last = now;
    const t0 = performance.now();
    scene.render(now / 1000);
    const cpuMs = performance.now() - t0;

    liveFrames++;
    if (now - liveSince >= 500) {
      const gpu = scene.gpuTimer.medianMs();
      panel.setLive(
        `${((liveFrames * 1000) / (now - liveSince)).toFixed(0)} FPS` +
          (gpu === null ? '' : `　GPU ${gpu.toFixed(1)} ms`),
      );
      if (!runner.running) scene.gpuTimer.reset();
      liveFrames = 0;
      liveSince = now;
    }
    const wasRunning = runner.running;
    runner.onFrame(frameMs, cpuMs);
    // 測完後回到手動選的那一組
    if (wasRunning && !runner.running) {
      scene.setFleet(manual);
      refresh();
    }
    requestAnimationFrame(frame);
  }

  document.addEventListener('visibilitychange', () => {
    last = performance.now();
    runner.restartStep();
  });
  window.addEventListener('resize', () => runner.restartStep());
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) scene.dispose();
  });

  scene.setFleet(manual);
  refresh();
  requestAnimationFrame(frame);
}

async function readJson<T>(relPath: string): Promise<T> {
  const res = await fetch(`/data/${relPath}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`讀不到 data/${relPath}（${res.status}）`);
  return (await res.json()) as T;
}

Promise.all([
  readJson<StressConfig>('stress_test.json'),
  readJson<{ hit_half_extents_m: Vec3 }>('ships/pirate_basic.json'),
])
  .then(([cfg, pirate]) => start(cfg, pirate.hit_half_extents_m))
  .catch((err: unknown) => {
    const box = document.getElementById('stress-ui');
    if (box) box.textContent = `壓力測試頁啟動失敗：${err instanceof Error ? err.message : String(err)}`;
    console.error(err);
  });
