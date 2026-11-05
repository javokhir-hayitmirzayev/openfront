import { TileRef } from "@openfront/engine-api/game/GameMap";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { NukeType } from "@openfront/engine-api/StatsSchemas";
import {
  zInt,
  zPlayerRef,
  zTile,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player } from "../game/Game";
import { UnitTypeSchema } from "../snapshot/CommonSchemas";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { NukeExecution } from "./NukeExecution";

/**
 * Local fork, "Nuke Swarm" lobby setting: one order of several atom or
 * hydrogen bombs spreads them over the area around the clicked tile instead
 * of stacking them on it, and holds the early ones in their silos so every
 * bomb lands on the same tick.
 *
 * Targets sit on a square grid, one blast's inner radius apart, nearest to
 * the click first; tiles that are impassable or belong to the player, a
 * teammate or an ally are skipped. Each bomb is an ordinary NukeExecution
 * (same price, silo tubes and stand-down rule). Once all of them are built
 * (the tick after they start), the swarm delays each so they share the
 * latest landing tick.
 */
export class NukeSwarmExecution implements Execution {
  private active = true;
  private members: NukeExecution[] = [];

  constructor(
    private nukeType: NukeType,
    private player: Player,
    private center: TileRef,
    private count: number,
    private rocketDirectionUp: boolean = true,
  ) {}

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  isActive(): boolean {
    return this.active;
  }

  owner(): Player {
    return this.player;
  }

  init(mg: Game, ticks: number): void {
    const targets = swarmTargets(
      mg,
      this.player,
      this.nukeType,
      this.center,
      this.count,
    );
    this.members = targets.map(
      (t) =>
        new NukeExecution(
          this.nukeType,
          this.player,
          t,
          null,
          -1,
          0,
          this.rocketDirectionUp,
        ),
    );
    // Added after this execution, so they tick after it: the swarm sees all
    // of them built at the start of the tick after they build.
    mg.addExecution(...this.members);
  }

  tick(ticks: number): void {
    // Members build on their first tick. Wait until each is built (a landing
    // tick) or has given up (inactive without one, e.g. no loaded tube).
    let latest = -1;
    for (const m of this.members) {
      const land = m.landingTick();
      if (land === null) {
        if (m.isActive()) return; // not built yet
        continue;
      }
      latest = Math.max(latest, land);
    }
    for (const m of this.members) {
      const land = m.landingTick();
      if (land !== null) m.delayLaunch(latest - land);
    }
    this.active = false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return NukeSwarmExecutionSnapshot.write({
      active: this.active,
      nukeType: this.nukeType,
      player: w.player(this.player),
      center: this.center,
      count: this.count,
      rocketDirectionUp: this.rocketDirectionUp,
      members: this.members.map((m) => w.exec(m)),
    });
  }

  restoreSnapshot(s: NukeSwarmState, r: SnapshotReader): void {
    this.active = s.active;
    this.nukeType = s.nukeType as NukeType;
    this.player = r.player(s.player);
    this.center = s.center;
    this.count = s.count;
    this.rocketDirectionUp = s.rocketDirectionUp;
    this.members = s.members.map((i) => r.exec<NukeExecution>(i));
  }
}

/**
 * Up to `count` target tiles around `center`, nearest first, on a grid with
 * one inner blast radius between neighbours. The first is the centre itself
 * when it is a valid target.
 */
export function swarmTargets(
  mg: Game,
  player: Player,
  nukeType: NukeType,
  center: TileRef,
  count: number,
): TileRef[] {
  const spacing = Math.max(
    1,
    mg.config().nukeMagnitudes(nukeType as UnitType).inner,
  );
  const cx = mg.x(center);
  const cy = mg.y(center);
  const isTarget = (x: number, y: number): boolean => {
    if (!mg.isValidCoord(x, y)) return false;
    const t = mg.ref(x, y);
    if (mg.isImpassable(t)) return false;
    const owner = mg.owner(t);
    return !(owner.isPlayer() && player.isFriendly(owner));
  };

  // Grid cells within `reach` cells of the centre, nearest first; grow the
  // reach until there are enough targets or the grid covers the whole map.
  const maxReach = Math.ceil(Math.max(mg.width(), mg.height()) / spacing) + 1;
  let reach = Math.max(1, Math.ceil(Math.sqrt(count)));
  for (;;) {
    const cells: [number, number, number][] = [];
    for (let j = -reach; j <= reach; j++) {
      for (let i = -reach; i <= reach; i++) {
        cells.push([i * i + j * j, j, i]);
      }
    }
    cells.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const out: TileRef[] = [];
    for (const [, j, i] of cells) {
      const x = cx + i * spacing;
      const y = cy + j * spacing;
      if (isTarget(x, y)) {
        out.push(mg.ref(x, y));
        if (out.length >= count) return out;
      }
    }
    if (reach >= maxReach) return out;
    reach = Math.min(maxReach, reach * 2);
  }
}

const NukeSwarmStateSchema = z.object({
  active: z.boolean(),
  nukeType: UnitTypeSchema,
  player: zPlayerRef(),
  center: zTile(),
  count: zInt(),
  rocketDirectionUp: z.boolean(),
  members: z.array(zInt()),
});
type NukeSwarmState = z.infer<typeof NukeSwarmStateSchema>;

export const NukeSwarmExecutionSnapshot = execSnapshotType({
  name: "NukeSwarm",
  version: 1,
  schema: NukeSwarmStateSchema,
  cls: () => NukeSwarmExecution,
});
