import type { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  BuildableUnit,
  bulkCost,
  GameType,
  MAX_UPGRADE_AMOUNT,
  maxBulkAmount,
  PlayerInfo,
  PlayerType,
  PRICED_UPGRADE_LEVELS,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import type { GameConfig } from "@openfront/engine-api/Schemas";
import {
  BuildUnitIntentSchema,
  UpgradeStructureIntentSchema,
} from "@openfront/engine-api/Schemas";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import { describe, expect, it } from "vitest";
import { setup } from "../../util/Setup";

async function cityGame(config: Partial<GameConfig> = {}) {
  const game = await setup(
    "ocean_and_land",
    { gameType: GameType.Singleplayer, instantBuild: true, ...config },
    [],
    undefined,
    undefined,
    false,
  );
  game.addPlayer(
    new PlayerInfo("player1", PlayerType.Human, null, "player1_id"),
  );
  const player = game.player("player1_id")!;
  let landTile: TileRef | undefined;
  for (let y = 0; y < game.map().height() && landTile === undefined; y++) {
    for (let x = 0; x < game.map().width(); x++) {
      const t = game.ref(x, y);
      if (game.isLand(t)) {
        landTile = t;
        break;
      }
    }
  }
  player.conquer(landTile!);
  const city = player.buildUnit(UnitType.City, landTile!, {});
  game.endSpawnPhase();
  return { game, player, city, tile: landTile! };
}

function fakeUnit(over: Partial<BuildableUnit>): BuildableUnit {
  return {
    canBuild: false,
    canUpgrade: 1,
    type: UnitType.City,
    cost: 100n,
    overlappingRailroads: [],
    ghostRailPaths: [],
    ...over,
  };
}

describe("bulk amounts up to 1,000,000", () => {
  it("raises the cap to 1,000,000", () => {
    expect(MAX_UPGRADE_AMOUNT).toBe(1_000_000);
  });

  it("intent schemas accept 1,000,000 and reject 1,000,001", () => {
    const build = { type: "build_unit", unit: UnitType.AtomBomb, tile: 5 };
    const upgrade = {
      type: "upgrade_structure",
      unit: UnitType.City,
      unitId: 1,
    };
    expect(
      BuildUnitIntentSchema.safeParse({ ...build, amount: 1_000_000 }).success,
    ).toBe(true);
    expect(
      BuildUnitIntentSchema.safeParse({ ...build, amount: 1_000_001 }).success,
    ).toBe(false);
    expect(
      UpgradeStructureIntentSchema.safeParse({ ...upgrade, amount: 1_000_000 })
        .success,
    ).toBe(true);
    expect(
      UpgradeStructureIntentSchema.safeParse({ ...upgrade, amount: 1_000_001 })
        .success,
    ).toBe(false);
  });

  it("bulkCost uses the list, then the flat tail price", () => {
    const bu = fakeUnit({
      upgradeCosts: [100n, 300n, 600n],
      upgradeCostTail: 400n,
    });
    expect(bulkCost(bu, 1)).toBe(100n);
    expect(bulkCost(bu, 3)).toBe(600n);
    expect(bulkCost(bu, 4)).toBe(1000n);
    expect(bulkCost(bu, 13)).toBe(600n + 400n * 10n);
    // Nukes (no list) stay linear.
    expect(bulkCost(fakeUnit({ upgradeCosts: undefined }), 7)).toBe(700n);
  });

  it("maxBulkAmount solves past the list without looping", () => {
    const bu = fakeUnit({
      upgradeCosts: [100n, 300n, 600n],
      upgradeCostTail: 400n,
    });
    expect(maxBulkAmount(bu, 50n)).toBe(0);
    expect(maxBulkAmount(bu, 299n)).toBe(1);
    expect(maxBulkAmount(bu, 600n)).toBe(3);
    expect(maxBulkAmount(bu, 600n + 400n * 7n + 399n)).toBe(10);
    expect(maxBulkAmount(bu, 10n ** 30n)).toBe(MAX_UPGRADE_AMOUNT);
    expect(
      maxBulkAmount(
        fakeUnit({ upgradeCosts: [0n, 0n], upgradeCostTail: 0n }),
        0n,
      ),
    ).toBe(MAX_UPGRADE_AMOUNT);
    // Flat price units.
    expect(maxBulkAmount(fakeUnit({ upgradeCosts: undefined }), 750n)).toBe(7);
    expect(
      maxBulkAmount(fakeUnit({ upgradeCosts: undefined, cost: 0n }), 0n),
    ).toBe(MAX_UPGRADE_AMOUNT);
  });

  it("engine prices 64 levels plus a tail that matches what is charged", async () => {
    const { game, player, city, tile } = await cityGame();
    player.addGold(10_000_000_000n);
    const bu = player
      .buildableUnits(tile)
      .find((b) => b.type === UnitType.City)!;
    expect(bu.upgradeCosts).toHaveLength(PRICED_UPGRADE_LEVELS);
    expect(bu.upgradeCostTail).toBe(
      game
        .config()
        .unitInfo(UnitType.City)
        .cost(game, player, PRICED_UPGRADE_LEVELS),
    );

    // 100 levels crosses the end of the list.
    let expected = 0n;
    for (let n = 0; n < 100; n++) {
      expected += game.config().unitInfo(UnitType.City).cost(game, player, n);
    }
    expect(bulkCost(bu, 100)).toBe(expected);

    const goldBefore = player.gold();
    game.addExecution(new UpgradeStructureExecution(player, city.id(), 100));
    game.executeNextTick();
    expect(city.level()).toBe(101);
    expect(goldBefore - player.gold()).toBe(expected);
  });

  it("upgrades a city by 1,000,000 levels with infinite gold", async () => {
    const { game, player, city, tile } = await cityGame({ infiniteGold: true });
    const bu = player
      .buildableUnits(tile)
      .find((b) => b.type === UnitType.City)!;
    expect(maxBulkAmount(bu, player.gold())).toBe(MAX_UPGRADE_AMOUNT);

    const start = performance.now();
    game.addExecution(
      new UpgradeStructureExecution(player, city.id(), MAX_UPGRADE_AMOUNT),
    );
    game.executeNextTick();
    const ms = performance.now() - start;
    console.log(`1,000,000-level upgrade took ${ms.toFixed(0)} ms`);

    expect(city.level()).toBe(MAX_UPGRADE_AMOUNT + 1);
  });
});
