// Eval: X/Twitter-shaped tweet composer.
//
// X uses a Lexical-derived editor: each line is a <div>, text wrapped in
// <span data-text="true">, empty lines are <div><br></div>.
//
// We can't drive the real Lexical engine in jsdom, so the eval verifies:
//   - Plain-text reading matches the user-visible text.
//   - Cursor offset round-trips through `getCursor` after we place a selection.
//   - `replaceRange` correctly swaps the matched range.
//   - The DOM still resembles the structure X expects (no nested editable roots,
//     text node still under a <span data-text>).

import { describe, it, expect, beforeEach } from "vitest";
import { getActiveEditor } from "../../src/editor.js";
import { findClosedQuery, findOpenQuery } from "../../src/parser.js";
import { runReplacement } from "../../src/replacer.js";
import { detectPlatform, resolveEditorRoot } from "../../src/platforms.js";
import { buildTwitterFixture, placeCursorAtPlainOffset } from "./_helpers.js";

beforeEach(() => { document.body.innerHTML = ""; });

describe("eval: X/Twitter tweet composer", () => {
  it("detects platform from x.com", () => {
    const p = detectPlatform("x.com");
    expect(p?.id).toBe("x-twitter");
  });
  it("detects platform from www.x.com", () => {
    expect(detectPlatform("www.x.com")?.id).toBe("x-twitter");
  });
  it("detects platform from twitter.com", () => {
    expect(detectPlatform("twitter.com")?.id).toBe("x-twitter");
  });

  it("resolves the editor root from a deep span", () => {
    const root = buildTwitterFixture(["hello %world%"]);
    const span = root.querySelector("span[data-text]");
    const climbed = resolveEditorRoot(span, detectPlatform("x.com"));
    expect(climbed).toBe(root);
  });

  it("reads plain text from the multi-div tweet structure with block newlines", () => {
    const root = buildTwitterFixture(["first line", "second %query%"]);
    const ed = getActiveEditor(root);
    // Each <div> line becomes a "\n" boundary in the plain-text model so the
    // parser and replacement work line-by-line.
    expect(ed.getText()).toBe("first line\nsecond %query%");
  });

  it("auto-fires on closing % within a single line", async () => {
    const root = buildTwitterFixture(["thinking about %elon worth%"]);
    const ed = getActiveEditor(root);
    const text = ed.getText();
    placeCursorAtPlainOffset(root, text.length); // cursor right after closing %
    const cursor = ed.getCursor();
    const match = findClosedQuery(text, cursor);
    expect(match).not.toBeNull();
    expect(match.query).toBe("elon worth");
    await runReplacement(root, match, Promise.resolve("$210B"));
    expect(ed.getText()).toBe("thinking about $210B");
  });

  it("hotkey path on a query that ends mid-line", async () => {
    const root = buildTwitterFixture(["draft: %who is dril and why now"]);
    const ed = getActiveEditor(root);
    placeCursorAtPlainOffset(root, ed.getText().length);
    const match = findOpenQuery(ed.getText(), ed.getCursor());
    expect(match.query).toBe("who is dril and why now");
    await runReplacement(root, match, Promise.resolve("a poster"));
    expect(ed.getText()).toBe("draft: a poster");
  });

  it("does not corrupt surrounding text on the same line", async () => {
    const root = buildTwitterFixture(["A B C %q% D E F"]);
    const ed = getActiveEditor(root);
    const text = ed.getText();
    const end = text.indexOf("%q%") + 3;
    placeCursorAtPlainOffset(root, end);
    const match = findClosedQuery(ed.getText(), ed.getCursor());
    await runReplacement(root, match, Promise.resolve("ANS"));
    expect(ed.getText()).toBe("A B C ANS D E F");
  });

  it("preserves earlier lines AND the line break when replacing on a later line", async () => {
    // Regression: previously, replacing on a later <div> would collapse the
    // block-boundary newline because the offset model didn't include it. Now
    // it does, so the second line's <div> is edited in place and the first
    // line stays exactly where it was.
    const root = buildTwitterFixture([
      "line 1: untouched",
      "line 2: %what's new%",
    ]);
    const ed = getActiveEditor(root);
    const text = ed.getText();
    expect(text).toBe("line 1: untouched\nline 2: %what's new%");
    placeCursorAtPlainOffset(root, text.length);
    const match = findClosedQuery(text, ed.getCursor());
    expect(match).not.toBeNull();
    expect(match.query).toBe("what's new");
    await runReplacement(root, match, Promise.resolve("not much"));
    expect(ed.getText()).toBe("line 1: untouched\nline 2: not much");
  });

  it("regression: hotkey on second line preserves first line AND the newline", async () => {
    // This is the exact shape of the bug a user hit: typed "i am student",
    // pressed Enter, typed "%who is elon musk", pressed the hotkey. Result was
    // "i am studentElon Musk is..." — the line break got eaten because the
    // offset model didn't include block-boundary newlines.
    const root = buildTwitterFixture(["i am student", "%who is elon musk"]);
    const ed = getActiveEditor(root);
    const text = ed.getText();
    expect(text).toBe("i am student\n%who is elon musk");
    placeCursorAtPlainOffset(root, text.length);
    const match = findOpenQuery(text, ed.getCursor());
    expect(match).not.toBeNull();
    expect(match.query).toBe("who is elon musk");
    await runReplacement(root, match, Promise.resolve("Elon Musk is a billionaire entrepreneur."));
    expect(ed.getText()).toBe("i am student\nElon Musk is a billionaire entrepreneur.");
    // The two top-level <div> lines must still exist as separate blocks.
    const lines = root.querySelectorAll('[data-block="true"]');
    expect(lines.length).toBe(2);
    expect(lines[0].textContent).toBe("i am student");
    expect(lines[1].textContent).toBe("Elon Musk is a billionaire entrepreneur.");
  });

  it("dispatches an input event for the framework to pick up", async () => {
    const root = buildTwitterFixture(["%hi%"]);
    const ed = getActiveEditor(root);
    let inputs = 0;
    root.addEventListener("input", () => { inputs++; });
    placeCursorAtPlainOffset(root, ed.getText().length);
    const match = findClosedQuery(ed.getText(), ed.getCursor());
    await runReplacement(root, match, Promise.resolve("hello"));
    expect(inputs).toBeGreaterThan(0);
  });
});
