import { countContainers, getFreeContainers } from '../../sim/cargo.ts';
import { getLoadClass, getLoadRatio, listEquipment } from '../../sim/ship_instance.ts';
import { getAmmoCostCr, getRepairCostCr, refillAmmo, repairAll } from '../../sim/shop.ts';
import { formatCr, type StationScreenProps } from './station_app.tsx';

/** 停機坪右側的船艦狀態與整補；左邊的 3D 場景在 hangar_stage.tsx */
export function HangarScreen({ db, session, refresh }: StationScreenProps) {
  const { state } = session;
  const { ship } = state;
  const cfg = db.getShip(ship.shipId);
  const repairCost = getRepairCostCr(db, ship);
  const ammoCost = getAmmoCostCr(db, ship);
  const weapons = Object.values(ship.compartments)
    .flatMap((c) => c.slots)
    .map((s) => (s.weaponId ? db.text(db.getWeapon(s.weaponId).name_key) : '空掛點'));

  return (
    <section className="panel">
      <h2>{db.text(cfg.name_key)}</h2>
      <dl className="stat-list">
        {cfg.compartments.map((c) => {
          const armor = ship.compartments[c.id]?.armor ?? 0;
          return (
            <div key={c.id}>
              <dt>{db.text(`COMP_${c.id.toUpperCase()}`)}裝甲</dt>
              <dd className={armor < c.armor * cfg.armor_safety_threshold_ratio ? 'bad' : ''}>
                {Math.round(armor)} / {c.armor}
              </dd>
            </div>
          );
        })}
        <div>
          <dt>武器</dt>
          <dd>{weapons.join('、')}</dd>
        </div>
        <div>
          <dt>後燃器</dt>
          <dd>{listEquipment(ship).includes('afterburner') ? '已安裝' : '未安裝'}</dd>
        </div>
        <div>
          <dt>貨艙</dt>
          <dd>
            {countContainers(ship)} 櫃（還能裝 {getFreeContainers(db, ship)} 櫃）
          </dd>
        </div>
        <div>
          <dt>負載</dt>
          <dd>
            {db.text(getLoadClass(db, ship).name_key)} {Math.round(getLoadRatio(db, ship) * 100)}%
          </dd>
        </div>
      </dl>
      <div className="action-row">
        <button
          disabled={repairCost === 0 || state.moneyCr < repairCost}
          onClick={() => {
            repairAll(db, state);
            refresh();
          }}
        >
          {repairCost === 0 ? '裝甲完好' : `修復裝甲 ${formatCr(repairCost)}`}
        </button>
        <button
          disabled={ammoCost === 0 || state.moneyCr < ammoCost}
          onClick={() => {
            refillAmmo(db, state);
            refresh();
          }}
        >
          {ammoCost === 0 ? '彈藥已滿' : `補滿彈藥 ${formatCr(ammoCost)}`}
        </button>
      </div>
    </section>
  );
}
