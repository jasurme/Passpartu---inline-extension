import { describe, it, expect } from "vitest";
import { _internals as editorInternals } from "../../src/editor.js";
const { extractContext } = editorInternals;

describe("extractContext", () => {
  it("returns empty strings for empty input", () => {
    expect(extractContext("", 0, 0, 100, 100)).toEqual({ before: "", after: "" });
  });

  it("returns text immediately before and after the range", () => {
    const text = "hello %who is X% world";
    const start = text.indexOf("%who");
    const end = text.indexOf("X%") + 2;
    const ctx = extractContext(text, start, end, 100, 100);
    expect(ctx.before).toBe("hello ");
    expect(ctx.after).toBe(" world");
  });

  it("respects the maxBefore / maxAfter budget", () => {
    const text = "a".repeat(1000) + " %q% " + "b".repeat(1000);
    const start = text.indexOf("%q%");
    const end = start + 3;
    const ctx = extractContext(text, start, end, 50, 50);
    expect(ctx.before.length).toBeLessThanOrEqual(50);
    expect(ctx.after.length).toBeLessThanOrEqual(50);
  });

  it("snaps the BEFORE-edge to a word boundary so we don't feed half a word", () => {
    const text = "supercalifragilisticexpialidocious is a long word %q%";
    const start = text.indexOf("%q%");
    const end = start + 3;
    const ctx = extractContext(text, start, end, 25, 0);
    // Should NOT cut "supercalifragilisticexpialidocious" mid-word — should
    // start at a whitespace boundary, even if that means a shorter slice.
    expect(ctx.before).not.toMatch(/^icexpia/);
    expect(ctx.before.length).toBeLessThanOrEqual(25);
  });

  it("snaps the BEFORE-edge to a paragraph boundary if one exists in window", () => {
    const text = "first paragraph done.\n\nsecond paragraph: %q%";
    const start = text.indexOf("%q%");
    const end = start + 3;
    const ctx = extractContext(text, start, end, 1000, 0);
    // Paragraph break should be the cut: only the second paragraph is "before".
    expect(ctx.before).toBe("second paragraph: ");
  });

  it("snaps the AFTER-edge to the next paragraph boundary", () => {
    const text = "%q% finishing this paragraph here.\n\nthen a new paragraph nobody wants in context.";
    const start = 0;
    const end = 3;
    const ctx = extractContext(text, start, end, 0, 1000);
    expect(ctx.after).toBe(" finishing this paragraph here.");
  });

  it("clamps out-of-range start/end safely", () => {
    const text = "short";
    const ctx = extractContext(text, -5, 999, 100, 100);
    expect(ctx.before.length).toBeLessThanOrEqual(text.length);
    expect(ctx.after).toBe("");
  });

  it("handles cursor at start of document", () => {
    const text = "%q% rest of document";
    const ctx = extractContext(text, 0, 3, 100, 100);
    expect(ctx.before).toBe("");
    expect(ctx.after).toBe(" rest of document");
  });

  it("handles cursor at end of document", () => {
    const text = "rest of document %q%";
    const start = text.length - 3;
    const ctx = extractContext(text, start, text.length, 100, 100);
    expect(ctx.before).toBe("rest of document ");
    expect(ctx.after).toBe("");
  });
});
