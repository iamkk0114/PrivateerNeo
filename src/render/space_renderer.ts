import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { DEG_TO_RAD, inverseRotateVec3ByQuat, subVec3 } from '../sim/math.ts';
import { SeededRng } from '../sim/rng.ts';
import type { Vec3 } from '../sim/types.ts';
import type { ShipSim } from '../sim/ship_sim.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { createNebulaSkybox, type NebulaSkyboxBundle } from './nebula_skybox.ts';
import { createShieldMaterial } from './shield_shader.ts';

export type CameraMode = 'cockpit' | 'chase';

export interface TargetOverlayState {
  hasTarget: boolean;
  nameKey: string;
  distanceM: number;
  shieldRatio: number;
  inFront: boolean;
  onScreen: boolean;
  xPct: number;
  yPct: number;
  edgeXPct: number;
  edgeYPct: number;
  edgeAngleDeg: number;
  leadVisible: boolean;
  leadXPct: number;
  leadYPct: number;
}

interface TargetVisualEntry {
  root: THREE.Group;
  /** 船身與機鼻，以受擊範圍半尺寸縮放 */
  body: THREE.Group;
  shieldMesh: THREE.Mesh;
  shieldMat: THREE.ShaderMaterial;
  rippleAgeS: number;
}

/**
 * SpaceRenderer：Three.js（WebGL 2）太空 3D 畫面層。
 * - 嚴格只讀 WorldSim 狀態，不修改模擬資料。
 * - 採 Camera-relative rendering：所有物件渲染前扣除玩家世界座標，
 *   將玩家維持在渲染原點 (0,0,0)，配合 JS 雙精度邏輯座標，徹底消除遠距精度抖動。
 * - 視覺層包含：深空星雲天空盒與金屬環境反射、速度線太空微塵、後燃器 FOV 拉伸、
 *   護盾受擊波紋 Shader、雙視角切換（駕駛艙／後方）與統一 dispose() 資源清理。
 */
export class SpaceRenderer {
  public cameraMode: CameraMode = 'cockpit';

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly skybox: NebulaSkyboxBundle;

  private currentFov = 68;
  private lastProcessedHitId = 0;

  // 玩家船網格（置於渲染原點）
  private readonly playerRoot: THREE.Group;
  private readonly playerHullMesh: THREE.Mesh;
  private readonly playerEngineGlow: THREE.Mesh;

  // 靶船、投射物、爆炸視覺池
  private readonly targetVisuals = new Map<string, TargetVisualEntry>();
  private readonly projectileMeshes = new Map<number, THREE.Mesh>();
  private readonly containerMeshes = new Map<number, THREE.Mesh>();
  private readonly explosionMeshes = new Map<number, THREE.Points>();

  // 共享幾何與材質（方便統一 dispose）
  private readonly sharedGeometries: THREE.BufferGeometry[] = [];
  private readonly sharedMaterials: THREE.Material[] = [];
  private readonly laserGeo: THREE.BoxGeometry;
  private readonly laserMat: THREE.MeshBasicMaterial;
  private readonly cannonGeo: THREE.BoxGeometry;
  private readonly cannonMat: THREE.MeshBasicMaterial;
  private readonly containerGeo: THREE.BoxGeometry;
  private readonly containerMat: THREE.MeshStandardMaterial;
  private readonly targetHullGeo: THREE.BoxGeometry;
  private readonly targetHullMat: THREE.MeshStandardMaterial;
  private readonly targetAccentMat: THREE.MeshBasicMaterial;
  private readonly targetNoseGeo: THREE.BoxGeometry;
  private readonly targetShieldGeo: THREE.SphereGeometry;

  // 速度線太空微塵與小行星
  private dustLines: THREE.LineSegments | null = null;
  private dustBasePositions: Float32Array = new Float32Array(0);
  private dustFieldSize = 240;
  private stationGroup: THREE.Group | null = null;
  private stationMaterials: THREE.Material[] = [];
  private asteroidMesh: THREE.InstancedMesh | null = null;
  private asteroidMatrices: THREE.Matrix4[] = [];
  private readonly scratchMatrix = new THREE.Matrix4();

  private readonly handleResizeBound: () => void;

  constructor(canvas: HTMLCanvasElement, world: WorldSim) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();

    // 深空星雲天空盒 ＋ PMREM 金屬環境反射（不用即時 GI）
    this.skybox = createNebulaSkybox(this.renderer);
    this.scene.background = this.skybox.backgroundTexture;
    this.scene.environment = this.skybox.environmentTexture;

    this.camera = new THREE.PerspectiveCamera(
      this.currentFov,
      window.innerWidth / window.innerHeight,
      0.5,
      30000,
    );

    // 恆星方向光 ＋ 低環境光（對齊 GDD 第十六章）
    const sunLight = new THREE.DirectionalLight(0xfff2dc, 2.4);
    sunLight.position.set(1, 0.7, 0.4).normalize();
    this.scene.add(sunLight);
    this.scene.add(new THREE.AmbientLight(0x4a6690, 1.3));

    // 後處理泛光（Glow）
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.8,
      0.38,
      0.58,
    );
    this.composer.addPass(this.bloomPass);

    // 共享幾何與發光材質
    this.laserGeo = new THREE.BoxGeometry(0.28, 0.28, 14.0);
    this.laserMat = new THREE.MeshBasicMaterial({ color: 0x38f2ff });
    this.cannonGeo = new THREE.BoxGeometry(0.24, 0.24, 3.6);
    this.cannonMat = new THREE.MeshBasicMaterial({ color: 0xffc844 });
    // 貨櫃實際約 1 m³，畫大一點並自發光，遠處才看得到
    this.containerGeo = new THREE.BoxGeometry(3, 3, 5);
    this.containerMat = new THREE.MeshStandardMaterial({
      color: 0xc98a3a,
      emissive: 0x7a4a10,
      roughness: 0.6,
      metalness: 0.4,
    });
    // 靶船船身與機鼻以「半尺寸 = 1」建模，實際大小由 syncTargetSize 依受擊範圍縮放
    this.targetHullGeo = new THREE.BoxGeometry(2, 2, 2);
    this.targetHullMat = new THREE.MeshStandardMaterial({
      color: 0x8d3438,
      roughness: 0.35,
      metalness: 0.72,
    });
    this.targetAccentMat = new THREE.MeshBasicMaterial({ color: 0xff7738 });
    this.targetNoseGeo = new THREE.BoxGeometry(0.867, 0.433, 0.12);
    this.targetShieldGeo = new THREE.SphereGeometry(1, 24, 18);

    this.sharedGeometries.push(
      this.containerGeo,
      this.laserGeo,
      this.cannonGeo,
      this.targetHullGeo,
      this.targetNoseGeo,
      this.targetShieldGeo,
    );
    this.sharedMaterials.push(
      this.containerMat,
      this.laserMat,
      this.cannonMat,
      this.targetHullMat,
      this.targetAccentMat,
    );

    // 建立玩家方塊飛船（高金屬度炭灰＋工業發光條）
    this.playerRoot = new THREE.Group();
    const playerHullGeo = new THREE.BoxGeometry(8.0, 4.0, 14.0);
    const playerHullMat = new THREE.MeshStandardMaterial({
      color: 0x3b485c,
      roughness: 0.34,
      metalness: 0.78,
    });
    this.playerHullMesh = new THREE.Mesh(playerHullGeo, playerHullMat);
    this.playerRoot.add(this.playerHullMesh);

    const trimGeo = new THREE.BoxGeometry(8.15, 0.28, 6.0);
    const trimMat = new THREE.MeshBasicMaterial({ color: 0x38e8ff });
    const trimMesh = new THREE.Mesh(trimGeo, trimMat);
    trimMesh.position.set(0, 1.35, -3.5);
    this.playerHullMesh.add(trimMesh);

    const engineGeo = new THREE.BoxGeometry(3.4, 1.4, 0.6);
    const engineMat = new THREE.MeshBasicMaterial({ color: 0x4cc9ff });
    this.playerEngineGlow = new THREE.Mesh(engineGeo, engineMat);
    this.playerEngineGlow.position.set(0, 0, 7.2);
    this.playerHullMesh.add(this.playerEngineGlow);

    this.sharedGeometries.push(playerHullGeo, trimGeo, engineGeo);
    this.sharedMaterials.push(playerHullMat, trimMat, engineMat);
    this.scene.add(this.playerRoot);

    this.rebuildEffects(world);

    this.handleResizeBound = () => this.onResize();
    window.addEventListener('resize', this.handleResizeBound);
  }

  /** 重新建構速度線太空微塵與小行星（支援按 R 熱重載） */
  rebuildEffects(world: WorldSim): void {
    const effects = world.db.getEffects();

    // 1. 速度線太空微塵（LineSegments：每個微塵 2 頂點，依速度往後拉長）
    if (this.dustLines) {
      this.scene.remove(this.dustLines);
      this.dustLines.geometry.dispose();
      (this.dustLines.material as THREE.Material).dispose();
    }
    this.dustFieldSize = effects.space_dust.field_size_m;
    const dustCount = effects.space_dust.count;
    const rngDust = new SeededRng(98765);
    this.dustBasePositions = new Float32Array(dustCount * 3);
    const linePositions = new Float32Array(dustCount * 2 * 3);
    for (let i = 0; i < dustCount; i++) {
      this.dustBasePositions[i * 3] = rngDust.range(0, this.dustFieldSize);
      this.dustBasePositions[i * 3 + 1] = rngDust.range(0, this.dustFieldSize);
      this.dustBasePositions[i * 3 + 2] = rngDust.range(0, this.dustFieldSize);
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
    const [r, g, b] = effects.space_dust.color;
    const dustMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(r, g, b),
      transparent: true,
      opacity: 0.52,
    });
    this.dustLines = new THREE.LineSegments(dustGeo, dustMat);
    this.scene.add(this.dustLines);

    this.rebuildAsteroids(world);
    this.rebuildStation(world);
  }

  /** 太空站：直接用 station.json 的方塊組成，看到的外形就是會撞到的外形 */
  private rebuildStation(world: WorldSim): void {
    this.disposeStation();
    if (!world.station) return;
    const cfg = world.db.getStation();
    const group = new THREE.Group();
    const add = (center: Vec3, half: Vec3, mat: THREE.Material): void => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(half.x * 2, half.y * 2, half.z * 2), mat);
      mesh.position.set(center.x, center.y, center.z);
      group.add(mesh);
    };
    const hull = new THREE.MeshStandardMaterial({ color: 0x8796a6, roughness: 0.55, metalness: 0.5 });
    const strip = new THREE.MeshBasicMaterial({ color: 0x59d8ff });
    const beacon = new THREE.MeshBasicMaterial({ color: 0xffb648 });
    for (const part of cfg.parts) {
      add(part.center_m, part.half_m, hull);
      // 每個模組腰間一圈燈帶，遠看也分得出是人造物
      const { x, y, z } = part.half_m;
      if (y > 15) add(part.center_m, { x: x + 0.6, y: 1.4, z: z + 0.6 }, strip);
    }
    // 機庫口：面向 -Z 的發光框，標示對接方向
    const port = cfg.dock_port_m;
    for (const sx of [-1, 1]) {
      add({ x: port.x + sx * 22, y: port.y, z: port.z + 7 }, { x: 1.5, y: 15, z: 1.5 }, beacon);
      add({ x: port.x, y: port.y + sx * 15, z: port.z + 7 }, { x: 23, y: 1.5, z: 1.5 }, beacon);
    }
    this.stationGroup = group;
    this.stationMaterials = [hull, strip, beacon];
    this.scene.add(group);
  }

  private disposeStation(): void {
    if (!this.stationGroup) return;
    this.scene.remove(this.stationGroup);
    for (const mesh of this.stationGroup.children) (mesh as THREE.Mesh).geometry.dispose();
    for (const m of this.stationMaterials) m.dispose();
    this.stationGroup = null;
  }

  /** 小行星（InstancedMesh）：位置與半徑直接讀模擬層，所見即所撞 */
  private rebuildAsteroids(world: WorldSim): void {
    if (this.asteroidMesh) {
      this.scene.remove(this.asteroidMesh);
      this.asteroidMesh.geometry.dispose();
      (this.asteroidMesh.material as THREE.Material).dispose();
    }
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.08,
      flatShading: true,
    });
    const instanced = new THREE.InstancedMesh(geo, mat, world.asteroids.length);
    instanced.frustumCulled = false;
    const rng = new SeededRng(4242);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    this.asteroidMatrices = world.asteroids.map((a, i) => {
      dummy.rotation.set(a.spin.x, a.spin.y, a.spin.z);
      dummy.scale.setScalar(a.radiusM);
      dummy.updateMatrix();
      const shade = rng.range(0.2, 0.46);
      color.setRGB(shade * 1.08, shade, shade * 0.9);
      instanced.setColorAt(i, color);
      return dummy.matrix.clone();
    });
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    this.asteroidMesh = instanced;
    this.scene.add(instanced);
  }

  private createTargetVisual(): TargetVisualEntry {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    const hull = new THREE.Mesh(this.targetHullGeo, this.targetHullMat);
    body.add(hull);

    // 機鼻發光條（辨識前艙方向）
    const nose = new THREE.Mesh(this.targetNoseGeo, this.targetAccentMat);
    nose.position.set(0, 0.167, -1.04);
    body.add(nose);

    // 護盾受擊波紋橢球外罩
    const shieldMat = createShieldMaterial();
    const shieldMesh = new THREE.Mesh(this.targetShieldGeo, shieldMat);
    root.add(shieldMesh);

    return { root, body, shieldMesh, shieldMat, rippleAgeS: 10 };
  }

  /** 讓靶船外觀與護盾罩大小跟著受擊範圍走（每幀同步，按 R 熱重載後立即生效） */
  private syncTargetSize(visual: TargetVisualEntry, ship: ShipSim): void {
    const { x, y, z } = ship.halfExtents;
    visual.body.scale.set(x, y, z);
    visual.shieldMesh.scale.set(x * 1.45, y * 1.7, z * 1.25);
  }

  private createExplosionPoints(): THREE.Points {
    const count = 90;
    const positions = new Float32Array(count * 3);
    const dirs = new Float32Array(count * 3);
    const rng = new SeededRng(Math.floor(Math.random() * 100000));
    for (let i = 0; i < count; i++) {
      const vx = rng.range(-1, 1);
      const vy = rng.range(-1, 1);
      const vz = rng.range(-1, 1);
      const len = Math.hypot(vx, vy, vz) || 1;
      const speed = rng.range(18, 82);
      dirs[i * 3] = (vx / len) * speed;
      dirs[i * 3 + 1] = (vy / len) * speed;
      dirs[i * 3 + 2] = (vz / len) * speed;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.userData.dirs = dirs;
    const mat = new THREE.PointsMaterial({
      color: 0xff9238,
      size: 3.0,
      transparent: true,
      opacity: 1,
    });
    return new THREE.Points(geo, mat);
  }

  /** 每幀渲染（含 FOV 動態、速度線微塵與護盾受擊波紋更新） */
  render(world: WorldSim, frameDt: number): void {
    const p = world.player;
    const px = p.position.x;
    const py = p.position.y;
    const pz = p.position.z;

    // 1. 處理新命中事件，觸發對應靶船的護盾波紋 Shader
    for (let i = world.recentHits.length - 1; i >= 0; i--) {
      const hit = world.recentHits[i];
      if (hit.id <= this.lastProcessedHitId) continue;
      this.lastProcessedHitId = hit.id;
      const target = world.targets.find((t) => t.id === hit.targetId);
      const visual = this.targetVisuals.get(hit.targetId);
      if (target && visual) {
        const localHit = inverseRotateVec3ByQuat(subVec3(hit.hitPoint, target.position), target.rotation);
        visual.shieldMat.uniforms.uHitLocal.value.set(localHit.x, localHit.y, localHit.z);
        // 有護盾吸收顯示冷青波紋；護盾耗盡打裝甲時改閃淡琥珀橘火花感
        visual.shieldMat.uniforms.uColor.value.setHex(
          hit.shieldDamage > 0.1 ? 0x3ce8ff : 0xff8c38,
        );
        visual.rippleAgeS = 0;
      }
    }

    // 2. 更新玩家船姿態（永遠置於渲染原點）
    this.playerRoot.visible = p.alive;
    this.playerRoot.position.set(0, 0, 0);
    this.playerRoot.quaternion.set(p.rotation.x, p.rotation.y, p.rotation.z, p.rotation.w);
    this.playerHullMesh.rotation.z = this.cameraMode === 'chase' ? p.bankDeg * DEG_TO_RAD : 0;

    // 後燃器開關時改變引擎發光與攝影機 FOV（68° ↔ 76° 平滑拉伸）
    const engineMat = this.playerEngineGlow.material as THREE.MeshBasicMaterial;
    engineMat.color.setHex(p.afterburnerActive ? 0xff7b29 : 0x4cc9ff);
    this.playerEngineGlow.scale.set(
      p.afterburnerActive ? 1.35 : 1.0,
      p.afterburnerActive ? 1.35 : 1.0,
      p.afterburnerActive ? 2.4 : 1.0,
    );

    const targetFov = p.afterburnerActive ? 76 : 68;
    if (Math.abs(this.currentFov - targetFov) > 0.05) {
      this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-7 * frameDt));
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // 3. 依目前視角設定攝影機位置
    const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.playerRoot.quaternion);
    // 駕駛艙視角不畫自己的船身，否則機頭被陽光照亮時會變成一大片白
    this.playerHullMesh.visible = this.cameraMode !== 'cockpit';
    if (this.cameraMode === 'cockpit') {
      const camOffset = new THREE.Vector3(0, 2.35, -1.8).applyQuaternion(
        this.playerRoot.quaternion,
      );
      const camLookTarget = new THREE.Vector3(0, 2.15, -120.0).applyQuaternion(
        this.playerRoot.quaternion,
      );
      this.camera.position.copy(camOffset);
      this.camera.up.copy(camUp);
      this.camera.lookAt(camLookTarget);
    } else {
      const camOffset = new THREE.Vector3(0, 6.5, 22.0).applyQuaternion(this.playerRoot.quaternion);
      const camLookTarget = new THREE.Vector3(0, 1.2, -40.0).applyQuaternion(
        this.playerRoot.quaternion,
      );
      this.camera.position.copy(camOffset);
      this.camera.up.copy(camUp);
      this.camera.lookAt(camLookTarget);
    }
    this.camera.updateMatrixWorld();

    // 4. 更新速度線太空微塵（依玩家速度拉伸線段，呈現高速巡航與側滑方向感）
    if (this.dustLines) {
      const attr = this.dustLines.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const size = this.dustFieldSize;
      const half = size * 0.5;
      const mod = (n: number, m: number) => ((n % m) + m) % m;
      const count = this.dustBasePositions.length / 3;

      // 速度線尾巴偏移量：最低保留 0.35 m 微點，高速或開後燃器拉長
      const speed = Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z);
      const streakScale = p.afterburnerActive ? 0.048 : 0.028;
      let tailX = 0;
      let tailY = 0;
      let tailZ = 0.35;
      if (speed > 2) {
        const len = Math.max(0.35, speed * streakScale);
        tailX = (p.velocity.x / speed) * len;
        tailY = (p.velocity.y / speed) * len;
        tailZ = (p.velocity.z / speed) * len;
      }

      for (let i = 0; i < count; i++) {
        const x = mod(this.dustBasePositions[i * 3] - px, size) - half;
        const y = mod(this.dustBasePositions[i * 3 + 1] - py, size) - half;
        const z = mod(this.dustBasePositions[i * 3 + 2] - pz, size) - half;
        const baseIdx = i * 6;
        arr[baseIdx] = x;
        arr[baseIdx + 1] = y;
        arr[baseIdx + 2] = z;
        arr[baseIdx + 3] = x + tailX;
        arr[baseIdx + 4] = y + tailY;
        arr[baseIdx + 5] = z + tailZ;
      }
      attr.needsUpdate = true;
    }

    // 5. 更新小行星位置（Camera-relative）
    if (this.asteroidMesh) {
      const mat = this.scratchMatrix;
      world.asteroids.forEach((a, i) => {
        mat.copy(this.asteroidMatrices[i]);
        mat.setPosition(a.position.x - px, a.position.y - py, a.position.z - pz);
        this.asteroidMesh?.setMatrixAt(i, mat);
      });
      this.asteroidMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.stationGroup && world.station) {
      const s = world.station.position;
      this.stationGroup.position.set(s.x - px, s.y - py, s.z - pz);
    }

    // 6. 同步靶船與護盾波紋動畫
    const activeTargetIds = new Set<string>();
    const RIPPLE_DURATION_S = 0.45;
    for (const target of world.targets) {
      activeTargetIds.add(target.id);
      let visual = this.targetVisuals.get(target.id);
      if (!visual) {
        visual = this.createTargetVisual();
        this.targetVisuals.set(target.id, visual);
        this.scene.add(visual.root);
      }
      this.syncShipTransform(visual.root, target, px, py, pz);
      this.syncTargetSize(visual, target);

      if (visual.rippleAgeS < RIPPLE_DURATION_S) {
        visual.rippleAgeS += frameDt;
        const progress = Math.min(visual.rippleAgeS / RIPPLE_DURATION_S, 1);
        visual.shieldMat.uniforms.uProgress.value = progress;
        visual.shieldMat.uniforms.uIntensity.value = 1 - progress;
      } else {
        visual.shieldMat.uniforms.uIntensity.value = 0;
      }
    }
    for (const [id, visual] of this.targetVisuals) {
      if (!activeTargetIds.has(id)) {
        this.scene.remove(visual.root);
        visual.shieldMat.dispose();
        this.targetVisuals.delete(id);
      }
    }

    // 7. 同步投射物
    const activeProjIds = new Set<number>();
    const lookHelper = new THREE.Vector3();
    for (const proj of world.projectiles) {
      activeProjIds.add(proj.id);
      let mesh = this.projectileMeshes.get(proj.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          proj.weaponType === 'energy' ? this.laserGeo : this.cannonGeo,
          proj.weaponType === 'energy' ? this.laserMat : this.cannonMat,
        );
        this.projectileMeshes.set(proj.id, mesh);
        this.scene.add(mesh);
      }
      mesh.position.set(proj.position.x - px, proj.position.y - py, proj.position.z - pz);
      lookHelper.set(
        mesh.position.x + proj.velocity.x,
        mesh.position.y + proj.velocity.y,
        mesh.position.z + proj.velocity.z,
      );
      mesh.lookAt(lookHelper);
    }
    for (const [id, mesh] of this.projectileMeshes) {
      if (!activeProjIds.has(id)) {
        this.scene.remove(mesh);
        this.projectileMeshes.delete(id);
      }
    }

    // 7-1. 同步漂流貨櫃（緩慢自轉）
    const activeContainers = new Set<number>();
    for (const c of world.containers) {
      activeContainers.add(c.id);
      let mesh = this.containerMeshes.get(c.id);
      if (!mesh) {
        mesh = new THREE.Mesh(this.containerGeo, this.containerMat);
        this.containerMeshes.set(c.id, mesh);
        this.scene.add(mesh);
      }
      mesh.position.set(c.position.x - px, c.position.y - py, c.position.z - pz);
      mesh.rotation.set(c.id + c.ageS * 0.3, c.id * 2 + c.ageS * 0.2, 0);
    }
    for (const [id, mesh] of this.containerMeshes) {
      if (!activeContainers.has(id)) {
        this.scene.remove(mesh);
        this.containerMeshes.delete(id);
      }
    }

    // 8. 同步爆炸粒子
    const activeExpIds = new Set<number>();
    for (const exp of world.explosions) {
      activeExpIds.add(exp.id);
      let pts = this.explosionMeshes.get(exp.id);
      if (!pts) {
        pts = this.createExplosionPoints();
        this.explosionMeshes.set(exp.id, pts);
        this.scene.add(pts);
      }
      pts.position.set(exp.position.x - px, exp.position.y - py, exp.position.z - pz);
      const dirs = pts.geometry.userData.dirs as Float32Array;
      const attr = pts.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < arr.length; i++) {
        arr[i] = dirs[i] * exp.ageS;
      }
      attr.needsUpdate = true;
      (pts.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - exp.ageS / exp.durationS);
    }
    for (const [id, pts] of this.explosionMeshes) {
      if (!activeExpIds.has(id)) {
        this.scene.remove(pts);
        pts.geometry.dispose();
        (pts.material as THREE.Material).dispose();
        this.explosionMeshes.delete(id);
      }
    }

    this.composer.render();
  }

  toggleCameraMode(): CameraMode {
    this.cameraMode = this.cameraMode === 'cockpit' ? 'chase' : 'cockpit';
    return this.cameraMode;
  }

  /** 將船頭前方 600 m 處的 3D 彈道點投影到螢幕百分比座標 */
  getAimScreenPercent(): { xPct: number; yPct: number } {
    const aimPoint = new THREE.Vector3(0, -0.3, -600).applyQuaternion(this.playerRoot.quaternion);
    aimPoint.project(this.camera);
    return {
      xPct: (aimPoint.x * 0.5 + 0.5) * 100,
      yPct: (-aimPoint.y * 0.5 + 0.5) * 100,
    };
  }

  /** 任意世界座標在螢幕上的位置；在畫面外時收到邊緣（導航點標示用） */
  projectMarker(world: WorldSim, pos: Vec3): { xPct: number; yPct: number; onScreen: boolean } {
    const rel = new THREE.Vector3(
      pos.x - world.player.position.x,
      pos.y - world.player.position.y,
      pos.z - world.player.position.z,
    );
    const cam = rel.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const ndc = rel.project(this.camera);
    const xPct = (ndc.x * 0.5 + 0.5) * 100;
    const yPct = (-ndc.y * 0.5 + 0.5) * 100;
    if (cam.z < -0.5 && xPct > 3 && xPct < 97 && yPct > 5 && yPct < 70) {
      return { xPct, yPct, onScreen: true };
    }
    const len = Math.hypot(cam.x, cam.y) || 1;
    return {
      xPct: Math.max(7, Math.min(93, 50 + (cam.x / len) * 46)),
      yPct: Math.max(8, Math.min(68, 40 - (cam.y / len) * 34)),
      onScreen: false,
    };
  }

  /**
   * 計算最近靶船的擋風玻璃全息投影狀態：
   * - 鎖定框螢幕位置（畫面內顯示方框、畫面外計算貼邊箭頭角度）
   * - 依目前裝備武器彈速計算的前置預判點（Lead Pip，對應 GDD 基本火控電腦）
   */
  getTargetOverlayState(world: WorldSim): TargetOverlayState {
    const nearest = world.getNearestTarget();
    if (!nearest) {
      return {
        hasTarget: false,
        nameKey: '',
        distanceM: 0,
        shieldRatio: 0,
        inFront: false,
        onScreen: false,
        xPct: 50,
        yPct: 50,
        edgeXPct: 50,
        edgeYPct: 50,
        edgeAngleDeg: 0,
        leadVisible: false,
        leadXPct: 50,
        leadYPct: 50,
      };
    }

    const p = world.player;
    const t = nearest.ship;
    const relPos = new THREE.Vector3(
      t.position.x - p.position.x,
      t.position.y - p.position.y,
      t.position.z - p.position.z,
    );

    // 檢查目標是否在攝影機前方
    const camSpace = relPos.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const inFront = camSpace.z < -0.5;

    const ndc = relPos.clone().project(this.camera);
    const xPct = (ndc.x * 0.5 + 0.5) * 100;
    const yPct = (-ndc.y * 0.5 + 0.5) * 100;
    const onScreen = inFront && xPct >= 4 && xPct <= 96 && yPct >= 6 && yPct <= 94;

    // 畫面外時的貼邊導引箭頭方向（以攝影機局部座標 XY 計算，避免背後投影反轉）
    let dirX = camSpace.x;
    let dirY = -camSpace.y; // 螢幕 Y 向下
    const dirLen = Math.hypot(dirX, dirY) || 1;
    dirX /= dirLen;
    dirY /= dirLen;
    const edgeXPct = Math.max(5, Math.min(95, 50 + dirX * 44));
    const edgeYPct = Math.max(8, Math.min(90, 50 + dirY * 41));
    const edgeAngleDeg = (Math.atan2(dirY, dirX) * 180) / Math.PI + 90;

    // 前置預判點（Lead Pip）：兩次迭代估算子彈飛行時間
    const projSpeed = Math.max(p.getActiveWeapon()?.projectile_speed_mps ?? 0, 100);
    const relVel = new THREE.Vector3(
      t.velocity.x - p.velocity.x,
      t.velocity.y - p.velocity.y,
      t.velocity.z - p.velocity.z,
    );
    let tof = nearest.distanceM / projSpeed;
    const leadPos = relPos.clone().addScaledVector(relVel, tof);
    tof = leadPos.length() / projSpeed;
    leadPos.copy(relPos).addScaledVector(relVel, tof);

    const leadCam = leadPos.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const leadNdc = leadPos.clone().project(this.camera);
    const leadXPct = (leadNdc.x * 0.5 + 0.5) * 100;
    const leadYPct = (-leadNdc.y * 0.5 + 0.5) * 100;
    const leadVisible =
      p.getActiveWeapon() !== null &&
      leadCam.z < -0.5 && leadXPct >= 2 && leadXPct <= 98 && leadYPct >= 4 && leadYPct <= 96;

    return {
      hasTarget: true,
      nameKey: world.db.getShip(t.shipId).name_key,
      distanceM: nearest.distanceM,
      shieldRatio: t.shieldMax > 0 ? t.shield / t.shieldMax : 0,
      inFront,
      onScreen,
      xPct,
      yPct,
      edgeXPct,
      edgeYPct,
      edgeAngleDeg,
      leadVisible,
      leadXPct,
      leadYPct,
    };
  }

  private syncShipTransform(
    obj: THREE.Object3D,
    ship: ShipSim,
    originX: number,
    originY: number,
    originZ: number,
  ): void {
    obj.position.set(ship.position.x - originX, ship.position.y - originY, ship.position.z - originZ);
    obj.quaternion.set(ship.rotation.x, ship.rotation.y, ship.rotation.z, ship.rotation.w);
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  /** 徹底釋放所有 WebGL 資源（未來進太空站切換純 2D 時呼叫） */
  dispose(): void {
    window.removeEventListener('resize', this.handleResizeBound);
    this.skybox.dispose();
    this.disposeStation();
    if (this.dustLines) {
      this.dustLines.geometry.dispose();
      (this.dustLines.material as THREE.Material).dispose();
    }
    if (this.asteroidMesh) {
      this.asteroidMesh.geometry.dispose();
      (this.asteroidMesh.material as THREE.Material).dispose();
    }
    for (const visual of this.targetVisuals.values()) {
      visual.shieldMat.dispose();
    }
    for (const pts of this.explosionMeshes.values()) {
      pts.geometry.dispose();
      (pts.material as THREE.Material).dispose();
    }
    for (const g of this.sharedGeometries) g.dispose();
    for (const m of this.sharedMaterials) m.dispose();
    this.composer.dispose();
    this.bloomPass.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
