import type { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  GameType,
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { GameUpdateType } from "@openfront/engine-api/game/GameUpdates";
import { MissileSiloExecution } from "@openfront/engine/execution/MissileSiloExecution";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import { describe, expect, it } from "vitest";
import { setup } from "../../util/Setup";

// Local fork: a bulk upgrade is one level jump, one gold charge and one unit
// update. It must land exactly where buying the levels one at a time does.

async function oneStructure(type: UnitType, gold: bigint) {
  const game = await setup(
    "ocean_and_land",
    { gameType: GameType.Singleplayer, instantBuild: true },
    [],
    undefined,
    undefined,
    false,
  );
  game.addPlayer(new PlayerInfo("p", PlayerType.Human, null, "p"));
  const player = game.player("p")!;
  let land: TileRef | undefined;
  for (let y = 0; y < game.map().height() && land === undefined; y++) {
    for (let x = 0; x < game.map().width(); x++) {
      if (game.isLand(game.ref(x, y))) {
        land = game.ref(x, y);
        break;
      }
    }
  }
  player.conquer(land!);
  const unit = player.buildUnit(type, land!, {});
  game.endSpawnPhase();
  for (let i = 0; i < 3; i++) game.executeNextTick();
  player.removeGold(player.gold());
  player.addGold(gold);
  return { game, player, unit };
}

const cases: [UnitType, bigint, number][] = [
  // Rising then flat price, runs out of gold part way.
  [UnitType.City, 20_000_000n, 1_000],
  [UnitType.SAMLauncher, 40_000_000n, 1_000],
  [UnitType.MissileSilo, 7_500_000n, 50],
  [UnitType.Port, 3_333_333n, 9],
  // Enough gold for the whole order.
  [UnitType.SAMLauncher, 10n ** 12n, 500],
];

describe("bulk upgrade in one step", () => {
  it.each(cases)(
    "%s with %d gold, order %d: same result as one level at a time",
    async (type, gold, amount) => {
      const a = await oneStructure(type, gold);
      const b = await oneStructure(type, gold);

      a.game.addExecution(
        new UpgradeStructureExecution(a.player, a.unit.id(), amount),
      );
      const updates = a.game.executeNextTick();

      for (let i = 0; i < amount && b.player.canUpgradeUnit(b.unit); i++) {
        b.player.upgradeUnit(b.unit);
      }
      b.game.executeNextTick();

      expect(a.unit.level()).toBe(b.unit.level());
      expect(a.unit.level()).toBeGreaterThan(1);
      expect(a.player.gold()).toBe(b.player.gold());
      expect(a.player.unitsConstructed(type)).toBe(
        b.player.unitsConstructed(type),
      );
      expect(a.unit.missileTimerQueue()).toEqual(b.unit.missileTimerQueue());
      expect(a.unit.samLauncherState()).toEqual(b.unit.samLauncherState());
      // The next level costs the same either way.
      const info = a.game.unitInfo(type);
      expect(info.cost(a.game, a.player)).toBe(info.cost(b.game, b.player));

      const mine = updates[GameUpdateType.Unit].filter(
        (u) => u.id === a.unit.id(),
      );
      expect(mine).toHaveLength(1);
    },
  );

  it("a silo gets every tube back at once when the cooldown ends", async () => {
    const { game, player, unit } = await oneStructure(
      UnitType.MissileSilo,
      10n ** 12n,
    );
    game.addExecution(new MissileSiloExecution(unit));
    game.addExecution(new UpgradeStructureExecution(player, unit.id(), 1_000));
    game.executeNextTick();
    expect(unit.missileTimerQueue()).toHaveLength(1_000);

    let siloUpdates = 0;
    const cooldown = game.config().SiloCooldown();
    for (let i = 0; i < cooldown + 2; i++) {
      siloUpdates += game
        .executeNextTick()
        [GameUpdateType.Unit].filter((u) => u.id === unit.id()).length;
    }
    expect(unit.missileTimerQueue()).toHaveLength(0);
    expect(unit.isInCooldown()).toBe(false);
    expect(siloUpdates).toBe(1);
  });

  it("buys nothing and charges nothing when one level is too dear", async () => {
    const { game, player, unit } = await oneStructure(UnitType.City, 1n);
    game.addExecution(new UpgradeStructureExecution(player, unit.id(), 100));
    game.executeNextTick();
    expect(unit.level()).toBe(1);
    expect(player.gold()).toBeGreaterThan(0n);
  });
});
