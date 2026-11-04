import { PlayerBuildableUnitType } from "@openfront/engine-api/game/GameTypes";

export interface UIState {
  preventStacking?: boolean;
  attackRatio: number;
  ghostStructure: PlayerBuildableUnitType | null;
  rocketDirectionUp: boolean;
  upgradeMultiplier: number;
  // Largest bulk amount the player can pay for on the structure under the
  // ghost (gold, and loaded silos for nukes). Set by BuildPreviewController;
  // undefined when no bulk buy applies there. Caps the hold-to-raise ramp.
  maxAffordableMultiplier?: number;
}
