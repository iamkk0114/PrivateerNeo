import fs from 'node:fs';
import path from 'node:path';
import { assembleShip, buildShip, type ShipGalleryConfig } from '../src/render/ships/ship_catalog.ts';

/** 檢查展示頁的每艘船：面數上限、固定砲口與砲塔（靜止朝向）會不會打到自己、推力線是否左右偏離重心 */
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
process.exitCode = failed ? 1 : 0;
