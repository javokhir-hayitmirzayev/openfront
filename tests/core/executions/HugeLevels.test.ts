import type { TileRef } from "@openfront/engine-api/game/GameMap";
import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
import { MissileSiloExecution } from "@openfront/engine/execution/MissileSiloExecution";
import { PortExecution } from "@openfront/engine/execution/PortExecution";
import { SAMLauncherExecution } from "@openfront/engine/execution/SAMLauncherExecution";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { describe, expect, test } from "vitest";
import { setup } from "../../util/Setup";

const HUGE = 1_000_000;

// Land tiles next to water, at least `gap` apart (manhattan).
function shoreTiles(game: Game, count: number, gap: number): TileRef[] {
  const found: TileRef[] = [];
  for (let y = 0; y < game.map().height() && found.length < count; y++) {
    for (let x = 0; x < game.map().width() && found.length < count; x++) {
      const t = game.ref(x, y);
      if (!game.isLand(t)) continue;
      if (!game.neighbors(t).some((n) => game.isWater(n))) continue;
      if (found.some((f) => game.manhattanDist(f, t) < gap)) continue;
      found.push(t);
    }
  }
  if (found.length < count) throw new Error("not enough shore tiles");
  return found;
}

function raise(unit: Unit, levels: number) {
  for (let i = 0; i < levels; i++) unit.increaseLevel();
}

async function twoPlayers(): Promise<{
  game: Game;
  me: Player;
  them: Player;
  third: Player;
}> {
  const game = await setup("half_land_half_ocean", { instantBuild: true }, [
    new PlayerInfo("me", PlayerType.Human, null, "me_id"),
    new PlayerInfo("them", PlayerType.Human, null, "them_id"),
    new PlayerInfo("third", PlayerType.Human, null, "third_id"),
  ]);
  game.config().structureMinDist = () => 1;
  return {
    game,
    me: game.player("me_id"),
    them: game.player("them_id"),
    third: game.player("third_id"),
  };
}

describe("huge structure levels", () => {
  test("weighted partner pick matches the old list pick for the same draws", async () => {
    const { game, me, them, third } = await twoPlayers();
    game.config().proximityBonusPortsNb = () => 1;
    game.config().tradeShipShortRangeDebuff = () => 0;
    const [mine, a, b, c] = shoreTiles(game, 4, 3);

    me.conquer(mine);
    const myPort = me.buildUnit(UnitType.Port, mine, {});
    them.conquer(a);
    raise(them.buildUnit(UnitType.Port, a, {}), 1); // level 2
    them.conquer(b);
    raise(them.buildUnit(UnitType.Port, b, {}), 4); // level 5
    third.conquer(c);
    third.buildUnit(UnitType.Port, c, {}); // level 1

    const exec = new PortExecution(myPort);
    exec.init(game, 0);
    const weighted = exec.tradingPorts();
    const list = weighted.flatMap(({ port, weight }) =>
      Array<Unit>(weight).fill(port),
    );
    expect(list.length).toBeGreaterThan(3);

    const oldRandom = new PseudoRandom(1234);
    const newRandom = new PseudoRandom(1234);
    (exec as unknown as { random: PseudoRandom }).random = newRandom;
    for (let i = 0; i < 500; i++) {
      const expected = oldRandom.randElement(list);
      expect(exec.pickTradingPort(weighted)).toBe(expected);
    }
  });

  test("a level 1,000,000 trade partner is picked quickly", async () => {
    const { game, me, them } = await twoPlayers();
    const [mine, theirs] = shoreTiles(game, 2, 6);
    me.conquer(mine);
    const myPort = me.buildUnit(UnitType.Port, mine, {});
    them.conquer(theirs);
    const bigPort = them.buildUnit(UnitType.Port, theirs, {});
    raise(bigPort, HUGE - 1);
    expect(bigPort.level()).toBe(HUGE);

    const exec = new PortExecution(myPort);
    exec.init(game, 0);
    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      expect(exec.pickTradingPort(exec.tradingPorts())).toBe(bigPort);
    }
    const ms = performance.now() - start;
    console.log(`100 partner picks with a level-1M port: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(50);
  });

  test("a level 1,000,000 port runs 100 ticks quickly", async () => {
    const { game, me, them } = await twoPlayers();
    const [mine, theirs] = shoreTiles(game, 2, 6);
    me.conquer(mine);
    const myPort = me.buildUnit(UnitType.Port, mine, {});
    raise(myPort, HUGE - 1);
    them.conquer(theirs);
    raise(them.buildUnit(UnitType.Port, theirs, {}), HUGE - 1);

    const exec = new PortExecution(myPort);
    exec.init(game, 0);
    const start = performance.now();
    for (let t = 0; t < 100; t++) exec.tick(t);
    const ms = performance.now() - start;
    console.log(`100 ticks of a level-1M port: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(200);
  });

  test("a level 1,000,000 SAM reloads every tube in one step", async () => {
    const { game, me } = await twoPlayers();
    const [tile] = shoreTiles(game, 1, 1);
    me.conquer(tile);
    const sam = me.buildUnit(UnitType.SAMLauncher, tile, {});
    game.addExecution(new SAMLauncherExecution(me, null, sam));
    game.executeNextTick();

    raise(sam, HUGE - 1);
    // Every new level starts a reloading tube.
    expect(sam.missileTimerQueue().length).toBe(HUGE - 1);

    const start = performance.now();
    for (let i = 0; i <= game.config().SAMCooldown() + 1; i++) {
      game.executeNextTick();
    }
    const ms = performance.now() - start;
    console.log(`SAM cooldown with 1M tubes reloading: ${ms.toFixed(1)} ms`);
    expect(sam.missileTimerQueue().length).toBe(0);
    expect(ms).toBeLessThan(500);
  });

  test("a level 1,000,000 silo ticks quickly", async () => {
    const { game, me } = await twoPlayers();
    const [tile] = shoreTiles(game, 1, 1);
    me.conquer(tile);
    const silo = me.buildUnit(UnitType.MissileSilo, tile, {});
    raise(silo, HUGE - 1);
    const exec = new MissileSiloExecution(silo);
    exec.init(game, 0);

    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      exec.tick(game.ticks());
      game.executeNextTick();
    }
    const ms = performance.now() - start;
    console.log(`100 ticks of a level-1M silo: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(500);
  });
});
