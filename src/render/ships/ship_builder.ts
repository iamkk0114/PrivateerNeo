import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SeededRng } from '../../sim/rng.ts';

export type P2 = readonly [number, number];
export type P3 = readonly [number, number, number];
/** 色票：名稱 → 色碼，內容在 data/ship_gallery.json */
export type ShipPalette = Readonly<Record<string, string>>;

/** 表面種類：[粗糙度, 金屬感, 自發光強度]；沒列在這裡的色名一律當烤漆 */
const SURFACES: Readonly<Record<string, P3>> = {
  metal: [0.38, 0.85, 0],
  dark: [0.62, 0.55, 0],
  stealth: [0.3, 0.45, 0],
  glass: [0.2, 0.5, 0],
  light: [0.5, 0, 2.6],
  light2: [0.5, 0, 2.6],
  window: [0.5, 0, 1.5],
  heat: [0.5, 0, 1.2],
  engine: [0.5, 0, 3.2],
};
const PAINT: P3 = [0.55, 0.25, 0];
/** 這些表面不套面板接縫 */
const PLAIN = new Set(['glass', 'light', 'light2', 'window', 'heat', 'engine']);
/** 夾角小於此值的相鄰面視為平滑，其餘保留硬邊 */
const CREASE_RAD = THREE.MathUtils.degToRad(32);

interface Part {
  geo: THREE.BufferGeometry;
  color: string;
}

/** 砲口：位置、射向、彈道半徑（檢查射線會不會打到自己） */
interface Muzzle {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  r: number;
}

export interface PlaceOptions {
  /** 旋轉（度） */
  rot?: P3;
  /** 沿 Z 軸四條邊的切角尺寸（公尺） */
  bevel?: number;
}

/** 切角矩形剖面：半寬、半高、切角、中心高度、中心橫移 */
export function oct(w: number, h: number, c: number, y = 0, x = 0): P2[] {
  const k = Math.min(c, w * 0.95, h * 0.95);
  return [
    [x + w, y - h + k], [x + w, y + h - k], [x + w - k, y + h], [x - w + k, y + h],
    [x - w, y + h - k], [x - w, y - h + k], [x - w + k, y - h], [x + w - k, y - h],
  ];
}

/** 六角剖面：腰線最寬，上下平台半寬分別指定 */
export function hex(w: number, top: number, bottom: number, topW: number, botW: number, waist = 0): P2[] {
  return [[w, waist], [topW, top], [-topW, top], [-w, waist], [-botW, bottom], [botW, bottom]];
}

/** 正多邊形／橢圓剖面 */
export function ring(w: number, h: number, n: number, y = 0, x = 0): P2[] {
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + 0.5) / n) * Math.PI * 2;
    return [x + Math.cos(a) * w, y + Math.sin(a) * h] as const;
  });
}

/**
 * 用多邊形零件組出一艘船，最後合併成單一幾何。
 * 座標：機鼻朝 -Z、上方 +Y、右舷 +X，單位公尺。
 * 所有船共用同一份材質，配色寫在頂點上，所以一艘船只需一次繪製。
 */
export class ShipBuilder {
  readonly rng: SeededRng;
  private readonly parts: Part[] = [];
  private readonly muzzles: Muzzle[] = [];

  constructor(seed: number) {
    this.rng = new SeededRng(seed);
  }

  /** 依序連接多圈頂點成為封閉外殼；面的方向由體積正負自動判定 */
  skin(rings: ReadonlyArray<readonly P3[]>, color: string, caps: readonly [boolean, boolean] = [true, true]): void {
    const n = rings[0].length;
    const out: number[] = [];
    const tri = (a: P3, b: P3, c: P3) => out.push(...a, ...b, ...c);
    for (let r = 0; r < rings.length - 1; r++) {
      for (let k = 0; k < n; k++) {
        const k2 = (k + 1) % n;
        tri(rings[r][k], rings[r][k2], rings[r + 1][k]);
        tri(rings[r][k2], rings[r + 1][k2], rings[r + 1][k]);
      }
    }
    // 剖面都是凸多邊形，從第一點扇形展開即可
    const cap = (pts: readonly P3[], flip: boolean) => {
      for (let k = 1; k < n - 1; k++) {
        if (flip) tri(pts[0], pts[k + 1], pts[k]);
        else tri(pts[0], pts[k], pts[k + 1]);
      }
    };
    if (caps[0]) cap(rings[0], true);
    if (caps[1]) cap(rings[rings.length - 1], false);

    let volume = 0;
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const o = rings[0][0];
    const origin = new THREE.Vector3(...o);
    for (let i = 0; i < out.length; i += 9) {
      a.fromArray(out, i).sub(origin);
      b.fromArray(out, i + 3).sub(origin);
      c.fromArray(out, i + 6).sub(origin);
      volume += a.dot(b.cross(c));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    if (volume < 0) flipWinding(geo);
    this.add(geo, color);
  }

  /** 沿 Z 軸放樣：每段給 z 與剖面 */
  loft(sections: ReadonlyArray<readonly [number, readonly P2[]]>, color: string): void {
    this.skin(sections.map(([z, pts]) => pts.map(([x, y]) => [x, y, z] as const)), color);
  }

  /** 翼面：每站給前緣位置、弦長、厚度；thickDir 是厚度方向 */
  blade(
    stations: ReadonlyArray<{ p: P3; chord: number; t: number }>,
    color: string,
    thickDir: P3 = [0, 1, 0],
  ): void {
    const shape: P2[] = [[0, 0.12], [0.24, 1], [0.72, 0.85], [1, 0.15], [1, -0.15], [0.72, -0.85], [0.24, -1], [0, -0.12]];
    this.skin(
      stations.map(({ p, chord, t }) =>
        shape.map(([c, h]) => [
          p[0] + thickDir[0] * h * t * 0.5,
          p[1] + thickDir[1] * h * t * 0.5,
          p[2] + thickDir[2] * h * t * 0.5 + c * chord,
        ] as const),
      ),
      color,
    );
  }

  box(size: P3, pos: P3, color: string, opt: PlaceOptions = {}): void {
    const [w, h, d] = size;
    const c = opt.bevel ?? 0;
    if (c <= 0) {
      this.add(place(new THREE.BoxGeometry(w, h, d).toNonIndexed(), pos, opt.rot), color);
      return;
    }
    const at = (z: number) => oct(w / 2, h / 2, c).map(([x, y]) => [x, y, z] as const);
    const mark = this.parts.length;
    this.skin([at(-d / 2), at(d / 2)], color);
    place(this.parts[mark].geo, pos, opt.rot);
  }

  /** 沿 Z 軸的旋轉體：輪廓為 [半徑, z]；預設兩端封口 */
  rev(
    profile: readonly P2[],
    pos: P3,
    color: string,
    seg = 12,
    opt: { rot?: P3; caps?: readonly [boolean, boolean] } = {},
  ): void {
    const mark = this.parts.length;
    this.skin(profile.map(([r, z]) => ring(r, r, seg).map(([x, y]) => [x, y, z] as const)), color, opt.caps);
    place(this.parts[mark].geo, pos, opt.rot);
  }

  /** 圓柱：前端半徑、後端半徑、長度，中心在 pos */
  cyl(r0: number, r1: number, len: number, pos: P3, color: string, seg = 10, rot?: P3): void {
    this.rev([[r0, -len / 2], [r1, len / 2]], pos, color, seg, { rot });
  }

  ball(r: P3, pos: P3, color: string, seg = 14, rows = 8, rot?: P3): void {
    const geo = new THREE.SphereGeometry(1, seg, rows).scale(...r).toNonIndexed();
    this.add(place(dropDegenerate(geo), pos, rot), color);
  }

  /** 不規則石塊 */
  rock(r: number, pos: P3, color: string, detail = 1): void {
    const geo = new THREE.IcosahedronGeometry(r, detail);
    const p = geo.getAttribute('position');
    const [sx, sy, phase] = [this.rng.range(0.8, 1.2), this.rng.range(0.7, 1), this.rng.range(0, 6)];
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i) / r, p.getY(i) / r, p.getZ(i) / r];
      const k = 1 + 0.2 * Math.sin(x * 4 + phase) * Math.cos(y * 5 - phase) + 0.12 * Math.sin(z * 7 + phase * 2);
      p.setXYZ(i, x * r * k * sx, y * r * k * sy, z * r * k);
    }
    this.add(place(geo, pos, [this.rng.range(0, 360), this.rng.range(0, 360), 0]), color);
  }

  /** 兩點之間的方形樑 */
  beam(a: P3, b: P3, t: number, color: string): void {
    const [va, vb] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
    const dir = vb.clone().sub(va);
    const geo = new THREE.BoxGeometry(t, t, dir.length()).toNonIndexed();
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize()));
    const mid = va.add(vb).multiplyScalar(0.5);
    this.add(geo.translate(mid.x, mid.y, mid.z), color);
  }

  /** 外露管線 */
  pipe(points: readonly P3[], r: number, color: string, stepsPerPoint = 3): void {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.3);
    this.add(new THREE.TubeGeometry(curve, (points.length - 1) * stepsPerPoint, r, 5).toNonIndexed(), color);
  }

  /** 桁架：矩形斷面、交叉斜撐 */
  truss(z0: number, z1: number, w: number, h: number, bays: number, t: number, color: string, y = 0): void {
    const corners: P2[] = [[w, y + h], [-w, y + h], [-w, y - h], [w, y - h]];
    const step = (z1 - z0) / bays;
    for (const [x, cy] of corners) this.beam([x, cy, z0], [x, cy, z1], t, color);
    for (let i = 0; i <= bays; i++) {
      const z = z0 + i * step;
      for (let k = 0; k < 4; k++) {
        const [a, b] = [corners[k], corners[(k + 1) % 4]];
        this.beam([a[0], a[1], z], [b[0], b[1], z], t * 0.8, color);
        if (i === bays) continue;
        const [p, q] = i % 2 ? [a, b] : [b, a];
        this.beam([p[0], p[1], z], [q[0], q[1], z + step], t * 0.6, color);
      }
    }
  }

  /** 登記一個朝 -Z 射擊的砲口；pos 要在砲管最前端之外 */
  muzzle(pos: P3, r: number): void {
    this.muzzles.push({ pos: new THREE.Vector3(...pos), dir: new THREE.Vector3(0, 0, -1), r });
  }

  /** 回傳彈道會打到自己船身的砲口；中心與上下左右共五條射線 */
  blockedMuzzles(): string[] {
    const tris = this.collectTriangles(true);
    return this.muzzles.flatMap(({ pos, dir, r }) => {
      const side = new THREE.Vector3(0, 1, 0).cross(dir).normalize().multiplyScalar(r);
      const up = dir.clone().cross(side);
      const starts = [new THREE.Vector3(), side, side.clone().negate(), up, up.clone().negate()].map((o) => o.add(pos));
      const hit = starts.map((s) => castRay(tris, s, dir)).find(Boolean);
      const text = (v: THREE.Vector3) => v.toArray().map((n) => n.toFixed(2)).join(', ');
      return hit ? [`砲口 (${text(pos)}) 打到 (${text(hit.point)})`] : [];
    });
  }

  /**
   * 重心（假設密度均勻）、推力中心（以噴口面積加權）與船寬，單位是設計尺寸的公尺。
   * 推力中心的橫向位置和重心差太多，直線加速時會打轉。
   */
  balance(): { massX: number; thrustX: number; width: number } {
    let [volume, moment, area, thrust, half] = [0, 0, 0, 0, 0];
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (const { geo, color } of this.parts) {
      const p = geo.getAttribute('position').array;
      for (let i = 0; i < p.length; i += 9) {
        a.fromArray(p, i);
        b.fromArray(p, i + 3);
        c.fromArray(p, i + 6);
        const x = a.x + b.x + c.x;
        const v = a.dot(b.cross(c)) / 6;
        volume += v;
        moment += (v * x) / 4;
      }
      geo.computeBoundingBox();
      const { min, max } = geo.boundingBox as THREE.Box3;
      half = Math.max(half, max.x, -min.x);
      if (color !== 'engine') continue;
      const s = (max.x - min.x) * (max.y - min.y);
      area += s;
      thrust += (s * (max.x + min.x)) / 2;
    }
    return { massX: moment / volume, thrustX: thrust / area, width: half * 2 };
  }

  get muzzleCount(): number {
    return this.muzzles.length;
  }

  /** 引擎：外殼、收口環、內凹噴口與發光核心；pos 是噴口平面中心 */
  engine(pos: P3, r: number, len: number, shell: string, seg = 16, petals = 0): void {
    this.rev(
      [
        [r * 0.66, -len], [r, -len * 0.78], [r, -len * 0.36],
        [r * 0.9, -len * 0.33], [r * 0.9, -len * 0.26], [r * 1.06, -len * 0.22], [r * 0.96, -r * 0.12],
      ],
      pos, shell, seg, { caps: [true, false] },
    );
    this.rev([[r * 0.98, -r * 0.14], [r * 0.94, 0], [r * 0.82, 0], [r * 0.66, -r * 0.5]], pos, 'dark', seg, { caps: [false, false] });
    this.rev([[r * 0.67, -r * 0.52], [r * 0.66, -r * 0.46]], pos, 'engine', seg, { caps: [false, true] });
    this.rev([[r * 0.3, -r * 0.5], [r * 0.06, -r * 0.02]], pos, 'dark', 6);
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * 360;
      const rad = THREE.MathUtils.degToRad(a);
      this.box([r * 0.34, r * 0.08, r * 0.62], [pos[0] - Math.sin(rad) * r, pos[1] + Math.cos(rad) * r, pos[2] - r * 0.26], 'metal', { rot: [0, 0, a] });
    }
  }

  /** 機砲：機匣、砲管、砲口制退器；pos 是機匣中心，砲管朝 -Z */
  gun(pos: P3, r: number, len: number, body: string, seg = 8): void {
    const [x, y, z] = pos;
    this.box([r * 3, r * 3.4, len * 0.42], pos, body, { bevel: r * 0.7 });
    const front = z - len * 0.21;
    this.muzzle([x, y, front - len * 0.6], r);
    this.cyl(r, r * 1.15, len * 0.5, [x, y, front - len * 0.25], 'metal', seg);
    this.rev(
      [[r * 1.5, -len * 0.58], [r * 1.5, -len * 0.48], [r * 1.1, -len * 0.46]],
      [x, y, front], 'dark', seg, { caps: [false, true] },
    );
    this.rev([[r * 1.5, -len * 0.58], [r * 0.9, -len * 0.58], [r * 0.9, -len * 0.5]], [x, y, front], 'dark', seg, { caps: [false, true] });
  }

  /** 雙管砲塔：scale 約等於砲塔底座半徑；up = -1 為腹部砲塔 */
  turret(pos: P3, s: number, body: string, barrels = 2, up: 1 | -1 = 1, yaw = 0): void {
    this.group(() => {
      this.cyl(s, s * 1.1, s * 0.3, [0, s * 0.15, 0], 'dark', 14, [90, 0, 0]);
      this.loft(
        [
          [-s * 0.95, oct(s * 0.45, s * 0.2, s * 0.1, s * 0.52)],
          [-s * 0.4, oct(s * 0.72, s * 0.36, s * 0.18, s * 0.62)],
          [s * 0.6, oct(s * 0.68, s * 0.38, s * 0.18, s * 0.64)],
          [s * 0.95, oct(s * 0.42, s * 0.24, s * 0.1, s * 0.56)],
        ],
        body,
      );
      for (let i = 0; i < barrels; i++) {
        const x = (i - (barrels - 1) / 2) * s * 0.5;
        this.cyl(s * 0.09, s * 0.12, s * 1.7, [x, s * 0.56, -s * 1.6], 'metal', 8);
        this.cyl(s * 0.14, s * 0.14, s * 0.3, [x, s * 0.56, -s * 2.4], 'dark', 8);
        this.muzzle([x, s * 0.56, -s * 2.6], s * 0.09);
      }
      this.box([s * 0.3, s * 0.1, s * 0.12], [0, s * 0.95, -s * 0.35], 'light');
    }, pos, up < 0 ? [0, yaw, 180] : [0, yaw, 0]);
  }

  /** 飛彈：彈體、彈頭、尾翼；pos 是中心 */
  missile(pos: P3, r: number, len: number, body: string, tip: string): void {
    const [x, y, z] = pos;
    this.rev([[r, -len * 0.28], [r, len * 0.5]], pos, body, 8);
    this.rev([[r * 0.12, -len * 0.5], [r * 0.7, -len * 0.4], [r, -len * 0.28]], pos, tip, 8);
    for (const a of [45, 135]) this.box([r * 4.4, r * 0.2, len * 0.14], [x, y, z + len * 0.42], 'dark', { rot: [0, 0, a] });
  }

  /** 環形框架：以 Z 軸為中心的方形斷面圓環 */
  hoop(radius: number, w: number, d: number, z: number, color: string, seg = 16): void {
    const rings = Array.from({ length: seg + 1 }, (_, i) => {
      const a = ((i % seg) / seg) * Math.PI * 2;
      const at = (r: number, dz: number): P3 => [Math.cos(a) * r, Math.sin(a) * r, z + dz];
      return [at(radius - w / 2, -d / 2), at(radius + w / 2, -d / 2), at(radius + w / 2, d / 2), at(radius - w / 2, d / 2)];
    });
    this.skin(rings, color, [false, false]);
  }

  /** 散熱板：深色薄板嵌發光熱管；躺在 XZ 平面，中心在 pos */
  radiator(w: number, d: number, t: number, bars: number, frame: string, pos: P3, rot?: P3): void {
    this.group(() => {
      this.box([w, t, d], [0, 0, 0], 'dark');
      for (let i = 0; i < bars; i++) this.box([w * 0.9, t * 1.5, (d / bars) * 0.22], [0, 0, ((i + 0.5) / bars - 0.5) * d], 'heat');
      for (const s of [-1, 1]) {
        this.box([t * 2, t * 2.4, d * 1.02], [(s * w) / 2, 0, 0], frame);
        this.box([w, t * 2.4, t * 2], [0, 0, (s * d) / 2], frame);
      }
    }, pos, rot);
  }

  /** 姿態噴嘴組：方塊四面各一個小噴口；axis 是不裝噴口的方向 */
  rcs(pos: P3, s: number, color: string, axis: 'x' | 'y' | 'z' = 'x'): void {
    this.box([s, s, s], pos, color, { bevel: s * 0.2 });
    const dirs: ReadonlyArray<readonly [P3, P3, string]> = [
      [[1, 0, 0], [0, 90, 0], 'x'], [[-1, 0, 0], [0, -90, 0], 'x'],
      [[0, 1, 0], [-90, 0, 0], 'y'], [[0, -1, 0], [90, 0, 0], 'y'],
      [[0, 0, 1], [0, 0, 0], 'z'], [[0, 0, -1], [0, 180, 0], 'z'],
    ];
    for (const [d, rot, name] of dirs) {
      if (name === axis) continue;
      const at = pos.map((v, i) => v + d[i] * s * 0.5) as unknown as P3;
      this.rev([[s * 0.14, 0], [s * 0.34, s * 0.42]], at, 'metal', 5, { rot, caps: [true, false] });
      this.rev([[s * 0.32, s * 0.38], [s * 0.18, s * 0.12]], at, 'dark', 5, { rot, caps: [false, true] });
    }
  }

  /** 警示條：黃黑相間的短塊，沿 X 或 Z 排列 */
  hazard(center: P3, length: number, width: number, thick: number, axis: 'x' | 'z', n = 8, a = 'accent', b = 'dark'): void {
    const step = length / n;
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * step;
      const p: P3 = axis === 'x' ? [center[0] + off, center[1], center[2]] : [center[0], center[1], center[2] + off];
      this.box(axis === 'x' ? [step, thick, width] : [width, thick, step], p, i % 2 ? b : a);
    }
  }

  /** 把一組零件整體旋轉後搬到指定位置 */
  group(fn: () => void, pos: P3, rot?: P3): void {
    const [mark, gunMark] = [this.parts.length, this.muzzles.length];
    fn();
    for (const part of this.parts.slice(mark)) place(part.geo, pos, rot);
    const euler = new THREE.Euler(...((rot ?? [0, 0, 0]).map(THREE.MathUtils.degToRad) as [number, number, number]));
    for (const m of this.muzzles.slice(gunMark)) {
      m.pos.applyEuler(euler).add(new THREE.Vector3(...pos));
      m.dir.applyEuler(euler);
    }
  }

  /** 右舷做好一份，左舷自動鏡射 */
  mirror(fn: () => void): void {
    const [mark, gunMark] = [this.parts.length, this.muzzles.length];
    fn();
    const flip = new THREE.Vector3(-1, 1, 1);
    for (const m of this.muzzles.slice(gunMark)) this.muzzles.push({ pos: m.pos.clone().multiply(flip), dir: m.dir.clone().multiply(flip), r: m.r });
    for (const { geo, color } of this.parts.slice(mark)) {
      const copy = geo.clone().scale(-1, 1, 1);
      flipWinding(copy);
      this.add(copy, color);
    }
  }

  /**
   * 把小零件貼到船殼表面：從指定方向打射線找到落點，並沿表面法線擺正。
   * u 是橫向範圍（top／bottom 為 x，left／right 為 y），z 是前後範圍。
   */
  scatter(
    n: number,
    from: 'top' | 'bottom' | 'left' | 'right',
    u: P2,
    z: P2,
    size: { w: P2; h: P2; d: P2 },
    colors: readonly string[],
    mirrored = false,
  ): void {
    const tris = this.collectTriangles();
    const dir = new THREE.Vector3(
      from === 'left' ? 1 : from === 'right' ? -1 : 0,
      from === 'top' ? -1 : from === 'bottom' ? 1 : 0,
      0,
    );
    const up = new THREE.Vector3(0, 1, 0);
    const pick = (r: P2) => this.rng.range(r[0], r[1]);
    let made = 0;
    for (let tries = 0; tries < n * 6 && made < n; tries++) {
      const [a, b] = [pick(u), pick(z)];
      const color = colors[Math.floor(this.rng.next() * colors.length)];
      const [w, h, d] = [pick(size.w), pick(size.h), pick(size.d)];
      const origin = dir.x === 0 ? new THREE.Vector3(a, -dir.y * 500, b) : new THREE.Vector3(-dir.x * 500, a, b);
      const hit = castRay(tris, origin, dir);
      if (!hit || hit.normal.dot(dir) > -0.72) continue;
      const geo = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, hit.normal));
      geo.translate(hit.point.x, hit.point.y, hit.point.z);
      this.add(geo, color);
      if (mirrored) {
        const copy = geo.clone().scale(-1, 1, 1);
        flipWinding(copy);
        this.add(copy, color);
      }
      made++;
    }
  }

  /** 合併成單一幾何：置中、縮放到指定全長，並寫入配色與表面參數 */
  build(palette: ShipPalette, lengthM: number, trimTileM: number): THREE.BufferGeometry {
    const box = new THREE.Box3();
    for (const { geo } of this.parts) {
      geo.computeBoundingBox();
      box.union(geo.boundingBox as THREE.Box3);
    }
    const mid = box.getCenter(new THREE.Vector3());
    const scale = lengthM / (box.max.z - box.min.z);

    const total = this.parts.reduce((s, p) => s + p.geo.getAttribute('position').count, 0);
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    const surf = new Float32Array(total * 3);
    const uv = new Float32Array(total * 2);
    const c = new THREE.Color();
    let v = 0;
    for (const { geo, color } of this.parts) {
      geo.translate(-mid.x, -mid.y, -mid.z).scale(scale, scale, scale);
      const creased = toCreasedNormals(geo, CREASE_RAD);
      const p = creased.getAttribute('position');
      const nn = creased.getAttribute('normal');
      const code = palette[color];
      if (!code) throw new Error(`色票缺少「${color}」`);
      c.set(code);
      const s = SURFACES[color] ?? PAINT;
      const plain = PLAIN.has(color);
      const [ou, ov] = [this.rng.next(), this.rng.next()];
      for (let i = 0; i < p.count; i += 3) {
        const [ax, ay, az] = faceNormalAbs(p, i);
        for (let k = i; k < i + 3; k++, v++) {
          const [x, y, z] = [p.getX(k), p.getY(k), p.getZ(k)];
          pos.set([x, y, z], v * 3);
          nor.set([nn.getX(k), nn.getY(k), nn.getZ(k)], v * 3);
          col.set([c.r, c.g, c.b], v * 3);
          surf.set(s, v * 3);
          // 方塊投影對到共用細節貼圖；玻璃與燈條固定取貼圖角落的素面
          const [a, b] = ax >= ay && ax >= az ? [z, y] : ay >= az ? [z, x] : [x, y];
          uv.set(plain ? [0.004, 0.004] : [a / trimTileM + ou, b / trimTileM + ov], v * 2);
        }
      }
      if (creased !== geo) creased.dispose();
      geo.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.setAttribute('surf', new THREE.BufferAttribute(surf, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.computeBoundingBox();
    out.computeBoundingSphere();
    return out;
  }

  private add(geo: THREE.BufferGeometry, color: string): void {
    // 只留位置，法線在 build() 依夾角重算
    for (const name of Object.keys(geo.attributes)) if (name !== 'position') geo.deleteAttribute(name);
    geo.clearGroups();
    this.parts.push({ geo, color });
  }

  private collectTriangles(everything = false): Float32Array {
    const solid = this.parts.filter((p) => everything || !PLAIN.has(p.color));
    const out = new Float32Array(solid.reduce((s, p) => s + p.geo.getAttribute('position').count * 3, 0));
    let at = 0;
    for (const { geo } of solid) {
      const arr = geo.getAttribute('position').array;
      out.set(arr, at);
      at += arr.length;
    }
    return out;
  }
}

function place(geo: THREE.BufferGeometry, pos: P3, rot?: P3): THREE.BufferGeometry {
  if (rot) {
    const r = rot.map(THREE.MathUtils.degToRad) as [number, number, number];
    geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...r)));
  }
  return geo.translate(pos[0], pos[1], pos[2]);
}

function flipWinding(geo: THREE.BufferGeometry): void {
  const a = geo.getAttribute('position').array as Float32Array;
  for (let i = 0; i < a.length; i += 9) {
    for (let k = 0; k < 3; k++) [a[i + 3 + k], a[i + 6 + k]] = [a[i + 6 + k], a[i + 3 + k]];
  }
}

/** 球的兩極會產生面積為 0 的三角形，拿掉才不會虛報面數 */
function dropDegenerate(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const src = geo.getAttribute('position').array;
  const keep: number[] = [];
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < src.length; i += 9) {
    a.fromArray(src, i);
    b.fromArray(src, i + 3).sub(a);
    c.fromArray(src, i + 6).sub(a);
    if (b.cross(c).lengthSq() > 1e-12) for (let k = 0; k < 9; k++) keep.push(src[i + k]);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
  return out;
}

function faceNormalAbs(p: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number): P3 {
  const a = new THREE.Vector3().fromBufferAttribute(p, i);
  const b = new THREE.Vector3().fromBufferAttribute(p, i + 1).sub(a);
  const c = new THREE.Vector3().fromBufferAttribute(p, i + 2).sub(a);
  b.cross(c);
  return [Math.abs(b.x), Math.abs(b.y), Math.abs(b.z)];
}

function castRay(tris: Float32Array, origin: THREE.Vector3, dir: THREE.Vector3): { point: THREE.Vector3; normal: THREE.Vector3 } | null {
  const ray = new THREE.Ray(origin, dir);
  const [a, b, c, hit] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let best = Infinity;
  let found: { point: THREE.Vector3; normal: THREE.Vector3 } | null = null;
  for (let i = 0; i < tris.length; i += 9) {
    a.fromArray(tris, i);
    b.fromArray(tris, i + 3);
    c.fromArray(tris, i + 6);
    if (!ray.intersectTriangle(a, b, c, true, hit)) continue;
    const dist = hit.distanceTo(origin);
    if (dist >= best) continue;
    best = dist;
    found = { point: hit.clone(), normal: b.clone().sub(a).cross(c.clone().sub(a)).normalize() };
  }
  return found;
}
