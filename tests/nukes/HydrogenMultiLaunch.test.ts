import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "../util/Setup";

// Hold-to-raise on the hydrogen bomb key sends a launch count, like the atom
// bomb. The engine fires one per ready silo tube.
describe("launching several hydrogen bombs at once", () => {
  let game: Game;
  let player: Player;
  const info = new PlayerInfo("p", PlayerType.Human, null, "p");

  beforeEach(async () => {
    game = await setup("plains", { infiniteGold: true, instantBuild: true }, [
      info,
    ]);
    player = game.player(info.id);
    player.conquer(game.ref(1, 1));
    game.addExecution(
      new ConstructionExecution(player, UnitType.MissileSilo, game.ref(1, 1)),
    );
    game.executeNextTick();
    game.executeNextTick();
    const silo = player.units(UnitType.MissileSilo)[0];
    game.addExecution(new UpgradeStructureExecution(player, silo.id(), 4));
    game.executeNextTick();
    game.executeNextTick();
    expect(silo.level()).toBe(5);
    // New tubes start reloading; wait until all 5 are loaded.
    for (let i = 0; i < 2000 && silo.missileTimerQueue().length > 0; i++) {
      game.executeNextTick();
    }
    expect(silo.missileTimerQueue()).toHaveLength(0);
  });

  test("an amount of 3 launches 3 hydrogen bombs", () => {
    game.addExecution(
      new ConstructionExecution(
        player,
        UnitType.HydrogenBomb,
        game.ref(7, 7),
        undefined,
        3,
      ),
    );
    game.executeNextTick();
    game.executeNextTick();
    game.executeNextTick();
    expect(player.units(UnitType.HydrogenBomb)).toHaveLength(3);
  });

  test("an amount above the ready tubes launches only what is loaded", () => {
    game.addExecution(
      new ConstructionExecution(
        player,
        UnitType.HydrogenBomb,
        game.ref(7, 7),
        undefined,
        50,
      ),
    );
    for (let i = 0; i < 5; i++) game.executeNextTick();
    expect(player.units(UnitType.HydrogenBomb)).toHaveLength(5);
  });
});
