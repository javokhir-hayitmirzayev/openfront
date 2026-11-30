// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { BUILTIN_PRESETS } from "../../../../src/client/GraphicsPresets";
import { uploadFrameData } from "../../../../src/client/render/frame/Upload";
import { applyGraphicsOverrides } from "../../../../src/client/render/gl/RenderOverrides";
import { createRenderSettings } from "../../../../src/client/render/gl/RenderSettings";
import { FxPass } from "../../../../src/client/render/gl/passes/fx-pass";
import { PointLightPass } from "../../../../src/client/render/gl/passes/PointLightPass";
import { RailroadPass } from "../../../../src/client/render/gl/passes/RailroadPass";
import { UnitPass } from "../../../../src/client/render/gl/passes/UnitPass";
import {
  TrainType,
  UT_ATOM_BOMB,
  UT_HYDROGEN_BOMB,
  UT_TRAIN,
  UT_WARSHIP,
  type DeadUnitFx,
  type FrameData,
  type GhostPreviewData,
  type UnitState,
} from "../../../../src/client/render/types";

describe("Graphics Switches: Show trains, Show railroads, Bomb effects", () => {
  describe("Presets: Performance vs Default", () => {
    it("Performance preset contains the three keys set false; Default preset has none of them", () => {
      const perf = BUILTIN_PRESETS.find(
        (p) => p.nameKey === "graphics_setting.preset_performance",
      );
      expect(perf).toBeDefined();
      expect(perf!.overrides.passEnabled?.trains).toBe(false);
      expect(perf!.overrides.passEnabled?.railroads).toBe(false);
      expect(perf!.overrides.passEnabled?.bombEffects).toBe(false);

      const def = BUILTIN_PRESETS.find(
        (p) => p.nameKey === "graphics_setting.preset_default",
      );
      expect(def).toBeDefined();
      expect(def!.overrides.passEnabled?.trains).toBeUndefined();
      expect(def!.overrides.passEnabled?.railroads).toBeUndefined();
      expect(def!.overrides.passEnabled?.bombEffects).toBeUndefined();
    });
  });

  describe("Show trains switch", () => {
    function makeUnitPass(trainsEnabled: boolean) {
      const settings = createRenderSettings();
      settings.passEnabled.trains = trainsEnabled;

      const gl = {
        ARRAY_BUFFER: 0x8892,
        bindBuffer: vi.fn(),
        bufferSubData: vi.fn(),
      };

      const groundBuf = {
        buffer: {},
        float32: new Float32Array(100),
        uint8: new Uint8Array(400),
        ensureCapacity: vi.fn(),
      };
      const missileBuf = {
        buffer: {},
        float32: new Float32Array(100),
        uint8: new Uint8Array(400),
        ensureCapacity: vi.fn(),
      };

      const pass = Object.create(UnitPass.prototype) as UnitPass;
      Object.assign(pass, {
        gl,
        settings,
        mapW: 100,
        typeToAtlasCol: new Map<string, number>([[UT_WARSHIP, 2]]),
        friendlyOwners: new Set<number>(),
        structures: new Map(),
        localPlayerID: 1,
        groundBuf,
        missileBuf,
        groundCount: 0,
        missileCount: 0,
        smoothSegs: [],
        lastGameTick: -1,
        lastUnitsUpdateMs: 0,
        emitGround(x: number, y: number, ownerID: number, atlasIdx: number, flags: number) {
          this.groundCount++;
        },
        emitMissile(x: number, y: number, ownerID: number, atlasIdx: number, flags: number) {
          this.missileCount++;
        },
      });

      return pass;
    }

    it("when trains switch is OFF -> train units are skipped from render work and not emitted", () => {
      const pass = makeUnitPass(false);

      const units = new Map<number, UnitState>([
        [
          1,
          {
            id: 1,
            unitType: UT_TRAIN,
            trainType: TrainType.Engine,
            loaded: false,
            pos: 150,
            lastPos: 149,
            ownerID: 1,
            isActive: true,
            waitTicks: 0,
          } as UnitState,
        ],
        [
          2,
          {
            id: 2,
            unitType: UT_TRAIN,
            trainType: TrainType.Carriage,
            loaded: true,
            pos: 148,
            lastPos: 147,
            ownerID: 1,
            isActive: true,
            waitTicks: 0,
          } as UnitState,
        ],
        [
          3,
          {
            id: 3,
            unitType: UT_WARSHIP,
            pos: 200,
            lastPos: 200,
            ownerID: 1,
            isActive: true,
            waitTicks: 0,
          } as UnitState,
        ],
      ]);

      pass.updateUnits(units, 1);

      // Only the warship should be emitted into groundBuf; train engine and carriage are skipped
      expect(pass["groundCount"]).toBe(1);
    });

    it("when trains switch is ON -> train units are emitted normally", () => {
      const pass = makeUnitPass(true);

      const units = new Map<number, UnitState>([
        [
          1,
          {
            id: 1,
            unitType: UT_TRAIN,
            trainType: TrainType.Engine,
            loaded: false,
            pos: 150,
            lastPos: 149,
            ownerID: 1,
            isActive: true,
            waitTicks: 0,
          } as UnitState,
        ],
        [
          2,
          {
            id: 2,
            unitType: UT_TRAIN,
            trainType: TrainType.Carriage,
            loaded: true,
            pos: 148,
            lastPos: 147,
            ownerID: 1,
            isActive: true,
            waitTicks: 0,
          } as UnitState,
        ],
        [
          3,
          {
            id: 3,
            unitType: UT_WARSHIP,
            pos: 200,
            lastPos: 200,
            ownerID: 1,
            isActive: true,
            waitTicks: 0,
          } as UnitState,
        ],
      ]);

      pass.updateUnits(units, 1);

      // Warship + 2 train units = 3 emitted
      expect(pass["groundCount"]).toBe(3);
    });

    it("when trains switch is OFF -> PointLightPass skips train units", () => {
      const settings = createRenderSettings();
      settings.passEnabled.trains = false;

      const pass = Object.create(PointLightPass.prototype) as PointLightPass;
      const typeToIdx = new Map<string, number>([
        [UT_TRAIN, 0],
        [UT_WARSHIP, 1],
      ]);
      const typeConfigs = [
        { r: 1, g: 0.85, b: 0.5, radius: 6, intensity: 0.5 },
        { r: 0.9, g: 0.85, b: 0.7, radius: 10, intensity: 2.8 },
      ];
      const lightData = new Float32Array(64);
      const paletteData = new Float32Array([1, 1, 1, 1, 0.5, 0.5, 0.5, 1]);

      Object.assign(pass, {
        settings,
        mapW: 100,
        typeToIdx,
        typeConfigs,
        lightData,
        paletteData,
        smoothSegs: [],
        gl: {
          ARRAY_BUFFER: 0x8892,
          bindBuffer: vi.fn(),
          bufferSubData: vi.fn(),
        },
        lightBuf: {},
      });

      const units = new Map<number, UnitState>([
        [
          1,
          {
            id: 1,
            unitType: UT_TRAIN,
            pos: 100,
            lastPos: 100,
            ownerID: 1,
            isActive: true,
            waitTicks: 0,
          } as UnitState,
        ],
      ]);

      pass.updateLights(units);
      expect(pass["lightCount"]).toBe(0);

      // Turn on
      settings.passEnabled.trains = true;
      pass.updateLights(units);
      expect(pass["lightCount"]).toBe(1);
    });
  });

  describe("Show railroads switch", () => {
    function makeRailroadPass(railroadsEnabled: boolean) {
      const settings = createRenderSettings();
      settings.passEnabled.railroad = railroadsEnabled;
      settings.passEnabled.railroads = railroadsEnabled;

      const gl = {
        activeTexture: vi.fn(),
        bindTexture: vi.fn(),
        texSubImage2D: vi.fn(),
        useProgram: vi.fn(),
        uniformMatrix3fv: vi.fn(),
        uniform2f: vi.fn(),
        uniform1f: vi.fn(),
        uniform1i: vi.fn(),
        uniform3f: vi.fn(),
        bindVertexArray: vi.fn(),
        drawArrays: vi.fn(),
      };

      const pass = Object.create(RailroadPass.prototype) as RailroadPass;
      Object.assign(pass, {
        gl,
        settings,
        mapW: 100,
        mapH: 100,
        railroadDirty: false,
        liveRailroadRef: null,
        ghostTiles: new Map<number, number>(),
        ghostRailData: new Uint8Array(100 * 100),
        lastGhostRailPaths: null,
        lastOverlappingRailroads: null,
        dirtyMinX: Infinity,
        dirtyMinY: Infinity,
        dirtyMaxX: -Infinity,
        dirtyMaxY: -Infinity,
        ghostOwnerID: 0,
        hasRailroads: false,
        startTime: 0,
        localRailColor: [0.85, 0.85, 0.85],
        flushGhostOps: vi.fn(),
        computePathOrientations: vi.fn((path: number[]) =>
          path.map((ref) => ({ ref, type: 0 })),
        ),
      });

      return { pass, gl, settings };
    }

    it("when railroads switch is OFF -> draw does nothing at all", () => {
      const { pass, gl } = makeRailroadPass(false);
      pass.draw(new Float32Array(9), 10);
      expect(gl.useProgram).not.toHaveBeenCalled();
      expect(gl.drawArrays).not.toHaveBeenCalled();
    });

    it("when railroads switch is OFF -> ghost rails are suppressed", () => {
      const { pass } = makeRailroadPass(false);
      const ghostData: GhostPreviewData = {
        ghostType: "Factory",
        tileX: 10,
        tileY: 10,
        radiusTileX: 10,
        radiusTileY: 10,
        canBuild: true,
        canUpgrade: false,
        cost: 0,
        showCost: false,
        canAfford: true,
        ghostRailPaths: [[1, 2, 3]],
        overlappingRailroads: [],
        ownerID: 1,
        upgradeTargetTile: null,
        rangeRadius: 0,
        rangeWarning: "none",
      };

      pass.updateGhostPreview(ghostData);
      expect(pass["ghostTiles"].size).toBe(0);
      expect(pass["ghostOwnerID"]).toBe(0);
    });

    it("when railroads switch is OFF -> uploadFrameData skips railroad upload", () => {
      const uploadRailroadState = vi.fn();
      const applyRailroadDust = vi.fn();
      const mockView = {
        railroadsEnabled: false,
        uploadRailroadState,
        applyRailroadDust,
        uploadTileAndTrailState: vi.fn(),
        uploadLiveDelta: vi.fn(),
        uploadLiveTrailDelta: vi.fn(),
        updateSpiralRibbons: vi.fn(),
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

      const frame: Partial<FrameData> = {
        railroadDirty: true,
        railroadState: new Uint8Array([1, 2, 3]),
        revealedRailTiles: [1, 2],
        units: new Map(),
        events: { deadUnits: [], conquestEvents: [], bonusEvents: [] },
      };

      uploadFrameData(mockView as any, frame as FrameData);
      expect(uploadRailroadState).not.toHaveBeenCalled();
      expect(applyRailroadDust).not.toHaveBeenCalled();
    });

    it("railroads off then on mid-game -> rail texture matches current state upon re-enabling", () => {
      const { pass, gl, settings } = makeRailroadPass(true);

      const stateA = new Uint8Array(100 * 100);
      stateA[10] = 1;
      pass.uploadRailroadState(stateA);
      expect(pass["liveRailroadRef"]).toBe(stateA);
      expect(pass["railroadDirty"]).toBe(true);

      // Draw flushes state A
      pass.draw(new Float32Array(9), 10);
      expect(gl.texSubImage2D).toHaveBeenCalled();
      expect(pass["railroadDirty"]).toBe(false);

      // Now turn railroads OFF
      settings.passEnabled.railroad = false;
      settings.passEnabled.railroads = false;

      // While off, simulation mutates rails to state B
      const stateB = new Uint8Array(100 * 100);
      stateB[10] = 1;
      stateB[20] = 2;
      pass.uploadRailroadState(stateB);
      // Upload is skipped while off: dirty flag is NOT set
      expect(pass["railroadDirty"]).toBe(false);

      gl.texSubImage2D.mockClear();
      pass.draw(new Float32Array(9), 10);
      // Draw is completely skipped
      expect(gl.texSubImage2D).not.toHaveBeenCalled();

      // Now turn railroads back ON mid-game
      settings.passEnabled.railroad = true;
      settings.passEnabled.railroads = true;

      // Full re-upload from current state
      pass.uploadRailroadState(stateB);
      expect(pass["railroadDirty"]).toBe(true);
      expect(pass["liveRailroadRef"]).toBe(stateB);

      pass.draw(new Float32Array(9), 10);
      expect(gl.texSubImage2D).toHaveBeenCalledWith(
        undefined,
        0,
        0,
        0,
        100,
        100,
        undefined,
        undefined,
        stateB,
      );
    });
  });

  describe("Bomb effects switch", () => {
    function makeFxPass(bombEffectsEnabled: boolean) {
      const settings = createRenderSettings();
      settings.passEnabled.bombEffects = bombEffectsEnabled;

      const spawnedSprites: any[] = [];
      const shockwaves: any[] = [];

      const spritePass = {
        spawnFxForUnit: vi.fn((unit: DeadUnitFx, now: number) => {
          spawnedSprites.push(unit);
        }),
        applyRailroadDust: vi.fn(),
        applyConquestEvents: vi.fn(),
        tick: vi.fn(),
        draw: vi.fn(),
        setTimeFn: vi.fn(),
        clear: vi.fn(),
        dispose: vi.fn(),
      };

      const shockwavePass = {
        pushNukeShockwave: vi.fn((x, y, radius, explosion) => {
          shockwaves.push({ x, y, radius, explosion });
        }),
        pushSAMShockwave: vi.fn((x, y) => {
          shockwaves.push({ x, y, sam: true });
        }),
        tick: vi.fn(),
        draw: vi.fn(),
        setTimeFn: vi.fn(),
        clear: vi.fn(),
        dispose: vi.fn(),
      };

      const attackRingPass = {
        update: vi.fn(),
        tick: vi.fn(),
        draw: vi.fn(),
        clear: vi.fn(),
        dispose: vi.fn(),
      };

      const pass = Object.create(FxPass.prototype) as FxPass;
      Object.assign(pass, {
        settings,
        mapW: 100,
        spritePass,
        shockwavePass,
        attackRingPass,
        config: { msPerTick: () => 100 },
        timeFn: () => 1000,
      });

      return { pass, spawnedSprites, shockwaves, spritePass, shockwavePass };
    }

    it("when bomb effects switch is OFF -> nuke explosion visuals (sprites + shockwaves) are skipped", () => {
      const { pass, spawnedSprites, shockwaves } = makeFxPass(false);

      const deadNuke: DeadUnitFx = {
        unitType: UT_ATOM_BOMB,
        pos: 250,
        reachedTarget: true,
      } as DeadUnitFx;

      pass.applyDeadUnits([deadNuke]);

      expect(spawnedSprites.length).toBe(0);
      expect(shockwaves.length).toBe(0);
    });

    it("when bomb effects switch is ON -> nuke explosion visuals (sprites + shockwaves) are spawned", () => {
      const { pass, spawnedSprites, shockwaves } = makeFxPass(true);

      const deadNuke: DeadUnitFx = {
        unitType: UT_ATOM_BOMB,
        pos: 250,
        reachedTarget: true,
      } as DeadUnitFx;

      pass.applyDeadUnits([deadNuke]);

      expect(spawnedSprites.length).toBe(1);
      expect(shockwaves.length).toBe(1);
    });

    it("when bomb effects switch is OFF -> non-bomb unit fx (warship death) is STILL drawn", () => {
      const { pass, spawnedSprites } = makeFxPass(false);

      const deadShip: DeadUnitFx = {
        unitType: UT_WARSHIP,
        pos: 300,
        reachedTarget: false,
      } as DeadUnitFx;

      pass.applyDeadUnits([deadShip]);

      expect(spawnedSprites.length).toBe(1);
      expect(spawnedSprites[0].unitType).toBe(UT_WARSHIP);
    });

    it("when bomb effects switch is OFF -> incoming bomb in flight is STILL drawn by UnitPass", () => {
      const settings = createRenderSettings();
      settings.passEnabled.bombEffects = false;

      const emittedMissiles: any[] = [];
      const pass = Object.create(UnitPass.prototype) as UnitPass;
      Object.assign(pass, {
        settings,
        mapW: 100,
        typeToAtlasCol: new Map<string, number>([
          [UT_ATOM_BOMB, 5],
          [UT_HYDROGEN_BOMB, 6],
        ]),
        friendlyOwners: new Set<number>(),
        structures: new Map(),
        localPlayerID: 1,
        smoothSegs: [],
        lastGameTick: -1,
        lastUnitsUpdateMs: 0,
        emitMissile(x: number, y: number, ownerID: number, atlasIdx: number, flags: number) {
          emittedMissiles.push({ x, y, ownerID, atlasIdx });
        },
        emitGround: vi.fn(),
        gl: {
          ARRAY_BUFFER: 0x8892,
          bindBuffer: vi.fn(),
          bufferSubData: vi.fn(),
        },
        groundBuf: { buffer: {}, float32: new Float32Array(10) },
        missileBuf: { buffer: {}, float32: new Float32Array(10) },
        groundCount: 0,
        missileCount: 0,
      });

      const units = new Map<number, UnitState>([
        [
          1,
          {
            id: 1,
            unitType: UT_ATOM_BOMB,
            pos: 505,
            lastPos: 504,
            ownerID: 2,
            isActive: true,
            waitTicks: 0,
            targetable: true,
          } as UnitState,
        ],
      ]);

      pass.updateUnits(units, 1);

      // Bomb missile in flight is KEPT and DRAWN
      expect(emittedMissiles.length).toBe(1);
      expect(emittedMissiles[0].x).toBe(5);
      expect(emittedMissiles[0].y).toBe(5);
    });

    it("when bomb effects switch is OFF -> falloutBloom and falloutLight are disabled in RenderOverrides", () => {
      // Fallout is off by default now, so start from fallout on.
      const settings = createRenderSettings();
      applyGraphicsOverrides(settings, { passEnabled: { fallout: true } });
      expect(settings.passEnabled.falloutBloom).toBe(true);
      expect(settings.passEnabled.falloutLight).toBe(true);

      applyGraphicsOverrides(settings, {
        passEnabled: { bombEffects: false },
      });

      expect(settings.passEnabled.bombEffects).toBe(false);
      expect(settings.passEnabled.falloutBloom).toBe(false);
      expect(settings.passEnabled.falloutLight).toBe(false);
    });
  });
});
