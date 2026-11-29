import {
  PlayerInfo,
  PlayerType,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  GameUpdateType,
  type UnitUpdate,
} from "@openfront/engine-api/game/GameUpdates";
import { ConstructionExecution } from "@openfront/engine/execution/ConstructionExecution";
import { UpgradeStructureExecution } from "@openfront/engine/execution/UpgradeStructureExecution";
import { lastUpdatePerUnit } from "@openfront/engine/GameRunner";
import { describe, expect, test } from "vitest";
import { setup } from "../util/Setup";

// Local fork: fewer unit updates per tick, same game.

describe("one unit update per unit per tick", () => {
  const u = (id: number, level: number) => ({ id, level }) as UnitUpdate;

  test("keeps only each unit's last update, in the order of those updates", () => {
    const out = lastUpdatePerUnit([
      u(1, 1),
      u(2, 1),
      u(1, 2),
      u(3, 1),
      u(1, 3),
    ]);
    expect(out.map((x) => [x.id, x.level])).toEqual([
      [2, 1],
      [3, 1],
      [1, 3],
    ]);
  });

  test("returns the same array when nothing repeats", () => {
    const list = [u(1, 1), u(2, 1)];
    expect(lastUpdatePerUnit(list)).toBe(list);
  });
});

describe("nukes waiting in a silo", () => {
  test("count down every tick but only tell the client when they launch", async () => {
    const info = new PlayerInfo("p", PlayerType.Human, null, "p");
    const game = await setup(
      "plains",
      { infiniteGold: true, instantBuild: true },
      [info],
    );
    const player = game.player(info.id);
    player.conquer(game.ref(1, 1));
    game.addExecution(
      new ConstructionExecution(player, UnitType.MissileSilo, game.ref(1, 1)),
    );
    game.executeNextTick();
    game.executeNextTick();
    const silo = player.units(UnitType.MissileSilo)[0];
    game.addExecution(new UpgradeStructureExecution(player, silo.id(), 4));
    game.executeNextTick();
    for (let i = 0; i < 2000 && silo.missileTimerQueue().length > 0; i++) {
      game.executeNextTick();
    }
    expect(silo.missileTimerQueue()).toHaveLength(0);

    for (let i = 0; i < 5; i++) {
      game.addExecution(
        new ConstructionExecution(
          player,
          UnitType.AtomBomb,
          game.ref(60, 60),
          undefined,
          1,
        ),
      );
    }

    // Per nuke: engine waitTicks after each tick, and the waitTicks values
    // the client was sent.
    const engineWaits = new Map<number, number[]>();
    const sentWaits = new Map<number, number[]>();
    for (let t = 0; t < 12; t++) {
      const updates = game.executeNextTick()[GameUpdateType.Unit];
      for (const up of updates) {
        if (up.unitType !== UnitType.AtomBomb) continue;
        const list = sentWaits.get(up.id) ?? [];
        list.push(up.nukeState?.waitTicks ?? 0);
        sentWaits.set(up.id, list);
      }
      for (const nuke of player.units(UnitType.AtomBomb)) {
        const list = engineWaits.get(nuke.id()) ?? [];
        list.push(nuke.nukeState().waitTicks);
        engineWaits.set(nuke.id(), list);
      }
    }

    expect(engineWaits.size).toBe(5);
    const firstWaits = [...engineWaits.values()].map((w) => w[0]).sort();
    // Separate single-bomb orders from one silo trail each other: some nukes really wait.
    expect(Math.max(...firstWaits)).toBeGreaterThan(0);

    for (const [id, waits] of engineWaits) {
      // The engine still counts down one tick at a time to 0.
      const start = waits[0];
      for (let i = 1; i <= start; i++) expect(waits[i]).toBe(start - i);
      // The client hears the start value and the launch (0), nothing between.
      const sent = (sentWaits.get(id) ?? []).filter(
        (w, i, all) => i === 0 || w !== all[i - 1],
      );
      const waiting = sent.filter((w) => w > 0 && w < start);
      expect(waiting).toEqual([]);
      expect(sent).toContain(0);
    }
  });
});
