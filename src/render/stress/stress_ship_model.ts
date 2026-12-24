import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SeededRng } from '../../sim/rng.ts';
import type { Vec3 } from '../../sim/types.ts';
import type { StressConfig } from './stress_types.ts';

/** 細節貼圖每 4 公尺重複一次 */
const TRIM_TILE_M = 4;
const TRIM_PX = 1024;

/** 色票（uv1 指向的小貼圖）：0 不發光、1 引擎藍、2 燈條橘 */
type Glow = 0 | 1 | 2;

/** 機身剖面的方正程度：1 是橢圓，越小越方 */
const HULL_SQUARENESS = 0.65;

/** 機身剖面：[z, 半寬, 半高, 中心高度]，機鼻朝 -Z */
const FUSELAGE: ReadonlyArray<readonly [number, number, number, number]> = [
  [-5.0, 0.08, 0.06, -0.15],
  [-4.4, 0.34, 0.22, -0.13],
  [-3.0, 0.68, 0.46, -0.05],
  [-1.2, 0.95, 0.72, 0.05],
  [0.8, 1.15, 0.82, 0.08],
  [2.8, 1.05, 0.74, 0.08],
  [4.2, 0.72, 0.52, 0.05],
];

function sampleFuselage(z: number): { w: number; h: number; y: number } {
  let i = 0;
  while (i < FUSELAGE.length - 2 && z > FUSELAGE[i + 1][0]) i++;
  const a = FUSELAGE[i];
  const b = FUSELAGE[i + 1];
  const t = THREE.MathUtils.smoothstep(z, a[0], b[0]);
  const mix = (k: 1 | 2 | 3) => THREE.MathUtils.lerp(a[k], b[k], t);
  return { w: mix(1), h: mix(2), y: mix(3) };
}

function buildFuselage(radial: number, rings: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  const z0 = FUSELAGE[0][0];
  const z1 = FUSELAGE[FUSELAGE.length - 1][0];
  // 超橢圓剖面：比圓方正，硬表面感較強
  const sq = (v: number) => Math.sign(v) * Math.abs(v) ** HULL_SQUARENESS;
  for (let r = 0; r <= rings; r++) {
    const z = THREE.MathUtils.lerp(z0, z1, r / rings);
    const s = sampleFuselage(z);
    for (let k = 0; k < radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      pos.push(sq(Math.cos(a)) * s.w, sq(Math.sin(a)) * s.h + s.y, z);
    }
  }
  for (let r = 0; r < rings; r++) {
    for (let k = 0; k < radial; k++) {
      const a = r * radial + k;
      const b = r * radial + ((k + 1) % radial);
      index.push(a, b, a + radial, b, b + radial, a + radial);
    }
  }
  // 尾端封口：頂點另外複製一圈，法線才不會和側面平均掉
  const rim = pos.slice(rings * radial * 3);
  const base = pos.length / 3;
  pos.push(...rim, 0, sampleFuselage(z1).y, z1);
  for (let k = 0; k < radial; k++) index.push(base + radial, base + k, base + ((k + 1) % radial));

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** 統一成無索引幾何，UV 用方塊投影對到共用細節貼圖，uv1 指向發光色票 */
function finishPart(src: THREE.BufferGeometry, glow: Glow): THREE.BufferGeometry {
  const geo = src.index ? src.toNonIndexed() : src;
  if (geo !== src) src.dispose();
  const p = geo.getAttribute('position');
  const uv = new Float32Array(p.count * 2);
  const uv1 = new Float32Array(p.count * 2);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1).sub(a);
    c.fromBufferAttribute(p, i + 2).sub(a);
    b.cross(c);
    const [nx, ny, nz] = [Math.abs(b.x), Math.abs(b.y), Math.abs(b.z)];
    for (let k = i; k < i + 3; k++) {
      const [x, y, z] = [p.getX(k), p.getY(k), p.getZ(k)];
      const [u, v] = nx >= ny && nx >= nz ? [z, y] : ny >= nz ? [x, z] : [x, y];
      uv[k * 2] = u / TRIM_TILE_M;
      uv[k * 2 + 1] = v / TRIM_TILE_M;
      uv1[k * 2] = (glow + 0.5) / 4;
      uv1[k * 2 + 1] = 0.5;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  geo.clearGroups();
  return geo;
}

/** 程序生成的示範戰機：合併成單一幾何，一架只需一次繪製，尺寸剛好填滿受擊範圍 */
export function buildShipGeometry(cfg: StressConfig, half: Vec3): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry, glow: Glow = 0) => parts.push(finishPart(geo, glow));
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, glow: Glow = 0) =>
    add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), glow);
  const seg = cfg.model.radial_segments;

  add(buildFuselage(seg, cfg.model.length_segments));
  // 座艙罩
  add(
    new THREE.SphereGeometry(1, seg, 10, 0, Math.PI * 2, 0, Math.PI / 2)
      .scale(0.48, 0.5, 1.25)
      .translate(0, 0.55, -1.7),
  );

  for (const s of [-1, 1]) {
    // 主翼：倒角擠出
    const wing = new THREE.Shape();
    wing.moveTo(0, -1.2);
    wing.lineTo(2.9, 1.3);
    wing.lineTo(2.9, 2.5);
    wing.lineTo(1.6, 2.9);
    wing.lineTo(0, 2.9);
    wing.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(wing, {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.08,
      bevelSegments: 3,
    }).rotateX(Math.PI / 2);
    // 左右翼用旋轉而非鏡射，避免面的方向反過來
    if (s < 0) wingGeo.rotateZ(Math.PI);
    add(wingGeo.translate(0, s < 0 ? -0.12 : 0.02, 0));
    box(0.06, 0.05, 1.3, s * 2.98, -0.05, 1.9, 2);

    // 引擎艙與噴口
    const engine = [
      [0.3, -1.6], [0.46, -1.5], [0.52, -1.1], [0.52, 0.9], [0.6, 1.0],
      [0.6, 1.3], [0.48, 1.45], [0.42, 1.9], [0.34, 1.9], [0.3, 1.5],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    add(new THREE.LatheGeometry(engine, seg).rotateX(Math.PI / 2).translate(s * 1.45, 0.12, 2.9));
    add(new THREE.CircleGeometry(0.33, seg).translate(s * 1.45, 0.12, 4.5), 1);
    add(new THREE.CircleGeometry(0.31, seg).rotateY(Math.PI).translate(s * 1.45, 0.12, 1.32));

    // 機砲
    add(new THREE.CylinderGeometry(0.15, 0.17, 1.6, 14).rotateX(Math.PI / 2).translate(s * 2.1, -0.3, 0.9));
    add(new THREE.CylinderGeometry(0.06, 0.06, 1.8, 10).rotateX(Math.PI / 2).translate(s * 2.1, -0.3, -0.7));

    // 垂直尾翼
    const fin = new THREE.Shape();
    fin.moveTo(0, 0);
    fin.lineTo(1.5, 0);
    fin.lineTo(1.6, 1.15);
    fin.lineTo(1.0, 1.15);
    fin.closePath();
    add(
      new THREE.ExtrudeGeometry(fin, {
        depth: 0.06, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.04, bevelSegments: 2,
      })
        .rotateY(-Math.PI / 2)
        .rotateZ(-s * 0.3)
        .translate(s * 0.85, 0.6, 2.4),
    );
    box(0.04, 0.05, 2.6, s * 1.12, 0.2, 0.4, 2);
  }

  // 機背砲塔
  add(new THREE.CylinderGeometry(0.4, 0.5, 0.25, seg).translate(0, 0.95, 1.1));
  add(new THREE.SphereGeometry(0.34, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.07, 1.1));
  for (const x of [-0.12, 0.12]) {
    add(new THREE.CylinderGeometry(0.04, 0.04, 1.0, 8).rotateX(Math.PI / 2).translate(x, 1.18, 0.5));
  }

  // 船殼小零件：貼著機身上下表面左右對稱散布
  const rng = new SeededRng(cfg.seed);
  for (let i = 0; i < cfg.model.greeble_count / 2; i++) {
    const z = rng.range(-2.6, 3.6);
    const s = sampleFuselage(z);
    const across = rng.range(0.2, 0.7);
    const x = across * s.w;
    // 超橢圓在這個橫向位置的表面高度，零件才會貼著船殼而不是浮在外面
    const surface = (1 - across ** (2 / HULL_SQUARENESS)) ** (HULL_SQUARENESS / 2);
    const top = z > -0.4 && rng.next() < 0.6;
    const y = s.y + (top ? 1 : -1) * s.h * surface * 0.97;
    const [w, h, d] = [rng.range(0.08, 0.3), rng.range(0.06, 0.16), rng.range(0.12, 0.6)];
    box(w, h, d, x, y, z);
    box(w, h, d, -x, y, z);
  }

  const merged = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  merged.computeBoundingBox();
  const bb = merged.boundingBox as THREE.Box3;
  const size = bb.getSize(new THREE.Vector3());
  const mid = bb.getCenter(new THREE.Vector3());
  merged.translate(-mid.x, -mid.y, -mid.z);
  merged.scale((half.x * 2) / size.x, (half.y * 2) / size.y, (half.z * 2) / size.z);
  merged.computeBoundingSphere();
  return merged;
}

function makeCanvas(w: number, h: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('無法取得 2D Canvas 建立細節貼圖');
  return ctx;
}

/** 共用細節貼圖（Trim Sheet）：面板色塊、接縫、鉚釘，以及由高度圖算出的法線貼圖 */
export function buildShipMaterial(cfg: StressConfig): {
  material: THREE.MeshStandardMaterial;
  dispose: () => void;
} {
  const n = TRIM_PX;
  const color = makeCanvas(n, n);
  const height = makeCanvas(n, n);
  const rng = new SeededRng(cfg.seed + 1);
  color.fillStyle = '#7d5a58';
  color.fillRect(0, 0, n, n);
  height.fillStyle = '#808080';
  height.fillRect(0, 0, n, n);

  const cell = n / 8;
  for (let gy = 0; gy < 8; gy++) {
    for (let gx = 0; gx < 8; gx += 1) {
      const split = rng.next() < 0.45;
      const w = split ? cell / 2 : cell;
      for (let x = gx * cell; x < (gx + 1) * cell; x += w) {
        const y = gy * cell;
        const l = rng.range(30, 46);
        const accent = rng.next() < 0.12;
        color.fillStyle = accent ? `hsl(28 55% ${l}%)` : `hsl(356 ${rng.range(14, 38)}% ${l}%)`;
        color.fillRect(x, y, w, cell);
        const lift = Math.floor(rng.range(120, 150));
        height.fillStyle = `rgb(${lift} ${lift} ${lift})`;
        height.fillRect(x, y, w, cell);
        color.strokeStyle = 'rgb(18 14 16 / 0.85)';
        color.lineWidth = 4;
        color.strokeRect(x, y, w, cell);
        height.strokeStyle = '#303030';
        height.lineWidth = 5;
        height.strokeRect(x, y, w, cell);
        for (const [rx, ry] of [[12, 12], [w - 12, 12], [12, cell - 12], [w - 12, cell - 12]]) {
          for (const [ctx, fill] of [[color, 'rgb(20 16 18 / 0.6)'], [height, '#c8c8c8']] as const) {
            ctx.fillStyle = fill;
            ctx.beginPath();
            ctx.arc(x + rx, y + ry, 3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }

  // 高度圖 → 法線貼圖
  const h = height.getImageData(0, 0, n, n).data;
  const normal = makeCanvas(n, n);
  const out = normal.createImageData(n, n);
  const at = (x: number, y: number) => h[(((y + n) % n) * n + ((x + n) % n)) * 4] / 255;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * 1.6;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 1.6;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * n + x) * 4;
      out.data[i] = (dx / len * 0.5 + 0.5) * 255;
      out.data[i + 1] = (dy / len * 0.5 + 0.5) * 255;
      out.data[i + 2] = (1 / len * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  normal.putImageData(out, 0, 0);

  const map = new THREE.CanvasTexture(color.canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const normalMap = new THREE.CanvasTexture(normal.canvas);
  for (const t of [map, normalMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
  }

  const glow = makeCanvas(4, 1);
  ['#000000', '#4cc9ff', '#ff7738', '#000000'].forEach((c, i) => {
    glow.fillStyle = c;
    glow.fillRect(i, 0, 1, 1);
  });
  const emissiveMap = new THREE.CanvasTexture(glow.canvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.magFilter = emissiveMap.minFilter = THREE.NearestFilter;
  emissiveMap.generateMipmaps = false;
  emissiveMap.channel = 1;

  const material = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    emissiveMap,
    emissive: 0xffffff,
    emissiveIntensity: 1.6,
    roughness: 0.55,
    metalness: 0.35,
  });
  return {
    material,
    dispose: () => {
      for (const t of [map, normalMap, emissiveMap]) t.dispose();
      material.dispose();
    },
  };
}
