import * as THREE from 'three';
import type { ShipGalleryConfig } from '../../sim/types.ts';
import type { Nozzle } from './ship_builder.ts';
import { assembleShip } from './ship_catalog.ts';
import { buildShipMaterial, type ShipMaterialBundle } from './ship_material.ts';

/** 尾焰長度＝噴口半徑 × 倍數；依油門在怠速與全推之間變化 */
const PLUME_IDLE = 1.2;
const PLUME_FULL = 5;
const PLUME_AFTERBURNER = 11;
/** 亮度超過 1 才會觸發泛光 */
const PLUME_CRUISE_COLOR = new THREE.Color(0x4cc9ff);
const PLUME_AFTERBURNER_COLOR = new THREE.Color(0xff7b29).multiplyScalar(2.4);

interface ModelAsset {
  geometry: THREE.BufferGeometry;
  nozzles: Nozzle[];
  worn: boolean;
}

/** 一艘放進場景的船：船身一次繪製，每個噴口一道尾焰 */
export class ShipModel {
  readonly root = new THREE.Group();
  /** 船身（不含尾焰），用來量外框或開陰影 */
  readonly hull: THREE.Mesh;
  private readonly plumes: THREE.Mesh[];
  private readonly plumeMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  constructor(asset: ModelAsset, material: THREE.Material, plumeGeo: THREE.BufferGeometry) {
    this.hull = new THREE.Mesh(asset.geometry, material);
    this.root.add(this.hull);
    this.plumes = asset.nozzles.map(({ pos, radius }) => {
      const plume = new THREE.Mesh(plumeGeo, this.plumeMat);
      plume.position.copy(pos);
      plume.scale.setScalar(radius);
      this.root.add(plume);
      return plume;
    });
  }

  setThrust(throttle: number, afterburner: boolean): void {
    this.plumeMat.color.copy(afterburner ? PLUME_AFTERBURNER_COLOR : PLUME_CRUISE_COLOR);
    const length = afterburner ? PLUME_AFTERBURNER : THREE.MathUtils.lerp(PLUME_IDLE, PLUME_FULL, throttle);
    for (const plume of this.plumes) {
      plume.visible = afterburner || throttle > 0.01;
      plume.scale.z = plume.scale.x * length;
    }
  }

  /** 只釋放這艘船自己的材質；幾何與船身材質由 ShipModelLibrary 共用 */
  dispose(): void {
    this.plumeMat.dispose();
  }
}

/** 遊戲用的船艦模型庫：同款船共用幾何，全部的船共用兩份材質（乾淨／鏽蝕） */
export class ShipModelLibrary {
  private readonly assets = new Map<string, ModelAsset>();
  private readonly materials = new Map<boolean, ShipMaterialBundle>();
  private readonly plumeGeo = makePlumeGeometry();

  constructor(private readonly cfg: ShipGalleryConfig) {}

  create(modelId: string): ShipModel {
    const asset = this.asset(modelId);
    return new ShipModel(asset, this.material(asset.worn), this.plumeGeo);
  }

  /** 共用的船身材質；停機坪場景也用這一份 */
  material(worn: boolean): THREE.Material {
    let bundle = this.materials.get(worn);
    if (!bundle) {
      bundle = buildShipMaterial(worn ? 8 : 7, worn);
      this.materials.set(worn, bundle);
    }
    return bundle.material;
  }

  private asset(modelId: string): ModelAsset {
    let asset = this.assets.get(modelId);
    if (!asset) {
      const ship = this.cfg.groups.flatMap((g) => g.ships).find((s) => s.id === modelId);
      if (!ship) throw new Error(`ship_gallery.json 沒有模型「${modelId}」`);
      const palette = this.cfg.palettes[ship.palette];
      if (!palette) throw new Error(`沒有「${ship.palette}」色票`);
      const b = assembleShip(ship);
      const nozzles = b.nozzles(ship.length_m);
      asset = { geometry: b.build(palette, ship.length_m, ship.trim_tile_m), nozzles, worn: ship.worn };
      this.assets.set(modelId, asset);
    }
    return asset;
  }

  dispose(): void {
    for (const a of this.assets.values()) a.geometry.dispose();
    for (const m of this.materials.values()) m.dispose();
    this.plumeGeo.dispose();
  }
}

/** 尾焰：朝 +Z 的錐形，根部亮、尾端黑（加法混色下等於透明） */
function makePlumeGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.12, 0.92, 1, 12, 4, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  const pos = geo.getAttribute('position');
  const color = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) color.fill((1 - pos.getZ(i)) ** 2 * 0.8, i * 3, i * 3 + 3);
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return geo;
}
