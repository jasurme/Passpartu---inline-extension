// Generic contenteditable shapes that don't match a specific platform.
import { describe, it, expect, beforeEach } from "vitest";
import { getActiveEditor } from "../../src/editor.js";
import { findClosedQuery, findOpenQuery } from "../../src/parser.js";
import { runReplacement } from "../../src/replacer.js";
import { placeCursorAtPlainOffset } from "./_helpers.js";

beforeEach(() => { document.body.innerHTML = ""; });

function makeContentEditable(html) {
  const div = document.createElement("div");
  div.contentEditable = "true";
  div.innerHTML = html;
  document.body.appendChild(div);
  return div;
}

describe("eval: generic contenteditable", () => {
  it("handles bold/italic/inline markup around the query", async () => {
    const div = makeContentEditable("hello <strong>brave</strong> %who is brave%");
    const ed = getActiveEditor(div);
    placeCursorAtPlainOffset(div, ed.getText().length);
    const match = findClosedQuery(ed.getText(), ed.getCursor());
    expect(match.query).toBe("who is brave");
    await runReplacement(div, match, Promise.resolve("Patrick H. Willems"));
    expect(ed.getText()).toBe("hello brave Patrick H. Willems");
    // Bold tag for unrelated text is preserved.
    expect(div.querySelector("strong")?.textContent).toBe("brave");
  });

  it("handles a query that spans across an inline tag boundary", async () => {
    const div = makeContentEditable("a %hello <em>there</em> friend% b");
    const ed = getActiveEditor(div);
    expect(ed.getText()).toBe("a %hello there friend% b");
    placeCursorAtPlainOffset(div, ed.getText().indexOf("% b") + 1);
    const match = findClosedQuery(ed.getText(), ed.getCursor());
    expect(match).not.toBeNull();
    expect(match.query).toBe("hello there friend");
    await runReplacement(div, match, Promise.resolve("HI"));
    expect(ed.getText()).toBe("a HI b");
  });

  it("hotkey path on a query that ends mid-paragraph", async () => {
    const div = makeContentEditable("the user typed %give me a tagline");
    const ed = getActiveEditor(div);
    placeCursorAtPlainOffset(div, ed.getText().length);
    const match = findOpenQuery(ed.getText(), ed.getCursor());
    await runReplacement(div, match, Promise.resolve("ship it"));
    expect(ed.getText()).toBe("the user typed ship it");
  });
});
