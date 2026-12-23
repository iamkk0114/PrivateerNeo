/**
 * 完整一輪的自動試玩：起飛 → 飛向導航點 → 遭遇海盜 → 打贏或逃走 → 撿貨 → 降落 → 賣貨 → 改裝 → 再出發。
 * 用和真人相同的輸入與規則，確認流程走得完，並統計每趟時間、收入與死亡率。
 */
import { countContainers } from '../src/sim/cargo.ts';
import type { DataDB } from '../src/sim/data_db.ts';
import { GameSession } from '../src/sim/game_session.ts';
import { buyCommodity, getMaxBuy, sellAll } from '../src/sim/market.ts';
import { applyOutfit, type OutfitChange } from '../src/sim/outfit.ts';
import { refillAmmo, repairAll } from '../src/sim/shop.ts';
import type { ShipControlInput, Vec3 } from '../src/sim/types.ts';
import type { WorldSim } from '../src/sim/world_sim.ts';
import { PlayerBot, distanceTo } from './bot.ts';
import { loadDbFromDisk } from './load_data.ts';

const DT = 1 / 60;
const GAMES = 6;
const TRIPS = 6;
const TRIP_LIMIT_S = 900;

type Policy = 'fight' | 'comply' | 'escape';

interface TripResult {
  seconds: number;
  incomeCr: number;
  died: boolean;
  events: string[];
}

/** 改裝目標：先裝後燃器，再逐門換機砲 */
const UPGRADES: OutfitChange[] = [
  { kind: 'equipment', compartment: 'aft', equipmentId: 'afterburner', install: true },
  { kind: 'weapon', compartment: 'front', slot: 0, weaponId: 'autocannon_small' },
  { kind: 'weapon', compartment: 'front', slot: 1, weaponId: 'autocannon_small' },
];

function nearestContainer(world: WorldSim): Vec3 | null {
  let best: Vec3 | null = null;
  for (const c of world.containers) {
    if (distanceTo(world, c.position) > 1500) continue;
    if (!best || distanceTo(world, c.position) < distanceTo(world, best)) best = c.position;
  }
  return best;
}

function pilot(world: WorldSim, bot: PlayerBot, policy: Policy, goHome: boolean): ShipControlInput {
  const attacked = [...world.pirates.values()].some((a) => a.state === 'attack' || a.state === 'break_off');
  if (world.getHailingPirate()) {
    if (policy === 'comply' && countContainers(world.player.instance) > 0) world.complyWithHail();
    else if (policy === 'fight' || attacked) world.refuseHail();
  }
  if (attacked) {
    if (policy === 'fight') return bot.fight(world, DT);
    // 閒置時開始充能，就緒後再按一次啟動
    if (world.player.jumpPhase !== 'charging') {
      world.player.power.priorityMode = 'maneuver';
      world.pressJump();
    }
    return bot.flee(world, true);
  }
  const station = world.station!;
  if (goHome) {
    if (station.offer && !station.docking) world.requestDock();
    return bot.flyTo(world, { x: 0, y: -30, z: -400 }, 1);
  }
  const container = nearestContainer(world);
  if (container) return bot.flyTo(world, container, distanceTo(world, container) > 300 ? 0.5 : 0.22);
  const field = world.db.getSystem().nav_points.find((n) => n.id === 'drift_field')!.position_m;
  return bot.flyTo(world, field, distanceTo(world, field) > 1500 ? 1 : 0.4);
}

function flyTrip(db: DataDB, session: GameSession, seed: number, policy: Policy): TripResult {
  const bot = new PlayerBot(seed);
  const beforeBuyCr = session.state.moneyCr;
  // 打算付過路費的人得先帶點貨，空船遇到海盜會直接被攻擊
  if (policy === 'comply') buyCommodity(db, session.state, 'food', Math.min(6, getMaxBuy(db, session.state, 'food')));
  const moneyBefore = session.state.moneyCr;
  const world = session.launch();
  world.selectNav('drift_field');
  const events: string[] = [];
  let lastEvent = 0;
  let t = 0;
  let collectS = 0;
  for (; t < TRIP_LIMIT_S && session.mode === 'flight'; t += DT) {
    const field = world.db.getSystem().nav_points.find((n) => n.id === 'drift_field')!.position_m;
    if (distanceTo(world, field) < 1500) collectS += DT;
    const cleared = collectS > 5 && !nearestContainer(world);
    const goHome = world.pirates.size === 0 && (cleared || collectS > 150);
    session.step(DT, pilot(world, bot, policy, goHome));
    for (const e of world.events) {
      if (e.id <= lastEvent) continue;
      lastEvent = e.id;
      events.push(e.key);
    }
  }
  const died = session.mode !== 'docked';
  const cargoCostCr = beforeBuyCr - moneyBefore;
  if (!died) sellAll(db, session.state);
  const incomeCr = died ? 0 : session.state.moneyCr - moneyBefore - cargoCostCr;
  return { seconds: t, incomeCr, died, events };
}

function run(db: DataDB, policy: Policy): void {
  let deaths = 0;
  let trips = 0;
  let timeS = 0;
  let income = 0;
  let encounters = 0;
  let timeouts = 0;
  const upgradeTrip: number[][] = UPGRADES.map(() => []);
  for (let g = 0; g < GAMES; g++) {
    const session = new GameSession(db, 1000 + g * 37);
    let bought = 0;
    for (let trip = 1; trip <= TRIPS; trip++) {
      const r = flyTrip(db, session, g * 100 + trip, policy);
      trips++;
      timeS += r.seconds;
      income += r.incomeCr;
      if (r.events.includes('SYS_CONTACT')) encounters++;
      if (r.died) {
        if (session.mode === 'flight') timeouts++;
        else deaths++;
        session.restoreFromPort();
        continue;
      }
      repairAll(db, session.state);
      refillAmmo(db, session.state);
      while (bought < UPGRADES.length && applyOutfit(db, session.state, UPGRADES[bought])) {
        upgradeTrip[bought].push(trip);
        bought++;
      }
    }
  }
  const avg = (a: number[]): string =>
    a.length ? `${a.length}/${GAMES} 局，平均第 ${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1)} 趟` : '沒人買到';
  console.log(
    `${policy.padEnd(7)} 每趟 ${(timeS / trips / 60).toFixed(1)} 分  平均收入 ${Math.round(income / trips).toLocaleString()} Cr  遇敵 ${encounters}/${trips}  死亡 ${deaths}  逾時 ${timeouts}`,
  );
  console.log(`        後燃器：${avg(upgradeTrip[0])}；第一門機砲：${avg(upgradeTrip[1])}`);
}

const db = await loadDbFromDisk();
const picked = process.argv.slice(2) as Policy[];
console.log(`=== 完整一輪自動試玩（每種打法 ${GAMES} 局、每局 ${TRIPS} 趟）===`);
for (const policy of ['fight', 'comply', 'escape'] as const) {
  if (picked.length === 0 || picked.includes(policy)) run(db, policy);
}
