import { cargoValueCr, getFreeContainers, totalCargo } from '../sim/cargo.ts';
import { lengthVec3, subVec3 } from '../sim/math.ts';
import { POWER_CHANNELS } from '../sim/power_system.ts';
import { getLoadRatio } from '../sim/ship_instance.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { MfdPage } from './mfd.ts';
import { renderShipDiagram } from './ship_diagram.ts';

export function row(label: string, value: string, cls = ''): string {
  return `<div class="mfd-row ${cls}"><span>${label}</span><span>${value}</span></div>`;
}

function shipPage(world: WorldSim): string {
  const p = world.player;
  const db = world.db;
  return `
    <div class="mfd-split">
      ${renderShipDiagram(p, db)}
      <div class="mfd-col">
        ${row('護盾', `${Math.round(p.shield)}/${Math.round(p.shieldMax)}`)}
        ${(['front', 'port', 'starboard', 'aft'] as const)
          .map((id) =>
            row(db.text(`COMP_${id.toUpperCase()}`), `${Math.round(p.armor[id])}/${Math.round(p.armorMax[id])}`),
          )
          .join('')}
        ${row('負載', `${db.text(p.loadClass.name_key)} ${Math.round(getLoadRatio(db, p.instance) * 100)}%`)}
      </div>
    </div>`;
}

function energyPage(world: WorldSim): string {
  const { power } = world.player;
  const db = world.db;
  const modes = power
    .getModeIds()
    .map(
      (id) =>
        `<span class="mode-chip ${id === power.priorityMode ? 'active' : ''}">${db.text(`MODE_${id.toUpperCase()}`)}</span>`,
    )
    .join('');
  const channels = POWER_CHANNELS.map((ch) => {
    const { demandEPerS, ratio } = power.channels[ch];
    const active = demandEPerS > 0.05;
    const pct = active ? Math.round(ratio * 100) : 0;
    return `
      <div class="supply-row ${active && pct < 99 ? 'short' : ''}">
        <span>${db.text(`CHANNEL_${ch.toUpperCase()}`)}</span>
        <div class="supply-bar"><div style="width:${pct}%"></div></div>
        <span>${active ? `${Math.round(demandEPerS)} E/s` : '—'}</span>
      </div>`;
  }).join('');
  const net = power.netOutputEPerS;
  return `
    <div class="mode-chips">${modes}</div>
    ${channels}
    ${row('淨出力', `${net >= 0 ? '+' : ''}${net.toFixed(0)} E/s`, net < 0 ? 'warn' : '')}`;
}

function weaponsPage(world: WorldSim): string {
  const p = world.player;
  const db = world.db;
  if (p.mounts.length === 0) return `<div class="hud-muted">${db.text('FIRE_GROUP_NONE')}</div>`;
  const group = p.fireGroup === 'all' ? 'FIRE_GROUP_ALL' : db.getWeapon(p.fireGroup).name_key;
  return (
    row('火力群組 (F)', db.text(group)) +
    p.mounts
      .map((m, i) =>
        row(
          `${i + 1}. ${db.text(m.config.name_key)}`,
          m.config.magazine_rounds !== undefined
            ? `${m.slot.ammo}/${m.config.magazine_rounds} 發`
            : `${m.config.energy_per_shot_e} E/發`,
          p.isMountActive(m) ? (p.mountHasAmmo(m) ? '' : 'warn') : 'dim',
        ),
      )
      .join('')
  );
}

function targetPage(world: WorldSim): string {
  const nearest = world.getNearestTarget();
  if (!nearest) return '<div class="hud-muted">雷達範圍內沒有目標</div>';
  const t = nearest.ship;
  const db = world.db;
  const p = world.player;
  const relSpeed = Math.hypot(
    t.velocity.x - p.velocity.x,
    t.velocity.y - p.velocity.y,
    t.velocity.z - p.velocity.z,
  );
  return `
    <div class="mfd-split">
      ${renderShipDiagram(t, db)}
      <div class="mfd-col">
        ${row(db.text(db.getShip(t.shipId).name_key), '')}
        ${row('距離', `${Math.round(nearest.distanceM)} m`)}
        ${row('相對速度', `${Math.round(relSpeed)} m/s`)}
        ${row('護盾', `${Math.round(t.shield)}/${Math.round(t.shieldMax)}`)}
      </div>
    </div>`;
}

function cargoPage(world: WorldSim): string {
  const { instance } = world.player;
  const db = world.db;
  const rows = Object.entries(totalCargo(instance))
    .map(([id, n]) => row(db.text(db.getCommodity(id).name_key), `${n} 櫃`))
    .join('');
  return `
    ${rows || '<div class="hud-muted">貨艙是空的</div>'}
    ${row('剩餘空間', `${getFreeContainers(db, instance)} 櫃`, 'dim')}
    ${row('估計總值', `${cargoValueCr(db, instance).toLocaleString()} Cr`, 'dim')}
    <button class="mfd-btn" data-command="jettison">拋棄一櫃 (B)</button>`;
}

function commsPage(world: WorldSim): string {
  const db = world.db;
  const ai = world.getHailingPirate();
  const hail = ai
    ? `<div class="hail-box">
        <div>勒索：${ai.demandCr.toLocaleString()} Cr 的貨，剩 ${Math.ceil(ai.hailLeftS)} 秒</div>
        <button class="mfd-btn" data-command="comply">交貨 (Y)</button>
        <button class="mfd-btn danger" data-command="refuse">拒絕 (U)</button>
      </div>`
    : '';
  const log = world.events
    .filter((e) => e.kind === 'comm')
    .slice(0, 4)
    .map((e) => `<div class="comm-line">「${db.text(e.key, formatParams(e.params))}」</div>`)
    .join('');
  return hail + (log || (hail ? '' : '<div class="hud-muted">沒有通訊</div>'));
}

function navPage(world: WorldSim): string {
  const db = world.db;
  const selected = world.getSelectedNav().id;
  const rows = db
    .getSystem()
    .nav_points.map((n) => {
      const km = lengthVec3(subVec3(n.position_m, world.player.position)) / 1000;
      return `<div class="nav-row ${n.id === selected ? 'active' : ''}" data-command="nav:${n.id}">
        <span>${db.text(n.name_key)}</span><span>${km.toFixed(1)} km</span></div>`;
    })
    .join('');
  return `${rows}<div class="hud-muted">N 切換導航點</div>`;
}

/** 數字加上千分位，方便閱讀金額 */
export function formatParams(
  params: Record<string, string | number>,
): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(params).map(([k, v]) => [k, typeof v === 'number' ? v.toLocaleString() : v]),
  );
}

export const LEFT_PAGES: MfdPage[] = [
  { id: 'ship', title: '船艦', render: shipPage },
  { id: 'energy', title: '能量', render: energyPage },
  { id: 'weapons', title: '武器', render: weaponsPage },
  { id: 'cargo', title: '貨艙', render: cargoPage },
];

export const RIGHT_PAGES: MfdPage[] = [
  { id: 'target', title: '目標', render: targetPage },
  { id: 'comms', title: '通訊', render: commsPage },
  { id: 'nav', title: '導航', render: navPage },
];
