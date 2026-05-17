import { describe, it, expect } from "vitest";
import { buildUserMessage, buildSelectionMessage, _internals } from "../../src/llm.js";
import { findAction } from "../../src/selection-actions.js";

describe("buildUserMessage", () => {
  it("includes BEFORE-CONTEXT, AFTER-CONTEXT, and USER REQUEST sections", () => {
    const msg = buildUserMessage({
      query: "what happens next",
      context: { before: "I am studying neurons. ", after: " That completes the cycle." },
      host: "linkedin.com",
    });
    expect(msg).toContain("BEFORE-CONTEXT");
    expect(msg).toContain("I am studying neurons.");
    expect(msg).toContain("AFTER-CONTEXT");
    expect(msg).toContain("That completes the cycle.");
    expect(msg).toContain("USER REQUEST");
    expect(msg).toContain("what happens next");
    expect(msg).toContain("linkedin.com");
  });

  it("marks empty context as (empty) so the model knows it's empty, not missing", () => {
    const msg = buildUserMessage({ query: "hi", context: { before: "", after: "" } });
    expect(msg).toContain("BEFORE-CONTEXT");
    expect(msg).toContain("(empty)");
  });

  it("works without host", () => {
    const msg = buildUserMessage({ query: "hi", context: { before: "x", after: "y" } });
    expect(msg).toContain("BEFORE-CONTEXT");
    expect(msg).not.toContain("Page:");
    expect(msg).not.toContain("PLATFORM:");
  });

  it("includes a PLATFORM section with displayName + styleHint when platform is given", () => {
    const msg = buildUserMessage({
      query: "draft a tweet",
      context: { before: "", after: "" },
      host: "x.com",
      platform: { id: "x-twitter", displayName: "X (formerly Twitter)", styleHint: "Posts are short and punchy." },
    });
    expect(msg).toContain("PLATFORM: X (formerly Twitter) (x.com)");
    expect(msg).toContain("Platform style hint:");
    expect(msg).toContain("Posts are short and punchy.");
  });

  it("instructs the model that surrounding text overrides the platform hint", () => {
    const msg = buildUserMessage({
      query: "x",
      context: { before: "", after: "" },
      platform: { id: "x-twitter", displayName: "X", styleHint: "short" },
    });
    expect(msg.toLowerCase()).toMatch(/surrounding text.*follow|follow the surrounding text/);
  });

  it("falls back to a Page line when host is given but platform isn't recognized", () => {
    const msg = buildUserMessage({
      query: "x",
      context: { before: "", after: "" },
      host: "example.com",
    });
    expect(msg).toContain("Page: example.com");
    expect(msg).not.toContain("PLATFORM:");
  });
});

describe("buildSelectionMessage", () => {
  it("renders ACTION, INSTRUCTION (from action.prompt), and SELECTED TEXT", () => {
    const action = findAction("explain");
    const msg = buildSelectionMessage({
      action,
      selection: "Becoming a millionaire can seem easy due to several factors…",
      host: "linkedin.com",
      platform: { id: "linkedin", displayName: "LinkedIn", styleHint: "Professional but warm." },
    });
    expect(msg).toContain("ACTION: explain");
    expect(msg).toContain("INSTRUCTION:");
    expect(msg).toContain(action.prompt);
    expect(msg).toContain("SELECTED TEXT");
    expect(msg).toContain("Becoming a millionaire");
    expect(msg).toContain("PLATFORM: LinkedIn (linkedin.com)");
  });

  it("throws on missing action", () => {
    expect(() => buildSelectionMessage({ action: null, selection: "x" })).toThrow();
  });

  it("instructs the model that surrounding context overrides the platform style hint", () => {
    const action = findAction("explain");
    const msg = buildSelectionMessage({
      action,
      selection: "x",
      platform: { id: "x", displayName: "X", styleHint: "short" },
    });
    expect(msg.toLowerCase()).toContain("follow the surrounding text");
  });
});

describe("selection system prompt", () => {
  it("forbids preamble / quotes / markdown", () => {
    const sp = _internals.SELECTION_SYSTEM_PROMPT;
    expect(sp).toMatch(/Output ONLY/);
    expect(sp.toLowerCase()).toContain("no preamble");
  });
  it("allows markdown formatting in the explanation when it aids clarity", () => {
    const sp = _internals.SELECTION_SYSTEM_PROMPT;
    expect(sp.toLowerCase()).toContain("markdown");
  });
});

describe("system prompt", () => {
  it("forbids preamble / quotes / markdown", () => {
    const sp = _internals.SYSTEM_PROMPT;
    expect(sp).toMatch(/Output ONLY/);
    expect(sp.toLowerCase()).toContain("no preamble");
  });

  it("instructs the model to match style + tone of surrounding text", () => {
    const sp = _internals.SYSTEM_PROMPT;
    expect(sp.toLowerCase()).toContain("style");
    expect(sp.toLowerCase()).toMatch(/tone|register/);
  });

  it("allows variable-length responses (no \"concise\" hard cap)", () => {
    const sp = _internals.SYSTEM_PROMPT;
    expect(sp.toLowerCase()).toMatch(/length is adaptive|paragraph|several/);
  });

  it("max_tokens is large enough for multi-paragraph responses", () => {
    expect(_internals.MAX_TOKENS).toBeGreaterThanOrEqual(2000);
  });
});
