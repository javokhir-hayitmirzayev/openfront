import type { GraphicsOverrides } from "./render/gl/GraphicsOverrides";

/**
 * Device-pixel-ratio cap used by the WebGL renderer for its backing store and
 * all screen↔world math, plus the in-game HUD blur toggle. Held in a small
 * standalone module so Main.ts can apply display prefs at boot and on live
 * settings changes without statically importing the WebGL renderer chunk.
 */
let currentDprCap: number | "auto" = "auto";

/**
 * Configure the current DPR cap ("auto", or a number like 1, 1.5, 2).
 * Undefined resets to "auto".
 */
export function setDprCap(cap: number | "auto" | undefined): void {
  currentDprCap = cap ?? "auto";
}

/**
 * Read the current DPR cap.
 */
export function getDprCap(): number | "auto" {
  return currentDprCap;
}

/**
 * Calculate the effective render DPR given a device pixel ratio and an optional cap.
 * Defaults to today's min(devicePixelRatio, 2) when cap is "auto" or unset.
 */
export function calculateRenderDpr(
  devicePixelRatio?: number,
  cap?: number | "auto",
): number {
  const dpr =
    devicePixelRatio !== undefined
      ? devicePixelRatio || 2
      : typeof window !== "undefined"
        ? window.devicePixelRatio || 2
        : 2;
  const baseDpr = Math.min(dpr, 2);
  const effectiveCap = arguments.length >= 2 ? cap : currentDprCap;
  if (
    effectiveCap === "auto" ||
    effectiveCap === undefined ||
    typeof effectiveCap !== "number" ||
    effectiveCap <= 0
  ) {
    return baseDpr;
  }
  return Math.min(baseDpr, effectiveCap);
}

/**
 * Device-pixel-ratio used by the WebGL renderer for its backing store and all
 * screen↔world math. Capped at 2 (or the user-configured DPR cap) to avoid
 * high fragment costs on Retina/high-DPI displays.
 *
 * Every renderer call site that previously read `window.devicePixelRatio`
 * must go through this so the canvas size, camera math, and text scaling stay
 * on the same coordinate system.
 */
export function renderDpr(): number {
  return calculateRenderDpr();
}

/**
 * Toggle the no-hud-blur class on the root element based on the reduce HUD blur setting.
 */
export function updateHudBlur(reduceHudBlur?: boolean): void {
  if (typeof document !== "undefined") {
    const enabled = Boolean(reduceHudBlur);
    document.documentElement?.classList.toggle("no-hud-blur", enabled);
    document.body?.classList.toggle("no-hud-blur", enabled);
  }
}

/**
 * Apply global display preferences (DPR cap and HUD blur class) from the user's
 * graphics overrides. Kept separate from applyGraphicsOverrides so isolated
 * preview renderers cannot clobber global display state.
 */
export function applyDisplayPrefs(overrides: GraphicsOverrides): void {
  setDprCap(overrides.renderScale ?? DEFAULT_RENDER_SCALE);
  updateHudBlur(overrides.reduceHudBlur ?? DEFAULT_REDUCE_HUD_BLUR);
}

/**
 * What a player with no saved graphics settings gets. The light look is the
 * default so low-end laptops don't lag; the "High quality" preset restores
 * "auto" / "unlimited" / blur.
 */
export const DEFAULT_RENDER_SCALE = 1;
export const DEFAULT_TARGET_FPS = 30;
export const DEFAULT_REDUCE_HUD_BLUR = true;
