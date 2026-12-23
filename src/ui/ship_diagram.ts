import type { DataDB } from '../sim/data_db.ts';
import type { ShipSim } from '../sim/ship_sim.ts';
import type { CompartmentId } from '../sim/types.ts';

type DiagramCompartment = Exclude<CompartmentId, 'core'>;

/** 俯視圖四分區的多邊形（船頭朝上），viewBox 100×120 */
const SHAPES: Record<DiagramCompartment, { points: string; labelX: number; labelY: number }> = {
  front: { points: '50,8 66,30 66,44 34,44 34,30', labelX: 50, labelY: 34 },
  port: { points: '32,34 32,86 12,82 12,56', labelX: 22, labelY: 68 },
  starboard: { points: '68,34 68,86 88,82 88,56', labelX: 78, labelY: 68 },
  aft: { points: '34,74 66,74 70,104 30,104', labelX: 50, labelY: 93 },
};

const FLASH_S = 0.4;

function armorColor(ratio: number, safeRatio: number): string {
  if (ratio <= safeRatio) return '#ff5040';
  if (ratio <= (1 + safeRatio) / 2) return '#ffb648';
  return '#3fd8c4';
}

/** 分區裝甲俯視圖（SVG）：顏色代表剩餘裝甲、受擊分區閃白、外圈橢圓為護盾 */
export function renderShipDiagram(ship: ShipSim, db: DataDB): string {
  const safeRatio = db.getShip(ship.shipId).armor_safety_threshold_ratio;
  const zones = (Object.keys(SHAPES) as DiagramCompartment[]).map((id) => {
    const s = SHAPES[id];
    const max = ship.armorMax[id];
    const ratio = max > 0 ? ship.armor[id] / max : 0;
    const color = armorColor(ratio, safeRatio);
    const flashing = ship.lastHitCompartment === id && ship.timeSinceLastHitS < FLASH_S;
    return `
      <polygon points="${s.points}" fill="${flashing ? '#ffffff' : color}" fill-opacity="${flashing ? 0.9 : 0.18 + 0.4 * ratio}" stroke="${color}" stroke-width="1.4"/>
      <text x="${s.labelX}" y="${s.labelY}" class="diagram-pct">${Math.ceil(ratio * 100)}</text>`;
  });
  const shieldRatio = ship.shieldMax > 0 ? ship.shield / ship.shieldMax : 0;
  return `
    <svg class="ship-diagram" viewBox="0 0 100 114" aria-hidden="true">
      <rect x="34" y="46" width="32" height="26" fill="#22384e" stroke="#4b7292" stroke-width="0.8"/>
      ${zones.join('')}
      <ellipse cx="50" cy="58" rx="47" ry="54" fill="none" stroke="#58d8ff"
        stroke-width="${ship.shieldEnabled ? 2.2 : 1}" stroke-opacity="${(0.08 + 0.85 * shieldRatio).toFixed(2)}"
        ${ship.shieldEnabled ? '' : 'stroke-dasharray="4 4"'}/>
    </svg>`;
}
