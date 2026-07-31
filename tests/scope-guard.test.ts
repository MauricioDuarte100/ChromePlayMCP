import { describe, expect, it } from "vitest";
import { ScopeGuard } from "../src/policies/scope-guard.js";

describe("ScopeGuard", () => {
  const strict = new ScopeGuard([
    {
      id: "app",
      origins: ["https://app.example.test"],
      allowSubdomains: false,
    },
  ]);

  it("accepts exact reviewed origins", () => {
    expect(strict.assertUrl("app", "https://app.example.test/a").pathname).toBe(
      "/a",
    );
  });

  it("rejects sibling and lookalike domains", () => {
    expect(() =>
      strict.assertUrl("app", "https://api.example.test/a"),
    ).toThrow();
    expect(() =>
      strict.assertUrl("app", "https://app.example.test.attacker.invalid/a"),
    ).toThrow();
  });
});
