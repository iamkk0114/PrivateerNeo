import type stressJson from '../../../data/stress_test.json';

export type StressConfig = typeof stressJson;

/** 三種畫法：精細多邊形、碰撞方塊貼圖、平面貼圖 */
export type ShipStyle = 'model' | 'box' | 'sprite';

export const SHIP_STYLES: readonly ShipStyle[] = ['model', 'box', 'sprite'];

export interface StressSetup {
  style: ShipStyle;
  /** true＝同型機合批（InstancedMesh，一次繪製）；false＝每架各畫一次（遊戲目前的做法） */
  batched: boolean;
  count: number;
}
