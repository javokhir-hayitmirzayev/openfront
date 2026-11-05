import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "../../util/Setup";
import { executeTicks } from "../../util/utils";

// Local fork: holding the warship key sends a count, and one order builds that
// many warships, as far as the gold goes.
const coastX = 7;

async function makeGame(infiniteGold: boolean): Promise<[Game, Player]> {
  const game = await setup(
    "half_land_half_ocean",
    { infiniteGold, instantBuild: true },
    [new PlayerInfo("boat dude", PlayerType.Human, null, "p")],
  );
  const player = game.player("p");
  for (let y = 8; y <= 12; y++) {
    player.conquer(game.ref(coastX, y));
    player.conquer(game.ref(coastX - 1, y));
  }
  player.buildUnit(UnitType.Port, game.ref(coastX, 10), {});
  executeTicks(game, 2);
  return [game, player];
}

function orderWarships(game: Game, player: Player, amount: number) {
  game.addExecution(
    new ConstructionExecution(
      player,
      UnitType.Warship,
      game.ref(coastX + 3, 10),
      undefined,
      amount,
    ),
  );
  executeTicks(game, 3);
}

describe("bulk warship orders", () => {
  test("an order of 25 builds 25 warships", async () => {
    const [game, player] = await makeGame(true);
    orderWarships(game, player, 25);
    expect(player.units(UnitType.Warship)).toHaveLength(25);
  });

  test("no amount still builds one", async () => {
    const [game, player] = await makeGame(true);
    game.addExecution(
      new ConstructionExecution(
        player,
        UnitType.Warship,
        game.ref(coastX + 3, 10),
      ),
    );
    executeTicks(game, 3);
    expect(player.units(UnitType.Warship)).toHaveLength(1);
  });

  test("stops when the gold runs out, paying the rising price", async () => {
    const [game, player] = await makeGame(false);
    player.removeGold(player.gold());
    // 250k + 500k + 750k + 1M, then 1M each: 5M buys 6, leaving 500k.
    player.addGold(5_000_000n);
    orderWarships(game, player, 100);
    expect(player.units(UnitType.Warship)).toHaveLength(6);
    expect(player.gold()).toBe(500_000n);
  });
});
