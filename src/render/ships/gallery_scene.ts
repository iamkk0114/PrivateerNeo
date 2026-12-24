import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { createNebulaSkybox, type NebulaSkyboxBundle } from '../nebula_skybox.ts';
import type { ShipEntry, ShipGalleryConfig } from '../../sim/types.ts';
import { buildShip } from './ship_catalog.ts';
import { buildShipMaterial, type ShipMaterialBundle } from './ship_material.ts';

export type ViewName = 'hero' | 'front' | 'side' | 'top' | 'rear' | 'belly';

/** 各視角的鏡頭方向（從船看向鏡頭） */
const VIEW_DIRS: Readonly<Record<ViewName, readonly [number, number, number]>> = {
  hero: [0.78, 0.42, -0.9],
  front: [0, 0.12, -1],
  side: [1, 0.06, 0.001],
  top: [0.001, 1, 0.02],
  rear: [0.5, 0.36, 1],
  belly: [0.62, -0.62, -0.7],
};

const FOV_DEG = 32;
const PERSON_HEIGHT_M = 1.8;

/** 展示頁的 3D 場景：一次顯示一艘，或同派系各艘照真實比例並排 */
export class GalleryScene {
  readonly controls: OrbitControls;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.1, 4000);
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly skybox: NebulaSkyboxBundle;
  private readonly studioEnv: THREE.WebGLRenderTarget;
  private readonly clean: ShipMaterialBundle;
  private readonly worn: ShipMaterialBundle;
  private readonly key = new THREE.DirectionalLight(0xfff2dc, 1);
  private readonly rim = new THREE.DirectionalLight(0xffffff, 1);
  private readonly ambient = new THREE.AmbientLight(0x4a6690, 1);
  private readonly wireMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3 });
  private readonly floor = new THREE.Group();
  private readonly shadowMat = new THREE.ShadowMaterial({ opacity: 0.42 });
  private readonly shadowPlane: THREE.Mesh;
  private readonly person: THREE.Mesh;
  private readonly geometries = new Map<string, THREE.BufferGeometry>();
  private readonly ships = new THREE.Group();
  private readonly resizeObserver: ResizeObserver;

  private studio = true;
  private wire = false;
  private backdrop = new THREE.Color('#202020');
  private fitSize = new THREE.Vector3(10, 4, 10);
  private view: ViewName = 'hero';
  private flight: { from: THREE.Vector3; to: THREE.Vector3; t: number } | null = null;

  constructor(canvas: HTMLCanvasElement, private readonly cfg: ShipGalleryConfig) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.skybox = createNebulaSkybox(this.renderer);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.studioEnv = pmrem.fromScene(room, 0.03);
    room.dispose();
    pmrem.dispose();
    this.clean = buildShipMaterial(7, false);
    this.worn = buildShipMaterial(8, true);

    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 3;
    this.scene.add(this.key, this.key.target, this.rim, this.ambient, this.ships, this.floor);

    this.shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.shadowMat);
    this.shadowPlane.receiveShadow = true;
    this.person = makePerson();
    this.floor.add(this.shadowPlane, this.person);

    // 多重取樣的離屏畫布：邊緣才不會有鋸齒
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.34, 0.45, 1.05);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.autoRotateSpeed = 1.1;
    this.controls.addEventListener('start', () => (this.flight = null));

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement as HTMLElement);
    this.applyLighting();
    this.resize();
  }

  triangles(ship: ShipEntry): number {
    return this.geometry(ship).getAttribute('position').count / 3;
  }

  size(ship: ShipEntry): THREE.Vector3 {
    return (this.geometry(ship).boundingBox as THREE.Box3).getSize(new THREE.Vector3());
  }

  /** 顯示一艘或並排多艘；回傳前會把鏡頭擺到能看到全部的距離 */
  show(ships: readonly ShipEntry[], backdrop: string): void {
    this.ships.clear();
    // 色調映射會壓暗底色，先補回來才會和清單縮圖一致
    this.backdrop.set(backdrop).multiplyScalar(1.7);
    const sizes = ships.map((s) => this.size(s));
    const gap = Math.max(...sizes.map((s) => s.x)) * 0.12 + 2;
    const width = sizes.reduce((s, v) => s + v.x, 0) + gap * (ships.length - 1);
    const height = Math.max(...sizes.map((s) => s.y));
    const depth = Math.max(...sizes.map((s) => s.z));
    let x = -width / 2;
    ships.forEach((ship, i) => {
      const mesh = new THREE.Mesh(this.geometry(ship), ship.worn ? this.worn.material : this.clean.material);
      mesh.castShadow = mesh.receiveShadow = true;
      // 並排時讓船底對齊同一高度
      mesh.position.set(x + sizes[i].x / 2, ships.length > 1 ? (sizes[i].y - height) / 2 : 0, 0);
      x += sizes[i].x + gap;
      this.ships.add(mesh);
      if (this.wire) mesh.add(this.wireOf(ship));
    });
    this.shown = ships;
    this.fitSize.set(width, height, depth);
    this.placeFloor();
    this.applyLighting();
    this.setView('hero', true);
  }

  private shown: readonly ShipEntry[] = [];

  setView(view: ViewName, instant = false): void {
    this.view = view;
    const to = this.viewPosition(view);
    this.controls.minDistance = this.fitSize.length() * 0.28;
    this.controls.maxDistance = this.fitSize.length() * 8;
    if (instant) {
      this.flight = null;
      this.camera.position.copy(to);
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    } else this.flight = { from: this.camera.position.clone(), to, t: 0 };
  }

  setStudio(on: boolean): void {
    this.studio = on;
    this.applyLighting();
  }

  setWire(on: boolean): void {
    this.wire = on;
    this.ships.children.forEach((mesh, i) => {
      for (const line of [...mesh.children]) {
        (line as THREE.LineSegments).geometry.dispose();
        mesh.remove(line);
      }
      if (on) mesh.add(this.wireOf(this.shown[i]));
    });
  }

  render(dt: number): void {
    if (this.flight) {
      const f = this.flight;
      f.t = Math.min(1, f.t + dt * 1.8);
      const k = THREE.MathUtils.smootherstep(f.t, 0, 1);
      // 沿球面移動，鏡頭才不會穿過船身
      const dir = f.from.clone().normalize().lerp(f.to.clone().normalize(), k);
      if (dir.lengthSq() < 1e-4) dir.set(0, 1, 0);
      this.camera.position.copy(dir.normalize().multiplyScalar(THREE.MathUtils.lerp(f.from.length(), f.to.length(), k)));
      if (f.t >= 1) this.flight = null;
    }
    this.controls.update(dt);
    // 從底下看時收起地板，才看得到船腹
    this.floor.visible = this.studio && this.camera.position.y > this.floor.position.y;
    this.composer.render(dt);
  }

  /** 清單縮圖：用同一個 renderer 畫小圖，畫完還原尺寸 */
  thumbnails(ships: ReadonlyArray<{ ship: ShipEntry; backdrop: string }>, w: number, h: number): string[] {
    const canvas = this.renderer.domElement;
    const ratio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(2);
    this.renderer.setSize(w, h, false);
    this.renderer.shadowMap.enabled = true;
    const camera = this.camera.clone();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const urls = ships.map(({ ship, backdrop }) => {
      this.show([ship], backdrop);
      this.floor.visible = false;
      camera.position.copy(this.viewPosition('hero', w / h)).multiplyScalar(0.8);
      camera.lookAt(0, 0, 0);
      this.renderer.render(this.scene, camera);
      return canvas.toDataURL('image/webp', 0.85);
    });
    this.renderer.setPixelRatio(ratio);
    this.resize();
    return urls;
  }

  private geometry(ship: ShipEntry): THREE.BufferGeometry {
    let geo = this.geometries.get(ship.id);
    if (!geo) {
      geo = buildShip(this.cfg, ship);
      this.geometries.set(ship.id, geo);
    }
    return geo;
  }

  private wireOf(ship: ShipEntry): THREE.LineSegments {
    return new THREE.LineSegments(new THREE.WireframeGeometry(this.geometry(ship)), this.wireMat);
  }

  /** 依實際投影算出剛好容納整艘船的鏡頭位置 */
  private viewPosition(view: ViewName, aspect = this.camera.aspect): THREE.Vector3 {
    const dir = new THREE.Vector3(...VIEW_DIRS[view]).normalize();
    const probe = new THREE.PerspectiveCamera();
    probe.position.copy(dir);
    probe.lookAt(0, 0, 0);
    const inv = probe.quaternion.clone().invert();
    const tanY = Math.tan(THREE.MathUtils.degToRad(FOV_DEG / 2));
    let dist = 0;
    const v = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5).multiply(this.fitSize).applyQuaternion(inv);
      dist = Math.max(dist, v.z + Math.abs(v.x) / (tanY * aspect), v.z + Math.abs(v.y) / tanY);
    }
    // 畫面上下要留給文字與按鈕
    return dir.multiplyScalar(dist * (view === 'top' ? 1.35 : 1.12));
  }

  private placeFloor(): void {
    const r = Math.max(this.fitSize.x, this.fitSize.z);
    this.floor.position.y = -this.fitSize.y / 2 - Math.max(0.6, this.fitSize.y * 0.18);
    this.shadowPlane.scale.set(r * 5, 1, r * 5);
    this.person.position.set(-this.fitSize.x / 2 - 1.2, 0, -this.fitSize.z * 0.28);
  }

  private applyLighting(): void {
    const r = this.fitSize.length();
    this.renderer.toneMappingExposure = this.studio ? 1.0 : 1.15;
    this.scene.background = this.studio ? this.backdrop : this.skybox.backgroundTexture;
    this.scene.environment = this.studio ? this.studioEnv.texture : this.skybox.environmentTexture;
    this.scene.environmentIntensity = this.studio ? 0.55 : 1;
    this.key.position.set(0.75, 1.1, -0.5).normalize().multiplyScalar(r * 1.5);
    // 太空光線的恆星方向與強度取自遊戲場景
    if (!this.studio) this.key.position.set(1, 0.7, 0.4).normalize().multiplyScalar(r * 1.5);
    this.key.intensity = this.studio ? 2.6 : 2.4;
    this.rim.position.set(-0.8, 0.35, 0.9);
    this.rim.intensity = this.studio ? 1.5 : 0;
    this.ambient.color.set(this.studio ? 0xffffff : 0x4a6690);
    this.ambient.intensity = this.studio ? 0.55 : 1.3;
    const cam = this.key.shadow.camera;
    cam.left = cam.bottom = -r * 0.62;
    cam.right = cam.top = r * 0.62;
    cam.near = r * 0.4;
    cam.far = r * 3.2;
    cam.updateProjectionMatrix();
    this.key.shadow.normalBias = r * 0.0012;
    this.key.shadow.bias = -0.0004;
  }

  private resize(): void {
    const box = (this.renderer.domElement.parentElement as HTMLElement).getBoundingClientRect();
    const [w, h] = [Math.max(1, Math.round(box.width)), Math.max(1, Math.round(box.height))];
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    if (this.shown.length > 0) this.setView(this.view, true);
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.setWire(false);
    for (const g of this.geometries.values()) g.dispose();
    for (const m of [this.shadowPlane, this.person]) m.geometry.dispose();
    this.shadowMat.dispose();
    (this.person.material as THREE.Material).dispose();
    this.wireMat.dispose();
    this.clean.dispose();
    this.worn.dispose();
    this.studioEnv.dispose();
    this.skybox.dispose();
    this.key.dispose();
    this.bloom.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/** 比例尺用的人形（1.8 公尺） */
function makePerson(): THREE.Mesh {
  const outline = new THREE.Shape();
  const half: Array<[number, number]> = [
    [0.03, 0], [0.13, 0], [0.12, 0.45], [0.16, 0.85], [0.17, 0.95], [0.25, 0.9], [0.27, 1.38], [0.2, 1.48], [0.07, 1.5], [0.11, 1.6], [0.11, 1.74], [0.05, PERSON_HEIGHT_M],
  ];
  outline.setFromPoints([
    ...half.map(([x, y]) => new THREE.Vector2(x, y)),
    ...[...half].reverse().map(([x, y]) => new THREE.Vector2(-x, y)),
    new THREE.Vector2(0, 0.8),
  ]);
  const geo = new THREE.ExtrudeGeometry(outline, { depth: 0.16, bevelEnabled: false }).rotateY(Math.PI * 0.8);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 0.9 }));
  mesh.castShadow = true;
  return mesh;
}
