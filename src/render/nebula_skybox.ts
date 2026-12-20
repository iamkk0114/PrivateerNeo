import * as THREE from 'three';
import { SeededRng } from '../sim/rng.ts';

export interface NebulaSkyboxBundle {
  backgroundTexture: THREE.CanvasTexture;
  environmentTexture: THREE.Texture;
  dispose: () => void;
}

/**
 * 程序生成深空星雲全景天空盒（Equirectangular）與 PMREM 環境反射貼圖。
 * - 視覺色調：深藍黑基底 ＋ 冷青／琥珀低飽和星雲 ＋ 多層色溫星點 ＋ 無限遠恆星光暈
 *   （對齊 GDD 第二章第 5 節：恆星屬於天空背景，永遠無法抵達）。
 * - 同時提供 scene.environment，讓低多邊形金屬船身不用開即時 GI 就有真實環境反光。
 */
export function createNebulaSkybox(
  renderer: THREE.WebGLRenderer,
  seed = 202604,
): NebulaSkyboxBundle {
  const width = 2048;
  const height = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('無法取得 2D Canvas 建立星雲天空盒');
  }

  const rng = new SeededRng(seed);

  // 1. 深空漸層底色
  const baseGrad = ctx.createLinearGradient(0, 0, 0, height);
  baseGrad.addColorStop(0, '#02050c');
  baseGrad.addColorStop(0.5, '#050b18');
  baseGrad.addColorStop(1, '#02040a');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. 多層低飽和星雲團（冷青為主、點綴少量暖琥珀與靛紫）
  ctx.globalCompositeOperation = 'lighter';
  const nebulaPalettes: Array<[number, number, number]> = [
    [18, 86, 130], // 深青
    [12, 58, 112], // 太空藍
    [76, 46, 108], // 低飽和靛紫
    [115, 62, 34], // 遠處暖琥珀塵埃
  ];

  for (let i = 0; i < 42; i++) {
    const cx = rng.range(0, width);
    const cy = rng.range(height * 0.15, height * 0.85);
    const radius = rng.range(140, 440);
    const [r, g, b] = nebulaPalettes[Math.floor(rng.next() * nebulaPalettes.length)];
    const alpha = rng.range(0.035, 0.095);

    const drawBlob = (x: number) => {
      const grad = ctx.createRadialGradient(x, cy, 0, x, cy, radius);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha})`);
      grad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, ${alpha * 0.35})`);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(x - radius, cy - radius, radius * 2, radius * 2);
    };

    // 左右接縫無縫包裹
    drawBlob(cx);
    if (cx - radius < 0) drawBlob(cx + width);
    if (cx + radius > width) drawBlob(cx - width);
  }

  // 3. 3,000 顆遠景星點（依色溫微調藍白／純白／淡暖橘）
  const starColors = ['#d8eeff', '#ffffff', '#b4d8ff', '#ffe6c4', '#9ec8ff'];
  for (let i = 0; i < 3000; i++) {
    const x = rng.range(0, width);
    const y = rng.range(0, height);
    const r = rng.next() < 0.04 ? rng.range(1.2, 2.2) : rng.range(0.4, 1.1);
    const a = rng.range(0.25, 0.95);
    ctx.fillStyle = starColors[Math.floor(rng.next() * starColors.length)];
    ctx.globalAlpha = a;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. 背景恆星發光體（對齊方向光位置 [1, 0.7, 0.4]，永遠無法抵達）
  ctx.globalAlpha = 1.0;
  const sunX = width * 0.18;
  const sunY = height * 0.28;
  const sunHalo = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, 170);
  sunHalo.addColorStop(0, 'rgba(255, 250, 238, 1.0)');
  sunHalo.addColorStop(0.08, 'rgba(255, 224, 176, 0.85)');
  sunHalo.addColorStop(0.28, 'rgba(180, 140, 100, 0.22)');
  sunHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = sunHalo;
  ctx.fillRect(sunX - 170, sunY - 170, 340, 340);

  const backgroundTexture = new THREE.CanvasTexture(canvas);
  backgroundTexture.mapping = THREE.EquirectangularReflectionMapping;
  backgroundTexture.colorSpace = THREE.SRGBColorSpace;
  backgroundTexture.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envTarget = pmrem.fromEquirectangular(backgroundTexture);
  const environmentTexture = envTarget.texture;
  pmrem.dispose();

  return {
    backgroundTexture,
    environmentTexture,
    dispose: () => {
      backgroundTexture.dispose();
      envTarget.dispose();
    },
  };
}
