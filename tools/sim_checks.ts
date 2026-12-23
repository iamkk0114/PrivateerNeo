/**
 * 模擬規則檢查：用 GDD 附錄 A 的驗算數字核對 src/sim/ 的行為。
 * 任何一項不符就丟出例外並以非零狀態結束。
 */
import assert from 'node:assert/strict';
import { addCargo, countContainers } from '../src/sim/cargo.ts';
import { collisionDamage } from '../src/sim/collision.ts';
import type { DataDB } from '../src/sim/data_db.ts';
import type { PirateAi } from '../src/sim/pirate_ai.ts';
import { createShipInstance, getLoadRatio } from '../src/sim/ship_instance.ts';
import { ShipSim } from '../src/sim/ship_sim.ts';
import { IDLE_INPUT } from '../src/sim/types.ts';
import { WorldSim } from '../src/sim/world_sim.ts';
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

console.log('[碰撞]');
check('撞小行星傷害符合 GDD 驗算：30→15、100→120、250→345，20 m/s 以下不扣血', () => {
  const cfg = db.getCollision();
  assert.equal(collisionDamage(cfg, 20, 1), 0);
  assert.equal(collisionDamage(cfg, 30, 1), 15);
  assert.equal(collisionDamage(cfg, 100, 1), 120);
  assert.equal(collisionDamage(cfg, 250, 1), 345);
});
check('正面撞上小行星：前艙受損、護盾吸收一半、船被彈開且不會穿過去', () => {
  const world = new WorldSim(db, 1);
  world.targets = [];
  world.asteroids = [{ position: { x: 0, y: 0, z: -60 }, radiusM: 30, spin: { x: 0, y: 0, z: 0 } }];
  const p = world.player;
  p.throttle = 0.4;
  p.speedMps = 100;
  p.velocity = { x: 0, y: 0, z: -100 };
  for (let t = 0; t < 1; t += DT) world.step(DT, IDLE_INPUT);
  near(p.armor.front, 240, 1, '前艙裝甲');
  near(p.shield, 240, 1, '護盾');
  assert.ok(p.position.z > -30, `船應停在小行星外，z=${p.position.z}`);
});
check('小船撞大船時小船傷得重', () => {
  const world = new WorldSim(db, 1);
  world.targetOrbitEnabled = false;
  world.asteroids = [];
  const pirate = world.spawnTargetAhead(40);
  pirate.position = { x: 0, y: 0, z: -40 };
  const p = world.player;
  p.throttle = 0.5;
  p.speedMps = 125;
  p.velocity = { x: 0, y: 0, z: -125 };
  for (let t = 0; t < 0.5; t += DT) world.step(DT, IDLE_INPUT);
  const lost = (s: ShipSim): number =>
    s.shieldMax - s.shield + s.armorMax.front - s.armor.front;
  assert.ok(lost(pirate) > lost(p) && lost(p) > 0, `海盜 ${lost(pirate)} vs 貨船 ${lost(p)}`);
});

console.log('[海盜]');

function pirateWorld(foodCount: number): { world: WorldSim; ai: PirateAi } {
  const ship = createShipInstance(db, 'hauler_starter');
  addCargo(db, ship, 'food', foodCount);
  const world = new WorldSim(db, 7, ship);
  world.asteroids = [];
  world.spawnPirates(1);
  return { world, ai: [...world.pirates.values()][0] };
}

function runUntil(world: WorldSim, limitS: number, done: () => boolean): void {
  for (let t = 0; t < limitS && !done(); t += DT) world.step(DT, IDLE_INPUT);
  assert.ok(done(), `${limitS} 秒內沒有發生預期的狀態`);
}

check('有貨：先勒索 30%；交貨後海盜撿走並離開，沒有開火', () => {
  const { world, ai } = pirateWorld(10);
  runUntil(world, 60, () => ai.state === 'hail');
  assert.equal(ai.demandCr, 42000);
  world.complyWithHail();
  assert.equal(ai.state, 'loot');
  assert.equal(countContainers(world.player.instance), 7);
  runUntil(world, 90, () => world.pirates.size === 0);
  assert.equal(world.player.shield, world.player.shieldMax);
  assert.equal(world.containers.length, 0, '貨櫃應被撿走');
});
check('丟不夠：警告並繼續等；逾時就攻擊', () => {
  const { world, ai } = pirateWorld(10);
  runUntil(world, 60, () => ai.state === 'hail');
  world.jettisonOne();
  assert.equal(ai.state, 'hail');
  runUntil(world, 25, () => ai.state === 'attack');
});
check('沒貨：直接攻擊', () => {
  const { world, ai } = pirateWorld(0);
  runUntil(world, 60, () => ai.state === 'attack');
});
check('護盾歸零且分區裝甲低於 30%：逃跑，之後躍遷離開', () => {
  const { world, ai } = pirateWorld(0);
  runUntil(world, 60, () => ai.state === 'attack');
  ai.ship.shield = 0;
  ai.ship.armor.front = 40;
  runUntil(world, 1, () => ai.state === 'flee');
  runUntil(world, 60, () => world.pirates.size === 0);
});
check('同伴被擊毀：剩下的海盜逃跑', () => {
  const world = new WorldSim(db, 7);
  world.asteroids = [];
  world.spawnPirates(2);
  const [a, b] = [...world.pirates.values()];
  a.ship.shield = 0;
  a.ship.receiveCollision(9999, 0, 'front');
  world.reportDestroyed(a.ship);
  assert.equal(b.state, 'flee');
});

console.log(`\n全部通過：${passed} 項`);
