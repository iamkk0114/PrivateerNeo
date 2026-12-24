import fs from 'node:fs';
import path from 'node:path';
import { assembleShip, buildShip } from '../src/render/ships/ship_catalog.ts';
import type { ShipConfig, ShipGalleryConfig } from '../src/sim/types.ts';

/** 受擊範圍占模型外框的比例；天線、滑橇這類細件可以露在外面 */
const HIT_BOX_RATIO = [0.7, 1.05] as const;
/** 資料裡的砲口與模型砲口的容許誤差（公尺） */
const MUZZLE_TOLERANCE_M = 0.05;

/** 檢查每艘船：面數上限、固定砲口與砲塔（靜止朝向）會不會打到自己、推力線是否左右偏離重心 */
const MAX_TRIANGLES = 5500;
/** 推力中心與重心的橫向差距上限（占船寬比例） */
const MAX_THRUST_OFFSET = 0.01;
const file = path.resolve(import.meta.dirname, '../data/ship_gallery.json');
const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as ShipGalleryConfig;
let failed = false;
for (const ship of cfg.groups.flatMap((g) => g.ships)) {
  const b = assembleShip(ship);
  const blocked = b.blockedMuzzles();
  const tris = buildShip(cfg, ship).getAttribute('position').count / 3;
  const { massX, thrustX, width } = b.balance();
  const offset = Math.abs(thrustX - massX) / width;
  const bad = blocked.length > 0 || offset > MAX_THRUST_OFFSET || tris > MAX_TRIANGLES;
  failed ||= bad;
  console.log(`${bad ? '✗' : '✓'} ${ship.name}：${tris} 面，砲口 ${b.muzzleCount} 個，擋住 ${blocked.length} 個，推力偏心 ${(offset * 100).toFixed(1)}%（推力 ${thrustX.toFixed(2)}、重心 ${massX.toFixed(2)}）`);
  for (const line of blocked) console.log(`    ${line}`);
}

// 遊戲裡的船：受擊範圍與砲口要對得上模型
const shipDir = path.resolve(import.meta.dirname, '../data/ships');
for (const name of fs.readdirSync(shipDir).filter((f) => f.endsWith('.json'))) {
  const ship = JSON.parse(fs.readFileSync(path.join(shipDir, name), 'utf8')) as ShipConfig;
  const model = cfg.groups.flatMap((g) => g.ships).find((s) => s.id === ship.model_id);
  const problems: string[] = [];
  if (!model) problems.push(`找不到模型「${ship.model_id}」`);
  else {
    const muzzles = assembleShip(model).muzzlePoints(model.length_m);
    const box = buildShip(cfg, model).boundingBox;
    if (!box) throw new Error('模型沒有外框');
    for (const k of ['x', 'y', 'z'] as const) {
      const ratio = ship.hit_half_extents_m[k] / box.max[k];
      if (ratio < HIT_BOX_RATIO[0] || ratio > HIT_BOX_RATIO[1]) problems.push(`受擊範圍 ${k} 是模型的 ${(ratio * 100).toFixed(0)}%`);
    }
    const hardpoints = ship.compartments.reduce((n, c) => n + c.hardpoints, 0);
    if (ship.muzzles_m.length !== hardpoints) problems.push(`砲口 ${ship.muzzles_m.length} 個，掛點 ${hardpoints} 個`);
    for (const m of ship.muzzles_m) {
      const near = Math.min(...muzzles.map((p) => Math.hypot(p.x - m.x, p.y - m.y, p.z - m.z)));
      if (!(near <= MUZZLE_TOLERANCE_M)) problems.push(`砲口 (${m.x}, ${m.y}, ${m.z}) 離模型砲口 ${near.toFixed(2)} 公尺`);
    }
  }
  failed ||= problems.length > 0;
  console.log(`${problems.length ? '✗' : '✓'} 遊戲資料 ${name}：${problems.join('；') || '受擊範圍與砲口都對上模型'}`);
}
process.exitCode = failed ? 1 : 0;
