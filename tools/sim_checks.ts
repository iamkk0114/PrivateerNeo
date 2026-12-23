/**
 * 模擬規則檢查：用 GDD 附錄 A 的驗算數字核對 src/sim/ 的行為。
 * 任何一項不符就丟出例外並以非零狀態結束。
 */
import assert from 'node:assert/strict';
import type { DataDB } from '../src/sim/data_db.ts';
import { createShipInstance, getLoadRatio } from '../src/sim/ship_instance.ts';
import { ShipSim } from '../src/sim/ship_sim.ts';
import { IDLE_INPUT } from '../src/sim/types.ts';
import { loadDbFromDisk } from './load_data.ts';

const DT = 1 / 60;
const db = await loadDbFromDisk();
let passed = 0;

function check(name: string, fn: (db: DataDB) => void): void {
  fn(db);
  passed++;
  console.log(`  ✓ ${name}`);
}

function near(actual: number, expected: number, tolerance: number, label: string): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}：得到 ${actual.toFixed(3)}，預期 ${expected} ±${tolerance}`,
  );
}

/** 電容見底、受擊延遲已過、同時搶電的貨船 */
function drainedHauler(mode: string): ShipSim {
  const ship = new ShipSim(db, 'p', 'hauler_starter', true);
  ship.power.priorityMode = mode;
  ship.power.capacitorE = 0;
  ship.shield = 0;
  ship.startJumpCharge();
  return ship;
}

function runDrained(mode: string, seconds: number): { shots: number; shield: number; jumpE: number } {
  const ship = drainedHauler(mode);
  let shots = 0;
  for (let t = 0; t < seconds; t += DT) {
    shots += ship.step(DT, { ...IDLE_INPUT, yawAxis: 1, firePrimary: true }).length;
  }
  return { shots, shield: ship.shield, jumpE: ship.jumpChargeE };
}

console.log('[電力與負載]');
check('空船負載率 21%（貨船）、50%（海盜，另加後燃器約 3%）', () => {
  near(getLoadRatio(db, createShipInstance(db, 'hauler_starter')), 0.21, 0.01, '貨船');
  near(getLoadRatio(db, createShipInstance(db, 'pirate_basic')), 0.535, 0.01, '海盜');
});
check('電容見底時，攻擊模式射速最高、防禦模式護盾回最多、機動模式躍遷充最快', () => {
  const a = runDrained('attack', 5);
  const d = runDrained('defense', 5);
  const m = runDrained('maneuver', 5);
  assert.ok(a.shots > m.shots, `射擊 攻擊 ${a.shots} vs 機動 ${m.shots}`);
  assert.ok(a.shots >= 38, `攻擊模式應接近滿射速（40 發），得到 ${a.shots}`);
  assert.ok(d.shield >= 49, `防禦模式應全額回充（50 點），得到 ${d.shield}`);
  assert.ok(a.shield < d.shield, `護盾 攻擊 ${a.shield} vs 防禦 ${d.shield}`);
  assert.ok(m.jumpE > a.jumpE && m.jumpE > d.jumpE, '機動模式躍遷充能應最快');
});
check('電容充足時優先模式沒有差別', () => {
  const shots = ['attack', 'defense', 'maneuver', 'balanced'].map((mode) => {
    const ship = new ShipSim(db, 'p', 'hauler_starter', true);
    ship.power.priorityMode = mode;
    let n = 0;
    for (let t = 0; t < 5; t += DT) n += ship.step(DT, { ...IDLE_INPUT, firePrimary: true }).length;
    return n;
  });
  assert.equal(new Set(shots).size, 1, shots.join(','));
});
check('關閉護盾產生器後不回充也不耗電', () => {
  const ship = drainedHauler('defense');
  ship.toggleShield();
  for (let t = 0; t < 3; t += DT) ship.step(DT, IDLE_INPUT);
  assert.equal(ship.shield, 0);
  assert.equal(ship.power.channels.shield.demandEPerS, 0);
});
check('沒裝後燃器時按住也不會啟動', () => {
  const ship = new ShipSim(db, 'p', 'hauler_starter', true);
  ship.step(DT, { ...IDLE_INPUT, afterburner: true });
  assert.equal(ship.afterburnerActive, false);
});

console.log(`\n全部通過：${passed} 項`);
