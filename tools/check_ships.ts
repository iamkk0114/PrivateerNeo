import fs from 'node:fs';
import path from 'node:path';
import { assembleShip, buildShip, type ShipGalleryConfig } from '../src/render/ships/ship_catalog.ts';

/** 檢查展示頁的每艘船：面數上限，以及固定砲口與砲塔（靜止朝向）會不會打到自己 */
const MAX_TRIANGLES = 5500;
const file = path.resolve(import.meta.dirname, '../data/ship_gallery.json');
const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as ShipGalleryConfig;
let failed = false;
for (const ship of cfg.groups.flatMap((g) => g.ships)) {
  const b = assembleShip(ship);
  const blocked = b.blockedMuzzles();
  const tris = buildShip(cfg, ship).getAttribute('position').count / 3;
  const bad = blocked.length > 0 || tris > MAX_TRIANGLES;
  failed ||= bad;
  console.log(`${bad ? '✗' : '✓'} ${ship.name}：${tris} 面，砲口 ${b.muzzleCount} 個，擋住 ${blocked.length} 個`);
  for (const line of blocked) console.log(`    ${line}`);
}
process.exitCode = failed ? 1 : 0;
