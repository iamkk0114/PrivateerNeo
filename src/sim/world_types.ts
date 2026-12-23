import type { Vec3 } from './types.ts';

/** 漂在太空中的貨櫃；接觸即撿起 */
export interface CargoContainer {
  id: number;
  commodityId: string;
  position: Vec3;
  velocity: Vec3;
  ageS: number;
  /** null 代表不會消失（漂流貨櫃區原有的） */
  lifetimeS: number | null;
  /** 玩家自己拋出的貨櫃，短時間內不會被自己的船撿回 */
  noPlayerPickupS: number;
}

/** comm＝對方通訊、system＝一般訊息、alert＝警告 */
export type WorldEventKind = 'comm' | 'system' | 'alert';

export interface WorldEvent {
  id: number;
  timeS: number;
  kind: WorldEventKind;
  /** data/strings_zh_tw.json 的 key */
  key: string;
  params: Record<string, string | number>;
}

export type EmitEvent = (
  kind: WorldEventKind,
  key: string,
  params?: Record<string, string | number>,
) => void;
