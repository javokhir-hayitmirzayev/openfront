import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  PlayerType,
  Tick,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  zInt,
  zPlayerRef,
  zRef,
} from "@openfront/engine-lib/snapshot/SnapshotType";
import { z } from "zod";
import { Execution, Game, Player, Unit } from "../game/Game";
import { UnitTypeSchema } from "../snapshot/CommonSchemas";
import { execSnapshotType } from "../snapshot/ExecutionSnapshot";
import type {
  ExecRecord,
  SnapshotReader,
  SnapshotWriter,
} from "../snapshot/SnapshotContext";
import { CityExecution } from "./CityExecution";
import { DefensePostExecution } from "./DefensePostExecution";
import { FactoryExecution } from "./FactoryExecution";
import { MirvExecution } from "./MIRVExecution";
import { MissileSiloExecution } from "./MissileSiloExecution";
import { NukeExecution } from "./NukeExecution";
import { NukeSwarmExecution } from "./NukeSwarmExecution";
import { PortExecution } from "./PortExecution";
import { SAMLauncherExecution } from "./SAMLauncherExecution";
import { WarshipExecution } from "./WarshipExecution";

export class ConstructionExecution implements Execution {
  private structure: Unit | null = null;
  private active: boolean = true;
  private mg: Game;

  private ticksUntilComplete: Tick;

  constructor(
    private player: Player,
    private constructionType: UnitType,
    private tile: TileRef,
    private rocketDirectionUp?: boolean,
    private amount?: number,
  ) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;

    if (this.mg.config().isUnitDisabled(this.constructionType)) {
      console.warn(
        `cannot build construction ${this.constructionType} because it is disabled`,
      );
      this.active = false;
      return;
    }

    if (!this.mg.isValidRef(this.tile)) {
      console.warn(`cannot build construction invalid tile ${this.tile}`);
      this.active = false;
      return;
    }
  }

  tick(ticks: number): void {
    if (this.structure === null) {
      const info = this.mg.unitInfo(this.constructionType);
      // For non-structure units (nukes/warship), charge once and delegate to specialized executions.
      const isStructure = this.isStructure(this.constructionType);
      if (!isStructure) {
        // Defer validation and gold deduction to the specific execution
        this.completeConstruction();
        this.active = false;
        return;
      }

      // Structures: build real unit and mark under construction
      const spawnTile = this.player.canBuild(this.constructionType, this.tile);
      if (spawnTile === false) {
        console.warn(`cannot build ${this.constructionType}`);
        this.active = false;
        return;
      }
      this.structure = this.player.buildUnit(
        this.constructionType,
        spawnTile,
        {},
      );
      const duration = info.constructionDuration ?? 0;
      if (duration > 0) {
        this.structure.setUnderConstruction(true);
        this.ticksUntilComplete = duration;
        return;
      }
      // No construction time
      this.completeConstruction();
      this.active = false;
      return;
    }

    if (!this.structure.isActive()) {
      this.active = false;
      return;
    }

    if (this.player !== this.structure.owner()) {
      this.player = this.structure.owner();
    }

    if (this.ticksUntilComplete === 0) {
      this.player = this.structure.owner();
      this.completeConstruction();
      this.active = false;
      return;
    }
    this.ticksUntilComplete--;
  }

  private completeConstruction() {
    if (this.structure) {
      this.structure.setUnderConstruction(false);
    }
    const player = this.player;
    switch (this.constructionType) {
      case UnitType.AtomBomb:
      case UnitType.HydrogenBomb: {
        const count = this.amount ?? 1;
        // Local fork: Nuke Swarm lobby setting, human players only.
        if (
          count > 1 &&
          this.mg.config().nukeSwarm() &&
          player.type() === PlayerType.Human
        ) {
          this.mg.addExecution(
            new NukeSwarmExecution(
              this.constructionType,
              player,
              this.tile,
              count,
              this.rocketDirectionUp,
            ),
          );
          break;
        }
        for (let i = 0; i < count; i++) {
          // NukeExecution staggers same-tick launches per silo itself.
          this.mg.addExecution(
            new NukeExecution(
              this.constructionType,
              player,
              this.tile,
              null,
              -1,
              0,
              this.rocketDirectionUp,
            ),
          );
        }
        break;
      }
      case UnitType.MIRV:
        this.mg.addExecution(new MirvExecution(player, this.tile));
        break;
      case UnitType.Warship: {
        // Local fork: a bulk order builds as many warships as the gold covers
        // (each one costs more than the last until the price tops out).
        const count = this.affordableWarships(player, this.amount ?? 1);
        for (let i = 0; i < count; i++) {
          this.mg.addExecution(
            new WarshipExecution({ owner: player, patrolTile: this.tile }),
          );
        }
        break;
      }
      case UnitType.Port:
        this.mg.addExecution(new PortExecution(this.structure!));
        break;
      case UnitType.MissileSilo:
        this.mg.addExecution(new MissileSiloExecution(this.structure!));
        break;
      case UnitType.DefensePost:
        this.mg.addExecution(new DefensePostExecution(this.structure!));
        break;
      case UnitType.SAMLauncher:
        this.mg.addExecution(
          new SAMLauncherExecution(player, null, this.structure!),
        );
        break;
      case UnitType.City:
        this.mg.addExecution(new CityExecution(this.structure!));
        break;
      case UnitType.Factory:
        this.mg.addExecution(new FactoryExecution(this.structure!));
        break;
      default:
        console.warn(
          `unit type ${this.constructionType} cannot be constructed`,
        );
        break;
    }
  }

  // How many of `wanted` warships the player can pay for now. Step n costs
  // cost(mg, player, n): the price once the n ships before it exist. Once the
  // price stops rising it stays flat, so the rest is one division.
  private affordableWarships(player: Player, wanted: number): number {
    const info = this.mg.unitInfo(UnitType.Warship);
    let gold = player.gold();
    let prev = -1n;
    let n = 0;
    while (n < wanted) {
      const price = info.cost(this.mg, player, n);
      if (price <= 0n) return wanted;
      if (price === prev) {
        const more = gold / price;
        const room = BigInt(wanted - n);
        return n + Number(more < room ? more : room);
      }
      if (price > gold) return n;
      gold -= price;
      prev = price;
      n++;
    }
    return n;
  }

  private isStructure(type: UnitType): boolean {
    switch (type) {
      case UnitType.Port:
      case UnitType.MissileSilo:
      case UnitType.DefensePost:
      case UnitType.SAMLauncher:
      case UnitType.City:
      case UnitType.Factory:
        return true;
      default:
        return false;
    }
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  snapshot(w: SnapshotWriter): ExecRecord {
    return ConstructionExecutionSnapshot.write({
      active: this.active,
      initialized: this.mg !== undefined,
      player: w.player(this.player),
      constructionType: this.constructionType,
      tile: this.tile,
      rocketDirectionUp: this.rocketDirectionUp,
      amount: this.amount,
      structure: w.unitOrNull(this.structure),
      ticksUntilComplete: this.ticksUntilComplete,
    });
  }

  restoreSnapshot(s: ConstructionState, r: SnapshotReader): void {
    this.active = s.active;
    if (s.initialized) this.mg = r.game;
    this.player = r.player(s.player);
    this.constructionType = s.constructionType;
    this.tile = s.tile;
    this.rocketDirectionUp = s.rocketDirectionUp;
    this.amount = s.amount;
    this.structure = r.unitOrNull(s.structure);
    this.ticksUntilComplete = s.ticksUntilComplete as Tick;
  }
}

const ConstructionStateSchema = z.object({
  active: z.boolean(),
  initialized: z.boolean(),
  player: zPlayerRef(),
  constructionType: UnitTypeSchema,
  // Validated in init, so a pending execution may hold any number.
  tile: zInt(),
  rocketDirectionUp: z.boolean().optional(),
  amount: zInt().optional(),
  structure: zRef().nullable(),
  // Unset until a structure with a build time is placed.
  ticksUntilComplete: zInt().optional(),
});
type ConstructionState = z.infer<typeof ConstructionStateSchema>;

export const ConstructionExecutionSnapshot = execSnapshotType({
  name: "Construction",
  version: 1,
  schema: ConstructionStateSchema,
  cls: () => ConstructionExecution,
});
