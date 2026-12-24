import * as THREE from 'three';
import { SeededRng } from '../../sim/rng.ts';

const TRIM_PX = 1024;

export interface ShipMaterialBundle {
  material: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function makeCanvas(n: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('無法取得 2D Canvas 建立細節貼圖');
  return ctx;
}

/**
 * 所有船共用的細節貼圖（Trim Sheet）與材質。
 * 貼圖只有灰階的面板、接縫、鉚釘與散熱柵，顏色來自頂點，所以換色不必重畫貼圖。
 * worn = 鏽蝕版，給海盜與狂熱派使用。
 */
export function buildShipMaterial(seed: number, worn: boolean): ShipMaterialBundle {
  const n = TRIM_PX;
  const color = makeCanvas(n);
  const height = makeCanvas(n);
  const rng = new SeededRng(seed);
  const gray = (v: number, a = 1) => `rgb(${v} ${v} ${v} / ${a})`;

  const panel = (x: number, y: number, w: number, h: number) => {
    color.fillStyle = gray(Math.round(worn ? rng.range(165, 245) : rng.range(214, 246)));
    color.fillRect(x, y, w, h);
    height.fillStyle = gray(Math.round(rng.range(122, 140)));
    height.fillRect(x, y, w, h);
    const kind = rng.next();
    if (kind < 0.12 && w >= 96 && h >= 96) {
      // 散熱柵
      for (let i = 0; i < 6; i++) {
        const gy = y + h * 0.25 + (i * h * 0.5) / 6;
        color.fillStyle = gray(70, 0.8);
        color.fillRect(x + w * 0.2, gy, w * 0.6, h * 0.045);
        height.fillStyle = gray(50);
        height.fillRect(x + w * 0.2, gy, w * 0.6, h * 0.045);
      }
    } else if (kind < 0.24 && w >= 96 && h >= 96) {
      // 維修蓋板
      color.strokeStyle = gray(60, 0.55);
      height.strokeStyle = gray(70);
      color.lineWidth = height.lineWidth = 3;
      for (const ctx of [color, height]) ctx.strokeRect(x + w * 0.25, y + h * 0.28, w * 0.5, h * 0.44);
    }
    color.strokeStyle = gray(worn ? 28 : 70, 0.8);
    height.strokeStyle = gray(56);
    color.lineWidth = worn ? 4 : 3;
    height.lineWidth = 4;
    color.strokeRect(x, y, w, h);
    height.strokeRect(x, y, w, h);
    const step = worn ? 30 : 44;
    for (let rx = x + 12; rx <= x + w - 10; rx += step) {
      for (const ry of [y + 11, y + h - 11]) {
        color.fillStyle = gray(50, worn ? 0.5 : 0.28);
        color.fillRect(rx - 2, ry - 2, 4, 4);
        height.fillStyle = gray(185);
        height.fillRect(rx - 2, ry - 2, 4, 4);
      }
    }
  };
  // 遞迴切割，面板大小不一才不像磁磚
  const split = (x: number, y: number, w: number, h: number, depth: number) => {
    const canW = w >= 128;
    const canH = h >= 128;
    if (depth > 2 && (rng.next() < 0.3 || (!canW && !canH))) return panel(x, y, w, h);
    if (canW && (w >= h || !canH)) {
      const k = Math.round((w * (rng.next() < 0.5 ? 0.5 : 0.625)) / 32) * 32;
      split(x, y, k, h, depth + 1);
      split(x + k, y, w - k, h, depth + 1);
    } else if (canH) {
      const k = Math.round((h * (rng.next() < 0.5 ? 0.5 : 0.375)) / 32) * 32;
      split(x, y, w, k, depth + 1);
      split(x, y + k, w, h - k, depth + 1);
    } else panel(x, y, w, h);
  };
  split(0, 0, n, n, 0);

  // 髒污與鏽斑：左右上下都補畫一份，貼圖才能無縫重複
  const blot = (x: number, y: number, r: number, rgb: string, a: number) => {
    for (const dx of [-n, 0, n]) {
      for (const dy of [-n, 0, n]) {
        if (x + dx + r < 0 || x + dx - r > n || y + dy + r < 0 || y + dy - r > n) continue;
        const g = color.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        g.addColorStop(0, `rgb(${rgb} / ${a})`);
        g.addColorStop(1, `rgb(${rgb} / 0)`);
        color.fillStyle = g;
        color.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
      }
    }
  };
  color.globalCompositeOperation = 'multiply';
  for (let i = 0; i < (worn ? 150 : 30); i++) {
    const rusty = worn && rng.next() < 0.6;
    blot(rng.range(0, n), rng.range(0, n), rng.range(10, worn ? 90 : 120), rusty ? '150 82 48' : '96 92 88', rng.range(0.15, worn ? 0.6 : 0.16));
  }
  color.globalCompositeOperation = 'source-over';
  for (let i = 0; i < (worn ? 160 : 24); i++) {
    color.strokeStyle = rng.next() < 0.5 ? gray(255, 0.28) : gray(20, 0.3);
    color.lineWidth = rng.range(0.6, 1.8);
    const [x, y, l] = [rng.range(0, n - 60), rng.range(0, n - 20), rng.range(10, 60)];
    color.beginPath();
    color.moveTo(x, y);
    color.lineTo(x + l, y + rng.range(-8, 8));
    color.stroke();
  }
  // 左上角留一小塊素面給玻璃與燈條取樣（在接縫線上，看不出來）
  color.fillStyle = gray(255);
  color.fillRect(0, n - 10, 10, 10);
  height.fillStyle = gray(128);
  height.fillRect(0, n - 10, 10, 10);

  // 高度圖 → 法線貼圖
  const h = height.getImageData(0, 0, n, n).data;
  const normal = makeCanvas(n);
  const out = normal.createImageData(n, n);
  const at = (x: number, y: number) => h[(((y + n) % n) * n + ((x + n) % n)) * 4] / 255;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * 1.5;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 1.5;
      const len = Math.hypot(dx, dy, 1);
      out.data.set([(dx / len) * 127 + 128, (dy / len) * 127 + 128, (1 / len) * 127 + 128, 255], (y * n + x) * 4);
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

  const material = new THREE.MeshStandardMaterial({ map, normalMap, vertexColors: true });
  material.normalScale.setScalar(0.8);
  // 粗糙度、金屬感、自發光都由頂點屬性 surf 決定，燈條顏色直接用頂點色
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 surf;\nvarying vec3 vSurf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = surf;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurf;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vSurf.x + (0.8 - sampledDiffuseColor.g) * 0.35, 0.05, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vColor * vSurf.z;')
      // 反光設上限，只有燈條與引擎會觸發泛光
      .replace('totalDiffuse + totalSpecular + totalEmissiveRadiance', 'min(totalDiffuse + totalSpecular, vec3(1.0)) + totalEmissiveRadiance');
  };
  return {
    material,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      material.dispose();
    },
  };
}
