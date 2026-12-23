import { addCargo } from './cargo.ts';
import type { DataDB } from './data_db.ts';
import { advanceMarket, createMarket, type MarketState } from './market.ts';
import { createShipInstance, type ShipInstance } from './ship_instance.ts';
import type { PilotState } from './station_control.ts';
import type { ShipControlInput } from './types.ts';
import { WorldSim } from './world_sim.ts';

/** 可序列化的遊戲進度；只在港口建立快照（GDD 第十三章：僅能在港口存檔） */
export interface GameState extends PilotState {
  ship: ShipInstance;
  days: number;
  landings: number;
  market: MarketState;
}

export type GameMode = 'docked' | 'flight' | 'dead';

/** 被擊毀後先看完爆炸，再顯示結束畫面 */
const DEATH_DELAY_S = 2.5;

export function createNewGame(db: DataDB, seed: number): GameState {
  const start = db.getStart();
  const ship = createShipInstance(db, start.ship_id);
  for (const [id, n] of Object.entries(start.cargo)) addCargo(db, ship, id, n);
  return {
    ship,
    moneyCr: start.money_cr,
    tags: [],
    ramViolations: 0,
    days: 0,
    landings: 0,
    market: createMarket(db, seed),
  };
}

/** GameSession：在「停在太空站」與「太空飛行」之間切換，並持有整份遊戲進度 */
export class GameSession {
  public state: GameState;
  public mode: GameMode = 'docked';
  /** 只有飛行中與剛被擊毀時存在；進站後釋放 */
  public world: WorldSim | null = null;

  private readonly db: DataDB;
  private readonly seed: number;
  private snapshot: GameState;
  private deadS = 0;
  private launches = 0;

  constructor(db: DataDB, seed = 42) {
    this.db = db;
    this.seed = seed;
    this.state = createNewGame(db, seed);
    this.snapshot = structuredClone(this.state);
  }

  /** 起飛：記下港口快照，再建立新的太空場景 */
  launch(): WorldSim {
    this.snapshot = structuredClone(this.state);
    this.launches++;
    this.world = new WorldSim(this.db, this.seed + this.launches * 7919, this.state.ship, this.state);
    this.mode = 'flight';
    this.deadS = 0;
    return this.world;
  }

  step(dt: number, input: ShipControlInput): void {
    if (this.mode !== 'flight' || !this.world) return;
    this.world.step(dt, input);
    if (this.world.station?.docked) {
      this.land(this.world);
    } else if (!this.world.player.alive) {
      this.deadS += dt;
      if (this.deadS >= DEATH_DELAY_S) this.mode = 'dead';
    }
  }

  private land(world: WorldSim): void {
    const cfg = this.db.getStation();
    world.player.syncInstanceArmor();
    const elapsed = cfg.days_per_landing + world.battleCount * cfg.days_per_battle;
    this.state.days += elapsed;
    advanceMarket(this.db, this.state.market, elapsed);
    this.state.landings++;
    world.dispose();
    this.world = null;
    this.mode = 'docked';
  }

  /** 死亡後回到上次起飛前的港口狀態 */
  restoreFromPort(): void {
    this.reset(structuredClone(this.snapshot));
  }

  restartNewGame(): void {
    this.reset(createNewGame(this.db, this.seed));
  }

  private reset(state: GameState): void {
    this.world?.dispose();
    this.world = null;
    this.state = state;
    this.snapshot = structuredClone(state);
    this.mode = 'docked';
  }
}
