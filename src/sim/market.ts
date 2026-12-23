import { addCargo, getFreeContainers, removeCargo, totalCargo } from './cargo.ts';
import type { DataDB } from './data_db.ts';
import type { GameState } from './game_session.ts';
import { SeededRng } from './rng.ts';
import { canAfford, pay } from './shop.ts';

/** 可序列化的行情：ratio 是相對基準價的倍率，step 是已走過的步數 */
export interface MarketState {
  seed: number;
  step: number;
  ratios: Record<string, number>;
}

/** 開局行情：先空跑幾步，讓各商品一開始就有高有低 */
const WARM_UP_STEPS = 6;

export function createMarket(db: DataDB, seed: number): MarketState {
  const market: MarketState = {
    seed,
    step: 0,
    ratios: Object.fromEntries(db.getCommodityIds().map((id) => [id, 1])),
  };
  for (let i = 0; i < WARM_UP_STEPS; i++) stepMarket(db, market);
  return market;
}

/** 走一步：隨機漂移並往基準價回歸。只由種子與步數決定，讀回快照後行情相同 */
function stepMarket(db: DataDB, market: MarketState): void {
  const cfg = db.getMarket();
  const rng = new SeededRng(market.seed + market.step * 104729);
  market.step++;
  for (const id of db.getCommodityIds()) {
    const drift = (market.ratios[id] ?? 1) - 1;
    const next =
      drift * (1 - cfg.mean_revert_ratio) + rng.range(-cfg.step_change_ratio, cfg.step_change_ratio);
    market.ratios[id] = 1 + Math.max(-cfg.max_drift_ratio, Math.min(cfg.max_drift_ratio, next));
  }
}

export function advanceMarket(db: DataDB, market: MarketState, days: number): void {
  const steps = Math.round(days / db.getMarket().step_days);
  for (let i = 0; i < steps; i++) stepMarket(db, market);
}

export function getBuyPriceCr(db: DataDB, state: GameState, id: string): number {
  const mid = db.getCommodity(id).base_price_cr * (state.market.ratios[id] ?? 1);
  return Math.ceil(mid * (1 + db.getMarket().spread_ratio / 2));
}

export function getSellPriceCr(db: DataDB, state: GameState, id: string): number {
  const mid = db.getCommodity(id).base_price_cr * (state.market.ratios[id] ?? 1);
  return Math.floor(mid * (1 - db.getMarket().spread_ratio / 2));
}

/** 以目前的錢與空間最多能買幾櫃 */
export function getMaxBuy(db: DataDB, state: GameState, id: string): number {
  const affordable = Math.floor(Math.max(0, state.moneyCr) / getBuyPriceCr(db, state, id));
  return Math.min(affordable, getFreeContainers(db, state.ship));
}

export function buyCommodity(db: DataDB, state: GameState, id: string, count: number): boolean {
  const cost = getBuyPriceCr(db, state, id) * count;
  if (count <= 0 || getFreeContainers(db, state.ship) < count || !canAfford(state, cost)) return false;
  pay(state, cost);
  addCargo(db, state.ship, id, count);
  return true;
}

/** 賣出，回傳收入；櫃數不足時賣掉手上全部 */
export function sellCommodity(db: DataDB, state: GameState, id: string, count: number): number {
  const income = getSellPriceCr(db, state, id) * removeCargo(state.ship, id, count);
  state.moneyCr += income;
  return income;
}

export function sellAll(db: DataDB, state: GameState): number {
  return Object.entries(totalCargo(state.ship)).reduce(
    (sum, [id, n]) => sum + sellCommodity(db, state, id, n),
    0,
  );
}
