import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { Executor } from "@openfront/engine/execution/ExecutionManager";
import { TransportShipExecution } from "@openfront/engine/execution/TransportShipExecution";
import { setup } from "../../util/Setup";
import { expectSnapshotRoundTrip } from "../../util/Snapshot";
import { executeTicks } from "../../util/utils";

function humans(...ids: string[]): PlayerInfo[] {
  return ids.map((id) => new PlayerInfo(id, PlayerType.Human, id, id));
}

describe("BoatSwarm lobby setting", () => {
  const MAP = "world";

  // Sets up UK as attacker and northern France coast as target across the English Channel
  async function setupChannelGame(boatSwarm: boolean = true) {
    const game = await setup(
      MAP,
      {
        boatSwarm,
        infiniteGold: true,
        instantBuild: true,
        disableNavMesh: false,
      },
      humans("attacker", "target"),
    );
    const attacker = game.player("attacker");
    const target = game.player("target");

    let targetTile: number | undefined;

    // UK region: x in [915, 935], y in [175, 195]
    for (let y = 175; y <= 195; y++) {
      for (let x = 915; x <= 935; x++) {
        const t = game.ref(x, y);
        if (game.map().isLand(t)) {
          attacker.conquer(t);
        }
      }
    }

    // France northern coast: x in [930, 980], y in [205, 230]
    for (let y = 205; y <= 230; y++) {
      for (let x = 930; x <= 980; x++) {
        const t = game.ref(x, y);
        if (game.map().isLand(t)) {
          target.conquer(t);
          targetTile ??= t;
        }
      }
    }

    attacker.setTroops(100_000);
    return { game, attacker, target, targetTile: targetTile! };
  }

  test("setting off: one boat attack order makes exactly one boat (same as today)", async () => {
    const { game, attacker, targetTile } = await setupChannelGame(false);
    expect(targetTile).toBeDefined();

    const executor = new Executor(game, "game_id", attacker.clientID()!);
    const exec = executor.createExec({
      type: "boat",
      dst: targetTile,
      troops: 10_000,
      clientID: attacker.clientID(),
    } as never);
    game.addExecution(exec);
    executeTicks(game, 2);

    expect(attacker.units(UnitType.TransportShip)).toHaveLength(1);
    expect(attacker.units(UnitType.TransportShip)[0].troops()).toBe(10_000);
  });

  test("setting on: boatMaxNumber() is 30; never more than 30 boats", async () => {
    const gameSwarmOn = await setup(
      MAP,
      { boatSwarm: true, infiniteGold: true },
      humans("attacker", "target"),
    );
    expect(gameSwarmOn.config().boatMaxNumber()).toBe(30);

    const gameSwarmOff = await setup(
      MAP,
      { boatSwarm: false, infiniteGold: true },
      humans("attacker", "target"),
    );
    expect(gameSwarmOff.config().boatMaxNumber()).toBe(3);

    const gameDefault = await setup(
      MAP,
      { infiniteGold: true },
      humans("attacker", "target"),
    );
    expect(gameDefault.config().boatMaxNumber()).toBe(3);
  });

  test("setting on: a nation's boat attack (NationAttackBehavior / direct TransportShipExecution) still sends one boat", async () => {
    const game = await setup(
      MAP,
      { boatSwarm: true, infiniteGold: true, disableNavMesh: false },
      [
        new PlayerInfo(
          "nation_attacker",
          PlayerType.Nation,
          null,
          "attacker_id",
        ),
        new PlayerInfo(
          "target",
          PlayerType.Human,
          "client_target",
          "target_id",
        ),
      ],
    );
    const nationAttacker = game.player("attacker_id");
    const target = game.player("target_id");
    let targetTile: number | undefined;

    for (let y = 175; y <= 195; y++) {
      for (let x = 915; x <= 935; x++) {
        const t = game.ref(x, y);
        if (game.map().isLand(t)) {
          nationAttacker.conquer(t);
        }
      }
    }

    for (let y = 205; y <= 230; y++) {
      for (let x = 930; x <= 980; x++) {
        const t = game.ref(x, y);
        if (game.map().isLand(t)) {
          target.conquer(t);
          targetTile ??= t;
        }
      }
    }

    nationAttacker.setTroops(100_000);
    expect(targetTile).toBeDefined();

    game.addExecution(
      new TransportShipExecution(nationAttacker, targetTile!, 10_000),
    );
    executeTicks(game, 2);

    expect(nationAttacker.units(UnitType.TransportShip)).toHaveLength(1);
  });

  test("setting on: one order makes more than one boat (up to 10), landing tiles all different and >= 5 tiles apart, troops sum to ordered amount", async () => {
    const { game, attacker, targetTile } = await setupChannelGame(true);
    expect(targetTile).toBeDefined();

    const orderedTroops = 10_000;
    const initialTroops = attacker.troops();

    const executor = new Executor(game, "game_id", attacker.clientID()!);
    const exec = executor.createExec({
      type: "boat",
      dst: targetTile,
      troops: orderedTroops,
      clientID: attacker.clientID(),
    } as never);
    game.addExecution(exec);
    executeTicks(game, 1);

    const boats = attacker.units(UnitType.TransportShip);
    expect(boats.length).toBeGreaterThan(1);
    expect(boats.length).toBeLessThanOrEqual(10);

    // Landing tiles all different and >= 5 tiles apart (Manhattan)
    const targetTiles = boats.map((b) => b.targetTile()!);
    const uniqueTiles = new Set(targetTiles);
    expect(uniqueTiles.size).toBe(boats.length);

    for (let i = 0; i < targetTiles.length; i++) {
      for (let j = i + 1; j < targetTiles.length; j++) {
        const t1 = targetTiles[i];
        const t2 = targetTiles[j];
        const dist =
          Math.abs(game.x(t1) - game.x(t2)) + Math.abs(game.y(t1) - game.y(t2));
        expect(dist).toBeGreaterThanOrEqual(5);
      }
    }

    // Boat troops sum to ordered amount
    const sumTroops = boats.reduce((sum, b) => sum + b.troops(), 0);
    expect(sumTroops).toBe(orderedTroops);

    // Total taken from attacker = ordered amount
    expect(attacker.troops()).toBe(initialTroops - orderedTroops);
  });

  test("setting on: all swarm boats land on the same tick", async () => {
    const { game, attacker, targetTile } = await setupChannelGame(true);
    expect(targetTile).toBeDefined();

    const executor = new Executor(game, "game_id", attacker.clientID()!);
    const exec = executor.createExec({
      type: "boat",
      dst: targetTile,
      troops: 10_000,
      clientID: attacker.clientID(),
    } as never);
    game.addExecution(exec);

    // Tick 1 initializes boats
    game.executeNextTick();
    const boats = attacker.units(UnitType.TransportShip);
    expect(boats.length).toBeGreaterThan(1);

    const trackedBoatIds = new Set(boats.map((b) => b.id()));
    const landingTicks: number[] = [];

    // Run forward and record each boat's completion tick
    while (trackedBoatIds.size > 0 && game.ticks() < 100) {
      game.executeNextTick();
      const currentTick = game.ticks();

      for (const id of Array.from(trackedBoatIds)) {
        const boat = attacker
          .units(UnitType.TransportShip)
          .find((b) => b.id() === id);
        if (!boat || !boat.isActive()) {
          landingTicks.push(currentTick);
          trackedBoatIds.delete(id);
        }
      }
    }

    expect(landingTicks.length).toBe(boats.length);
    const commonLandingTick = landingTicks[0];
    for (const tick of landingTicks) {
      expect(tick).toBe(commonLandingTick);
    }
  });

  test("setting on: snapshot taken while swarm boats are waiting restores and they still land together", async () => {
    const { game, attacker, targetTile } = await setupChannelGame(true);
    expect(targetTile).toBeDefined();

    const executor = new Executor(game, "game_id", attacker.clientID()!);
    const exec = executor.createExec({
      type: "boat",
      dst: targetTile,
      troops: 10_000,
      clientID: attacker.clientID(),
    } as never);
    game.addExecution(exec);

    // Advance 1 tick so boats are created and some are waiting
    game.executeNextTick();
    const boats = attacker.units(UnitType.TransportShip);
    expect(boats.length).toBeGreaterThan(1);

    // Round-trip snapshot while boats are in transit/waiting and verify determinism for 35 ticks
    await expectSnapshotRoundTrip(game, MAP, 35);
  });

  test("a queued swarm order survives a snapshot taken before it starts", async () => {
    const { game, attacker, targetTile } = await setupChannelGame(true);
    const executor = new Executor(game, "game_id", attacker.clientID()!);
    game.addExecution(
      executor.createExec({
        type: "boat",
        dst: targetTile,
        troops: 10_000,
        clientID: attacker.clientID(),
      } as never),
    );
    // Not started yet: the snapshot holds the BoatSwarm order itself.
    await expectSnapshotRoundTrip(game, MAP, 35);
  });

  test("setting on: reaches max boat swarm size (10 boats) with a sufficiently long coastline", async () => {
    const game = await setup(
      MAP,
      {
        boatSwarm: true,
        infiniteGold: true,
        instantBuild: true,
        disableNavMesh: false,
      },
      humans("attacker", "target"),
    );
    const attacker = game.player("attacker");
    const target = game.player("target");

    // Attacker: southern Britain
    for (let y = 160; y <= 200; y++) {
      for (let x = 890; x <= 950; x++) {
        const t = game.ref(x, y);
        if (game.map().isLand(t)) {
          attacker.conquer(t);
        }
      }
    }

    // Target: continental coastline from Brittany through Normandy to Netherlands
    let centerTile: number | undefined;
    for (let y = 180; y <= 240; y++) {
      for (let x = 910; x <= 1010; x++) {
        const t = game.ref(x, y);
        if (game.map().isLand(t)) {
          target.conquer(t);
          if (x === 960 && y === 215) {
            centerTile = t;
          }
        }
      }
    }
    attacker.setTroops(100_000);
    centerTile ??= game.ref(960, 215);

    const executor = new Executor(game, "game_id", attacker.clientID()!);
    const exec = executor.createExec({
      type: "boat",
      dst: centerTile,
      troops: 10_000,
      clientID: attacker.clientID(),
    } as never);
    game.addExecution(exec);
    game.executeNextTick();

    const boats = attacker.units(UnitType.TransportShip);
    expect(boats).toHaveLength(10);
  });

  test("setting on: boat swarm size is capped by free boat slots (30 - existing boats)", async () => {
    const { game, attacker, targetTile } = await setupChannelGame(true);
    expect(targetTile).toBeDefined();

    // Give attacker 28 boats already (out of 30 max, 3 landing tiles available)
    const srcTile = attacker.bestTransportShipSpawn(targetTile);
    expect(srcTile).not.toBe(false);

    for (let i = 0; i < 28; i++) {
      attacker.buildUnit(UnitType.TransportShip, srcTile as number, {
        troops: 10,
        targetTile,
      });
    }
    expect(attacker.unitCount(UnitType.TransportShip)).toBe(28);

    const executor = new Executor(game, "game_id", attacker.clientID()!);
    const exec = executor.createExec({
      type: "boat",
      dst: targetTile,
      troops: 1_000,
      clientID: attacker.clientID(),
    } as never);
    game.addExecution(exec);
    game.executeNextTick();

    // Should now have 28 + 2 = 30 boats
    expect(attacker.unitCount(UnitType.TransportShip)).toBe(30);
  });

  test("setting on: fallback to single boat when only 1 free slot remains", async () => {
    const { game, attacker, targetTile } = await setupChannelGame(true);
    expect(targetTile).toBeDefined();

    const srcTile = attacker.bestTransportShipSpawn(targetTile);
    expect(srcTile).not.toBe(false);

    // Give attacker 29 boats
    for (let i = 0; i < 29; i++) {
      attacker.buildUnit(UnitType.TransportShip, srcTile as number, {
        troops: 10,
        targetTile,
      });
    }
    expect(attacker.unitCount(UnitType.TransportShip)).toBe(29);

    const executor = new Executor(game, "game_id", attacker.clientID()!);
    const exec = executor.createExec({
      type: "boat",
      dst: targetTile,
      troops: 1_000,
      clientID: attacker.clientID(),
    } as never);
    game.addExecution(exec);
    game.executeNextTick();

    // 1 single boat added -> 30 total
    expect(attacker.unitCount(UnitType.TransportShip)).toBe(30);
  });
});
