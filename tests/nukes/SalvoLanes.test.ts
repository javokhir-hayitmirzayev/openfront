import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { UniversalPathFinding } from "@openfront/engine/pathfinding/PathFinder";
import { describe, expect, test } from "vitest";
import { setup } from "../util/Setup";
import { roundTrip } from "../util/Snapshot";

async function createSiloGame(siloLevel = 5): Promise<{
  game: Game;
  player: Player;
  siloTile: number;
  targetTile: number;
}> {
  const info = new PlayerInfo("player", PlayerType.Human, null, "player");
  const game = await setup(
    "plains",
    { infiniteGold: true, instantBuild: true },
    [info],
  );
  const player = game.player(info.id);
  const siloTile = game.ref(10, 10);
  const targetTile = game.ref(60, 60);
  player.conquer(siloTile);

  game.addExecution(
    new ConstructionExecution(player, UnitType.MissileSilo, siloTile),
  );
  game.executeNextTick();
  game.executeNextTick();
  const silo = player.units(UnitType.MissileSilo)[0];
  if (siloLevel > 1) {
    game.addExecution(
      new UpgradeStructureExecution(player, silo.id(), siloLevel - 1),
    );
    game.executeNextTick();
    game.executeNextTick();
    game.executeNextTick();
    expect(silo.level()).toBe(siloLevel);
  }
  for (let i = 0; i < 2000 && silo.missileTimerQueue().length > 0; i++) {
    game.executeNextTick();
  }
  expect(silo.missileTimerQueue()).toHaveLength(0);
  return { game, player, siloTile, targetTile };
}

describe("salvo lanes — multi-bomb orders", () => {
  test("an order of 5 bombs: leave on same tick, fly side by side, hit clicked tile on same tick", async () => {
    const { game, player, targetTile } = await createSiloGame(5);

    game.addExecution(
      new ConstructionExecution(
        player,
        UnitType.AtomBomb,
        targetTile,
        undefined,
        5,
      ),
    );

    // Tick 1: ConstructionExecution inits
    game.executeNextTick();
    // Tick 2: ConstructionExecution ticks, creates NukeExecutions, NukeExecutions init
    game.executeNextTick();
    // Tick 3: NukeExecutions tick, spawn bomb units in silo
    game.executeNextTick();

    const bombs = player.units(UnitType.AtomBomb);
    expect(bombs).toHaveLength(5);

    // 1. All 5 leave on the same tick: waitTicks must be identical for all
    const waits = bombs.map((b) => b.nukeState().waitTicks);
    expect(new Set(waits).size).toBe(1);
    expect(waits[0]).toBe(0);

    // Tick 3: Wait reaches 0, all 5 leave the silo simultaneously
    game.executeNextTick();

    // Track positions over the entire flight until detonation
    const flightSnapshots: number[][] = [];
    let detonatedTick = -1;

    for (let t = 0; t < 100; t++) {
      const activeBombs = player
        .units(UnitType.AtomBomb)
        .filter((b) => b.isActive());
      if (activeBombs.length === 0) {
        detonatedTick = t;
        break;
      }
      flightSnapshots.push(activeBombs.map((b) => b.tile()));
      game.executeNextTick();
    }

    // Flight took a realistic number of ticks and completed
    expect(detonatedTick).toBeGreaterThan(10);

    // 2. Mid-flight their positions differ: side by side, not the same tile
    const midIndex = Math.floor(flightSnapshots.length / 2);
    const midPositions = flightSnapshots[midIndex];
    expect(midPositions).toHaveLength(5);
    const uniqueMidPositions = new Set(midPositions);
    expect(uniqueMidPositions.size).toBe(5);

    // Verify each bomb's lane trajectory ends on the exact target tile
    for (const b of bombs) {
      const traj = b.trajectory();
      expect(traj[traj.length - 1]).toBe(targetTile);
    }

    // 3. All hit the clicked tile on the same tick
    // In the tick before detonation, all 5 were still active
    const lastActivePositions = flightSnapshots[flightSnapshots.length - 1];
    expect(lastActivePositions).toHaveLength(5);
    // On the detonation tick, ALL 5 detonated together (0 active remain)
    expect(player.units(UnitType.AtomBomb).filter((b) => b.isActive())).toHaveLength(0);
  });

  test("one bomb alone: same path and timing as before (compare with a centre-lane trajectory)", async () => {
    const { game, player, siloTile, targetTile } = await createSiloGame(1);

    game.addExecution(
      new ConstructionExecution(
        player,
        UnitType.AtomBomb,
        targetTile,
        undefined,
        1,
      ),
    );

    game.executeNextTick();
    game.executeNextTick();
    game.executeNextTick();

    const bombs = player.units(UnitType.AtomBomb);
    expect(bombs).toHaveLength(1);
    const singleBomb = bombs[0];

    // Reference centre-lane parabola pathfinder
    const centerPathFinder = UniversalPathFinding.Parabola(game, {
      increment: game.config().nukeSpeed(UnitType.AtomBomb),
      directionUp: true,
    });
    const expectedCenterTrajectory = centerPathFinder.findPath(
      siloTile,
      targetTile,
    );

    expect(singleBomb.trajectory()).toEqual(expectedCenterTrajectory);
  });

  test("two separate orders: second order is not merged into the first", async () => {
    const { game, player } = await createSiloGame(10);
    const targetA = game.ref(60, 60);
    const targetB = game.ref(60, 20);

    // Order 1: 5 bombs to targetA
    game.addExecution(
      new ConstructionExecution(player, UnitType.AtomBomb, targetA, undefined, 5),
    );
    // Order 2: 5 bombs to targetB
    game.addExecution(
      new ConstructionExecution(player, UnitType.AtomBomb, targetB, undefined, 5),
    );

    game.executeNextTick();
    game.executeNextTick();
    game.executeNextTick();

    const bombs = player.units(UnitType.AtomBomb);
    expect(bombs).toHaveLength(10);

    const bombsToA = bombs.filter((b) => b.targetTile() === targetA);
    const bombsToB = bombs.filter((b) => b.targetTile() === targetB);

    expect(bombsToA).toHaveLength(5);
    expect(bombsToB).toHaveLength(5);

    // Each order flies to its own target
    for (const b of bombsToA) {
      const traj = b.trajectory();
      expect(traj[traj.length - 1]).toBe(targetA);
    }
    for (const b of bombsToB) {
      const traj = b.trajectory();
      expect(traj[traj.length - 1]).toBe(targetB);
    }

    // Order 2 is not merged into Order 1: Order 1 departs first, Order 2 queues behind it
    const waitsA = bombsToA.map((b) => b.nukeState().waitTicks);
    const waitsB = bombsToB.map((b) => b.nukeState().waitTicks);
    expect(new Set(waitsA).size).toBe(1);
    expect(new Set(waitsB).size).toBe(1);
    expect(waitsB[0]).toBeGreaterThan(waitsA[0]);
  });

  test("snapshot mid-flight, restore, keep running: same positions and impact tick as unbroken run", async () => {
    const { game, player, targetTile } = await createSiloGame(5);

    game.addExecution(
      new ConstructionExecution(
        player,
        UnitType.AtomBomb,
        targetTile,
        undefined,
        5,
      ),
    );

    game.executeNextTick();
    game.executeNextTick();
    game.executeNextTick();
    game.executeNextTick();

    // Advance 6 ticks into flight
    for (let i = 0; i < 6; i++) {
      game.executeNextTick();
    }

    // Mid-flight snapshot & restore
    const { restored } = await roundTrip(game, "plains");

    // Run both unbroken and restored side by side until impact
    let unbrokenDetonated = -1;
    let restoredDetonated = -1;

    for (let t = 0; t < 100; t++) {
      const unbrokenBombs = game
        .player(player.id())
        .units(UnitType.AtomBomb)
        .filter((b) => b.isActive());
      const restoredBombs = restored
        .player(player.id())
        .units(UnitType.AtomBomb)
        .filter((b) => b.isActive());

      if (unbrokenBombs.length > 0 && restoredBombs.length > 0) {
        // Same positions on every tick
        const unbrokenPositions = unbrokenBombs.map((b) => b.tile());
        const restoredPositions = restoredBombs.map((b) => b.tile());
        expect(restoredPositions).toEqual(unbrokenPositions);
      }

      if (unbrokenDetonated === -1 && unbrokenBombs.length === 0) {
        unbrokenDetonated = t;
      }
      if (restoredDetonated === -1 && restoredBombs.length === 0) {
        restoredDetonated = t;
      }

      if (unbrokenDetonated !== -1 && restoredDetonated !== -1) {
        break;
      }

      game.executeNextTick();
      restored.executeNextTick();
    }

    expect(unbrokenDetonated).toBeGreaterThan(0);
    expect(restoredDetonated).toBe(unbrokenDetonated);
  });

  test("1,000-bomb order: no path tile off the map; finishes in reasonable time", async () => {
    const { game, player, targetTile } = await createSiloGame(1000);

    const startTime = performance.now();
    game.addExecution(
      new ConstructionExecution(
        player,
        UnitType.AtomBomb,
        targetTile,
        undefined,
        1000,
      ),
    );

    game.executeNextTick();
    game.executeNextTick();
    game.executeNextTick();

    const bombs = player.units(UnitType.AtomBomb);
    expect(bombs).toHaveLength(1000);

    // Verify all 1,000 bombs leave on the exact same tick
    const waits = bombs.map((b) => b.nukeState().waitTicks);
    expect(new Set(waits).size).toBe(1);

    // Verify no path tile in any of the 1,000 trajectories is off the map
    const map = game.map();
    for (const b of bombs) {
      const traj = b.trajectory();
      expect(traj.length).toBeGreaterThan(0);
      for (const tile of traj) {
        expect(map.isValidRef(tile)).toBe(true);
        expect(map.isValidCoord(map.x(tile), map.y(tile))).toBe(true);
      }
      expect(traj[traj.length - 1]).toBe(targetTile);
    }

    const elapsed = performance.now() - startTime;
    // Finishes in reasonable time (under 5 seconds for generating 1,000 full trajectories)
    expect(elapsed).toBeLessThan(5000);
  });
});
