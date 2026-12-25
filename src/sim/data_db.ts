import type {
  BehaviorTable,
  CollisionConfig,
  CommodityConfig,
  EffectsConfig,
  EncounterConfig,
  EquipmentItemConfig,
  EquipmentTable,
  GameDataBundle,
  HangarSceneConfig,
  LoadClassConfig,
  MarketConfig,
  PowerConfig,
  ShipConfig,
  ShipGalleryConfig,
  StartConfig,
  StationConfig,
  SystemConfig,
  TargetPracticeConfig,
  WeaponConfig,
} from './types.ts';

/**
 * 統一資料存取層（對應原 Godot 的 Autoload DataDB）。
 * 支援執行中重新載入（熱重載）並通知訂閱者更新數值。
 */
export class DataDB {
  private bundle: GameDataBundle;
  private listeners: Set<() => void> = new Set();

  constructor(initialBundle: GameDataBundle) {
    this.bundle = initialBundle;
  }

  /** 以新讀取的資料包取代目前數值，並通知所有訂閱者 */
  replaceBundle(nextBundle: GameDataBundle): void {
    this.bundle = nextBundle;
    for (const listener of this.listeners) {
      listener();
    }
  }

  onReload(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getShip(id: string): ShipConfig {
    const ship = this.bundle.ships[id];
    if (!ship) {
      throw new Error(`DataDB: 找不到船體資料 "${id}"`);
    }
    return ship;
  }

  getShipModels(): ShipGalleryConfig {
    return this.bundle.ship_models;
  }

  getWeapon(id: string): WeaponConfig {
    const weapon = this.bundle.weapons[id];
    if (!weapon) {
      throw new Error(`DataDB: 找不到武器資料 "${id}"`);
    }
    return weapon;
  }

  getEquipment(id: string): EquipmentItemConfig {
    const item = this.bundle.equipment[id];
    if (!item || typeof item === 'string' || !('name_key' in item)) {
      throw new Error(`DataDB: 找不到設備資料 "${id}"`);
    }
    return item as EquipmentItemConfig;
  }

  getEquipmentTable(): EquipmentTable {
    return this.bundle.equipment;
  }

  getPower(): PowerConfig {
    return this.bundle.power;
  }

  getEffects(): EffectsConfig {
    return this.bundle.effects;
  }

  getTargetPractice(): TargetPracticeConfig {
    return this.bundle.target_practice;
  }

  getCollision(): CollisionConfig {
    return this.bundle.collision;
  }

  getSystem(): SystemConfig {
    return this.bundle.system;
  }

  getCommodity(id: string): CommodityConfig {
    const item = this.bundle.commodities.items[id];
    if (!item) throw new Error(`DataDB: 找不到商品資料 "${id}"`);
    return item;
  }

  getCommodityIds(): string[] {
    return Object.keys(this.bundle.commodities.items);
  }

  getContainerVolumeL(): number {
    return this.bundle.commodities.container_volume_l;
  }

  getBehavior(role: string): BehaviorTable {
    const table = this.bundle.behaviors[role];
    if (!table) throw new Error(`DataDB: 找不到行為表 "${role}"`);
    return table;
  }

  getEncounters(): EncounterConfig {
    return this.bundle.encounters;
  }

  getStation(): StationConfig {
    return this.bundle.station;
  }

  getHangar(): HangarSceneConfig {
    return this.bundle.hangar;
  }

  getStart(): StartConfig {
    return this.bundle.start;
  }

  getMarket(): MarketConfig {
    return this.bundle.market;
  }

  getLoadClasses(): LoadClassConfig[] {
    return this.bundle.load_classes.classes;
  }

  /** 查翻譯表並代入參數；找不到時直接回傳 key，方便發現漏翻 */
  text(key: string, params: Record<string, string | number> = {}): string {
    const template = this.bundle.strings[key] ?? key;
    return template.replace(/\{(\w+)\}/g, (raw, name: string) =>
      params[name] !== undefined ? String(params[name]) : raw,
    );
  }
}
