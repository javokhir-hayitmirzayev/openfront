import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  zInt,
  zNum,
  zPlayerRef,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import {
  bestShoreDeploymentSource,
  targetTransportTile,
} from "../game/TransportShipUtils";
import { WaterPathFinder } from "../pathfinding/PathFinder";
import { SpatialQuery } from "../pathfinding/spatial/SpatialQuery";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { TransportShipExecution } from "./TransportShipExecution";

export const BOAT_SWARM_SIZE = 10;

export function planBoatSwarm(
  game: Game,
  player: Player,
  ref: TileRef,
  troops?: number,
): TransportShipExecution[] {
  const fallbackTroops = troops ?? 0;
  if (!game.isValidRef(ref)) {
    return [new TransportShipExecution(player, ref, fallbackTroops)];
  }

  const freeSlots =
    game.config().boatMaxNumber() - player.unitCount(UnitType.TransportShip);
  if (freeSlots <= 1) {
    return [new TransportShipExecution(player, ref, fallbackTroops)];
  }

  const target = game.owner(ref);
  if (target === player) {
    return [new TransportShipExecution(player, ref, fallbackTroops)];
  }
  if (target.isPlayer() && !player.canAttackPlayer(target)) {
    return [new TransportShipExecution(player, ref, fallbackTroops)];
  }

  const mainDst = targetTransportTile(game, player, ref);
  if (mainDst === null) {
    return [new TransportShipExecution(player, ref, fallbackTroops)];
  }

  const spatial = new SpatialQuery(game);
  const reachable = spatial.reachableComponents(player);
  if (reachable.size === 0) {
    return [new TransportShipExecution(player, ref, fallbackTroops)];
  }

  const targetId = target.smallID();
  const isValidLandingTile = (t: TileRef): boolean => {
    if (!game.isShore(t) || !game.isLand(t)) return false;
    if (game.ownerID(t) !== targetId) return false;
    const comp = game.getWaterComponent(t);
    return comp !== null && reachable.has(comp);
  };

  const map = game.map();
  const centerX = map.x(mainDst);
  const centerY = map.y(mainDst);
  const minX = Math.max(0, centerX - 40);
  const maxX = Math.min(map.width() - 1, centerX + 40);
  const minY = Math.max(0, centerY - 40);
  const maxY = Math.min(map.height() - 1, centerY + 40);

  const candidates: TileRef[] = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const d = Math.abs(x - centerX) + Math.abs(y - centerY);
      if (d <= 40) {
        const t = map.ref(x, y);
        if (t !== mainDst && isValidLandingTile(t)) {
          candidates.push(t);
        }
      }
    }
  }
  candidates.sort((a, b) => a - b);

  const targetCount = Math.min(BOAT_SWARM_SIZE, freeSlots);
  const chosen: TileRef[] = [mainDst];

  while (chosen.length < targetCount && candidates.length > 0) {
    let bestDist = -1;
    let bestTile: TileRef = -1;
    let bestIndex = -1;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const candX = map.x(cand);
      const candY = map.y(cand);

      let minDist = Infinity;
      for (let j = 0; j < chosen.length; j++) {
        const ch = chosen[j];
        const dist = Math.abs(candX - map.x(ch)) + Math.abs(candY - map.y(ch));
        if (dist < minDist) {
          minDist = dist;
        }
      }

      if (minDist > bestDist) {
        bestDist = minDist;
        bestTile = cand;
        bestIndex = i;
      } else if (minDist === bestDist) {
        if (bestTile === -1 || cand < bestTile) {
          bestTile = cand;
          bestIndex = i;
        }
      }
    }

    if (bestDist < 5 || bestIndex === -1) {
      break;
    }

    chosen.push(bestTile);
    candidates.splice(bestIndex, 1);
  }

  if (chosen.length <= 1) {
    return [new TransportShipExecution(player, ref, fallbackTroops)];
  }

  const pathFinder = new WaterPathFinder(game, 0);
  interface BoatPlan {
    dst: TileRef;
    src: TileRef;
    pathLength: number;
  }
  const validPlans: BoatPlan[] = [];

  for (const dst of chosen) {
    const src = bestShoreDeploymentSource(game, player, dst);
    if (src === null) {
      continue;
    }
    const fullPath = pathFinder.findPath(src, dst);
    if (!fullPath || fullPath.length === 0) {
      continue;
    }
    const pathLength =
      fullPath[0] === src ? fullPath.length : fullPath.length + 1;
    validPlans.push({ dst, src, pathLength });
  }

  if (validPlans.length <= 1) {
    return [new TransportShipExecution(player, ref, fallbackTroops)];
  }

  let maxPathLength = 0;
  for (const p of validPlans) {
    if (p.pathLength > maxPathLength) {
      maxPathLength = p.pathLength;
    }
  }

  let totalTroops = troops ?? game.config().boatAttackAmount(player, target);
  totalTroops = Math.min(totalTroops, player.troops());

  const numBoats = validPlans.length;
  const baseTroops = Math.floor(totalTroops / numBoats);
  const remainder = totalTroops % numBoats;

  const executions: TransportShipExecution[] = [];
  for (let i = 0; i < numBoats; i++) {
    const boatTroops = i === 0 ? baseTroops + remainder : baseTroops;
    const plan = validPlans[i];
    const delay = maxPathLength - plan.pathLength;
    executions.push(
      new TransportShipExecution(player, ref, boatTroops, plan.dst, delay),
    );
  }

  return executions;
}

// A human's boat attack in a Boat Swarm game. On init it plans the swarm and
// adds one TransportShipExecution per boat; the game starts executions added
// during init in the same tick, so the boats leave on the tick a single boat
// would have.
export class BoatSwarmExecution implements Execution {
  private active = true;

  constructor(
    private attacker: Player,
    private ref: TileRef,
    private troops: number,
  ) {}

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  isActive(): boolean {
    return this.active;
  }

  init(mg: Game, ticks: number): void {
    this.active = false;
    mg.addExecution(...planBoatSwarm(mg, this.attacker, this.ref, this.troops));
  }

  tick(ticks: number): void {
    this.active = false;
  }

  owner(): Player {
    return this.attacker;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return BoatSwarmExecutionSnapshot.write({
      active: this.active,
      attacker: w.player(this.attacker),
      ref: this.ref,
      troops: this.troops,
    });
  }

  restoreSnapshot(s: BoatSwarmState, r: SnapshotReader): void {
    this.active = s.active;
    this.attacker = r.player(s.attacker);
    this.ref = s.ref;
    this.troops = s.troops;
  }
}

const BoatSwarmStateSchema = z.object({
  active: z.boolean(),
  attacker: zPlayerRef(),
  // Unvalidated until init() checks it.
  ref: zInt(),
  troops: zNum(),
});
type BoatSwarmState = z.infer<typeof BoatSwarmStateSchema>;

export const BoatSwarmExecutionSnapshot = execSnapshotType({
  name: "BoatSwarm",
  version: 1,
  schema: BoatSwarmStateSchema,
  cls: () => BoatSwarmExecution,
});
