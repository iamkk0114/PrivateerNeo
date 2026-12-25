import * as THREE from 'three';
import type { HangarSceneConfig } from '../../sim/types.ts';
import { ShipBuilder, type P3 } from '../ships/ship_builder.ts';

export type HangarDoorId = 'market' | 'outfit';

/** 門口尺寸（公尺） */
const DOOR = { halfW: 3.6, height: 5.2, depth: 6.5, signY: 6.75, signH: 1.7 } as const;
const HALL_H = 13;
const MOUTH = { halfW: 11, height: 9.5, z: -22 } as const;

/** 左右兩面斜牆：門面的中心與朝向（繞 Y 軸，度）；兩面牆互為鏡像 */
const DOORS: Readonly<Record<HangarDoorId, { pos: P3; yaw: number }>> = {
  market: { pos: [-17.2, 0, -15], yaw: 47 },
  outfit: { pos: [17.2, 0, -15], yaw: -47 },
};
export const DOOR_IDS = Object.keys(DOORS) as HangarDoorId[];

export interface DoorAnchor {
  /** 門所在的座標系：+Z 朝機庫內，原點在門檻中央 */
  matrix: THREE.Matrix4;
  sign: { center: THREE.Vector3; w: number; h: number };
  /** 可點擊範圍（門加招牌）的四角，世界座標，依序繞一圈 */
  corners: THREE.Vector3[];
}

export function doorAnchor(id: HangarDoorId): DoorAnchor {
  const { pos, yaw } = DOORS[id];
  const matrix = new THREE.Matrix4()
    .makeRotationY(THREE.MathUtils.degToRad(yaw))
    .setPosition(...pos);
  const top = DOOR.signY + DOOR.signH / 2;
  const w = DOOR.halfW + 0.4;
  return {
    matrix,
    sign: { center: new THREE.Vector3(0, DOOR.signY, 0.62), w: DOOR.halfW * 2, h: DOOR.signH },
    corners: [[-w, 0], [w, 0], [w, top], [-w, top]].map(([x, y]) => new THREE.Vector3(x, y, 0.5).applyMatrix4(matrix)),
  };
}

/** 門框燈條：獨立出來，滑鼠移上去時才能單獨變亮 */
export function buildDoorFrame(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const [w, h, t] = [DOOR.halfW + 0.16, DOOR.height + 0.16, 0.14];
  const outline: Array<[number, number]> = [
    [-w, 0], [-w, h], [w, h], [w, 0], [w - t, 0], [w - t, h - t], [-w + t, h - t], [-w + t, 0],
  ];
  shape.setFromPoints(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false }).translate(0, 0, 0.45);
}

/** 警示燈的位置：機庫口上緣兩側與停機坪外圈 */
export function beaconPoints(ship: HangarSceneConfig['ship']): P3[] {
  const pad = Array.from({ length: 12 }, (_, i): P3 => {
    const a = (i / 12) * Math.PI * 2;
    return [ship.position_m.x + Math.cos(a) * 10.4, 0.1, ship.position_m.z + Math.sin(a) * 10.4];
  });
  const mouth = [-1, 1].map((s): P3 => [s * (MOUTH.halfW + 1), MOUTH.height + 0.9, MOUTH.z + 1]);
  return [...pad, ...mouth];
}

/** 機庫口的能量屏障 */
export function buildMouthField(): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(MOUTH.halfW * 2, MOUTH.height).translate(0, MOUTH.height / 2, MOUTH.z - 0.4);
}

/** 整座機庫合併成單一幾何，一次繪製 */
export function buildHangar(cfg: HangarSceneConfig): THREE.BufferGeometry {
  const b = new ShipBuilder(77);
  shell(b);
  pad(b, cfg.ship.position_m.x, cfg.ship.position_m.z);
  ceiling(b);
  for (const id of DOOR_IDS) {
    const { pos, yaw } = DOORS[id];
    b.group(() => {
      doorWall(b);
      if (id === 'market') marketRoom(b);
      else outfitRoom(b);
    }, pos, [0, yaw, 0]);
  }
  props(b);
  return b.build(cfg.palette, null, cfg.trim_tile_m);
}

function shell(b: ShipBuilder): void {
  // 地板分成大塊，接縫錯開
  for (let x = -4; x <= 4; x++) {
    for (let z = -3; z < 4; z++) {
      b.box([7.94, 0.4, 7.94], [x * 8, -0.2, z * 8 + 1], (x + z) % 2 ? 'floor' : 'floor2');
    }
  }
  b.box([64, 0.3, 58], [0, -0.42, 3], 'dark');

  // 機庫口：兩側牆、門楣、厚門框與警示條
  const { halfW, height, z } = MOUTH;
  const sideW = 5;
  b.mirror(() => {
    b.box([sideW, HALL_H, 1.6], [halfW + sideW / 2, HALL_H / 2, z - 0.6], 'wall');
    b.box([1.2, height + 1, 2.6], [halfW + 0.5, (height + 1) / 2, z], 'wall2', { bevel: 0.25 });
    b.box([0.16, height - 1, 0.16], [halfW - 0.02, height / 2, z + 1.2], 'light');
    b.hazard([halfW + 0.5, 0.9, z + 1.32], 1.2, 0.05, 1.6, 'x', 4, 'line', 'dark');
    // 側牆：鏡頭旁邊，只露出一小段
    b.box([1, HALL_H, 42], [23.4, HALL_H / 2, 10.5], 'wall');
    for (let i = 0; i < 5; i++) b.box([0.8, HALL_H, 0.9], [22.7, HALL_H / 2, -5 + i * 6], 'wall2', { bevel: 0.2 });
    b.box([0.15, 0.2, 30], [22.85, 4.6, 9], 'light');
  });
  b.box([halfW * 2 + 10, HALL_H - height, 1.6], [0, (HALL_H + height) / 2, z - 0.6], 'wall');
  b.box([halfW * 2 + 2.2, 1.2, 2.6], [0, height + 0.5, z], 'wall2', { bevel: 0.25 });
  b.hazard([0, height + 0.5, z + 1.33], halfW * 2, 0.05, 0.55, 'x', 26, 'line', 'dark');
  // 收在上方的閘門
  for (let i = 0; i < 3; i++) b.box([halfW * 2 - 0.2, 0.5, 0.3], [0, height - 0.35 - i * 0.12, z - 0.4 - i * 0.35], 'metal');
  b.hazard([0, 0.03, z + 1.6], halfW * 2, 0.7, 0.05, 'x', 22, 'line', 'dark');
}

function pad(b: ShipBuilder, x: number, z: number): void {
  b.group(() => {
    b.hoop(9.6, 0.35, 0.04, 0, 'line', 48);
    b.hoop(10.4, 0.7, 0.1, 0, 'dark', 48);
  }, [x, 0.03, z], [90, 0, 0]);
  // 滑行線：從停機坪一路通往機庫口
  const start = z - 11;
  for (let i = 0; i < 5; i++) {
    const at = start - i * 1.7;
    if (at > MOUTH.z + 2) b.box([0.4, 0.04, 0.95], [x, 0.03, at], 'line');
  }
}

function ceiling(b: ShipBuilder): void {
  b.box([64, 0.5, 58], [0, HALL_H + 0.25, 5], 'dark');
  for (const z of [-16, -7, 2, 11]) {
    b.group(() => b.truss(-26, 26, 0.5, 0.55, 14, 0.16, 'metal'), [0, HALL_H - 1.1, z], [0, 90, 0]);
  }
  for (const x of [-9, 9]) {
    for (const z of [-11.5, -2.5, 6.5]) {
      b.box([1.3, 0.3, 5.6], [x, HALL_H - 0.6, z], 'dark', { bevel: 0.1 });
      b.box([0.8, 0.1, 5], [x, HALL_H - 0.79, z], 'light');
    }
  }
  b.mirror(() => {
    b.pipe([[15, HALL_H - 0.7, 18], [15, HALL_H - 0.7, 0], [14.6, HALL_H - 0.7, -14], [14.6, HALL_H - 0.7, -21]], 0.24, 'metal');
    b.pipe([[15.8, HALL_H - 0.6, 18], [15.8, HALL_H - 0.6, 0], [15.4, HALL_H - 0.6, -14], [15.4, HALL_H - 0.6, -21]], 0.16, 'accent');
  });
}

/** 斜牆與門洞；座標以門檻中央為原點，+Z 朝機庫內 */
function doorWall(b: ShipBuilder): void {
  const { halfW, height, depth } = DOOR;
  const wing = 4.6;
  b.mirror(() => {
    b.box([wing, HALL_H, 0.8], [halfW + wing / 2, HALL_H / 2, 0], 'wall');
    b.box([0.7, height + 0.8, 1], [halfW + 0.65, (height + 0.8) / 2, 0.15], 'wall2', { bevel: 0.15 });
    b.box([0.8, HALL_H, 0.7], [halfW + 3.4, HALL_H / 2, 0.5], 'wall2', { bevel: 0.18 });
    b.box([0.3, height, depth], [halfW + 0.15, height / 2, -depth / 2], 'wall2');
  });
  b.box([halfW * 2, HALL_H - height, 0.8], [0, (HALL_H + height) / 2, 0], 'wall');
  b.box([halfW * 2 + 0.6, 2.1, 0.5], [0, DOOR.signY, 0.32], 'dark', { bevel: 0.12 });
  b.box([halfW * 2, 0.3, depth], [0, height + 0.15, -depth / 2], 'wall2');
  b.box([halfW * 2, height, 0.4], [0, height / 2, -depth], 'wall');
  b.box([halfW * 1.4, 0.08, 0.35], [0, height - 0.06, -depth * 0.45], 'light');
  b.hazard([0, 0.03, 0.8], halfW * 2, 0.5, 0.05, 'x', 10, 'line', 'dark');
}

/** 交易所門內：貨架、貨櫃與報價螢幕 */
function marketRoom(b: ShipBuilder): void {
  const colors = ['cargo1', 'cargo2', 'cargo3', 'cargo4'];
  for (const y of [0.1, 1.7]) {
    b.box([6.4, 0.12, 1.5], [0, y, -5.4], 'metal');
    for (let i = 0; i < 4; i++) crate(b, [-2.4 + i * 1.6, y + 0.72, -5.4], 1.25, colors[(i + (y > 1 ? 1 : 0)) % 4]);
  }
  b.box([4.6, 1.3, 0.12], [0, 4.1, -6.1], 'dark');
  for (let i = 0; i < 5; i++) {
    b.box([2.2 - (i % 3) * 0.4, 0.1, 0.05], [-0.8, 4.55 - i * 0.22, -6.02], 'light2');
    b.box([0.7, 0.1, 0.05], [1.5, 4.55 - i * 0.22, -6.02], 'window');
  }
  b.box([2.6, 1.05, 0.8], [1.7, 0.52, -2.6], 'wall2', { bevel: 0.1 });
  b.box([2.7, 0.08, 0.9], [1.7, 1.08, -2.6], 'light2');
}

/** 改裝廠門內：工作台、工具牆與吊著的推進器 */
function outfitRoom(b: ShipBuilder): void {
  b.box([5.6, 0.14, 1.3], [0, 1, -5.3], 'metal');
  for (const x of [-2.6, 2.6]) b.box([0.2, 1, 1.1], [x, 0.5, -5.3], 'dark');
  b.box([5.6, 1.7, 0.1], [0, 2.5, -6.2], 'dark');
  for (let i = 0; i < 9; i++) b.box([0.12, 0.6 + (i % 3) * 0.25, 0.1], [-2.3 + i * 0.57, 2.5, -6.1], i % 3 ? 'metal' : 'accent');
  b.box([5, 0.09, 0.08], [0, 3.55, -6.1], 'heat');
  b.group(() => {
    b.engine([0, 0, 0.9], 0.62, 1.9, 'cargo2', 14);
  }, [-0.9, 2.35, -3.2], [0, 28, 0]);
  for (const z of [-3.6, -2.8]) b.beam([-0.9, 2.9, z], [-0.9, DOOR.height, z], 0.07, 'metal');
  b.gun([1.5, 1.35, -5.2], 0.13, 1.7, 'metal');
  toolCart(b, [2.2, 0, -2.2], 20);
}

function crate(b: ShipBuilder, pos: P3, s: number, color: string, yaw = 0): void {
  b.group(() => {
    b.box([s, s, s], [0, 0, 0], color, { bevel: s * 0.06 });
    for (const x of [-1, 1]) b.box([s * 0.09, s * 1.03, s * 1.03], [x * s * 0.3, 0, 0], 'dark');
    b.box([s * 0.3, s * 0.18, s * 0.02], [0, s * 0.1, s * 0.5], 'metal');
  }, pos, [0, yaw, 0]);
}

function toolCart(b: ShipBuilder, pos: P3, yaw: number): void {
  b.group(() => {
    b.box([1.3, 0.8, 0.7], [0, 0.62, 0], 'cargo1', { bevel: 0.06 });
    for (const y of [0.42, 0.62, 0.82]) b.box([1.1, 0.03, 0.02], [0, y, 0.36], 'dark');
    b.box([1.36, 0.05, 0.76], [0, 1.05, 0], 'metal');
    for (const x of [-0.5, 0.5]) for (const z of [-0.25, 0.25]) b.cyl(0.11, 0.11, 0.08, [x, 0.11, z], 'dark', 10, [0, 90, 0]);
    b.box([0.35, 0.16, 0.2], [-0.3, 1.15, 0], 'accent');
  }, pos, [0, yaw, 0]);
}

/** 1.8 公尺的地勤人員，當比例尺 */
function crew(b: ShipBuilder, pos: P3, yaw: number, suit: string, armUp = false): void {
  b.group(() => {
    b.mirror(() => {
      b.box([0.15, 0.8, 0.18], [0.1, 0.46, 0], suit, { bevel: 0.04 });
      b.box([0.16, 0.12, 0.3], [0.1, 0.06, 0.05], 'dark', { bevel: 0.03 });
    });
    b.box([0.42, 0.58, 0.26], [0, 1.15, 0], suit, { bevel: 0.08 });
    b.box([0.44, 0.07, 0.28], [0, 0.89, 0], 'dark');
    b.box([0.43, 0.05, 0.27], [0, 1.22, 0], 'light2');
    b.ball([0.11, 0.13, 0.12], [0, 1.6, 0.01], 'skin', 10, 7);
    b.ball([0.13, 0.1, 0.14], [0, 1.68, 0], 'line', 10, 6);
    b.box([0.11, 0.6, 0.13], [-0.28, 1.12, 0], suit, { bevel: 0.03 });
    if (armUp) b.box([0.11, 0.6, 0.13], [0.3, 1.5, 0.22], suit, { bevel: 0.03, rot: [55, 0, 0] });
    else b.box([0.11, 0.6, 0.13], [0.28, 1.12, 0], suit, { bevel: 0.03 });
  }, pos, [0, yaw, 0]);
}

function props(b: ShipBuilder): void {
  // 交易所這一側：等著裝船的貨櫃
  crate(b, [-14.6, 0.9, -1.5], 1.8, 'cargo2', 12);
  crate(b, [-16.8, 0.9, -1.2], 1.8, 'cargo1', -6);
  crate(b, [-15.6, 2.6, -1.4], 1.6, 'cargo3', 20);
  crate(b, [-14.2, 0.65, 0.9], 1.3, 'cargo4', 38);
  crew(b, [-11.6, 0, 0.4], 70, 'suit1');
  // 改裝廠這一側：工具車、油桶與加注管
  toolCart(b, [10.6, 0, 1.6], -35);
  for (const [x, z] of [[15.2, -1.2], [16.3, -0.6], [15.9, -2]]) {
    b.cyl(0.42, 0.42, 1.15, [x, 0.58, z], 'cargo1', 14, [90, 0, 0]);
    b.cyl(0.44, 0.44, 0.08, [x, 0.75, z], 'dark', 14, [90, 0, 0]);
  }
  crew(b, [9.2, 0, 1.2], -120, 'suit2', true);
  b.box([1.6, 1.5, 1.1], [14.6, 0.75, 2], 'accent', { bevel: 0.12 });
  b.box([0.9, 0.4, 0.05], [14.4, 1, 2.56], 'window');
  b.pipe([[13.8, 0.7, 2], [12.8, 0.1, 1.2], [11, 0.08, -0.8], [8, 0.08, -1.4], [4.4, 0.08, -1.6], [2.4, 0.5, -1.8], [1.6, 1.7, -2]], 0.09, 'dark', 6);
}
