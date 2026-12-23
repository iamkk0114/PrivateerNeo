import { countContainers, getFreeContainers } from '../../sim/cargo.ts';
import { getLoadClass, getLoadRatio, listEquipment } from '../../sim/ship_instance.ts';
import { getAmmoCostCr, getRepairCostCr, refillAmmo, repairAll } from '../../sim/shop.ts';
import { formatCr, type StationScreenProps } from './station_app.tsx';

/** 停機坪背景：以簡單幾何畫出機庫與停著的貨船 */
function HangarScene() {
  return (
    <svg className="hangar-scene" viewBox="0 0 800 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="hs-wall" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#101c2b" />
          <stop offset="1" stopColor="#1d3144" />
        </linearGradient>
        <linearGradient id="hs-floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#24384a" />
          <stop offset="1" stopColor="#0b131d" />
        </linearGradient>
      </defs>
      <rect width="800" height="420" fill="url(#hs-wall)" />
      <polygon points="250,70 550,70 580,250 220,250" fill="#02050b" stroke="#4b7292" strokeWidth="3" />
      {[
        [300, 110], [350, 160], [430, 100], [500, 190], [390, 210], [470, 140], [280, 200], [530, 110],
      ].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" fill="#cfe8fb" />
      ))}
      {[60, 130, 670, 740].map((x) => (
        <rect key={x} x={x - 9} y="0" width="18" height="260" fill="#16273a" stroke="#2f4a63" />
      ))}
      <rect x="0" y="250" width="800" height="170" fill="url(#hs-floor)" />
      <path d="M220 250 L60 420 M580 250 L740 420 M400 250 L400 420" stroke="#e0a23c" strokeOpacity="0.45" strokeWidth="3" strokeDasharray="16 12" />
      <g>
        <ellipse cx="400" cy="372" rx="190" ry="16" fill="#000" fillOpacity="0.45" />
        <polygon points="300,250 500,250 540,310 500,352 300,352 260,310" fill="#3b485c" stroke="#6f8aa6" strokeWidth="2" />
        <polygon points="340,220 460,220 482,250 318,250" fill="#22384e" stroke="#6f8aa6" strokeWidth="2" />
        <polygon points="352,226 448,226 462,246 338,246" fill="#58d8ff" fillOpacity="0.55" />
        <rect x="272" y="306" width="256" height="6" fill="#38e8ff" />
        <rect x="292" y="322" width="26" height="14" fill="#101a26" />
        <rect x="482" y="322" width="26" height="14" fill="#101a26" />
        <path d="M310 352 v16 M490 352 v16" stroke="#8aa4bd" strokeWidth="6" />
      </g>
    </svg>
  );
}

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
    <div className="hangar">
      <HangarScene />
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
    </div>
  );
}
