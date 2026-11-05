import { PlayerInfo, PlayerType } from "@openfront/engine-api/game/GameTypes";
import { PlayerExecution } from "@openfront/engine/execution/PlayerExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { setup } from "../util/Setup";
import { executeTicks } from "../util/utils";

// Local fork: human players have no troop cap; bots keep theirs.
describe("no troop cap for humans", () => {
  let game: Game;
  let human: Player;
  let bot: Player;

  beforeEach(async () => {
    const humanInfo = new PlayerInfo("Human", PlayerType.Human, null, "h");
    const botInfo = new PlayerInfo("Bot", PlayerType.Bot, null, "b");
    game = await setup("plains", {}, [humanInfo, botInfo]);
    human = game.player(humanInfo.id);
    bot = game.player(botInfo.id);
    human.conquer(game.ref(1, 1));
    bot.conquer(game.ref(7, 7));
  });

  test("a human keeps growing past maxTroops", () => {
    const max = game.config().maxTroops(human);
    human.setTroops(max * 3);
    expect(game.config().troopIncreaseRate(human)).toBeGreaterThan(0);

    game.addExecution(new PlayerExecution(human));
    executeTicks(game, 20);
    expect(human.troops()).toBeGreaterThan(max * 3);
  });

  test("a human's growth does not slow near maxTroops", () => {
    const max = game.config().maxTroops(human);
    human.setTroops(max * 0.99);
    const troops = human.troops();
    expect(game.config().troopIncreaseRate(human)).toBeCloseTo(
      10 + Math.pow(troops, 0.73) / 4,
      0,
    );
  });

  test("a bot still stops at its cap", () => {
    const max = game.config().maxTroops(bot);
    bot.setTroops(max);
    expect(game.config().troopIncreaseRate(bot)).toBeLessThanOrEqual(0);
  });
});
