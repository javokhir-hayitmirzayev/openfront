import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  shouldRenderFrame,
  shouldSkipFrame,
  stepFramePacer,
} from "../../../../src/client/ClientGameRunner";
import {
  applyDisplayPrefs,
  calculateRenderDpr,
  getDprCap,
  renderDpr,
  setDprCap,
  updateHudBlur,
} from "../../../../src/client/DisplayPrefs";
import { fpsThresholds, GameHealth } from "../../../../src/client/GameHealth";
import { BUILTIN_PRESETS } from "../../../../src/client/GraphicsPresets";
import { TrailManager } from "../../../../src/client/render/frame/TrailManager";
import { uploadFrameData } from "../../../../src/client/render/frame/Upload";
import { Camera } from "../../../../src/client/render/gl/Camera";
import { GraphicsOverridesSchema } from "../../../../src/client/render/gl/GraphicsOverrides";
import { FalloutBloomPass } from "../../../../src/client/render/gl/passes/FalloutBloomPass";
import { RailroadPass } from "../../../../src/client/render/gl/passes/RailroadPass";
import { TerritoryPass } from "../../../../src/client/render/gl/passes/TerritoryPass";
import { TrailPass } from "../../../../src/client/render/gl/passes/TrailPass";
import { applyGraphicsOverrides } from "../../../../src/client/render/gl/RenderOverrides";
import { createRenderSettings } from "../../../../src/client/render/gl/RenderSettings";
import type { ReplayHeader } from "../../../../src/client/replay/codec/ReplayTypes";
import { ReplayFrameBuilder } from "../../../../src/client/replay/ReplayFrameBuilder";

describe("Performance Preset and Graphics Overrides", () => {
  beforeEach(() => {
    setDprCap("auto");
    updateHudBlur(false);
  });
  it("loads the Performance preset with expected overrides from graphics-presets.json", () => {
    const perfPreset = BUILTIN_PRESETS.find(
      (p) => p.nameKey === "graphics_setting.preset_performance",
    );
    expect(perfPreset).toBeDefined();
    expect(perfPreset!.descKey).toBe(
      "graphics_setting.preset_performance_desc",
    );

    const overrides = perfPreset!.overrides;
    expect(overrides.renderScale).toBe(1);
    expect(overrides.targetFps).toBe(30);
    expect(overrides.reduceHudBlur).toBe(true);
    expect(overrides.lighting?.ambient).toBe(1);
    expect(overrides.passEnabled?.fallout).toBe(false);
    expect(overrides.passEnabled?.fx).toBe(false);
    expect(overrides.passEnabled?.territoryPatterns).toBe(false);
    expect(overrides.smallPlayerGlow?.strength).toBe(0);
    expect(overrides.cosmetics?.territorySkins).toBe(false);
    expect(overrides.railroad?.railMinZoom).toBe(5);
  });

  it("leaves the Default preset unchanged (empty overrides)", () => {
    const defaultPreset = BUILTIN_PRESETS.find(
      (p) => p.nameKey === "graphics_setting.preset_default",
    );
    expect(defaultPreset).toBeDefined();
    expect(defaultPreset!.overrides).toEqual({});
  });

  it("validates Performance preset overrides via GraphicsOverridesSchema", () => {
    const parsed = GraphicsOverridesSchema.safeParse({
      renderScale: 1,
      targetFps: 30,
      reduceHudBlur: true,
      passEnabled: {
        fallout: false,
        fx: false,
        territoryPatterns: false,
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.renderScale).toBe(1);
      expect(parsed.data.targetFps).toBe(30);
      expect(parsed.data.reduceHudBlur).toBe(true);
      expect(parsed.data.passEnabled?.territoryPatterns).toBe(false);
    }
  });

  it("applies performance overrides onto RenderSettings without mutating global display prefs", () => {
    setDprCap(2);
    updateHudBlur(false);
    const settings = createRenderSettings();
    const perfPreset = BUILTIN_PRESETS.find(
      (p) => p.nameKey === "graphics_setting.preset_performance",
    )!;

    applyGraphicsOverrides(settings, perfPreset.overrides);

    expect(settings.lighting.ambient).toBe(1);
    expect(settings.lighting.enabled).toBe(false);
    expect(settings.passEnabled.falloutBloom).toBe(false);
    expect(settings.passEnabled.falloutLight).toBe(false);
    expect(settings.passEnabled.fx).toBe(false);
    expect(settings.passEnabled.territoryPatterns).toBe(false);
    expect(settings.smallPlayerGlow.strength).toBe(0);
    expect(settings.railroad.railMinZoom).toBe(5);

    // Pure render-settings application must not touch global DPR cap or HUD blur.
    expect(getDprCap()).toBe(2);
    expect(document.documentElement.classList.contains("no-hud-blur")).toBe(
      false,
    );

    // applyDisplayPrefs owns those global side effects.
    applyDisplayPrefs(perfPreset.overrides);
    expect(getDprCap()).toBe(1);
    expect(document.documentElement.classList.contains("no-hud-blur")).toBe(
      true,
    );

    // Empty overrides passed to applyGraphicsOverrides (e.g. preview renderer) must not clobber them.
    applyGraphicsOverrides(createRenderSettings(), {});
    expect(getDprCap()).toBe(1);
    expect(document.documentElement.classList.contains("no-hud-blur")).toBe(
      true,
    );
  });
});

describe("DPR cap calculation", () => {
  it("calculates DPR for Retina display (2.0) under various caps", () => {
    expect(calculateRenderDpr(2, "auto")).toBe(2);
    expect(calculateRenderDpr(2, 2)).toBe(2);
    expect(calculateRenderDpr(2, 1.5)).toBe(1.5);
    expect(calculateRenderDpr(2, 1)).toBe(1);
  });

  it("calculates DPR for high-DPI display (3.0) capped at max 2", () => {
    expect(calculateRenderDpr(3, "auto")).toBe(2);
    expect(calculateRenderDpr(3, 2)).toBe(2);
    expect(calculateRenderDpr(3, 1.5)).toBe(1.5);
    expect(calculateRenderDpr(3, 1)).toBe(1);
  });

  it("calculates DPR for standard display (1.0) without exceeding device ratio", () => {
    expect(calculateRenderDpr(1, "auto")).toBe(1);
    expect(calculateRenderDpr(1, 1)).toBe(1);
    expect(calculateRenderDpr(1, 1.5)).toBe(1);
    expect(calculateRenderDpr(1, 2)).toBe(1);
  });

  it("handles fallback and edge-case caps safely", () => {
    expect(calculateRenderDpr(2, undefined)).toBe(2);
    expect(calculateRenderDpr(2, 0)).toBe(2);
    expect(calculateRenderDpr(2, -1)).toBe(2);
  });

  it("setDprCap affects renderDpr() return value", () => {
    const originalDpr = window.devicePixelRatio;
    try {
      Object.defineProperty(window, "devicePixelRatio", {
        value: 2,
        configurable: true,
      });
      setDprCap(1);
      expect(renderDpr()).toBe(1);

      setDprCap(1.5);
      expect(renderDpr()).toBe(1.5);

      setDprCap("auto");
      expect(renderDpr()).toBe(2);
    } finally {
      Object.defineProperty(window, "devicePixelRatio", {
        value: originalDpr,
        configurable: true,
      });
      setDprCap("auto");
    }
  });
});

describe("Frame-rate cap skipping logic", () => {
  it("renders every frame when cap is unlimited or unset", () => {
    expect(shouldRenderFrame(0, 0, undefined)).toBe(true);
    expect(shouldRenderFrame(8, 0, "unlimited")).toBe(true);
    expect(shouldRenderFrame(16, 8, 0)).toBe(true);
    expect(shouldSkipFrame(16, 8, undefined)).toBe(false);
  });

  it("always renders the first frame (lastRenderMs <= 0)", () => {
    expect(shouldRenderFrame(100, 0, 30)).toBe(true);
    expect(shouldRenderFrame(100, -1, 60)).toBe(true);
  });

  it("skips frames correctly for 60 FPS cap on 120Hz display", () => {
    // 120Hz display ticks roughly every 8.33ms. 60 FPS target interval is 16.67ms.
    let lastRender = -1;
    const timestamps = [0, 8.33, 16.67, 25.0, 33.33, 41.67, 50.0];
    const rendered: number[] = [];

    for (const t of timestamps) {
      if (shouldRenderFrame(t, lastRender, 60)) {
        rendered.push(t);
        lastRender = t;
      }
    }

    expect(rendered).toEqual([0, 16.67, 33.33, 50.0]);
  });

  it("skips frames correctly for 30 FPS cap on 60Hz display", () => {
    // 60Hz display ticks roughly every 16.67ms. 30 FPS target interval is 33.33ms.
    let lastRender = -1;
    const timestamps = [0, 16.67, 33.33, 50.0, 66.67, 83.33];
    const rendered: number[] = [];

    for (const t of timestamps) {
      if (shouldRenderFrame(t, lastRender, 30)) {
        rendered.push(t);
        lastRender = t;
      }
    }

    expect(rendered).toEqual([0, 33.33, 66.67]);
  });

  it("tolerates RAF timer jitter without skipping frames prematurely", () => {
    // 60 FPS = 16.67ms interval. If RAF timestamp arrives slightly early (e.g. 15.5ms),
    // 2ms tolerance prevents accidental 30fps drop.
    expect(shouldRenderFrame(15.5, 0, 60)).toBe(true);
    expect(shouldRenderFrame(14.0, 0, 60)).toBe(false);
  });

  it.each([60, 75, 144])(
    "accumulator frame pacer yields 29–31 fps for 30 fps cap on %i Hz display and never warns",
    (refreshHz) => {
      const vsyncMs = 1000 / refreshHz;
      const health = new GameHealth();
      const healthyCtx = {
        active: true,
        catchingUp: false,
        paused: false,
        hidden: false,
        networkEnabled: true,
      };
      health.update(0, healthyCtx);

      let lastRenderMs = -1;
      let rendered = 0;
      const durationMs = 5000;
      for (let i = 0; i * vsyncMs < durationMs; i++) {
        const nowMs = i * vsyncMs;
        const step = stepFramePacer(nowMs, lastRenderMs, 30);
        if (step.render) {
          lastRenderMs = step.nextLastRenderMs;
          rendered++;
          health.recordFrame(nowMs, 30);
          expect(health.update(nowMs, healthyCtx).performance).toBe(false);
        }
      }

      const fps = (rendered * 1000) / durationMs;
      expect(fps).toBeGreaterThanOrEqual(29);
      expect(fps).toBeLessThanOrEqual(31);
    },
  );

  it("resets accumulator when far behind (e.g. after backgrounding)", () => {
    const step = stepFramePacer(5000, 100, 30);
    expect(step.render).toBe(true);
    expect(step.nextLastRenderMs).toBe(5000);
  });
});

describe("GameHealth FPS thresholds", () => {
  it("preserves 30/35 thresholds for unlimited/unset and scales under cap", () => {
    expect(fpsThresholds(undefined)).toEqual({ warnBelow: 30, recoverAt: 35 });
    expect(fpsThresholds("unlimited")).toEqual({
      warnBelow: 30,
      recoverAt: 35,
    });
    expect(fpsThresholds(60)).toEqual({ warnBelow: 30, recoverAt: 35 });
    expect(fpsThresholds(30)).toEqual({ warnBelow: 24, recoverAt: 27 });
  });

  it("warns when FPS drops well below a 30 fps cap and recovers at cap", () => {
    const health = new GameHealth();
    const ctx = {
      active: true,
      catchingUp: false,
      paused: false,
      hidden: false,
      networkEnabled: true,
    };
    health.update(0, ctx);

    // 20 fps (50ms interval) is below 24 fps threshold -> warns after 3s.
    let now = 0;
    health.recordFrame(now, 30);
    while (now < 3000) {
      now += 50;
      health.recordFrame(now, 30);
      health.update(now, ctx);
    }
    expect(health.update(now, ctx).performance).toBe(true);

    // Recovering to ~29.4 fps (34ms interval) >= 27 fps recovery clears it.
    const recoverEnd = now + 1100;
    while (now < recoverEnd) {
      now += 34;
      health.recordFrame(now, 30);
      health.update(now, ctx);
    }
    expect(health.update(now, ctx).performance).toBe(false);
  });
});

describe("Idle-pass gate functions", () => {
  describe("TrailPass idle skipping", () => {
    it("skips drawArrays when hasTrails is false, but still flushes texture", () => {
      const pass = Object.create(TrailPass.prototype) as any;
      pass.hasTrails = false;
      pass.trailsDirty = true;
      pass.scatter = { count: 0 };
      pass.flushTexture = vi.fn(() => {
        pass.trailsDirty = false;
      });
      const mockGl = {
        useProgram: vi.fn(),
        drawArrays: vi.fn(),
      };
      pass.gl = mockGl;

      pass.draw(new Float32Array(9));

      expect(pass.flushTexture).toHaveBeenCalledTimes(1);
      expect(mockGl.useProgram).not.toHaveBeenCalled();
      expect(mockGl.drawArrays).not.toHaveBeenCalled();
    });

    it("proceeds to draw when hasTrails is true", () => {
      const pass = Object.create(TrailPass.prototype) as any;
      pass.hasTrails = true;
      pass.trailsDirty = false;
      pass.flushTexture = vi.fn();
      pass.program = {};
      pass.uCamera = {};
      pass.uMapSize = {};
      pass.uTrailAlpha = {};
      pass.uTime = {};
      pass.uAltView = {};
      pass.mapW = 100;
      pass.mapH = 100;
      pass.settings = { mapOverlay: { trailAlpha: 1 } };
      pass.startTime = performance.now();
      pass.altView = false;
      pass.trailTex = {};
      pass.paletteTex = {};
      pass.affiliationTex = null;
      pass.effectTex = {};
      pass.vao = {};

      const mockGl = {
        useProgram: vi.fn(),
        uniformMatrix3fv: vi.fn(),
        uniform2f: vi.fn(),
        uniform1f: vi.fn(),
        uniform1i: vi.fn(),
        activeTexture: vi.fn(),
        bindTexture: vi.fn(),
        bindVertexArray: vi.fn(),
        drawArrays: vi.fn(),
        TRIANGLES: 4,
      };
      pass.gl = mockGl;

      pass.draw(new Float32Array(9));

      expect(pass.flushTexture).toHaveBeenCalledTimes(1);
      expect(mockGl.useProgram).toHaveBeenCalled();
      expect(mockGl.drawArrays).toHaveBeenCalledWith(4, 0, 6);
    });

    it("tracks trail presence in TrailManager", () => {
      const tm = new TrailManager(10, 10);
      expect(tm.hasTrails()).toBe(false);

      const units = new Map();
      units.set(1, {
        unitType: "destroyer",
        ownerID: 2,
        pos: 5,
        lastPos: 5,
      });

      tm.update(units as any, [1]);
      expect(tm.hasTrails()).toBe(true);

      // Dead units clear trails
      tm.update(new Map() as any, []);
      expect(tm.hasTrails()).toBe(false);
    });

    it("treats undefined hasTrails as unknown and still draws", () => {
      const pass = Object.create(TrailPass.prototype) as any;
      pass.hasTrails = false;
      pass.trailsDirty = false;
      pass.dirtyRowMin = Infinity;
      pass.dirtyRowMax = -1;
      pass.scatterRowMin = Infinity;
      pass.scatterRowMax = -1;
      pass.scatter = { count: 0, clear: vi.fn() };
      pass.flushTexture = vi.fn();
      pass.program = {};
      pass.uCamera = {};
      pass.uMapSize = {};
      pass.uTrailAlpha = {};
      pass.uTime = {};
      pass.uAltView = {};
      pass.mapW = 10;
      pass.mapH = 10;
      pass.settings = { mapOverlay: { trailAlpha: 1 } };
      pass.startTime = performance.now();
      pass.altView = false;
      pass.trailTex = {};
      pass.paletteTex = {};
      pass.affiliationTex = null;
      pass.effectTex = {};
      pass.vao = {};
      pass.gl = {
        useProgram: vi.fn(),
        uniformMatrix3fv: vi.fn(),
        uniform2f: vi.fn(),
        uniform1f: vi.fn(),
        uniform1i: vi.fn(),
        activeTexture: vi.fn(),
        bindTexture: vi.fn(),
        bindVertexArray: vi.fn(),
        drawArrays: vi.fn(),
        TRIANGLES: 4,
      };

      // setLiveRef with undefined hasTrails on an all-zero buffer must still draw.
      pass.setLiveRef(new Uint16Array(100), undefined);
      expect(pass.hasActiveTrails).toBe(true);
      pass.draw(new Float32Array(9));
      expect(pass.gl.drawArrays).toHaveBeenCalledTimes(1);

      // Explicitly disable trails, then pass undefined via applyLiveDelta -> draws again.
      pass.setLiveRef(new Uint16Array(100), false);
      expect(pass.hasActiveTrails).toBe(false);
      pass.applyLiveDelta(new Uint16Array(100), 0, 0, [], undefined);
      expect(pass.hasActiveTrails).toBe(true);
      pass.draw(new Float32Array(9));
      expect(pass.gl.drawArrays).toHaveBeenCalledTimes(2);
    });

    it("ReplayFrameBuilder frame through uploadFrameData keeps trails visible and clears on empty seek", () => {
      const header = {
        mapWidth: 10,
        mapHeight: 10,
        players: [],
        railroadEvents: [],
        deadUnitEvents: [],
        motionPlans: [],
        spawnPhaseEnd: { tick: 1, startTick: 1 },
      } as unknown as ReplayHeader;
      const builder = new ReplayFrameBuilder(header, {
        allianceDuration: 100,
        doomsdayClockWarnTicks: 150,
      });

      const ship = {
        id: 1,
        unitType: UnitType.TransportShip,
        ownerID: 2,
        pos: 25,
        lastPos: 24,
        isActive: true,
      } as any;

      const pass = Object.create(TrailPass.prototype) as any;
      pass.hasTrails = false;
      pass.trailsDirty = false;
      pass.dirtyRowMin = Infinity;
      pass.dirtyRowMax = -1;
      pass.scatterRowMin = Infinity;
      pass.scatterRowMax = -1;
      pass.scatter = { count: 0, clear: vi.fn(), push: vi.fn() };

      const target = {
        uploadTileAndTrailState: (
          _tile: Uint16Array,
          trail: Uint16Array,
          hasTrails?: boolean,
        ) => pass.setLiveRef(trail, hasTrails),
        uploadLiveDelta: vi.fn(),
        uploadLiveTrailDelta: (
          trail: Uint16Array,
          minRow: number,
          maxRow: number,
          changed?: readonly number[],
          hasTrails?: boolean,
        ) => pass.applyLiveDelta(trail, minRow, maxRow, changed, hasTrails),
        updateSpiralRibbons: vi.fn(),
        uploadRailroadState: vi.fn(),
        applyRailroadDust: vi.fn(),
        updateUnits: vi.fn(),
        updateStructures: vi.fn(),
        applyDeadUnits: vi.fn(),
        applyConquestEvents: vi.fn(),
        applyBonusEvents: vi.fn(),
        updateAttackRings: vi.fn(),
        updateNukeTelegraphs: vi.fn(),
        updateNames: vi.fn(),
        updateRelations: vi.fn(),
        setSAMAllianceClusters: vi.fn(),
      };

      const seekWithShip = builder.seek({
        frame: 1,
        tick: 1,
        tileState: new Uint16Array(100),
        changedTiles: [],
        falloutTiles: 0,
        players: new Map(),
        units: new Map([[1, ship]]),
        names: new Map(),
        terrain: new Map(),
        changedTerrain: null,
        miscUpdates: null,
      });
      expect(seekWithShip.hasTrails).toBe(true);
      uploadFrameData(target, seekWithShip);
      expect(pass.hasActiveTrails).toBe(true);

      // Next frame advances the ship: changedTrailTiles & hasTrails stay populated.
      const advanceWithShip = builder.advance({
        frame: 2,
        tick: 2,
        tileState: new Uint16Array(100),
        changedTiles: [],
        falloutTiles: 0,
        players: new Map(),
        units: new Map([[1, { ...ship, pos: 26, lastPos: 25 }]]),
        names: new Map(),
        terrain: new Map(),
        changedTerrain: null,
        miscUpdates: null,
      });
      expect(advanceWithShip.hasTrails).toBe(true);
      expect(advanceWithShip.changedTrailTiles).toEqual([26]);
      uploadFrameData(target, advanceWithShip);
      expect(pass.hasActiveTrails).toBe(true);

      // Seek to an empty frame clears hasTrails instead of leaving it stuck true.
      const seekEmpty = builder.seek({
        frame: 0,
        tick: 0,
        tileState: new Uint16Array(100),
        changedTiles: [],
        falloutTiles: 0,
        players: new Map(),
        units: new Map(),
        names: new Map(),
        terrain: new Map(),
        changedTerrain: null,
        miscUpdates: null,
      });
      expect(seekEmpty.hasTrails).toBe(false);
      uploadFrameData(target, seekEmpty);
      expect(pass.hasActiveTrails).toBe(false);
    });
  });

  describe("FalloutBloomPass idle skipping", () => {
    it("skips draw when heat is inactive and draws when heat is active", () => {
      const pass = Object.create(FalloutBloomPass.prototype) as any;
      pass.heatManager = { isHeatActive: false };

      const mockGl = {
        bindFramebuffer: vi.fn(),
        useProgram: vi.fn(),
        drawArrays: vi.fn(),
      };
      pass.gl = mockGl;

      pass.draw(new Float32Array(9), 1);

      expect(mockGl.bindFramebuffer).not.toHaveBeenCalled();
      expect(mockGl.useProgram).not.toHaveBeenCalled();
      expect(mockGl.drawArrays).not.toHaveBeenCalled();

      // When heat is active, bloom runs even with minimal setup.
      pass.heatManager = {
        isHeatActive: true,
        getHeatTex: () => ({}),
      };
      pass.gl = {
        ...mockGl,
        canvas: { width: 100, height: 100 },
        viewport: vi.fn(),
        clearColor: vi.fn(),
        clear: vi.fn(),
        disable: vi.fn(),
        enable: vi.fn(),
        blendFunc: vi.fn(),
        uniform2f: vi.fn(),
        uniform1f: vi.fn(),
        uniform3f: vi.fn(),
        uniformMatrix3fv: vi.fn(),
        activeTexture: vi.fn(),
        bindTexture: vi.fn(),
        bindVertexArray: vi.fn(),
      };
      pass.settings = {
        falloutBloom: {
          broilSpeedCold: 1,
          broilSpeedHot: 1,
          noiseFreq1: 1,
          noiseFreq2: 1,
          contrastLoCold: 0,
          contrastLoHot: 0,
          contrastHiCold: 1,
          contrastHiHot: 1,
          metaFreq: 1,
          intensityCold: 1,
          intensityHot: 1,
          metaInfluenceCold: 1,
          metaInfluenceHot: 1,
          opacityFadeEnd: 1,
          bloomR: 0,
          bloomG: 1,
          bloomB: 0,
          particleColorDarkR: 0,
          particleColorDarkG: 0,
          particleColorDarkB: 0,
          particleColorBrightR: 1,
          particleColorBrightG: 1,
          particleColorBrightB: 1,
          particleThresholdUnowned: 0.5,
          particleThresholdOwned: 0.5,
          particleFlickerSpeed: 1,
          particleStrength: 1,
          particleFreshScale: 1,
          bloomCoverage: 1,
        },
      };
      pass.draw(new Float32Array(9), 1);
      expect(mockGl.drawArrays).toHaveBeenCalledTimes(4);
    });

    it("always marks falloutTouched on TerritoryPass.setLiveRef so backward seeks clear stale fallout heat", () => {
      const pass = Object.create(TerritoryPass.prototype) as any;
      pass.cpuTileState = new Uint16Array(10);
      pass.clearDripBuckets = vi.fn();
      pass.scatter = { clear: vi.fn() };
      pass.dripBuckets = [];
      pass.falloutTouched = false;

      const cleanState = new Uint16Array(10);
      pass.setLiveRef(cleanState);
      expect(pass.consumeFalloutTouched()).toBe(true);
    });
  });

  describe("RailroadPass idle skipping", () => {
    it("skips draw when hasRailroads is false and ghost tiles are empty", () => {
      const pass = Object.create(RailroadPass.prototype) as any;
      pass.hasRailroads = false;
      pass.ghostTiles = new Map();
      pass.flushGhostOps = vi.fn();
      pass.settings = {
        railroad: {
          railMinZoom: 3,
          railFadeRange: 2,
        },
      };
      pass.railroadDirty = false;
      pass.liveRailroadRef = null;

      const mockGl = {
        useProgram: vi.fn(),
        drawArrays: vi.fn(),
      };
      pass.gl = mockGl;

      pass.draw(new Float32Array(9), 4.0);

      expect(pass.flushGhostOps).toHaveBeenCalledTimes(1);
      expect(mockGl.useProgram).not.toHaveBeenCalled();
      expect(mockGl.drawArrays).not.toHaveBeenCalled();
    });

    it("detects railroads from state buffer", () => {
      const pass = Object.create(RailroadPass.prototype) as any;
      pass.uploadRailroadState = RailroadPass.prototype.uploadRailroadState;

      const empty = new Uint8Array(100);
      pass.uploadRailroadState(empty);
      expect(pass.hasActiveRailroads).toBe(false);

      const withRails = new Uint8Array(100);
      withRails[15] = 2; // Horizontal
      pass.uploadRailroadState(withRails);
      expect(pass.hasActiveRailroads).toBe(true);
    });
  });
});

describe("Camera picking and coordinates at various DPRs", () => {
  it("converts screen to world consistently at DPR 1 and 1.5", () => {
    const originalDpr = window.devicePixelRatio;
    try {
      // Test at DPR 1.0
      Object.defineProperty(window, "devicePixelRatio", {
        value: 1,
        configurable: true,
      });
      setDprCap(1);
      const cam1 = new Camera(1000, 1000);
      cam1.resize(1000, 1000);
      cam1.panTo(500, 500);
      cam1.zoomTo(1);

      const world1 = cam1.screenToWorld(500, 500);
      expect(world1.x).toBeCloseTo(500, 2);
      expect(world1.y).toBeCloseTo(500, 2);

      const screen1 = cam1.worldToScreen(500, 500);
      expect(screen1.x).toBeCloseTo(500, 2);
      expect(screen1.y).toBeCloseTo(500, 2);

      // Test at DPR 1.5
      Object.defineProperty(window, "devicePixelRatio", {
        value: 2,
        configurable: true,
      });
      setDprCap(1.5);
      const cam15 = new Camera(1000, 1000);
      cam15.resize(1000, 1000);
      cam15.panTo(500, 500);
      cam15.zoomTo(1.5); // zoom = scale * dpr = 1 * 1.5

      const world15 = cam15.screenToWorld(500, 500);
      expect(world15.x).toBeCloseTo(500, 2);
      expect(world15.y).toBeCloseTo(500, 2);

      const screen15 = cam15.worldToScreen(500, 500);
      expect(screen15.x).toBeCloseTo(500, 2);
      expect(screen15.y).toBeCloseTo(500, 2);
    } finally {
      Object.defineProperty(window, "devicePixelRatio", {
        value: originalDpr,
        configurable: true,
      });
      setDprCap("auto");
    }
  });
});

describe("HUD Blur toggle helper", () => {
  it("toggles no-hud-blur class on documentElement and body", () => {
    updateHudBlur(true);
    expect(document.documentElement.classList.contains("no-hud-blur")).toBe(
      true,
    );
    expect(document.body.classList.contains("no-hud-blur")).toBe(true);

    updateHudBlur(false);
    expect(document.documentElement.classList.contains("no-hud-blur")).toBe(
      false,
    );
    expect(document.body.classList.contains("no-hud-blur")).toBe(false);
  });
});
