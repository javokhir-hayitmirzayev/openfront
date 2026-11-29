import { GameMap, TileRef } from "@openfront/engine-api/game/GameMap";
import { within } from "@openfront/engine-lib/Util";
import { DistanceBasedBezierCurve } from "../utilities/Line";
import { PathResult, PathStatus, SteppingPathFinder } from "./types";

export interface ParabolaOptions {
  increment?: number;
  distanceBasedHeight?: boolean;
  directionUp?: boolean;
  ignoreMapBounds?: boolean;
  laneOffset?: number;
}

const PARABOLA_MIN_HEIGHT = 50;

export function getParabolaControlPoints(
  gameMap: GameMap,
  from: TileRef,
  to: TileRef,
  options?: ParabolaOptions,
): [
  { x: number; y: number },
  { x: number; y: number },
  { x: number; y: number },
  { x: number; y: number },
] {
  const distanceBasedHeight = options?.distanceBasedHeight ?? true;
  const directionUp = options?.directionUp ?? true;
  const ignoreMapBounds = options?.ignoreMapBounds ?? false;
  const laneOffset = options?.laneOffset ?? 0;

  const p0 = { x: gameMap.x(from), y: gameMap.y(from) };
  const p3 = { x: gameMap.x(to), y: gameMap.y(to) };
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const distance = Math.sqrt(dx * dx + dy * dy);
  const maxHeight = distanceBasedHeight
    ? Math.max(distance / 3, PARABOLA_MIN_HEIGHT)
    : 0;
  const heightMult = directionUp ? -1 : 1;
  const mapWidth = gameMap.width();
  const mapHeight = gameMap.height();

  let nx = 0;
  let ny = 0;
  if (distance > 0 && laneOffset !== 0) {
    nx = (-dy / distance) * laneOffset;
    ny = (dx / distance) * laneOffset;
  }

  const p1x = p0.x + dx / 4 + nx;
  const p1y = p0.y + dy / 4 + heightMult * maxHeight + ny;
  const p2x = p0.x + (dx * 3) / 4 + nx;
  const p2y = p0.y + (dy * 3) / 4 + heightMult * maxHeight + ny;

  const p1 = {
    x: ignoreMapBounds ? p1x : within(p1x, 0, mapWidth - 1),
    y: ignoreMapBounds ? p1y : within(p1y, 0, mapHeight - 1),
  };
  const p2 = {
    x: ignoreMapBounds ? p2x : within(p2x, 0, mapWidth - 1),
    y: ignoreMapBounds ? p2y : within(p2y, 0, mapHeight - 1),
  };

  return [p0, p1, p2, p3];
}

/**
 * Perpendicular offset for a salvo lane, spread evenly around the centre lane.
 * Spacing scales with distance and is compressed when many bombs would exceed
 * the maximum lateral spread.
 */
export function calculateSalvoLaneOffset(
  laneIndex: number,
  laneCount: number,
  distance: number,
): number {
  if (laneCount <= 1) return 0;
  const spreadIndex = laneIndex - (laneCount - 1) / 2;
  const baseSpacing = Math.min(Math.max(distance * 0.04, 3), 8);
  const maxSpread = Math.max(12, Math.min(distance * 0.6, 120));
  const spacing =
    (laneCount - 1) * baseSpacing <= maxSpread
      ? baseSpacing
      : maxSpread / (laneCount - 1);
  return spreadIndex * spacing;
}

/**
 * Numerically adjust lane speed so the lane curve contains the exact same
 * number of sampled points as the centre curve, ensuring identical arrival tick.
 */
export function matchParabolaSpeed(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  p3: { x: number; y: number },
  baseSpeed: number,
  targetPointCount: number,
  initialSpeed: number,
): number {
  let laneSpeed = initialSpeed;
  let curve = new DistanceBasedBezierCurve(p0, p1, p2, p3, laneSpeed);
  if (curve.getAllPoints().length === targetPointCount) {
    return laneSpeed;
  }
  let lo = laneSpeed * 0.7;
  let hi = laneSpeed * 1.3;
  for (let i = 0; i < 12; i++) {
    const pts = curve.getAllPoints().length;
    if (pts === targetPointCount) {
      return laneSpeed;
    }
    if (pts > targetPointCount) {
      lo = laneSpeed;
      laneSpeed = (laneSpeed + hi) / 2;
    } else {
      hi = laneSpeed;
      laneSpeed = (laneSpeed + lo) / 2;
    }
    curve = new DistanceBasedBezierCurve(p0, p1, p2, p3, laneSpeed);
  }
  return laneSpeed;
}

export class ParabolaUniversalPathFinder implements SteppingPathFinder<TileRef> {
  private curve: DistanceBasedBezierCurve | null = null;
  private lastTo: TileRef | null = null;

  constructor(
    private gameMap: GameMap,
    private options?: ParabolaOptions,
  ) {}

  private createCurve(from: TileRef, to: TileRef): DistanceBasedBezierCurve {
    const increment = this.options?.increment ?? 3;
    const [p0, p1, p2, p3] = getParabolaControlPoints(
      this.gameMap,
      from,
      to,
      this.options,
    );
    return new DistanceBasedBezierCurve(p0, p1, p2, p3, increment);
  }

  findPath(from: TileRef | TileRef[], to: TileRef): TileRef[] | null {
    if (Array.isArray(from)) {
      throw new Error(
        "ParabolaUniversalPathFinder does not support multiple start points",
      );
    }
    const curve = this.createCurve(from, to);
    return curve
      .getAllPoints()
      .map((p) => this.gameMap.ref(Math.floor(p.x), Math.floor(p.y)));
  }

  next(from: TileRef, to: TileRef, speed?: number): PathResult<TileRef> {
    if (this.lastTo !== to) {
      this.curve = this.createCurve(from, to);
      this.lastTo = to;
    }

    const nextPoint = this.curve!.increment(speed ?? 1);
    if (!nextPoint) {
      return { status: PathStatus.COMPLETE, node: to };
    }
    const tile = this.gameMap.ref(
      Math.floor(nextPoint.x),
      Math.floor(nextPoint.y),
    );
    return { status: PathStatus.NEXT, node: tile };
  }

  invalidate(): void {
    this.curve = null;
    this.lastTo = null;
  }

  currentIndex(): number {
    return this.curve?.getCurrentIndex() ?? 0;
  }

  /** Flight progress, for game snapshots (see PathfinderSnapshots). */
  getState(): {
    options: ParabolaOptions | null;
    lastTo: TileRef | null;
    curve: ReturnType<DistanceBasedBezierCurve["getState"]> | null;
  } {
    return {
      options: this.options ? { ...this.options } : null,
      lastTo: this.lastTo,
      curve: this.curve?.getState() ?? null,
    };
  }

  setState(s: ReturnType<ParabolaUniversalPathFinder["getState"]>): void {
    this.options = s.options ?? undefined;
    this.lastTo = s.lastTo;
    this.curve = null;
    if (s.curve !== null) {
      const [p0, p1, p2, p3] = s.curve.points;
      this.curve = new DistanceBasedBezierCurve(
        p0,
        p1,
        p2,
        p3,
        this.options?.increment ?? 3,
      );
      this.curve.setProgress(
        s.curve.currentIndex,
        s.curve.accumulatedDistanceScaled,
      );
    }
  }
}
