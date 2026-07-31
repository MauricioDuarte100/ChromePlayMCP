import type {
  PolicyContext,
  PolicyDecision,
} from "../types/policy.js";

export class PolicyEngine {
  decide(context: PolicyContext): PolicyDecision {
    switch (context.intent) {
      case "reach_state":
        return {
          primary: "playwright",
          supporting: [],
          reason:
            "Playwright owns deterministic navigation, authentication and form interaction.",
          returnToBrowser: false,
        };
      case "inspect_runtime":
        return {
          primary: "devtools",
          supporting: ["playwright"],
          reason:
            "DevTools owns network, console, JavaScript runtime and live frontend introspection.",
          returnToBrowser: false,
        };
      case "validate_external":
        return {
          primary: "external",
          supporting: [],
          reason:
            "Independent HTTP validation is exported as a sanitized handoff instead of being hidden inside browser automation.",
          returnToBrowser: true,
        };
      case "confirm_impact":
        return {
          primary: "playwright",
          supporting: ["devtools"],
          reason:
            "Visible state or permission changes are confirmed in-browser and correlated with runtime evidence.",
          returnToBrowser: true,
        };
    }
  }
}
