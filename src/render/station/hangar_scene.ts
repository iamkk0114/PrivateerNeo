import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { HangarSceneConfig, ShipGalleryConfig } from '../../sim/types.ts';
import { createNebulaSkybox, type NebulaSkyboxBundle } from '../nebula_skybox.ts';
import { ShipModelLibrary, type ShipModel } from '../ships/ship_models.ts';
import {
  beaconPoints,
  buildDoorFrame,
  buildHangar,
  buildMouthField,
  doorAnchor,
  DOOR_IDS,
  type HangarDoorId,
} from './hangar_model.ts';

export type { HangarDoorId };

/** 門在畫面上的位置；points 是相對畫面左上角的像素座標 */
export interface DoorHotspot {
  id: HangarDoorId;
  points: Array<{ x: number; y: number }>;
}

export interface HangarSceneOptions {
  cfg: HangarSceneConfig;
  shipModels: ShipGalleryConfig;
  /** 停在機庫裡的船（ship_gallery.json 的模型 id） */
  modelId: string;
  /** 招牌文字 */
  signs: Record<HangarDoorId, string>;
  /** 畫面大小改變時回報每扇門的位置 */
  onLayout: (hotspots: DoorHotspot[]) => void;
}

interface DoorLight {
  color: THREE.Color;
  sign: THREE.MeshBasicMaterial;
  frame: THREE.MeshBasicMaterial;
}

/**
 * 太空站停機坪：固定鏡頭的即時 3D 場景，停著玩家目前的船。
 * 鏡頭與物件都不動，陰影只算一次，之後只有警示燈閃爍與門的醒目提示會變。
 */
export class HangarScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly skybox: NebulaSkyboxBundle;
  private readonly roomEnv: THREE.WebGLRenderTarget;
  private readonly library: ShipModelLibrary;
  private readonly ship: ShipModel;
  private readonly doors = new Map<HangarDoorId, DoorLight>();
  private readonly beaconColor: THREE.Color;
  private readonly beaconMat = new THREE.MeshBasicMaterial();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly resizeObserver: ResizeObserver;
  private readonly cfg: HangarSceneConfig;
  private readonly onLayout: HangarSceneOptions['onLayout'];
  private rafId = 0;
  private lastDrawMs = -Infinity;

  constructor(canvas: HTMLCanvasElement, { cfg, shipModels, modelId, signs, onLayout }: HangarSceneOptions) {
    this.cfg = cfg;
    this.onLayout = onLayout;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = cfg.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    this.skybox = createNebulaSkybox(this.renderer);
    this.scene.background = this.skybox.backgroundTexture;
    this.scene.backgroundIntensity = cfg.lights.background_ratio;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.roomEnv = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.roomEnv.texture;
    this.scene.environmentIntensity = cfg.lights.environment_ratio;

    this.camera = new THREE.PerspectiveCamera(cfg.camera.fov_deg, 1, 0.1, 500);
    this.camera.position.copy(cfg.camera.position_m);
    this.camera.lookAt(new THREE.Vector3().copy(cfg.camera.look_at_m));

    this.library = new ShipModelLibrary(shipModels);
    const hall = new THREE.Mesh(this.keep(buildHangar(cfg)), this.library.material(false));
    hall.castShadow = hall.receiveShadow = true;
    this.scene.add(hall);

    this.ship = this.library.create(modelId);
    this.placeShip();

    const field = new THREE.MeshBasicMaterial({
      color: cfg.colors.field,
      transparent: true,
      opacity: 0.02,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.scene.add(new THREE.Mesh(this.keep(buildMouthField()), this.keep(field)));

    this.beaconColor = new THREE.Color(cfg.colors.beacon);
    this.addBeacons();
    this.addLights();
    const frameGeo = this.keep(buildDoorFrame());
    for (const id of DOOR_IDS) this.addDoor(id, signs[id], frameGeo);
    this.setHighlight(null);

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.34, 0.45, 1.05);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement as HTMLElement);
  }

  /** 讓指定的門變亮；null 為全部恢復 */
  setHighlight(active: HangarDoorId | null): void {
    for (const [id, door] of this.doors) {
      const gain = id === active ? this.cfg.sign_brightness_hover : this.cfg.sign_brightness;
      door.sign.color.setScalar(gain);
      door.frame.color.copy(door.color).multiplyScalar(gain);
    }
  }

  /** 切到交易所或改裝廠時停止繪製，回來再繼續 */
  setRunning(running: boolean): void {
    cancelAnimationFrame(this.rafId);
    if (running) this.rafId = requestAnimationFrame(this.frame);
  }

  private readonly frame = (nowMs: number): void => {
    this.rafId = requestAnimationFrame(this.frame);
    // 留半毫秒誤差，避免 60 Hz 螢幕上每次都差一點而少畫一幀
    if (nowMs - this.lastDrawMs < 1000 / this.cfg.max_fps - 0.5) return;
    this.lastDrawMs = nowMs;
    this.draw(nowMs / 1000);
  };

  private draw(timeS: number): void {
    const { period_s, min_ratio } = this.cfg.beacon;
    const wave = 0.5 + 0.5 * Math.sin((timeS / period_s) * Math.PI * 2);
    this.beaconMat.color.copy(this.beaconColor).multiplyScalar(THREE.MathUtils.lerp(min_ratio, 1, wave ** 3) * 3);
    this.composer.render();
  }

  private placeShip(): void {
    const { hull, root } = this.ship;
    hull.castShadow = hull.receiveShadow = true;
    this.ship.setThrust(0, false);
    hull.geometry.computeBoundingBox();
    const bottom = (hull.geometry.boundingBox as THREE.Box3).min.y;
    const { position_m: p, yaw_deg } = this.cfg.ship;
    // 船底（起落架）貼齊地板，換成任何一艘船都不會陷進去或飄起來
    root.position.set(p.x, p.y - bottom, p.z);
    root.rotation.y = THREE.MathUtils.degToRad(yaw_deg);
    this.scene.add(root);
  }

  private addBeacons(): void {
    const points = beaconPoints(this.cfg.ship);
    const geo = this.keep(new THREE.SphereGeometry(0.16, 10, 6));
    const mesh = new THREE.InstancedMesh(geo, this.keep(this.beaconMat), points.length);
    const m = new THREE.Matrix4();
    points.forEach((p, i) => mesh.setMatrixAt(i, m.makeTranslation(...p)));
    this.disposables.push(mesh);
    this.scene.add(mesh);
  }

  private addLights(): void {
    const { lights, ship } = this.cfg;
    this.scene.add(new THREE.AmbientLight(0x9fc0e0, lights.ambient));
    const at = ship.position_m;
    const spot = (color: number, candela: number, x: number, y: number, z: number, angleDeg: number): THREE.SpotLight => {
      const light = new THREE.SpotLight(color, candela, 0, THREE.MathUtils.degToRad(angleDeg), 0.7);
      light.position.set(x, y, z);
      light.target.position.set(at.x, 1, at.z);
      this.disposables.push(light);
      this.scene.add(light, light.target);
      return light;
    };
    // 主燈從左前上方照船，並負責陰影
    const key = spot(0xfff0dc, lights.key_candela, at.x - 8, 11.2, at.z + 11, 52);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 60;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.03;
    // 冷色輪廓光從機庫口方向打回來，把船和背景分開
    spot(0x8fc4ff, lights.fill_candela, at.x + 6, 10, MOUTH_LIGHT_Z, 60);
  }

  private addDoor(id: HangarDoorId, text: string, frameGeo: THREE.BufferGeometry): void {
    const { matrix, sign } = doorAnchor(id);
    const color = new THREE.Color(this.cfg.colors[id]);
    const group = new THREE.Group();
    group.applyMatrix4(matrix);

    const map = this.keep(makeSignTexture(text, this.cfg.colors[id], sign.w / sign.h));
    map.anisotropy = 8;
    const signMat = this.keep(new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
    const board = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(sign.w, sign.h)), signMat);
    board.position.copy(sign.center);

    const frame = this.keep(new THREE.MeshBasicMaterial());
    group.add(board, new THREE.Mesh(frameGeo, frame));

    // 門內與門外各一盞，讓門口的光灑到地上
    for (const [y, z, k] of [[3.6, -3, 1], [4.4, 2.6, 0.7]]) {
      const lamp = new THREE.PointLight(color, this.cfg.lights.door_candela * k, 16);
      lamp.position.set(0, y, z);
      this.disposables.push(lamp);
      group.add(lamp);
    }
    this.scene.add(group);
    this.doors.set(id, { color, sign: signMat, frame });
  }

  private keep<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private resize(): void {
    const box = (this.renderer.domElement.parentElement as HTMLElement).getBoundingClientRect();
    // 切到其他畫面時容器會隱藏，大小為 0
    if (box.width < 1 || box.height < 1) return;
    const [w, h] = [Math.round(box.width), Math.round(box.height)];
    const { fov_deg, min_aspect } = this.cfg.camera;
    const aspect = w / h;
    const tan = Math.tan(THREE.MathUtils.degToRad(fov_deg / 2)) * Math.max(1, min_aspect / aspect);
    this.camera.fov = THREE.MathUtils.radToDeg(Math.atan(tan) * 2);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.onLayout(
      DOOR_IDS.map((id) => ({
        id,
        points: doorAnchor(id).corners.map((corner) => {
          const p = corner.project(this.camera);
          return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
        }),
      })),
    );
    // 改尺寸會清空畫布，立刻補畫才不會閃黑
    this.draw(performance.now() / 1000);
  }

  dispose(): void {
    this.setRunning(false);
    this.resizeObserver.disconnect();
    this.ship.dispose();
    this.library.dispose();
    for (const item of this.disposables) item.dispose();
    this.roomEnv.dispose();
    this.skybox.dispose();
    this.bloom.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/** 輪廓光的位置，在機庫口內側 */
const MOUTH_LIGHT_Z = -19;

/** 發光招牌：透明底、彩色字 */
function makeSignTexture(text: string, color: string, aspect: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.height = 256;
  canvas.width = Math.round(256 * aspect);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('無法取得 2D Canvas 建立招牌');
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 172px "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 8, canvas.width * 0.94);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
