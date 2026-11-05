import { zRef } from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Unit } from "../game/Game";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";

export class MissileSiloExecution implements Execution {
  private active = true;
  private mg: Game;
  private silo: Unit;

  constructor(silo: Unit) {
    this.silo = silo;
  }

  init(mg: Game, ticks: number): void {
    this.mg = mg;
  }

  tick(ticks: number): void {
    if (this.silo.isUnderConstruction()) {
      return;
    }

    if (!this.silo.isActive()) {
      this.active = false;
      return;
    }

    // Local fork: reload every tube whose cooldown is over in one step, like
    // the SAM does. One tube a tick meant a level-1,000,000 silo sent its whole
    // reload queue (4 MB) to every screen every tick for a million ticks.
    // The queue holds launch ticks in order, so the expired ones are a prefix.
    const queue = this.silo.missileTimerQueue();
    const cooldownTicks = this.mg.config().SiloCooldown();
    const now = this.mg.ticks();
    let expired = 0;
    while (
      expired < queue.length &&
      cooldownTicks - (now - queue[expired]) <= 0
    ) {
      expired++;
    }
    this.silo.reloadMissiles(expired);
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return MissileSiloExecutionSnapshot.write({
      active: this.active,
      initialized: this.mg !== undefined,
      silo: w.unit(this.silo),
    });
  }

  restoreSnapshot(s: MissileSiloState, r: SnapshotReader): void {
    this.active = s.active;
    if (s.initialized) this.mg = r.game;
    this.silo = r.unit(s.silo);
  }
}

const MissileSiloStateSchema = z.object({
  active: z.boolean(),
  initialized: z.boolean(),
  silo: zRef(),
});
type MissileSiloState = z.infer<typeof MissileSiloStateSchema>;

export const MissileSiloExecutionSnapshot = execSnapshotType({
  name: "MissileSilo",
  version: 1,
  schema: MissileSiloStateSchema,
  cls: () => MissileSiloExecution,
});
