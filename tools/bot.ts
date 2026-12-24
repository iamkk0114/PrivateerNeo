import { avoidObstacles, leadPoint, steerToward, throttleToward } from '../src/sim/autopilot.ts';
import { DEG_TO_RAD, addVec3, lengthVec3, normalizeVec3, scaleVec3, subVec3, vec3 } from '../src/sim/math.ts';
import { SeededRng } from '../src/sim/rng.ts';
import { IDLE_INPUT, type ShipControlInput, type Vec3 } from '../src/sim/types.ts';
import type { WorldSim } from '../src/sim/world_sim.ts';

/** 自動玩家：以和真人相同的操控輸入開船，用來在 Node 跑完整流程與戰鬥統計 */
export class PlayerBot {
  private readonly rng: SeededRng;
  private readonly aimErrorDeg: number;
  private error: Vec3 = vec3();
  private errorLeftS = 0;

  constructor(seed: number, aimErrorDeg = 0.9) {
    this.rng = new SeededRng(seed);
    this.aimErrorDeg = aimErrorDeg;
  }

  flyTo(world: WorldSim, target: Vec3, throttle = 1, afterburner = false): ShipControlInput {
    const p = world.player;
    const dir = avoidObstacles(p, subVec3(target, p.position), world.asteroids);
    const { yawAxis, pitchAxis, errorRad } = steerToward(p, dir);
    return {
      ...IDLE_INPUT,
      yawAxis,
      pitchAxis,
      throttleAxis: throttleToward(p, throttle),
      afterburner: afterburner && errorRad < 0.3,
    };
  }

  fight(world: WorldSim, dt: number): ShipControlInput {
    const p = world.player;
    const nearest = world.getNearestTarget();
    if (!nearest) return this.flyTo(world, addVec3(p.position, vec3(0, 0, -1000)), 0.3);
    this.errorLeftS -= dt;
    if (this.errorLeftS <= 0) {
      const e = Math.tan(this.aimErrorDeg * DEG_TO_RAD);
      this.error = vec3(this.rng.range(-e, e), this.rng.range(-e, e), this.rng.range(-e, e));
      this.errorLeftS = 0.5;
    }
    const speed = p.getActiveWeapon()?.projectile_speed_mps ?? 1000;
    const aim = normalizeVec3(
      addVec3(normalizeVec3(leadPoint(p, nearest.ship, speed).offset), this.error),
    );
    const dir = avoidObstacles(p, aim, world.asteroids);
    const { yawAxis, pitchAxis, errorRad } = steerToward(p, dir);
    return {
      ...IDLE_INPUT,
      yawAxis,
      pitchAxis,
      throttleAxis: throttleToward(p, nearest.distanceM > 700 ? 0.9 : 0.4),
      firePrimary: nearest.distanceM < 1100 && errorRad < 3 * DEG_TO_RAD,
    };
  }

  /** 背對最近的敵人直線逃跑 */
  flee(world: WorldSim, afterburner: boolean): ShipControlInput {
    const p = world.player;
    const nearest = world.getNearestTarget();
    if (!nearest) return this.flyTo(world, addVec3(p.position, vec3(0, 0, -1000)), 1);
    const away = normalizeVec3(subVec3(p.position, nearest.ship.position));
    return this.flyTo(world, addVec3(p.position, scaleVec3(away, 5000)), 1, afterburner);
  }
}

export function distanceTo(world: WorldSim, pos: Vec3): number {
  return lengthVec3(subVec3(pos, world.player.position));
}
