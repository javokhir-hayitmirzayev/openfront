// @vitest-environment jsdom
import {
  MAX_UPGRADE_AMOUNT,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import { EventBus } from "@openfront/shared/EventBus";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  BUILD_HOLD_DELAY_MS,
  BUILD_HOLD_STEP_MS,
  InputHandler,
  nextHoldAmount,
} from "../src/client/InputHandler";
import { UIState } from "../src/client/UIState";
import { KEYBINDS_KEY, UserSettings } from "../src/client/UserSettings";
import { GameView } from "../src/client/view";

describe("nextHoldAmount", () => {
  test("climbs 10, 50, 100, 150 … and speeds up", () => {
    const seen: number[] = [];
    let n = 1;
    while (n < MAX_UPGRADE_AMOUNT) {
      n = nextHoldAmount(n);
      seen.push(n);
    }
    expect(seen.slice(0, 5)).toEqual([10, 50, 100, 150, 200]);
    expect(seen).toContain(1_000);
    expect(seen).toContain(10_000);
    expect(seen).toContain(100_000);
    expect(seen[seen.length - 1]).toBe(MAX_UPGRADE_AMOUNT);
    // Holding from 1 to 1,000,000 takes about 11 seconds.
    const seconds =
      (BUILD_HOLD_DELAY_MS + (seen.length - 1) * BUILD_HOLD_STEP_MS) / 1000;
    expect(seconds).toBeLessThan(15);
  });
});

describe("holding a build key", () => {
  let handler: InputHandler;
  let uiState: UIState;

  const down = (code = "Digit1") =>
    window.dispatchEvent(new KeyboardEvent("keydown", { code, key: "1" }));
  const up = (code = "Digit1") =>
    window.dispatchEvent(new KeyboardEvent("keyup", { code, key: "1" }));

  beforeEach(() => {
    vi.useFakeTimers();
    new UserSettings().removeCached(KEYBINDS_KEY, false);
    uiState = {
      attackRatio: 20,
      ghostStructure: null,
      rocketDirectionUp: true,
      upgradeMultiplier: 1,
    };
    const gameView = {
      inSpawnPhase: () => false,
      myPlayer: () => ({ isAlive: () => true }),
      config: () => ({ gameConfig: () => ({}) }),
    } as unknown as GameView;
    const canvas = document.createElement("canvas");
    handler = new InputHandler(gameView, uiState, canvas, new EventBus());
    handler.initialize();
  });

  afterEach(() => {
    handler.destroy();
    vi.useRealTimers();
  });

  test("a tap still picks the structure at x1", () => {
    down();
    up();
    expect(uiState.ghostStructure).toBe(UnitType.City);
    expect(uiState.upgradeMultiplier).toBe(1);
  });

  test("a second tap still steps to x5", () => {
    down();
    up();
    down();
    up();
    expect(uiState.upgradeMultiplier).toBe(5);
  });

  test("holding picks the structure and climbs until release", () => {
    down();
    vi.advanceTimersByTime(BUILD_HOLD_DELAY_MS);
    expect(uiState.ghostStructure).toBe(UnitType.City);
    expect(uiState.upgradeMultiplier).toBe(10);
    vi.advanceTimersByTime(BUILD_HOLD_STEP_MS);
    expect(uiState.upgradeMultiplier).toBe(50);
    vi.advanceTimersByTime(BUILD_HOLD_STEP_MS * 2);
    expect(uiState.upgradeMultiplier).toBe(150);
    up();
    // The release keeps the amount; it does not run the tap step.
    expect(uiState.upgradeMultiplier).toBe(150);
    vi.advanceTimersByTime(BUILD_HOLD_STEP_MS * 5);
    expect(uiState.upgradeMultiplier).toBe(150);
  });

  test("stops at the most the player can afford", () => {
    uiState.maxAffordableMultiplier = 60;
    down();
    vi.advanceTimersByTime(BUILD_HOLD_DELAY_MS + BUILD_HOLD_STEP_MS * 10);
    expect(uiState.upgradeMultiplier).toBe(60);
    up();
  });

  test("reaches 1,000,000 with infinite money", () => {
    uiState.maxAffordableMultiplier = MAX_UPGRADE_AMOUNT;
    down();
    vi.advanceTimersByTime(20_000);
    expect(uiState.upgradeMultiplier).toBe(MAX_UPGRADE_AMOUNT);
    up();
  });

  test("losing window focus stops the climb", () => {
    down();
    vi.advanceTimersByTime(BUILD_HOLD_DELAY_MS);
    window.dispatchEvent(new Event("blur"));
    const at = uiState.upgradeMultiplier;
    vi.advanceTimersByTime(BUILD_HOLD_STEP_MS * 5);
    expect(uiState.upgradeMultiplier).toBe(at);
  });

  test("the next tap after a hold works normally", () => {
    down();
    vi.advanceTimersByTime(BUILD_HOLD_DELAY_MS);
    up();
    expect(uiState.upgradeMultiplier).toBe(10);
    down();
    up();
    expect(uiState.upgradeMultiplier).toBe(15);
  });

  test("a tap after holding past 50 resets to x1", () => {
    down();
    vi.advanceTimersByTime(BUILD_HOLD_DELAY_MS + BUILD_HOLD_STEP_MS * 3);
    up();
    expect(uiState.upgradeMultiplier).toBe(150);
    down();
    up();
    expect(uiState.upgradeMultiplier).toBe(1);
  });
});
