/**
 * Node.js 自動戰鬥平衡驗證腳本（不依賴任何瀏覽器或 Three.js）。
 * 直接讀取 data/*.json 並使用 src/sim/ 的真實模擬邏輯，
 * 驗證 GDD 第四章 1-1 節與附錄 A 的關鍵目標：
 *   1. 初始貨船（T1 雷射 ×2）打爆最低階海盜船前艙（命中率 35%）→ 目標約 30~45 秒
 *   2. 最低階海盜船（機砲 ×2）打爆初始貨船前艙（命中率 35%）→ 目標約 25~35 秒、跌破 35% 閾值約 15~20 秒
 *   3. 後燃器單開／後燃器＋雷射連射的電容見底時間 → 目標約 16 秒／約 9 秒
 */

import fs from 'node:fs';
import path from 'node:path';
import { DataDB } from '../src/sim/data_db.ts';
import { SeededRng } from '../src/sim/rng.ts';
import { ShipSim } from '../src/sim/ship_sim.ts';
import type { GameDataBundle, ShipControlInput } from '../src/sim/types.ts';

function loadBundleFromDisk(): GameDataBundle {
  const dataDir = path.resolve(process.cwd(), 'data');
  const readJson = (relPath: string) =>
    JSON.parse(fs.readFileSync(path.join(dataDir, relPath), 'utf-8'));

  return {
    ships: {
      hauler_starter: readJson('ships/hauler_starter.json'),
      pirate_basic: readJson('ships/pirate_basic.json'),
    },
    weapons: readJson('weapons.json'),
    equipment: readJson('equipment.json'),
    power: readJson('power.json'),
    effects: readJson('effects.json'),
    target_practice: readJson('target_practice.json'),
  };
}

const IDLE_INPUT: ShipControlInput = {
  throttleAxis: 0,
  yawAxis: 0,
  pitchAxis: 0,
  rollAxis: 0,
  afterburner: false,
  firePrimary: false,
  toggleFlightAssistJustPressed: false,
  switchWeaponJustPressed: false,
};

const DT = 1 / 60;

interface DuelSummary {
  avgKillTimeS: number;
  avgShieldDownS: number;
  avgThresholdBreachS: number;
  avgShotsFired: number;
  ammoDepletedCount: number;
}

function runDuelMonteCarlo(
  db: DataDB,
  attackerShipId: string,
  weaponId: string,
  defenderShipId: string,
  hitRate: number,
  trials: number,
): DuelSummary {
  let totalKillS = 0;
  let totalShieldDownS = 0;
  let totalThresholdS = 0;
  let totalShots = 0;
  let ammoDepleted = 0;

  for (let i = 0; i < trials; i++) {
    const rng = new SeededRng(1000 + i);
    const attacker = new ShipSim(db, 'atk', attackerShipId, true);
    const defender = new ShipSim(db, 'def', defenderShipId, false);
    attacker.activeWeaponId = weaponId;

    const thresholdArmor = defender.armorMax.front * db.getShip(defenderShipId).armor_safety_threshold_ratio;
    let t = 0;
    let shieldDownS = -1;
    let thresholdS = -1;
    let shotsFired = 0;

    // 模擬戰鬥中全力機動＋持續開火
    const combatInput: ShipControlInput = {
      ...IDLE_INPUT,
      throttleAxis: 1,
      yawAxis: 0.7,
      firePrimary: true,
    };

    while (defender.alive && t < 180) {
      t += DT;
      const fired = attacker.step(DT, combatInput);
      // 防守方護盾回充
      const shieldGen = db.getEquipment('shield_generator_small');
      defender.timeSinceLastHitS += DT;
      if (defender.shield < defender.shieldMax && defender.timeSinceLastHitS >= (shieldGen.regen_delay_s ?? 2)) {
        defender.shield = Math.min(defender.shieldMax, defender.shield + (shieldGen.regen_points_per_s ?? 10) * DT);
      }

      for (const proj of fired) {
        shotsFired++;
        if (rng.next() <= hitRate) {
          const weapon = db.getWeapon(proj.weaponId);
          defender.receiveHit(weapon, 'front');
          if (shieldDownS < 0 && defender.shield <= 0) {
            shieldDownS = t;
          }
          if (thresholdS < 0 && defender.armor.front <= thresholdArmor) {
            thresholdS = t;
          }
        }
      }

      const w = attacker.getActiveWeapon();
      if (w.magazine_rounds !== undefined && (attacker.ammoRemaining[weaponId] ?? 0) <= 0) {
        ammoDepleted++;
        break;
      }
    }

    totalKillS += t;
    totalShieldDownS += shieldDownS >= 0 ? shieldDownS : t;
    totalThresholdS += thresholdS >= 0 ? thresholdS : t;
    totalShots += shotsFired;
  }

  return {
    avgKillTimeS: totalKillS / trials,
    avgShieldDownS: totalShieldDownS / trials,
    avgThresholdBreachS: totalThresholdS / trials,
    avgShotsFired: totalShots / trials,
    ammoDepletedCount: ammoDepleted,
  };
}

function measureAfterburnerDuration(db: DataDB, shipId: string, alsoFireLaser: boolean): number {
  const ship = new ShipSim(db, 'ab_test', shipId, true);
  ship.activeWeaponId = 'laser_t1';
  let t = 0;
  while (t < 60) {
    t += DT;
    ship.step(DT, {
      ...IDLE_INPUT,
      afterburner: true,
      firePrimary: alsoFireLaser,
    });
    if (!ship.afterburnerActive) {
      return t;
    }
  }
  return t;
}

function main(): void {
  const db = new DataDB(loadBundleFromDisk());
  const TRIALS = 200;
  const HIT_RATE = 0.35;

  console.log('=== Privateer Neo — Node.js 戰鬥平衡自動驗證（200 場平均，命中率 35%）===\n');

  const haulerVsPirate = runDuelMonteCarlo(
    db,
    'hauler_starter',
    'laser_t1',
    'pirate_basic',
    HIT_RATE,
    TRIALS,
  );
  console.log('[1] 初始貨船（T1 雷射 ×2）→ 打海盜船前艙');
  console.log(`    剝盾時間：${haulerVsPirate.avgShieldDownS.toFixed(1)} 秒（GDD 目標約 10 秒）`);
  console.log(`    擊毀時間：${haulerVsPirate.avgKillTimeS.toFixed(1)} 秒（GDD 目標 30~45 秒）`);
  console.log(`    平均射擊：${Math.round(haulerVsPirate.avgShotsFired)} 發\n`);

  const pirateVsHauler = runDuelMonteCarlo(
    db,
    'pirate_basic',
    'autocannon_small',
    'hauler_starter',
    HIT_RATE,
    TRIALS,
  );
  console.log('[2] 海盜船（小型機砲 ×2）→ 打初始貨船前艙');
  console.log(`    跌破 35% 安全閾值：${pirateVsHauler.avgThresholdBreachS.toFixed(1)} 秒（GDD 目標 15~20 秒）`);
  console.log(`    擊毀時間：${pirateVsHauler.avgKillTimeS.toFixed(1)} 秒（GDD 目標約 27 秒）`);
  console.log(`    平均耗彈：${Math.round(pirateVsHauler.avgShotsFired)} 發 / 480 發\n`);

  const abOnly = measureAfterburnerDuration(db, 'hauler_starter', false);
  const abAndLaser = measureAfterburnerDuration(db, 'hauler_starter', true);
  const pirateAb = measureAfterburnerDuration(db, 'pirate_basic', false);
  console.log('[3] 後燃器電容見底時間');
  console.log(`    初始貨船單開後燃器：${abOnly.toFixed(1)} 秒（GDD 驗算約 16 秒）`);
  console.log(`    初始貨船後燃器＋T1×2：${abAndLaser.toFixed(1)} 秒（GDD 驗算約 9 秒）`);
  console.log(`    海盜船單開後燃器：${pirateAb.toFixed(1)} 秒（GDD 驗算約 8 秒）`);
}

main();
