import { describe, expect, it } from "vitest";
import {
  parsePages,
  parseRuntime,
} from "../src/providers/devtools/devtools-provider.js";

describe("parsePages", () => {
  it("parses the compact page listing returned by DevTools MCP", () => {
    expect(
      parsePages(
        "0: https://app.example.test/login\n1: https://app.example.test/panel [selected]",
      ),
    ).toEqual([
      {
        pageId: 0,
        url: "https://app.example.test/login",
        selected: false,
      },
      {
        pageId: 1,
        url: "https://app.example.test/panel",
        selected: true,
      },
    ]);
  });

  it("parses titled pages from an attached real Chrome session", () => {
    expect(
      parsePages(
        "## Pages\n1: New Tab (chrome://new-tab-page/) [selected]\n2: Panel (https://app.example.test/panel)",
      ),
    ).toEqual([
      {
        pageId: 1,
        url: "chrome://new-tab-page/",
        selected: true,
      },
      {
        pageId: 2,
        url: "https://app.example.test/panel",
        selected: false,
      },
    ]);
  });
});

describe("parseRuntime", () => {
  it("parses the fenced JSON format returned by DevTools MCP", () => {
    const runtime = parseRuntime({
      text: `Script ran on page and returned:
\`\`\`json
{"url":"https://app.example.test/","title":"Panel","scripts":[],"forms":[],"links":[],"inlineEventAttributes":[],"storageKeys":{"local":[],"session":[]},"serviceWorkerControlled":false}
\`\`\``,
      isError: false,
    });
    expect(runtime.url).toBe("https://app.example.test/");
    expect(runtime.storageKeys?.local).toEqual([]);
  });
});
