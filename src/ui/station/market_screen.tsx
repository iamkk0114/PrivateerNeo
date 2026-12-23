import { countContainers, getFreeContainers, totalCargo } from '../../sim/cargo.ts';
import {
  buyCommodity,
  getBuyPriceCr,
  getMaxBuy,
  getSellPriceCr,
  sellAll,
  sellCommodity,
} from '../../sim/market.ts';
import { getLoadClass, getLoadRatio } from '../../sim/ship_instance.ts';
import { formatCr, type StationScreenProps } from './station_app.tsx';

const BULK = 10;

/** 商品交易所：買賣、行情與負載預覽 */
export function MarketScreen({ db, session, refresh }: StationScreenProps) {
  const { state } = session;
  const { ship } = state;
  const owned = totalCargo(ship);
  const load = getLoadClass(db, ship);
  const buy = (id: string, n: number): void => {
    buyCommodity(db, state, id, n);
    refresh();
  };
  const sell = (id: string, n: number): void => {
    sellCommodity(db, state, id, n);
    refresh();
  };

  return (
    <div className="screen">
      <div className="screen-head">
        <h2>商品交易所</h2>
        <p>
          貨艙 {countContainers(ship)} 櫃，還能裝 {getFreeContainers(db, ship)} 櫃。負載{' '}
          <strong className={load.can_jump ? '' : 'bad'}>
            {db.text(load.name_key)} {Math.round(getLoadRatio(db, ship) * 100)}%
          </strong>
          {!load.can_jump && <span className="bad">，超載無法躍遷</span>}
        </p>
        <button
          disabled={countContainers(ship) === 0}
          onClick={() => {
            sellAll(db, state);
            refresh();
          }}
        >
          全部賣出
        </button>
      </div>
      <table className="trade-table">
        <thead>
          <tr>
            <th>商品</th>
            <th>每櫃重量</th>
            <th>行情</th>
            <th>買價</th>
            <th>賣價</th>
            <th>持有</th>
            <th>買進</th>
            <th>賣出</th>
          </tr>
        </thead>
        <tbody>
          {db.getCommodityIds().map((id) => {
            const c = db.getCommodity(id);
            const drift = Math.round(((state.market.ratios[id] ?? 1) - 1) * 100);
            const have = owned[id] ?? 0;
            const max = getMaxBuy(db, state, id);
            const name = db.text(c.name_key);
            return (
              <tr key={id}>
                <th scope="row">{name}</th>
                <td>{(c.mass_u / 10).toLocaleString()} kg</td>
                <td className={drift > 0 ? 'price-high' : drift < 0 ? 'price-low' : ''}>
                  {drift > 0 ? `高 ${drift}%` : drift < 0 ? `低 ${-drift}%` : '持平'}
                </td>
                <td>{formatCr(getBuyPriceCr(db, state, id))}</td>
                <td>{formatCr(getSellPriceCr(db, state, id))}</td>
                <td>{have}</td>
                <td className="trade-actions">
                  <button disabled={max < 1} aria-label={`買 1 櫃${name}`} onClick={() => buy(id, 1)}>
                    +1
                  </button>
                  <button disabled={max < BULK} aria-label={`買 ${BULK} 櫃${name}`} onClick={() => buy(id, BULK)}>
                    +{BULK}
                  </button>
                  <button disabled={max < 1} aria-label={`買滿${name}`} onClick={() => buy(id, max)}>
                    買滿 {max}
                  </button>
                </td>
                <td className="trade-actions">
                  <button disabled={have < 1} aria-label={`賣 1 櫃${name}`} onClick={() => sell(id, 1)}>
                    −1
                  </button>
                  <button disabled={have < 1} aria-label={`賣光${name}`} onClick={() => sell(id, have)}>
                    全賣
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">行情是和基準價相比的高低，隨遊戲日曆變動。買賣之間有價差，原地轉手會虧。</p>
    </div>
  );
}
