import { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  MAX_UPGRADE_AMOUNT,
  Tick,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { NukeType } from "@openfront/engine-api/StatsSchemas";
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
import { departureWait, NukeExecution } from "./NukeExecution";
import { PortExecution } from "./PortExecution";
import { SAMLauncherExecution } from "./SAMLauncherExecution";
import { WarshipExecution } from "./WarshipExecution";

/**
 * The execution that runs a finished structure: what construction adds when
 * it completes, and what the scenario editor's finalize gives the structures
 * it placed.
 */
export function structureExecution(structure: Unit): Execution {
  switch (structure.type()) {
    case UnitType.Port:
      return new PortExecution(structure);
    case UnitType.MissileSilo:
      return new MissileSiloExecution(structure);
    case UnitType.DefensePost:
      return new DefensePostExecution(structure);
    case UnitType.SAMLauncher:
      return new SAMLauncherExecution(structure.owner(), null, structure);
    case UnitType.City:
      return new CityExecution(structure);
    case UnitType.Factory:
      return new FactoryExecution(structure);
    default:
      throw new Error(`${structure.type()} is not a structure`);
  }
}

interface SiloReservation {
  reservedCount: number;
  departureTick: number;
  tick: number;
}
const siloReservations = new WeakMap<Unit, SiloReservation>();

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
        if (count <= 1) {
          this.mg.addExecution(
            new NukeExecution(
              this.constructionType as NukeType,
              player,
              this.tile,
              null,
              -1,
              0,
              this.rocketDirectionUp,
            ),
          );
          break;
        }
        this.launchSalvo(player, this.constructionType, this.tile, count);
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
      case UnitType.MissileSilo:
      case UnitType.DefensePost:
      case UnitType.SAMLauncher:
      case UnitType.City:
      case UnitType.Factory:
        this.mg.addExecution(structureExecution(this.structure!));
        break;
      default:
        console.warn(
          `unit type ${this.constructionType} cannot be constructed`,
        );
        break;
    }
  }

  private launchSalvo(
    player: Player,
    nukeType: UnitType,
    targetTile: TileRef,
    count: number,
  ): void {
    const spawn = player.canBuild(nukeType, targetTile);
    if (spawn === false) {
      console.warn(`cannot build Nuke`);
      return;
    }
    const cost = this.mg.unitInfo(nukeType).cost(this.mg, player);
    const hasInfiniteGold = this.mg.config().infiniteGold();
    const affordable =
      hasInfiniteGold || cost === 0n
        ? count
        : Math.min(count, Math.floor(Number(player.gold() / cost)));
    if (affordable <= 0) {
      return;
    }

    const readySilos = player
      .units(UnitType.MissileSilo)
      .filter(
        (silo) =>
          silo.isActive() && !silo.isInCooldown() && !silo.isUnderConstruction(),
      );
    readySilos.sort(
      (a, b) =>
        this.mg.manhattanDist(a.tile(), targetTile) -
        this.mg.manhattanDist(b.tile(), targetTile),
    );

    const now = this.mg.ticks();
    let remaining = Math.min(count, affordable);
    const allocations: { silo: Unit; count: number }[] = [];
    for (const silo of readySilos) {
      if (remaining <= 0) break;
      let res = siloReservations.get(silo);
      if (res === undefined || res.tick !== now) {
        res = { reservedCount: 0, departureTick: 0, tick: now };
        siloReservations.set(silo, res);
      }
      const avail =
        silo.level() - silo.missileTimerQueue().length - res.reservedCount;
      if (avail > 0) {
        const take = Math.min(remaining, avail);
        allocations.push({ silo, count: take });
        res.reservedCount += take;
        remaining -= take;
      }
    }

    if (allocations.length === 0) {
      console.warn(`cannot build Nuke`);
      return;
    }

    let maxDepTick = 0;
    for (const alloc of allocations) {
      const res = siloReservations.get(alloc.silo)!;
      const baseWait = departureWait(alloc.silo, now);
      const earliestDep = now + 1 + baseWait;
      const depTick = Math.max(
        earliestDep,
        res.departureTick > 0 ? res.departureTick + 1 : earliestDep,
      );
      if (depTick > maxDepTick) {
        maxDepTick = depTick;
      }
    }

    for (const alloc of allocations) {
      const res = siloReservations.get(alloc.silo)!;
      res.departureTick = Math.max(res.departureTick, maxDepTick);
    }

    const waitTicks = Math.max(0, maxDepTick - (now + 1));

    for (const alloc of allocations) {
      for (let i = 0; i < alloc.count; i++) {
        this.mg.addExecution(
          new NukeExecution(
            nukeType as NukeType,
            player,
            targetTile,
            alloc.silo.tile(),
            -1,
            waitTicks,
            this.rocketDirectionUp,
            i,
            alloc.count,
            true,
          ),
        );
      }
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
  // As BuildUnitIntentSchema bounds it: a bomb build launches this many.
  amount: zInt().min(1).max(MAX_UPGRADE_AMOUNT).optional(),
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
