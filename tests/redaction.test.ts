import { describe, expect, it } from "vitest";
import { Redactor } from "../src/utils/redaction.js";

const redactor = new Redactor({
  headerNames: ["authorization", "cookie", "set-cookie"],
  keyPatterns: ["token", "password", "session"],
  queryParameters: ["token", "code"],
});

describe("Redactor", () => {
  it("removes bearer values, cookies, JWTs and sensitive query values", () => {
    const jwt =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIiwiZXhwIjoyMDAwMDAwMDAwfQ.signature1234";
    const output = redactor.redactText(
      `Authorization: Bearer super-secret-value\nCookie: sid=abc\nhttps://app.example.test/cb?code=raw&token=${jwt}`,
    );
    expect(output).not.toContain("super-secret-value");
    expect(output).not.toContain("sid=abc");
    expect(output).not.toContain(jwt);
    expect(output).not.toContain("code=raw");
  });

  it("returns only fingerprints and structural JWT metadata", () => {
    const jwt =
      "eyJhbGciOiJIUzI1NiIsImtpZCI6ImtleS0xIn0.eyJzdWIiOiIxIiwiZXhwIjoyMDAwMDAwMDAwfQ.signature1234";
    const artifacts = redactor.extractAuthArtifacts(jwt, "network");
    expect(artifacts[0]?.fingerprint).toHaveLength(16);
    expect(JSON.stringify(artifacts)).not.toContain(jwt);
  });

  it("redacts opaque UUIDs embedded in URLs", () => {
    const output = redactor.redactText(
      "https://telemetry.example.test/v1/bundle/416061bf-0006-4ab0-a07f-ca6a6aaf3b9c",
    );
    expect(output).not.toContain("416061bf-0006-4ab0-a07f-ca6a6aaf3b9c");
    expect(output).toContain("redacted:id");
  });
});
