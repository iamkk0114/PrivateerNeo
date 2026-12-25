/**
 * 模擬規則檢查：用 GDD 附錄 A 的驗算數字核對 src/sim/ 的行為。
 * 任何一項不符就丟出例外並以非零狀態結束。
 */
import assert from 'node:assert/strict';
import { addCargo, countContainers, getFreeContainers, getFreeVolumeL } from '../src/sim/cargo.ts';
import { leadPoint, steerToward } from '../src/sim/autopilot.ts';
import { collisionDamage } from '../src/sim/collision.ts';
import type { DataDB } from '../src/sim/data_db.ts';
import { GameSession } from '../src/sim/game_session.ts';
import { addVec3, getForward, lengthVec3, quatLookDirection, scaleVec3, subVec3 } from '../src/sim/math.ts';
import { advanceMarket, buyCommodity, getBuyPriceCr, getMaxBuy, getSellPriceCr, sellAll } from '../src/sim/market.ts';
import { applyOutfit, getPowerBudget, quoteOutfit, type OutfitChange } from '../src/sim/outfit.ts';
import type { PirateAi } from '../src/sim/pirate_ai.ts';
import { createShipInstance, getLoadRatio } from '../src/sim/ship_instance.ts';
import { getRepairCostCr } from '../src/sim/shop.ts';
import { TAG_WANTED } from '../src/sim/station_control.ts';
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

console.log('[火控與轉向]');
check('自動校正：2 度內且在射程內才射向預判點，超出就照船頭方向；沒有火控電腦時無效', () => {
  /** 目標在正前方 distanceM、側向移動；船頭偏開預判點 offDeg，回傳是否校正與最近距離（公尺） */
  const shoot = (offDeg: number, distanceM: number, fireControl = true): { assisted: boolean; missM: number } => {
    const instance = createShipInstance(db, 'hauler_starter');
    if (!fireControl) instance.compartments.front!.equipment = ['radar'];
    const p = new ShipSim(db, 'p', 'hauler_starter', true, instance);
    const target = new ShipSim(db, 't', 'pirate_basic', false);
    target.position = { x: 0, y: 0, z: -distanceM };
    target.velocity = { x: 200, y: 50, z: 30 };
    const { offset } = leadPoint(p, target, 1500);
    const yaw = Math.atan2(offset.x, -offset.z) + (offDeg * Math.PI) / 180;
    p.rotation = quatLookDirection({ x: Math.sin(yaw), y: offset.y / Math.hypot(offset.x, offset.z), z: -Math.cos(yaw) });
    const assisted = p.isAimAssisted(target);
    const [shot] = p.step(DT, { ...IDLE_INPUT, firePrimary: true }, false, target);
    let missM = Infinity;
    for (let t = 0; t < 1.5; t += 1 / 600) {
      const at = (pos: typeof offset, vel: typeof offset) => addVec3(pos, scaleVec3(vel, t));
      missM = Math.min(missM, lengthVec3(subVec3(at(shot.position, shot.velocity), at(target.position, target.velocity))));
    }
    return { assisted, missM };
  };
  const inside = shoot(1.8, 600);
  assert.ok(inside.assisted && inside.missM < 1.5, `2 度內應命中，最近 ${inside.missM.toFixed(1)} m`);
  const outside = shoot(2.3, 600);
  assert.ok(!outside.assisted && outside.missM > 15, `2 度外應直射，最近 ${outside.missM.toFixed(1)} m`);
  assert.ok(!shoot(0, 1300).assisted, '超出射程不應校正');
  assert.ok(!shoot(1.8, 600, false).assisted, '沒有火控電腦不應校正');
});
check('輕點 0.1 秒轉不到 0.7 度，按住 0.4 秒後仍是滿舵轉速', () => {
  const turned = (holdS: number, totalS: number): number => {
    const p = new ShipSim(db, 'p', 'hauler_starter', true);
    for (let i = 0; i < Math.round(totalS * 60); i++) p.step(DT, { ...IDLE_INPUT, yawAxis: i < Math.round(holdS * 60) ? 1 : 0 });
    const f = getForward(p.rotation);
    return Math.abs(Math.atan2(f.x, -f.z)) * (180 / Math.PI);
  };
  const { loadClass } = new ShipSim(db, 'p', 'hauler_starter', true);
  const fullDps = db.getShip('hauler_starter').flight.turn_rate_dps * loadClass.maneuver_mult;
  const tap = turned(0.1, 0.6);
  assert.ok(tap > 0.2 && tap < 0.7, `輕點轉了 ${tap.toFixed(2)} 度`);
  near(turned(1.4, 1.4) - turned(0.4, 0.4), fullDps, 0.5, '滿舵每秒轉角');
});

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
check('小石塊只是點綴：船直接穿過，不減速也不扣血', () => {
  const world = new WorldSim(db, 1);
  assert.ok(world.rocks.length > 0);
  world.targets = [];
  world.asteroids = [];
  world.rocks = [{ position: { x: 0, y: 0, z: -60 }, radiusM: 30, spin: { x: 0, y: 0, z: 0 } }];
  const p = world.player;
  const armor = p.armor.front;
  p.throttle = 0.4;
  p.speedMps = 100;
  p.velocity = { x: 0, y: 0, z: -100 };
  for (let t = 0; t < 1.2; t += DT) world.step(DT, IDLE_INPUT);
  assert.ok(p.position.z < -95, `船應穿過石塊，z=${p.position.z}`);
  assert.equal(p.armor.front, armor);
  assert.equal(p.shield, p.shieldMax);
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
check('貼近纏鬥時不超過纏鬥速度；玩家逃跑時全速追', () => {
  const topSpeedNear = (turnToward: 1 | -1): number => {
    const { world, ai } = pirateWorld(0);
    runUntil(world, 60, () => ai.state === 'attack');
    let nearS = 0;
    let top = 0;
    for (let t = 0; t < 60 && ai.hostile && world.player.alive; t += DT) {
      const rel = subVec3(ai.ship.position, world.player.position);
      const { yawAxis, pitchAxis } = steerToward(world.player, scaleVec3(rel, turnToward));
      world.step(DT, { ...IDLE_INPUT, yawAxis, pitchAxis, throttleAxis: turnToward === 1 ? -1 : 1 });
      nearS = lengthVec3(rel) < db.getBehavior('pirate').tuning.close_range_m ? nearS + DT : 0;
      // 剛進入近距離時還在減速，等 4 秒再量
      if (nearS > 4) top = Math.max(top, lengthVec3(ai.ship.velocity));
    }
    return top;
  };
  const limit = db.getBehavior('pirate').tuning.dogfight_speed_mps;
  const dogfight = topSpeedNear(1);
  const chase = topSpeedNear(-1);
  assert.ok(dogfight > 0 && dogfight <= limit + 1, `纏鬥 ${dogfight}`);
  assert.ok(chase > limit + 20, `追擊 ${chase}`);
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

console.log('[脫離戰鬥]');
check('緊急躍遷：輕載 640 E、約 8 秒充滿，啟動後抵達別的導航點且戰鬥結束', () => {
  const { world, ai } = pirateWorld(0);
  runUntil(world, 60, () => ai.state === 'attack');
  world.pressJump();
  const start = world.simTimeS;
  near(world.player.getJumpRequiredE(), 640, 0.1, '所需能量');
  runUntil(world, 20, () => world.player.jumpPhase === 'ready');
  near(world.simTimeS - start, 8, 0.2, '充能時間');
  const before = world.player.position;
  world.pressJump();
  assert.ok(lengthVec3(subVec3(world.player.position, before)) > 5000);
  assert.equal(world.pirates.size, 0);
  assert.equal(world.battleCount, 1);
});
check('躍遷充滿後 5 秒沒按就散失；沒有敵人時不能預充', () => {
  const { world, ai } = pirateWorld(0);
  runUntil(world, 60, () => ai.state === 'attack');
  world.pressJump();
  runUntil(world, 20, () => world.player.jumpPhase === 'ready');
  runUntil(world, 5.2, () => world.player.jumpPhase === 'idle');
  const quiet = new WorldSim(db, 1);
  quiet.pressJump();
  assert.equal(quiet.player.jumpPhase, 'idle');
});
check('速度脫離：距離超過 8,000 m 並維持 5 秒', () => {
  const { world, ai } = pirateWorld(0);
  runUntil(world, 60, () => ai.state === 'attack');
  world.player.position = addVec3(ai.ship.position, { x: 0, y: 13000, z: 0 });
  for (let t = 0; t < 4.5; t += DT) world.step(DT, IDLE_INPUT);
  assert.equal(world.pirates.size, 1, '還不到 5 秒');
  runUntil(world, 1, () => world.pirates.size === 0);
});
check('超載時無法躍遷', () => {
  const { world, ai } = pirateWorld(0);
  runUntil(world, 60, () => ai.state === 'attack');
  addCargo(db, world.player.instance, 'iron_ore', 30);
  world.player.refreshLoad();
  world.pressJump();
  assert.equal(world.player.loadClass.id, 'overload');
  assert.equal(world.player.jumpPhase, 'idle');
});

console.log('[太空站]');

/** 起飛後把玩家放到離太空站指定距離（正面 -Z 方向）並停住 */
function nearStation(distanceM: number): { session: GameSession; world: WorldSim } {
  const session = new GameSession(db);
  const world = session.launch();
  const p = world.player;
  p.position = { x: 0, y: -30, z: -distanceM };
  p.velocity = { x: 0, y: 0, z: 0 };
  p.speedMps = 0;
  p.throttle = 0;
  return { session, world };
}

function flySession(session: GameSession, seconds: number, done: () => boolean): void {
  for (let t = 0; t < seconds && !done(); t += DT) session.step(DT, IDLE_INPUT);
}

check('1,500 m 內可對接，按下後自動進港、進站後裝甲保留、日期前進', () => {
  const { session, world } = nearStation(1700);
  session.step(DT, IDLE_INPUT);
  world.requestDock();
  assert.equal(world.station?.docking, null, '1,700 m 還不能對接');
  world.player.position.z = -1400;
  world.player.armor.port = 100;
  session.step(DT, IDLE_INPUT);
  world.requestDock();
  flySession(session, 30, () => session.mode === 'docked');
  assert.equal(session.mode, 'docked');
  assert.equal(session.state.ship.compartments.port?.armor, 100);
  assert.equal(session.state.days, 0.5);
  assert.ok(getRepairCostCr(db, session.state.ship) > 0);
});
check('戰鬥中要 500 m 內才給對接，程序 5 秒，期間仍會受擊', () => {
  const { session, world } = nearStation(1200);
  world.spawnPirates(1);
  session.step(DT, IDLE_INPUT);
  assert.equal(world.station?.offer, null);
  world.player.position.z = -450;
  session.step(DT, IDLE_INPUT);
  assert.equal(world.station?.offer, 'combat');
  world.requestDock();
  const start = world.simTimeS;
  for (let i = 0; i < 60; i++) session.step(DT, IDLE_INPUT);
  world.player.receiveCollision(50, 0.5, 'aft');
  assert.ok(world.player.shield < world.player.shieldMax);
  flySession(session, 10, () => session.mode === 'docked');
  near(world.simTimeS - start, 5, 0.1, '對接時間');
});
check('通緝犯被拒絕並倒數；繳清罰款後可以降落，錢不夠會記帳', () => {
  const { session, world } = nearStation(1000);
  session.state.tags.push(TAG_WANTED);
  session.step(DT, IDLE_INPUT);
  assert.ok(world.station?.refuseLeftS !== null);
  world.requestDock();
  assert.equal(world.station?.docking, null);
  world.station?.payFine();
  assert.equal(session.state.moneyCr, -50000);
  session.step(DT, IDLE_INPUT);
  assert.equal(world.station?.offer, 'normal');
});
check('撞太空站兩次成為通緝犯，每次罰款', () => {
  const { session, world } = nearStation(300);
  const p = world.player;
  for (let i = 0; i < 2; i++) {
    p.position = { x: 0, y: -30, z: -130 };
    p.speedMps = 60;
    p.velocity = { x: 0, y: 0, z: 60 };
    p.rotation = quatLookDirection({ x: 0, y: 0, z: 1 });
    p.throttle = 0.24;
    for (let t = 0; t < 1; t += DT) session.step(DT, IDLE_INPUT);
  }
  assert.equal(session.state.moneyCr, 50000);
  assert.ok(session.state.tags.includes(TAG_WANTED));
  assert.ok(p.alive);
});
check('安全區內不生成遭遇', () => {
  const { session, world } = nearStation(2500);
  flySession(session, 120, () => world.pirates.size > 0);
  assert.equal(world.pirates.size, 0);
});
check('被擊毀後可回到上次起飛前的狀態', () => {
  const { session, world } = nearStation(4000);
  session.state.moneyCr = 1;
  world.player.receiveCollision(99999, 0, 'front');
  flySession(session, 5, () => session.mode === 'dead');
  assert.equal(session.mode, 'dead');
  session.restoreFromPort();
  assert.equal(session.mode, 'docked');
  assert.equal(session.state.moneyCr, 150000);
  assert.equal(session.state.ship.compartments.front?.armor, 300);
});

console.log('[買賣與改裝]');
check('行情維持在 ±15% 內，同一站立刻買賣必虧', () => {
  const { state } = new GameSession(db, 7);
  for (let i = 0; i < 400; i++) {
    advanceMarket(db, state.market, 0.5);
    for (const id of db.getCommodityIds()) {
      assert.ok(Math.abs(state.market.ratios[id] - 1) <= 0.15 + 1e-9, id);
      assert.ok(getSellPriceCr(db, state, id) < getBuyPriceCr(db, state, id), id);
    }
  }
});
check('開局資金約可買 10 櫃食品；錢不夠或空間不足時不成交', () => {
  const { state } = new GameSession(db, 7);
  const n = getMaxBuy(db, state, 'food');
  assert.ok(n >= 8 && n <= 12, `得到 ${n} 櫃`);
  assert.equal(buyCommodity(db, state, 'food', n + 1), false);
  assert.equal(buyCommodity(db, state, 'food', n), true);
  assert.equal(countContainers(state.ship), n);
  assert.ok(state.moneyCr >= 0);
  state.moneyCr = 1e9;
  assert.equal(buyCommodity(db, state, 'food', getFreeContainers(db, state.ship) + 1), false);
  sellAll(db, state);
  assert.equal(countContainers(state.ship), 0);
});
const swap = (slot: number, weaponId: string | null): OutfitChange => ({ kind: 'weapon', compartment: 'front', slot, weaponId });
const AFTERBURNER: OutfitChange = { kind: 'equipment', compartment: 'aft', equipmentId: 'afterburner', install: true };
check('換兩門機砲後前艙剩約 2 櫃（GDD 附錄 A），舊雷射折抵六成', () => {
  const { state } = new GameSession(db, 7);
  assert.equal(applyOutfit(db, state, swap(0, 'autocannon_small')), false, '15 萬買不起');
  state.moneyCr = 2_000_000;
  assert.equal(quoteOutfit(db, state, swap(0, 'autocannon_small')).costCr, 990000 - 360000);
  assert.ok(applyOutfit(db, state, swap(0, 'autocannon_small')) && applyOutfit(db, state, swap(1, 'autocannon_small')));
  assert.equal(getFreeVolumeL(db, state.ship, 'front'), 5000 - 2570);
  assert.equal(state.ship.compartments.front?.slots[0].ammo, 240);
});
check('貨物塞滿時裝不下後燃器，賣掉貨後可以裝', () => {
  const { state } = new GameSession(db, 7);
  state.moneyCr = 1e9;
  buyCommodity(db, state, 'food', getFreeContainers(db, state.ship));
  assert.equal(quoteOutfit(db, state, AFTERBURNER).problem, 'no_space');
  sellAll(db, state);
  assert.ok(applyOutfit(db, state, AFTERBURNER));
  assert.equal(new ShipSim(db, 'p', 'hauler_starter', true, state.ship).hasAfterburner, true);
});
check('改裝廠電力試算符合 GDD 附錄 A-5', () => {
  const { state } = new GameSession(db, 7);
  state.moneyCr = 1e9;
  near(getPowerBudget(db, state.ship).firingNetE, 100 - 10 - 5 - 56, 0.01, '雷射連射');
  applyOutfit(db, state, AFTERBURNER);
  near(getPowerBudget(db, state.ship).afterburnerNetE ?? 0, -60, 0.01, '後燃器');
});
check('欠債時仍可賣設備還錢', () => {
  const { state } = new GameSession(db, 7);
  state.moneyCr = -400000;
  assert.ok(applyOutfit(db, state, swap(0, null)));
  assert.equal(state.moneyCr, -40000);
});

console.log(`\n全部通過：${passed} 項`);
