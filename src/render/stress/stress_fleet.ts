import * as THREE from 'three';
import type { Vec3 } from '../../sim/types.ts';
import {
  bakeBoxAtlas,
  bakeSpriteAtlas,
  buildBoxGeometry,
  spriteCols,
  type BakedAtlas,
} from './stress_bakes.ts';
import { buildShipGeometry, buildShipMaterial } from './stress_ship_model.ts';
import type { ShipStyle, StressConfig, StressSetup } from './stress_types.ts';

/** 三種畫法共用的幾何、材質與圖集，整頁只建一次 */
export class ShipAssets {
  readonly geometry: Record<ShipStyle, THREE.BufferGeometry>;
  readonly material: Record<ShipStyle, THREE.Material>;
  /** 平面貼圖合批用：每架各自指定圖集格子 */
  readonly spriteBatchedMaterial: THREE.MeshBasicMaterial;
  readonly spriteCols: number;
  readonly spriteRows: number;
  readonly textureBytes: Record<'box' | 'sprite', number>;
  private readonly boxAtlas: BakedAtlas;
  private readonly spriteAtlas: BakedAtlas;
  private readonly disposeModelMaterial: () => void;

  constructor(
    renderer: THREE.WebGLRenderer,
    environment: THREE.Texture,
    readonly cfg: StressConfig,
    half: Vec3,
  ) {
    const model = buildShipGeometry(cfg, half);
    const modelMat = buildShipMaterial(cfg);
    this.disposeModelMaterial = modelMat.dispose;
    const radius = Math.hypot(half.x, half.y, half.z);
    const ship = new THREE.Mesh(model, modelMat.material);
    this.boxAtlas = bakeBoxAtlas(renderer, ship, environment, cfg, half);
    this.spriteAtlas = bakeSpriteAtlas(renderer, ship, environment, cfg, radius);
    this.textureBytes = { box: this.boxAtlas.bytes, sprite: this.spriteAtlas.bytes };
    this.spriteCols = spriteCols(cfg);
    this.spriteRows = Math.ceil(
      (cfg.sprite.azimuth_steps * cfg.sprite.elevation_steps) / this.spriteCols,
    );

    this.geometry = {
      model,
      box: buildBoxGeometry(half),
      sprite: new THREE.PlaneGeometry(radius * 2, radius * 2),
    };
    const spriteParams = { map: this.spriteAtlas.target.texture, alphaTest: 0.5 };
    this.material = {
      model: modelMat.material,
      box: new THREE.MeshStandardMaterial({
        map: this.boxAtlas.target.texture,
        roughness: 0.55,
        metalness: 0.35,
      }),
      sprite: new THREE.MeshBasicMaterial(spriteParams),
    };
    this.spriteBatchedMaterial = new THREE.MeshBasicMaterial(spriteParams);
    const scale = `vec2(${(1 / this.spriteCols).toFixed(8)}, ${(1 / this.spriteRows).toFixed(8)})`;
    this.spriteBatchedMaterial.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aCell;')
        .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = (uv + aCell) * ${scale};`);
    };
  }

  trianglesPerShip(style: ShipStyle): number {
    const g = this.geometry[style];
    return (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  }

  dispose(): void {
    for (const g of Object.values(this.geometry)) g.dispose();
    this.disposeModelMaterial();
    this.material.box.dispose();
    this.material.sprite.dispose();
    this.spriteBatchedMaterial.dispose();
    this.boxAtlas.target.dispose();
    this.spriteAtlas.target.dispose();
  }
}

/** 一隊同畫法的敵機；每幀用 setPose 更新位置與姿態 */
export class ShipFleet {
  private readonly meshes: THREE.Mesh[] = [];
  private readonly instanced: THREE.InstancedMesh | null = null;
  private readonly cells: THREE.InstancedBufferAttribute | null = null;
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];

  private readonly matrix = new THREE.Matrix4();
  private readonly unitScale = new THREE.Vector3(1, 1, 1);
  private readonly toCam = new THREE.Vector3();
  private readonly localDir = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly invQuat = new THREE.Quaternion();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly assets: ShipAssets,
    readonly setup: StressSetup,
  ) {
    const { style, batched, count } = setup;
    if (batched) {
      let geo = assets.geometry[style];
      if (style === 'sprite') {
        geo = geo.clone();
        this.ownedGeometries.push(geo);
        this.cells = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
        this.cells.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aCell', this.cells);
      }
      const mat = style === 'sprite' ? assets.spriteBatchedMaterial : assets.material[style];
      this.instanced = new THREE.InstancedMesh(geo, mat, count);
      this.instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.instanced.frustumCulled = false;
      scene.add(this.instanced);
      return;
    }
    for (let i = 0; i < count; i++) {
      let geo = assets.geometry[style];
      if (style === 'sprite') {
        geo = geo.clone();
        this.ownedGeometries.push(geo);
      }
      const mesh = new THREE.Mesh(geo, assets.material[style]);
      mesh.matrixAutoUpdate = false;
      mesh.userData.cell = -1;
      this.meshes.push(mesh);
      scene.add(mesh);
    }
  }

  setPose(i: number, pos: THREE.Vector3, quat: THREE.Quaternion, camPos: THREE.Vector3): void {
    if (this.setup.style === 'sprite') this.poseSprite(i, pos, quat, camPos);
    else this.matrix.compose(pos, quat, this.unitScale);
    if (this.instanced) {
      this.instanced.setMatrixAt(i, this.matrix);
    } else {
      this.meshes[i].matrix.copy(this.matrix);
      this.meshes[i].matrixWorldNeedsUpdate = true;
    }
  }

  commit(): void {
    if (this.instanced) this.instanced.instanceMatrix.needsUpdate = true;
    if (this.cells) this.cells.needsUpdate = true;
  }

  /** 平面永遠面向攝影機，依相對角度挑最接近的一張 */
  private poseSprite(
    i: number,
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    camPos: THREE.Vector3,
  ): void {
    const { azimuth_steps: az, elevation_steps: el } = this.assets.cfg.sprite;
    this.toCam.copy(camPos).sub(pos).normalize();
    this.localDir.copy(this.toCam).applyQuaternion(this.invQuat.copy(quat).invert());
    const azim = Math.atan2(this.localDir.x, this.localDir.z) / (Math.PI * 2);
    const elev = Math.asin(THREE.MathUtils.clamp(this.localDir.y, -1, 1)) / Math.PI + 0.5;
    const a = ((Math.round(azim * az) % az) + az) % az;
    const e = Math.min(el - 1, Math.floor(elev * el));
    this.setCell(i, e * az + a);

    this.up.set(0, 1, 0).applyQuaternion(quat);
    this.right.crossVectors(this.up, this.toCam);
    if (this.right.lengthSq() < 1e-6) this.right.set(1, 0, 0);
    this.right.normalize();
    this.up.crossVectors(this.toCam, this.right);
    this.matrix.makeBasis(this.right, this.up, this.toCam).setPosition(pos);
  }

  private setCell(i: number, cell: number): void {
    const { spriteCols: cols, spriteRows: rows } = this.assets;
    const cx = cell % cols;
    const cy = Math.floor(cell / cols);
    if (this.cells) {
      this.cells.setXY(i, cx, cy);
      return;
    }
    const mesh = this.meshes[i];
    if (mesh.userData.cell === cell) return;
    mesh.userData.cell = cell;
    const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
    // PlaneGeometry 頂點順序：左上、右上、左下、右下
    uv.setXY(0, cx / cols, (cy + 1) / rows);
    uv.setXY(1, (cx + 1) / cols, (cy + 1) / rows);
    uv.setXY(2, cx / cols, cy / rows);
    uv.setXY(3, (cx + 1) / cols, cy / rows);
    uv.needsUpdate = true;
  }

  dispose(): void {
    if (this.instanced) {
      this.scene.remove(this.instanced);
      this.instanced.dispose();
    }
    for (const m of this.meshes) this.scene.remove(m);
    for (const g of this.ownedGeometries) g.dispose();
  }
}
