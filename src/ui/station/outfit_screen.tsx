import { useState } from 'react';
import { getFreeContainers, getFreeVolumeL } from '../../sim/cargo.ts';
import type { DataDB } from '../../sim/data_db.ts';
import { applyOutfit, getPowerBudget, quoteOutfit, type OutfitChange } from '../../sim/outfit.ts';
import {
  getCompartment,
  getLoadClass,
  getLoadRatio,
  getTotalMassU,
  type ShipInstance,
} from '../../sim/ship_instance.ts';
import { formatCr, type StationScreenProps } from './station_app.tsx';

function signed(n: number): string {
  return `${n > 0 ? '+' : ''}${Math.round(n)} E/s`;
}

function shipStats(db: DataDB, ship: ShipInstance): Array<[string, string]> {
  const b = getPowerBudget(db, ship);
  return [
    ['總重', `${(getTotalMassU(db, ship) / 10000).toFixed(1)} 噸`],
    ['負載', `${db.text(getLoadClass(db, ship).name_key)} ${Math.round(getLoadRatio(db, ship) * 100)}%`],
    ['剩餘貨櫃空間', `${getFreeContainers(db, ship)} 櫃`],
    ['巡航淨出力', signed(b.cruiseNetE)],
    ['連續開火淨出力', signed(b.firingNetE)],
    ['滿電可連射', b.firingEnduranceS === null ? '不會見底' : `${Math.round(b.firingEnduranceS)} 秒`],
    ['全速＋後燃器', b.afterburnerNetE === null ? '未安裝' : signed(b.afterburnerNetE)],
  ];
}

/** 改裝廠：換武器與裝後燃器。滑過或聚焦選項時，右側對照改裝前後的數值 */
export function OutfitScreen({ db, session, refresh }: StationScreenProps) {
  const { state } = session;
  const { ship } = state;
  const [preview, setPreview] = useState<OutfitChange | null>(null);
  const market = db.getMarket();
  const now = shipStats(db, ship);
  const next = preview ? shipStats(db, quoteOutfit(db, state, preview).ship) : now;

  const option = (key: string, label: string, detail: string, active: boolean, change: OutfitChange) => {
    const quote = quoteOutfit(db, state, change);
    const price =
      quote.problem === 'no_space'
        ? '空間不足'
        : quote.costCr >= 0
          ? formatCr(quote.costCr)
          : `退 ${formatCr(-quote.costCr)}`;
    return (
      <button
        key={key}
        className={`outfit-option ${active ? 'active' : ''}`}
        aria-pressed={active}
        aria-disabled={active || quote.problem !== null}
        onMouseEnter={() => setPreview(change)}
        onMouseLeave={() => setPreview(null)}
        onFocus={() => setPreview(change)}
        onBlur={() => setPreview(null)}
        onClick={() => {
          if (active) return;
          if (applyOutfit(db, state, change)) setPreview(null);
          refresh();
        }}
      >
        <strong>{label}</strong>
        <small>{detail}</small>
        <span className={quote.problem && !active ? 'bad' : ''}>
          {active ? '使用中' : quote.problem === 'no_money' ? `${price}（錢不夠）` : price}
        </span>
      </button>
    );
  };

  return (
    <div className="screen outfit">
      <div>
        <div className="screen-head">
          <h2>改裝廠</h2>
          <p>拆下的裝備以新品價 {Math.round(market.outfit_trade_in_ratio * 100)}% 折抵，標價已扣除。</p>
        </div>
        {db.getShip(ship.shipId).compartments.map((cfg) =>
          getCompartment(ship, cfg.id).slots.map((slot, i) => (
            <section key={`${cfg.id}-${i}`} className="outfit-row">
              <h3>
                {db.text(`COMP_${cfg.id.toUpperCase()}`)}掛點 {i + 1}
              </h3>
              <div className="outfit-options">
                {market.outfit_weapons.map((id) => {
                  const w = db.getWeapon(id);
                  const ammo = w.magazine_rounds ? `，彈倉 ${w.magazine_rounds} 發` : '';
                  return option(
                    id,
                    db.text(w.name_key),
                    `${w.volume_l} L，${(w.mass_u / 10).toLocaleString()} kg，每發 ${w.energy_per_shot_e} E${ammo}`,
                    slot.weaponId === id,
                    { kind: 'weapon', compartment: cfg.id, slot: i, weaponId: id },
                  );
                })}
                {option('none', '空掛點', '拆下武器', slot.weaponId === null, {
                  kind: 'weapon',
                  compartment: cfg.id,
                  slot: i,
                  weaponId: null,
                })}
              </div>
            </section>
          )),
        )}
        {market.outfit_equipment.map(({ id, compartment }) => {
          const e = db.getEquipment(id);
          const installed = getCompartment(ship, compartment).equipment.includes(id);
          const change = (install: boolean): OutfitChange => ({ kind: 'equipment', compartment, equipmentId: id, install });
          return (
            <section key={id} className="outfit-row">
              <h3>
                {db.text(`COMP_${compartment.toUpperCase()}`)}設備（剩 {getFreeVolumeL(db, ship, compartment).toLocaleString()} L）
              </h3>
              <div className="outfit-options">
                {option(
                  id,
                  db.text(e.name_key),
                  `${e.volume_l} L，${(e.mass_u / 10).toLocaleString()} kg，耗電 ${e.energy_e_per_s ?? 0} E/s`,
                  installed,
                  change(true),
                )}
                {option('none', '不安裝', '拆下設備', !installed, change(false))}
              </div>
            </section>
          );
        })}
      </div>
      <aside className="panel">
        <h2>{preview ? '改裝後' : '目前數值'}</h2>
        <dl className="stat-list">
          {next.map(([label, value], i) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className={value !== now[i][1] ? 'changed' : ''}>{value}</dd>
            </div>
          ))}
        </dl>
      </aside>
    </div>
  );
}
