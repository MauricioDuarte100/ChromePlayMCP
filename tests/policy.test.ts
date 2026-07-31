import { describe, expect, it } from "vitest";
import { PolicyEngine } from "../src/policies/policy-engine.js";

describe("PolicyEngine", () => {
  const engine = new PolicyEngine();

  it("routes deterministic state changes to Playwright", () => {
    expect(
      engine.decide({ intent: "reach_state", authenticated: false })
        .primary,
    ).toBe("playwright");
  });

  it("routes runtime inspection to DevTools", () => {
    expect(
      engine.decide({ intent: "inspect_runtime", authenticated: true })
        .primary,
    ).toBe("devtools");
  });

  it("requires a return to browser after external validation", () => {
    const decision = engine.decide({
      intent: "validate_external",
      authenticated: true,
    });
    expect(decision.primary).toBe("external");
    expect(decision.returnToBrowser).toBe(true);
  });
});
