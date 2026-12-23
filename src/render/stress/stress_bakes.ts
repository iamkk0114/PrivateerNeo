import * as THREE from 'three';
import type { Vec3 } from '../../sim/types.ts';
import type { StressConfig } from './stress_types.ts';

/** 把同一架精細模型拍成貼圖，讓三種畫法比的是同一艘船 */
export interface BakedAtlas {
  target: THREE.WebGLRenderTarget;
  /** 貼圖佔用的顯示記憶體（不含 mipmap） */
  bytes: number;
}

interface BakeView {
  /** 從船看向攝影機的方向（船身座標） */
  dir: THREE.Vector3;
  up: THREE.Vector3;
  halfW: number;
  halfH: number;
}

function bakeAtlas(
  renderer: THREE.WebGLRenderer,
  ship: THREE.Mesh,
  environment: THREE.Texture,
  views: BakeView[],
  cols: number,
  cellPx: number,
  opts: { sun: boolean; clearAlpha: number; envIntensity: number },
): BakedAtlas {
  const rows = Math.ceil(views.length / cols);
  const target = new THREE.WebGLRenderTarget(cols * cellPx, rows * cellPx, {
    colorSpace: THREE.SRGBColorSpace,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    samples: 4,
  });
  target.texture.anisotropy = 4;

  const scene = new THREE.Scene();
  scene.environment = environment;
  scene.environmentIntensity = opts.envIntensity;
  scene.add(ship, new THREE.AmbientLight(opts.sun ? 0x4a6690 : 0xffffff, opts.sun ? 1.3 : 3));
  if (opts.sun) {
    const sun = new THREE.DirectionalLight(0xfff2dc, 2.4);
    sun.position.set(1, 0.7, 0.4);
    scene.add(sun);
  }

  const prevColor = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  const prevAutoClear = renderer.autoClear;
  renderer.setClearColor(0x181214, opts.clearAlpha);
  renderer.autoClear = false;
  target.scissorTest = false;
  renderer.setRenderTarget(target);
  renderer.clear();
  views.forEach((v, i) => {
    const cam = new THREE.OrthographicCamera(-v.halfW, v.halfW, v.halfH, -v.halfH, 0.1, 100);
    cam.position.copy(v.dir).multiplyScalar(50);
    cam.up.copy(v.up);
    cam.lookAt(0, 0, 0);
    target.viewport.set((i % cols) * cellPx, Math.floor(i / cols) * cellPx, cellPx, cellPx);
    renderer.setRenderTarget(target);
    renderer.render(scene, cam);
  });
  renderer.setRenderTarget(null);
  renderer.autoClear = prevAutoClear;
  renderer.setClearColor(prevColor, prevAlpha);
  scene.remove(ship);
  return { target, bytes: target.width * target.height * 4 };
}

/** 平面貼圖用：繞著船拍 方位 × 仰角 張，光影一併烤進去 */
export function bakeSpriteAtlas(
  renderer: THREE.WebGLRenderer,
  ship: THREE.Mesh,
  environment: THREE.Texture,
  cfg: StressConfig,
  radiusM: number,
): BakedAtlas {
  const { azimuth_steps: az, elevation_steps: el, cell_px: px } = cfg.sprite;
  const views: BakeView[] = [];
  for (let e = 0; e < el; e++) {
    const elev = ((e + 0.5) / el - 0.5) * Math.PI;
    for (let a = 0; a < az; a++) {
      const azim = (a / az) * Math.PI * 2;
      views.push({
        dir: new THREE.Vector3(
          Math.sin(azim) * Math.cos(elev),
          Math.sin(elev),
          Math.cos(azim) * Math.cos(elev),
        ),
        up: new THREE.Vector3(0, 1, 0),
        halfW: radiusM,
        halfH: radiusM,
      });
    }
  }
  return bakeAtlas(renderer, ship, environment, views, spriteCols(cfg), px, {
    sun: true,
    clearAlpha: 0,
    envIntensity: 1,
  });
}

/** 圖集排成接近正方形 */
export function spriteCols(cfg: StressConfig): number {
  return Math.ceil(Math.sqrt(cfg.sprite.azimuth_steps * cfg.sprite.elevation_steps));
}

/** 碰撞方塊用：六面各拍一張正投影，只留均勻光，陽光由遊戲場景即時打 */
export function bakeBoxAtlas(
  renderer: THREE.WebGLRenderer,
  ship: THREE.Mesh,
  environment: THREE.Texture,
  cfg: StressConfig,
  half: Vec3,
): BakedAtlas {
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  // 順序與 up 方向對齊 THREE.BoxGeometry 的六個面（+X -X +Y -Y +Z -Z）
  const views: BakeView[] = [
    { dir: v(1, 0, 0), up: v(0, 1, 0), halfW: half.z, halfH: half.y },
    { dir: v(-1, 0, 0), up: v(0, 1, 0), halfW: half.z, halfH: half.y },
    { dir: v(0, 1, 0), up: v(0, 0, -1), halfW: half.x, halfH: half.z },
    { dir: v(0, -1, 0), up: v(0, 0, 1), halfW: half.x, halfH: half.z },
    { dir: v(0, 0, 1), up: v(0, 1, 0), halfW: half.x, halfH: half.y },
    { dir: v(0, 0, -1), up: v(0, 1, 0), halfW: half.x, halfH: half.y },
  ];
  return bakeAtlas(renderer, ship, environment, views, 3, cfg.box_face_px, {
    sun: false,
    clearAlpha: 1,
    envIntensity: 0,
  });
}

/** 方塊幾何：六個面的 UV 對到 3×2 圖集 */
export function buildBoxGeometry(half: Vec3): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(half.x * 2, half.y * 2, half.z * 2);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const face = Math.floor(i / 4);
    uv.setXY(i, ((face % 3) + uv.getX(i)) / 3, (Math.floor(face / 3) + uv.getY(i)) / 2);
  }
  geo.clearGroups();
  return geo;
}
