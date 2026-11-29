import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import { Game, Player } from "@openfront/engine/game/Game";
import { describe, expect, test } from "vitest";
import { setup } from "../util/Setup";

// Local fork: bombs still waiting in the silo stand down, with a refund, once
// the target tile is taken by their owner (or a teammate or ally).

const SALVO = 6;

async function salvoGame(level = SALVO): Promise<{
  game: Game;
  me: Player;
  enemy: Player;
  target: number;
}> {
  const meInfo = new PlayerInfo("me", PlayerType.Human, null, "me");
  const enemyInfo = new PlayerInfo("enemy", PlayerType.Human, null, "enemy");
  const game = await setup("plains", { instantBuild: true }, [
    meInfo,
    enemyInfo,
  ]);
  const me = game.player(meInfo.id);
  const enemy = game.player(enemyInfo.id);
  me.conquer(game.ref(1, 1));
  const target = game.ref(60, 60);
  enemy.conquer(target);
  me.addGold(1_000_000_000n);

  game.addExecution(
    new ConstructionExecution(me, UnitType.MissileSilo, game.ref(1, 1)),
  );
  game.executeNextTick();
  game.executeNextTick();
  const silo = me.units(UnitType.MissileSilo)[0];
  game.addExecution(new UpgradeStructureExecution(me, silo.id(), level - 1));
  game.executeNextTick();
  for (let i = 0; i < 2000 && silo.missileTimerQueue().length > 0; i++) {
    game.executeNextTick();
  }
  expect(silo.missileTimerQueue()).toHaveLength(0);
  return { game, me, enemy, target };
}

function launchSalvo(game: Game, me: Player, target: number, amount = SALVO) {
  for (let i = 0; i < amount; i++) {
    game.addExecution(
      new ConstructionExecution(me, UnitType.AtomBomb, target, undefined, 1),
    );
  }
}

describe("big silos", () => {
  // Level 300: up to 10 bombs leave per tick, so 300 leave within 30 ticks.
  const LEVEL = 300;

  test("a full salvo leaves within about 3 seconds", async () => {
    const { game, me, target } = await salvoGame(LEVEL);
    launchSalvo(game, me, target, LEVEL);
    for (let i = 0; i < 3; i++) game.executeNextTick();
    const bombs = me.units(UnitType.AtomBomb);
    expect(bombs).toHaveLength(LEVEL);
    const waits = bombs.map((b) => b.nukeState().waitTicks);
    expect(Math.max(...waits)).toBeLessThanOrEqual(30);
    // No more than 10 leave on any one tick.
    const perTick = new Map<number, number>();
    for (const w of waits) perTick.set(w, (perTick.get(w) ?? 0) + 1);
    expect(Math.max(...perTick.values())).toBeLessThanOrEqual(10);
  });

  test("a launch after the last salvo has left does not wait behind it", async () => {
    const { game, me, target } = await salvoGame(LEVEL);
    launchSalvo(game, me, target, 100);
    for (let i = 0; i < 40; i++) game.executeNextTick();
    // The first 100 have all left; 200 tubes are still loaded.
    const before = new Set(me.units(UnitType.AtomBomb).map((b) => b.id()));
    launchSalvo(game, me, target, 1);
    for (let i = 0; i < 3; i++) game.executeNextTick();
    const fresh = me
      .units(UnitType.AtomBomb)
      .filter((b) => !before.has(b.id()));
    expect(fresh).toHaveLength(1);
    expect(fresh[0].nukeState().waitTicks).toBe(0);
  });
});

describe("bombs waiting in a silo", () => {
  test("leave one tick apart, as before", async () => {
    const { game, me, target } = await salvoGame();
    launchSalvo(game, me, target);
    for (let i = 0; i < 3; i++) game.executeNextTick();
    const waits = me
      .units(UnitType.AtomBomb)
      .map((n) => n.nukeState().waitTicks)
      .sort((a, b) => a - b);
    expect(waits).toHaveLength(SALVO);
    // Consecutive departures: each bomb waits one tick more than the last.
    for (let i = 1; i < waits.length; i++) {
      expect(waits[i] - waits[i - 1]).toBe(1);
    }
  });

  test("stand down and refund once the target is ours", async () => {
    const { game, me, target } = await salvoGame();
    launchSalvo(game, me, target);
    // Run until the first bomb has left but some are still waiting.
    for (let i = 0; i < 40; i++) {
      game.executeNextTick();
      const bombs = me.units(UnitType.AtomBomb);
      if (
        bombs.length === SALVO &&
        bombs.some((b) => b.nukeState().waitTicks === 0)
      ) {
        break;
      }
    }
    const bombs = me.units(UnitType.AtomBomb);
    const waiting = bombs.filter((b) => b.nukeState().waitTicks > 0).length;
    expect(waiting).toBeGreaterThan(0);
    expect(waiting).toBeLessThan(SALVO);

    const goldBefore = me.gold();
    me.conquer(target);
    game.executeNextTick();

    const left = me.units(UnitType.AtomBomb);
    // The waiting ones are gone; the ones in flight carry on.
    expect(left.length).toBe(SALVO - waiting);
    expect(left.every((b) => b.nukeState().waitTicks === 0)).toBe(true);
    const price = game.unitInfo(UnitType.AtomBomb).cost(game, me);
    expect(me.gold() - goldBefore).toBeGreaterThanOrEqual(
      BigInt(waiting) * price,
    );
  });

  test("still all launch when the target stays the enemy's", async () => {
    const { game, me, enemy, target } = await salvoGame();
    launchSalvo(game, me, target);
    for (let i = 0; i < 3; i++) game.executeNextTick();
    expect(me.units(UnitType.AtomBomb)).toHaveLength(SALVO);
    for (let i = 0; i < SALVO + 2; i++) game.executeNextTick();
    expect(game.owner(target)).toBe(enemy);
    // None stood down: every bomb has left the silo.
    expect(
      me.units(UnitType.AtomBomb).every((b) => b.nukeState().waitTicks === 0),
    ).toBe(true);
  });
});
