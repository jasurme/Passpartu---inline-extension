// Eval: plain <textarea> on any site. Most basic case.
import { describe, it, expect, beforeEach } from "vitest";
import { getActiveEditor } from "../../src/editor.js";
import { findClosedQuery, findOpenQuery } from "../../src/parser.js";
import { runReplacement } from "../../src/replacer.js";

beforeEach(() => { document.body.innerHTML = ""; });

describe("eval: plain <textarea>", () => {
  it("auto-fires on closing % and replaces in place", async () => {
    const ta = document.createElement("textarea");
    ta.value = "before %who is dril% after";
    document.body.appendChild(ta);
    ta.focus();
    ta.setSelectionRange(20, 20); // after the closing %

    const editor = getActiveEditor(ta);
    const match = findClosedQuery(editor.getText(), editor.getCursor());
    expect(match).not.toBeNull();
    expect(match.query).toBe("who is dril");

    await runReplacement(ta, match, Promise.resolve("Patrick H. Willems"));
    expect(ta.value).toBe("before Patrick H. Willems after");
  });

  it("hotkey path on open query", async () => {
    const ta = document.createElement("textarea");
    ta.value = "tweet draft: %elon's net worth in 2026";
    document.body.appendChild(ta);
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    const editor = getActiveEditor(ta);
    const match = findOpenQuery(editor.getText(), editor.getCursor());
    expect(match.query).toBe("elon's net worth in 2026");
    await runReplacement(ta, match, Promise.resolve("about $230B"));
    expect(ta.value).toBe("tweet draft: about $230B");
  });

  it("does not corrupt surrounding text", async () => {
    const ta = document.createElement("textarea");
    ta.value = "Aaaaaa %x% Bbbbbb %y% Cccccc";
    document.body.appendChild(ta);
    ta.focus();
    // Replace just the second one.
    const start = ta.value.indexOf("%y%");
    const end = start + 3;
    ta.setSelectionRange(end, end);
    const editor = getActiveEditor(ta);
    const match = findClosedQuery(editor.getText(), editor.getCursor());
    expect(match.start).toBe(start);
    expect(match.end).toBe(end);
    await runReplacement(ta, match, Promise.resolve("Y!"));
    expect(ta.value).toBe("Aaaaaa %x% Bbbbbb Y! Cccccc");
  });

  it("preserves multi-line content around the query", async () => {
    const ta = document.createElement("textarea");
    ta.value = "line one\nline two %what is X% line three\nline four";
    document.body.appendChild(ta);
    ta.focus();
    const end = ta.value.indexOf(" line three");
    ta.setSelectionRange(end, end);
    const editor = getActiveEditor(ta);
    const match = findClosedQuery(editor.getText(), editor.getCursor());
    await runReplacement(ta, match, Promise.resolve("xerography"));
    expect(ta.value).toBe("line one\nline two xerography line three\nline four");
  });
});
