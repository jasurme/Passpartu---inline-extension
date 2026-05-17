import { describe, it, expect } from "vitest";
import { detectPlatform, platformInfo, inlineReplaceMode, PLATFORMS } from "../../src/platforms.js";

describe("platforms registry", () => {
  it("every platform has id, displayName, match, rootSelector, and styleHint", () => {
    for (const p of PLATFORMS) {
      expect(typeof p.id).toBe("string");
      expect(p.id.length).toBeGreaterThan(0);
      expect(typeof p.displayName).toBe("string");
      expect(p.displayName.length).toBeGreaterThan(0);
      expect(p.match).toBeInstanceOf(RegExp);
      expect(typeof p.rootSelector).toBe("string");
      expect(typeof p.styleHint).toBe("string");
      expect(p.styleHint.length).toBeGreaterThan(20);
    }
  });
});

describe("detectPlatform", () => {
  const cases = [
    ["x.com", "x-twitter"],
    ["www.x.com", "x-twitter"],
    ["twitter.com", "x-twitter"],
    ["mobile.twitter.com", "x-twitter"],
    ["mail.google.com", "gmail"],
    ["app.slack.com", "slack"],
    ["discord.com", "discord"],
    ["www.linkedin.com", "linkedin"],
    ["github.com", "github"],
    ["www.reddit.com", "reddit"],
    ["medium.com", "medium"],
    ["sub.medium.com", "medium"],
  ];
  for (const [host, id] of cases) {
    it(`maps ${host} → ${id}`, () => {
      expect(detectPlatform(host)?.id).toBe(id);
    });
  }
  it("returns null for unrecognized hosts", () => {
    expect(detectPlatform("example.com")).toBeNull();
  });
});

describe("inlineReplaceMode", () => {
  it("defaults to 'direct' for platforms that don't set the flag", () => {
    expect(inlineReplaceMode(detectPlatform("x.com"))).toBe("direct");
    expect(inlineReplaceMode(detectPlatform("mail.google.com"))).toBe("direct");
    expect(inlineReplaceMode(detectPlatform("github.com"))).toBe("direct");
  });
  it("returns 'popup' for Medium — empirically, even execCommand still trips Medium's reconciliation and breaks save", () => {
    // We tried trusted-only (execCommand-only) on Medium 2026-05. The text was
    // inserted visually but Medium's auto-save still fired the "extension
    // interfering" error. Medium's diff goes deeper than just "is the input
    // event trusted?" — it compares the resulting DOM to its model's expected
    // output. Conclusion: for Medium we must NEVER touch the DOM. We use
    // popup mode and auto-copy the answer to the clipboard so the user only
    // has to paste — which is a user gesture Medium's editor handles natively
    // through its own paste pipeline.
    expect(inlineReplaceMode(detectPlatform("medium.com"))).toBe("popup");
    expect(inlineReplaceMode(detectPlatform("sub.medium.com"))).toBe("popup");
  });
  it("rejects unknown modes and falls back to 'direct'", () => {
    expect(inlineReplaceMode({ inlineReplaceMode: "made-up" })).toBe("direct");
  });
  it("returns 'direct' for null platform", () => {
    expect(inlineReplaceMode(null)).toBe("direct");
  });
});

describe("platformInfo", () => {
  it("serializes a platform to a plain object with id, displayName, styleHint", () => {
    const p = detectPlatform("linkedin.com");
    const info = platformInfo(p);
    expect(info.id).toBe("linkedin");
    expect(info.displayName).toBe("LinkedIn");
    expect(typeof info.styleHint).toBe("string");
    // Should NOT include the regex or rootSelector (not safe for messages).
    expect("match" in info).toBe(false);
    expect("rootSelector" in info).toBe(false);
  });
  it("returns null for null input", () => {
    expect(platformInfo(null)).toBeNull();
  });
});
