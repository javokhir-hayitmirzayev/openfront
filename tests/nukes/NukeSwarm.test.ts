import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import { Game, Player, Unit } from "@openfront/engine/game/Game";
import { describe, expect, test } from "vitest";
import { setup } from "../util/Setup";
import { expectSnapshotRoundTrip } from "../util/Snapshot";

// Local fork, Nuke Swarm lobby setting: one order of several bombs spreads
// them around the click and they all land on the same tick.

const SALVO = 6;
const MAP = "plains";

async function swarmGame(nukeSwarm: boolean): Promise<{
  game: Game;
  me: Player;
  enemy: Player;
  center: number;
}> {
  const meInfo = new PlayerInfo("me", PlayerType.Human, null, "me");
  const enemyInfo = new PlayerInfo("enemy", PlayerType.Human, null, "enemy");
  const game = await setup(MAP, { instantBuild: true, nukeSwarm }, [
    meInfo,
    enemyInfo,
  ]);
  const me = game.player(meInfo.id);
  const enemy = game.player(enemyInfo.id);
  me.conquer(game.ref(1, 1));
  const center = game.ref(60, 60);
  for (let y = 30; y <= 90; y++) {
    for (let x = 30; x <= 90; x++) enemy.conquer(game.ref(x, y));
  }
  me.addGold(1_000_000_000n);

  game.addExecution(
    new ConstructionExecution(me, UnitType.MissileSilo, game.ref(1, 1)),
  );
  game.executeNextTick();
  game.executeNextTick();
  const silo = me.units(UnitType.MissileSilo)[0];
  game.addExecution(new UpgradeStructureExecution(me, silo.id(), SALVO - 1));
  game.executeNextTick();
  for (let i = 0; i < 2000 && silo.missileTimerQueue().length > 0; i++) {
    game.executeNextTick();
  }
  expect(silo.missileTimerQueue()).toHaveLength(0);
  return { game, me, enemy, center };
}

function order(game: Game, me: Player, tile: number, amount = SALVO) {
  game.addExecution(
    new ConstructionExecution(me, UnitType.AtomBomb, tile, undefined, amount),
  );
}

/** Tick on which each bomb of `me` stops existing (it detonated). */
function landingTicks(game: Game, me: Player): Map<number, number> {
  const alive = new Map<number, Unit>();
  const landed = new Map<number, number>();
  for (let i = 0; i < 400; i++) {
    for (const b of me.units(UnitType.AtomBomb)) alive.set(b.id(), b);
    game.executeNextTick();
    for (const [id, b] of alive) {
      if (!b.isActive() && !landed.has(id)) landed.set(id, game.ticks());
    }
    if (landed.size > 0 && me.units(UnitType.AtomBomb).length === 0) break;
  }
  return landed;
}

describe("Nuke Swarm", () => {
  test("off: every bomb goes to the clicked tile", async () => {
    const { game, me, center } = await swarmGame(false);
    order(game, me, center);
    for (let i = 0; i < 3; i++) game.executeNextTick();
    const bombs = me.units(UnitType.AtomBomb);
    expect(bombs).toHaveLength(SALVO);
    expect(new Set(bombs.map((b) => b.targetTile()))).toEqual(
      new Set([center]),
    );
  });

  test("on: bombs spread out, one blast radius apart, centre first", async () => {
    const { game, me, center } = await swarmGame(true);
    order(game, me, center);
    for (let i = 0; i < 3; i++) game.executeNextTick();
    const bombs = me.units(UnitType.AtomBomb);
    expect(bombs).toHaveLength(SALVO);
    const targets = bombs.map((b) => b.targetTile()!);
    expect(new Set(targets).size).toBe(SALVO);
    expect(targets).toContain(center);
    const spacing = game.config().nukeMagnitudes(UnitType.AtomBomb).inner;
    for (let i = 0; i < targets.length; i++) {
      for (let j = i + 1; j < targets.length; j++) {
        const dx = Math.abs(game.x(targets[i]) - game.x(targets[j]));
        const dy = Math.abs(game.y(targets[i]) - game.y(targets[j]));
        expect(Math.max(dx, dy)).toBeGreaterThanOrEqual(spacing);
      }
    }
  });

  test("on: all bombs land on the same tick", async () => {
    const { game, me, center } = await swarmGame(true);
    order(game, me, center);
    const landed = landingTicks(game, me);
    expect(landed.size).toBe(SALVO);
    expect(new Set(landed.values()).size).toBe(1);
  });

  test("off: bombs from one silo land one after another", async () => {
    const { game, me, center } = await swarmGame(false);
    order(game, me, center);
    const landed = landingTicks(game, me);
    expect(landed.size).toBe(SALVO);
    expect(new Set(landed.values()).size).toBeGreaterThan(1);
  });

  test("on: never aims at the player's own land", async () => {
    const { game, me, center } = await swarmGame(true);
    // Take the tiles right of the centre, where the grid would aim next.
    for (let y = 40; y <= 80; y++) {
      for (let x = 66; x <= 90; x++) me.conquer(game.ref(x, y));
    }
    order(game, me, center);
    for (let i = 0; i < 3; i++) game.executeNextTick();
    const bombs = me.units(UnitType.AtomBomb);
    expect(bombs).toHaveLength(SALVO);
    for (const b of bombs) {
      expect(game.owner(b.targetTile()!)).not.toBe(me);
    }
  });

  test("a single bomb is a normal launch", async () => {
    const { game, me, center } = await swarmGame(true);
    order(game, me, center, 1);
    for (let i = 0; i < 3; i++) game.executeNextTick();
    const bombs = me.units(UnitType.AtomBomb);
    expect(bombs).toHaveLength(1);
    expect(bombs[0].targetTile()).toBe(center);
  });

  test("survives a snapshot taken before the bombs are timed", async () => {
    const { game, me, center } = await swarmGame(true);
    order(game, me, center);
    // Tick 2 starts the swarm, tick 3 builds the bombs, tick 4 times them:
    // snapshot in between, with the bombs built but not yet timed.
    for (let i = 0; i < 3; i++) game.executeNextTick();
    expect(me.units(UnitType.AtomBomb)).toHaveLength(SALVO);
    await expectSnapshotRoundTrip(game, MAP, 60);
  });
});
