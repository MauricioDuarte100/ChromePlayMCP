import type { ProviderName } from "./config.js";

export type OrchestrationIntent =
  | "reach_state"
  | "inspect_runtime"
  | "validate_external"
  | "confirm_impact";

export interface PolicyContext {
  intent: OrchestrationIntent;
  authenticated: boolean;
  requiresVisualEvidence?: boolean;
  requiresIndependentReplay?: boolean;
}

export interface PolicyDecision {
  primary: ProviderName;
  supporting: ProviderName[];
  reason: string;
  returnToBrowser: boolean;
}
