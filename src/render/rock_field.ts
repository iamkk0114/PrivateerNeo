import * as THREE from 'three';
import type { Asteroid } from '../sim/asteroids.ts';
import { SeededRng } from '../sim/rng.ts';
import type { Vec3 } from '../sim/types.ts';

/** 石塊外形種類數；每顆再加上各自的旋轉與長短軸，看不出重複 */
const SHAPE_COUNT = 4;
/** 可穿過的石塊在鏡頭前這段距離內逐漸消失，穿過時才不會整個畫面一閃 */
const FADE_NEAR_M = 6;
const FADE_FAR_M = 22;

interface RockBatch {
  mesh: THREE.InstancedMesh;
  rocks: Asteroid[];
  /** 旋轉與縮放；位置每幀依玩家座標重算 */
  matrices: THREE.Matrix4[];
}

/** 把球面推成不規則的石塊，最遠點仍在半徑 1 以內 */
function createRockGeometry(rng: SeededRng): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const pos = geo.getAttribute('position');
  // 相鄰三角形各有一份同位置的頂點，用座標當鍵才能一起移動、不裂開
  const radii = new Map<string, number>();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const key = [v.x, v.y, v.z].map((n) => Math.round(n * 1000)).join(',');
    let r = radii.get(key);
    if (r === undefined) {
      r = rng.range(0.62, 1);
      radii.set(key, r);
    }
    v.multiplyScalar(r);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  return geo;
}

function createRockMaterial(fadeNearCamera: boolean): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.08,
    flatShading: true,
  });
  if (fadeNearCamera) {
    // 用網點方式丟掉像素，不需要透明排序
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        float rockFade = smoothstep(${FADE_NEAR_M.toFixed(1)}, ${FADE_FAR_M.toFixed(1)}, length(vViewPosition));
        float rockNoise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (rockFade <= rockNoise) discard;`,
      );
    };
  }
  return mat;
}

/** 一群石塊（InstancedMesh）：位置與半徑直接讀模擬層 */
export class RockField {
  readonly root = new THREE.Group();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly batches: RockBatch[] = [];
  private readonly scratch = new THREE.Matrix4();

  /** passThrough：船會直接穿過的石塊，靠近鏡頭時淡出 */
  constructor(rocks: Asteroid[], passThrough: boolean) {
    this.material = createRockMaterial(passThrough);
    const rng = new SeededRng(4242);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (let s = 0; s < SHAPE_COUNT; s++) {
      const members = rocks.filter((_, i) => i % SHAPE_COUNT === s);
      const mesh = new THREE.InstancedMesh(createRockGeometry(rng), this.material, members.length);
      mesh.frustumCulled = false;
      const matrices = members.map((rock, i) => {
        dummy.rotation.set(rock.spin.x, rock.spin.y, rock.spin.z);
        dummy.scale.set(1, rng.range(0.55, 0.95), rng.range(0.6, 1)).multiplyScalar(rock.radiusM);
        dummy.updateMatrix();
        const shade = rng.range(0.2, 0.46);
        mesh.setColorAt(i, color.setRGB(shade * 1.08, shade, shade * 0.9));
        return dummy.matrix.clone();
      });
      this.batches.push({ mesh, rocks: members, matrices });
      this.root.add(mesh);
    }
  }

  /** Camera-relative：扣掉玩家座標 */
  update(origin: Vec3): void {
    for (const { mesh, rocks, matrices } of this.batches) {
      rocks.forEach((rock, i) => {
        const { x, y, z } = rock.position;
        this.scratch.copy(matrices[i]).setPosition(x - origin.x, y - origin.y, z - origin.z);
        mesh.setMatrixAt(i, this.scratch);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const { mesh } of this.batches) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.material.dispose();
  }
}
