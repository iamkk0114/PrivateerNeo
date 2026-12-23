import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SeededRng } from '../../sim/rng.ts';
import type { Vec3 } from '../../sim/types.ts';
import { createNebulaSkybox, type NebulaSkyboxBundle } from '../nebula_skybox.ts';
import { GpuTimer } from './gpu_timer.ts';
import { ShipAssets, ShipFleet } from './stress_fleet.ts';
import { SHIP_STYLES, type StressConfig, type StressSetup } from './stress_types.ts';

interface FlightPath {
  /** 螢幕上的相對位置（-1～1），乘上距離後保證整隊都在畫面內 */
  sx: number;
  sy: number;
  distanceM: number;
  radiusM: number;
  phase: number;
  tilt: THREE.Quaternion;
}

/**
 * 壓力測試場景。天空盒、燈光、泛光與解析度設定都和 SpaceRenderer 相同，
 * 但只畫敵機：沒有 AI、彈道、爆炸、微塵與小行星。
 */
export class StressScene {
  readonly assets: ShipAssets;
  readonly gpuTimer: GpuTimer;
  readonly gpuName: string;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(68, 1, 0.5, 30000);
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly skybox: NebulaSkyboxBundle;
  private fleets: ShipFleet[] = [];
  private paths: FlightPath[] = [];
  private closeUp = false;

  private readonly pos = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly spin = new THREE.Quaternion();
  private readonly yAxis = new THREE.Vector3(0, 1, 0);
  private readonly onResizeBound = () => this.onResize();

  constructor(canvas: HTMLCanvasElement, private readonly cfg: StressConfig, half: Vec3) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.skybox = createNebulaSkybox(this.renderer);
    this.scene.background = this.skybox.backgroundTexture;
    this.scene.environment = this.skybox.environmentTexture;
    const sun = new THREE.DirectionalLight(0xfff2dc, 2.4);
    sun.position.set(1, 0.7, 0.4).normalize();
    this.scene.add(sun, new THREE.AmbientLight(0x4a6690, 1.3));

    this.assets = new ShipAssets(this.renderer, this.skybox.environmentTexture, cfg, half);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.8, 0.38, 0.58);
    this.composer.addPass(this.bloomPass);

    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.gpuTimer = new GpuTimer(gl);
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpuName = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));

    this.onResize();
    window.addEventListener('resize', this.onResizeBound);
  }

  get resolution(): string {
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return `${s.x}×${s.y}`;
  }

  /** 換一組畫法與架數；同架數的飛行路徑固定，三種畫法才能公平比較 */
  setFleet(setup: StressSetup): void {
    this.clearFleets();
    this.closeUp = false;
    this.fleets = [new ShipFleet(this.scene, this.assets, setup)];
    const c = this.cfg;
    const rng = new SeededRng(c.seed);
    const euler = new THREE.Euler();
    this.paths = Array.from({ length: setup.count }, () => ({
      sx: rng.range(-0.85, 0.85),
      sy: rng.range(-0.8, 0.8),
      distanceM: rng.range(c.distance_min_m, c.distance_max_m),
      radiusM: rng.range(c.orbit_radius_min_m, c.orbit_radius_max_m),
      phase: rng.range(0, Math.PI * 2),
      tilt: new THREE.Quaternion().setFromEuler(
        euler.set(rng.range(-1.2, 1.2), rng.range(0, 6.28), rng.range(-1.2, 1.2)),
      ),
    }));
  }

  /** 近看比較：三種畫法各一架，並排同步旋轉 */
  setCloseUp(): void {
    this.clearFleets();
    this.closeUp = true;
    this.fleets = SHIP_STYLES.map(
      (style) => new ShipFleet(this.scene, this.assets, { style, batched: false, count: 1 }),
    );
  }

  render(timeS: number): void {
    if (this.closeUp) this.poseCloseUp(timeS);
    else this.poseFleet(timeS);
    this.gpuTimer.measure(() => this.composer.render());
  }

  private poseFleet(timeS: number): void {
    const [fleet] = this.fleets;
    if (!fleet) return;
    const tanY = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const tanX = tanY * this.camera.aspect;
    this.paths.forEach((p, i) => {
      const angle = p.phase + (timeS * this.cfg.ship_speed_mps) / p.radiusM;
      // 近處的船縮小繞圈半徑，避免飛出畫面或撞上鏡頭
      const r = Math.min(p.radiusM, p.distanceM * 0.2);
      this.pos.set(Math.cos(angle) * r, 0, -Math.sin(angle) * r).applyQuaternion(p.tilt);
      this.pos.x += p.sx * p.distanceM * tanX;
      this.pos.y += p.sy * p.distanceM * tanY;
      this.pos.z -= p.distanceM;
      // 機鼻（-Z）朝切線方向
      this.quat.copy(p.tilt).multiply(this.spin.setFromAxisAngle(this.yAxis, angle));
      fleet.setPose(i, this.pos, this.quat, this.camera.position);
    });
    fleet.commit();
  }

  private poseCloseUp(timeS: number): void {
    const dist = 31 / Math.min(1.6, this.camera.aspect);
    const stepX = dist * Math.tan(THREE.MathUtils.degToRad(34)) * this.camera.aspect * 0.64;
    this.quat
      .setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.42)
      .multiply(this.spin.setFromAxisAngle(this.yAxis, timeS * 0.5 + 2.5));
    this.fleets.forEach((fleet, i) => {
      this.pos.set((i - 1) * stepX, 0, -dist);
      // 抵銷左右位置造成的視角差，三架看到的才是同一個角度
      const facing = this.spin
        .setFromAxisAngle(this.yAxis, -Math.atan2(this.pos.x, dist))
        .multiply(this.quat);
      fleet.setPose(0, this.pos, facing, this.camera.position);
      fleet.commit();
    });
  }

  private clearFleets(): void {
    for (const f of this.fleets) f.dispose();
    this.fleets = [];
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResizeBound);
    this.clearFleets();
    this.assets.dispose();
    this.skybox.dispose();
    this.gpuTimer.dispose();
    this.bloomPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
