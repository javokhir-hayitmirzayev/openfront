import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyDisplayPrefs,
  getDprCap,
  setDprCap,
  updateHudBlur,
} from "../../../../src/client/DisplayPrefs";

vi.mock("../../../../src/client/render/gl/initGL", () => ({
  initGL: () => ({ gl: {}, status: "ok", renderer: "mock", maxTextureSize: 4096 }),
}));
vi.mock("../../../../src/client/render/gl/utils/GlUtils", () => ({
  createTexture2D: () => ({}),
  createMapQuad: () => ({}),
  createFullscreenQuad: () => ({}),
  createProgram: () => ({}),
  shaderSrc: (s: string) => s,
}));
vi.mock("../../../../src/client/render/gl/passes/TerrainPass", () => ({
  TerrainPass: class {},
}));
vi.mock("../../../../src/client/render/preview/passes/PreviewTerritoryPass", () => ({
  PREVIEW_OWNER_ID: 1,
  PreviewTerritoryPass: class {
    tileTexture = {};
  },
}));
vi.mock("../../../../src/client/render/gl/passes/RailroadPass", () => ({
  RailroadPass: class {
    setLocalPlayer() {}
    setLocalRailColor() {}
    uploadRailroadState() {}
  },
}));
vi.mock("../../../../src/client/render/gl/passes/UnitPass", () => ({
  UnitPass: class {
    setLocalPlayer() {}
  },
}));
vi.mock("../../../../src/client/render/gl/passes/StructurePass", () => ({
  StructurePass: class {
    setLocalPlayer() {}
  },
}));
vi.mock("../../../../src/client/render/gl/passes/TrailPass", () => ({
  TrailPass: class {
    setLiveRef() {}
  },
}));
vi.mock("../../../../src/client/render/gl/passes/SpiralRibbonPass", () => ({
  SpiralRibbonPass: class {},
}));
vi.mock("../../../../src/client/render/gl/passes/fx-pass", () => ({
  FxPass: class {},
  calculateExplosionDurationMs: () => 1000,
}));

import { CosmeticPreviewRenderer } from "../../../../src/client/render/preview/CosmeticPreviewRenderer";
import type { PreviewMapData } from "../../../../src/client/render/preview/PreviewMap";

describe("CosmeticPreviewRenderer display pref isolation", () => {
  beforeEach(() => {
    setDprCap("auto");
    updateHudBlur(false);
  });

  it("does not clobber global DPR cap or no-hud-blur class on construction", () => {
    applyDisplayPrefs({ renderScale: 1, reduceHudBlur: true });
    expect(getDprCap()).toBe(1);
    expect(document.documentElement.classList.contains("no-hud-blur")).toBe(
      true,
    );

    const canvas = document.createElement("canvas");
    const mapData = {
      mapW: 16,
      mapH: 16,
      terrainBytes: new Uint8Array(256),
      tileState: new Uint16Array(256),
    } as PreviewMapData;

    new CosmeticPreviewRenderer(canvas, mapData);

    expect(getDprCap()).toBe(1);
    expect(document.documentElement.classList.contains("no-hud-blur")).toBe(
      true,
    );
  });
});
