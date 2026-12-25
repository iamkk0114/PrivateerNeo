import type { GameDataBundle } from './types.ts';

/** data/ 底下所有要讀的 JSON。瀏覽器與 Node 腳本共用這份清單，新增檔案只改這裡。 */
const DATA_FILES = {
  hauler: 'ships/hauler_starter.json',
  pirate: 'ships/pirate_basic.json',
  shipModels: 'ship_gallery.json',
  weapons: 'weapons.json',
  equipment: 'equipment.json',
  power: 'power.json',
  effects: 'effects.json',
  targetPractice: 'target_practice.json',
  collision: 'collision.json',
  system: 'system.json',
  commodities: 'commodities.json',
  pirateBehavior: 'behaviors/pirate.json',
  encounters: 'encounters.json',
  station: 'station.json',
  hangar: 'hangar.json',
  start: 'start.json',
  market: 'market.json',
  loadClasses: 'load_classes.json',
  strings: 'strings_zh_tw.json',
} as const;

/** 以指定的讀檔方式（fetch 或 fs）讀完全部 JSON 並組成資料包 */
export async function loadGameData(
  readJson: (relPath: string) => Promise<unknown>,
): Promise<GameDataBundle> {
  const keys = Object.keys(DATA_FILES) as Array<keyof typeof DATA_FILES>;
  const values = await Promise.all(keys.map((k) => readJson(DATA_FILES[k])));
  // JSON 內容在這裡唯一一次轉型；欄位正確性由 tools/ 的檢查腳本把關
  const raw = Object.fromEntries(keys.map((k, i) => [k, values[i]])) as Record<
    keyof typeof DATA_FILES,
    never
  >;
  return {
    ships: { hauler_starter: raw.hauler, pirate_basic: raw.pirate },
    ship_models: raw.shipModels,
    weapons: raw.weapons,
    equipment: raw.equipment,
    power: raw.power,
    effects: raw.effects,
    target_practice: raw.targetPractice,
    collision: raw.collision,
    system: raw.system,
    commodities: raw.commodities,
    behaviors: { pirate: raw.pirateBehavior },
    encounters: raw.encounters,
    station: raw.station,
    hangar: raw.hangar,
    start: raw.start,
    market: raw.market,
    load_classes: raw.loadClasses,
    strings: raw.strings,
  };
}
