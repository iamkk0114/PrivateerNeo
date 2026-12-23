/**
 * 遭遇戰統計：讓自動玩家用真正的飛行、射擊與海盜 AI 打很多場，
 * 看交戰時間、勝率與命中率是否接近 GDD 第四章 1-1 節的目標。
 */
import { addCargo } from '../src/sim/cargo.ts';
import type { DataDB } from '../src/sim/data_db.ts';
import { createShipInstance, createWeaponSlot, getCompartment } from '../src/sim/ship_instance.ts';
import { WorldSim } from '../src/sim/world_sim.ts';
import { PlayerBot } from './bot.ts';
import { loadDbFromDisk } from './load_data.ts';

const DT = 1 / 60;
const TRIALS = 40;

type Tactic = 'fight' | 'comply' | 'flee' | 'flee_afterburner' | 'flee_jump';

function makeWorld(db: DataDB, seed: number, weapon: string, afterburner: boolean): WorldSim {
  const instance = createShipInstance(db, 'hauler_starter');
  getCompartment(instance, 'front').slots = [0, 1].map(() => createWeaponSlot(db, weapon));
  if (afterburner) getCompartment(instance, 'aft').equipment.push('afterburner');
  addCargo(db, instance, 'food', 10);
  const world = new WorldSim(db, seed, instance);
  world.asteroids = [];
  world.player.throttle = 0.8;
  return world;
}

function run(db: DataDB, tactic: Tactic, weapon: string, pirates: number): void {
  const outcomes: Record<string, number> = {};
  let combatS = 0;
  let playerHits = 0;
  let playerShots = 0;
  let pirateHits = 0;
  let pirateShots = 0;
  let worstArmor = 0;
  for (let i = 0; i < TRIALS; i++) {
    const world = makeWorld(db, 100 + i, weapon, tactic === 'flee_afterburner');
    const bot = new PlayerBot(500 + i);
    world.spawnPirates(pirates);
    let firstHitS = -1;
    let lastHitId = 0;
    let lastProj = 0;
    let t = 0;
    for (; t < 240 && world.player.alive && world.pirates.size > 0; t += DT) {
      const attacking = [...world.pirates.values()].some((a) => a.state === 'attack' || a.state === 'break_off');
      if (world.getHailingPirate()) {
        if (tactic === 'comply') world.complyWithHail();
        else if (world.getNearestTarget()!.distanceM < 450) world.refuseHail();
      }
      if (tactic === 'flee_jump' && attacking && world.player.jumpPhase !== 'charging') {
        world.player.power.priorityMode = 'maneuver';
        world.pressJump();
      }
      const input =
        tactic === 'fight' && firstHitS < 0 && !attacking
          ? bot.flee(world, false)
          : tactic === 'fight'
            ? bot.fight(world, DT)
            : bot.flee(world, tactic === 'flee_afterburner' && attacking);
      world.step(DT, input);
      for (const p of world.projectiles) {
        if (p.id <= lastProj) continue;
        lastProj = p.id;
        if (p.ownerId === 'player') playerShots++;
        else pirateShots++;
      }
      for (const h of [...world.recentHits].reverse()) {
        if (h.id <= lastHitId) continue;
        lastHitId = h.id;
        if (firstHitS < 0) firstHitS = t;
        if (h.targetId === 'player') pirateHits++;
        else playerHits++;
      }
    }
    const key = !world.player.alive ? '玩家陣亡' : world.pirates.size > 0 ? '超時' : (world.events.find((e) => ['SYS_PIRATE_DESTROYED', 'SYS_PIRATE_JUMPED', 'PIRATE_GIVE_UP', 'PIRATE_ACCEPT', 'SYS_ESCAPED', 'SYS_JUMP_DONE'].includes(e.key))?.key ?? '其他');
    outcomes[key] = (outcomes[key] ?? 0) + 1;
    if (firstHitS >= 0) combatS += t - firstHitS;
    const { armor, armorMax } = world.player;
    worstArmor += Math.min(...(['front', 'port', 'starboard', 'aft'] as const).map((c) => armor[c] / armorMax[c]));
  }
  const pct = (a: number, b: number): string => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');
  console.log(
    `${tactic.padEnd(17)} ${weapon.padEnd(17)} 海盜×${pirates}  平均交戰 ${(combatS / TRIALS).toFixed(1)}s  命中 我${pct(playerHits, playerShots)}/敵${pct(pirateHits, pirateShots)}  最弱分區剩 ${pct(worstArmor, TRIALS)}  ${JSON.stringify(outcomes)}`,
  );
}

/** 可用「npm run sim:encounter -- 0 3」只跑指定組別，方便分開平行執行 */
const SCENARIOS: Array<[Tactic, string, number]> = [
  ['fight', 'laser_t1', 1],
  ['fight', 'autocannon_small', 1],
  ['fight', 'laser_t1', 2],
  ['comply', 'laser_t1', 1],
  ['flee', 'laser_t1', 1],
  ['flee_afterburner', 'laser_t1', 1],
  ['flee_jump', 'laser_t1', 1],
];

const db = await loadDbFromDisk();
const picked = process.argv.slice(2).map(Number);
console.log(`=== 遭遇戰統計（每組 ${TRIALS} 場）===`);
SCENARIOS.forEach(([tactic, weapon, pirates], i) => {
  if (picked.length === 0 || picked.includes(i)) run(db, tactic, weapon, pirates);
});
