// Eval: longer multi-line responses don't break the surrounding text
// structure. The user types `%q%` somewhere in a multi-paragraph document and
// the LLM responds with several lines / paragraphs. After replacement:
//   - lines BEFORE the insertion point are byte-for-byte unchanged
//   - lines AFTER the insertion point are byte-for-byte unchanged
//   - the inserted text appears with line breaks preserved (visible as \n in
//     the editor's plain-text model)
//
// This is the test that catches "answer was on one line" / "newlines collapsed"
// / "second paragraph got eaten" regressions for non-trivial responses.

import { describe, it, expect, beforeEach } from "vitest";
import { getActiveEditor } from "../../src/editor.js";
import { findClosedQuery, findOpenQuery } from "../../src/parser.js";
import { runReplacement } from "../../src/replacer.js";
import { buildTwitterFixture, buildGmailFixture, placeCursorAtPlainOffset } from "./_helpers.js";

beforeEach(() => { document.body.innerHTML = ""; });

describe("eval: multi-line response insertion", () => {
  it("textarea: inserts a 3-paragraph response without disturbing surrounding text", async () => {
    const ta = document.createElement("textarea");
    ta.value = "intro line.\n\n%explain neurons in detail%\n\noutro line.";
    document.body.appendChild(ta);
    ta.focus();
    const cursor = ta.value.indexOf("%\n\noutro") + 1;
    ta.setSelectionRange(cursor, cursor);
    const editor = getActiveEditor(ta);
    const match = findClosedQuery(editor.getText(), editor.getCursor());
    expect(match).not.toBeNull();

    const longAnswer = [
      "A neuron fires when its membrane potential crosses a threshold.",
      "",
      "An action potential then propagates down the axon to the terminals.",
      "",
      "At the synapse, neurotransmitters are released to signal the next cell.",
    ].join("\n");
    await runReplacement(ta, match, Promise.resolve(longAnswer));

    // The intro and outro must remain exactly where they were.
    expect(ta.value.startsWith("intro line.\n\n")).toBe(true);
    expect(ta.value.endsWith("\n\noutro line.")).toBe(true);
    // The full answer is present, with internal newlines preserved.
    expect(ta.value).toContain(longAnswer);
  });

  it("contenteditable (X-shaped): multi-line response creates SIBLING BLOCKS of the same tag, not <br>s in one block", async () => {
    // Placement rule: each "\n" in the response = the user pressing Enter at
    // that spot. On X each line is its own <div data-block>, so a 3-line
    // response should expand the original <div> into 3 sibling <div>s with
    // the same data-block attribute, NOT a single <div> with <br>s.
    const root = buildTwitterFixture(["before line", "%continue%", "after line"]);
    const ed = getActiveEditor(root);
    const text = ed.getText();
    expect(text).toBe("before line\n%continue%\nafter line");

    const closeIdx = text.indexOf("%continue%") + "%continue%".length;
    placeCursorAtPlainOffset(root, closeIdx);
    const match = findClosedQuery(text, ed.getCursor());
    expect(match).not.toBeNull();

    const multilineAnswer = "first part of answer\nsecond part of answer\nthird part";
    await runReplacement(root, match, Promise.resolve(multilineAnswer));

    // Plain-text model: same as before — three lines of answer between the
    // before/after lines.
    const afterText = ed.getText();
    expect(afterText).toBe("before line\nfirst part of answer\nsecond part of answer\nthird part\nafter line");

    // Structural check: top-level [data-block] children should be 5 (before,
    // 3 answer lines, after), each its own <div>. No <br>s inside the answer
    // blocks.
    const blocks = root.querySelectorAll('[data-block="true"]');
    expect(blocks.length).toBe(5);
    expect(blocks[0].textContent).toBe("before line");
    expect(blocks[1].textContent).toBe("first part of answer");
    expect(blocks[2].textContent).toBe("second part of answer");
    expect(blocks[3].textContent).toBe("third part");
    expect(blocks[4].textContent).toBe("after line");
    // None of the answer blocks should have a <br> child.
    for (let i = 1; i <= 3; i++) {
      expect(blocks[i].querySelector("br")).toBeNull();
    }
  });

  it("contenteditable: empty lines in the response become empty blocks (with <br>)", async () => {
    // A response with "para1\n\npara2" should produce 3 sibling blocks: para1,
    // an empty <div><br></div>, and para2 — matching what the user gets if
    // they typed Enter twice between paragraphs.
    const root = buildTwitterFixture(["%q%"]);
    const ed = getActiveEditor(root);
    placeCursorAtPlainOffset(root, ed.getText().length);
    const match = findClosedQuery(ed.getText(), ed.getCursor());
    expect(match).not.toBeNull();
    await runReplacement(root, match, Promise.resolve("para one\n\npara two"));

    const blocks = root.querySelectorAll('[data-block="true"]');
    expect(blocks.length).toBe(3);
    expect(blocks[0].textContent).toBe("para one");
    expect(blocks[1].querySelector("br")).not.toBeNull(); // visually empty line
    expect(blocks[2].textContent).toBe("para two");
  });

  it("contenteditable: surrounding text is byte-identical outside the inserted range", async () => {
    const root = buildGmailFixture([
      "Hi team,",
      "",
      "Quick update on the project: %draft a 2-paragraph status%",
      "",
      "Thanks,",
      "Patrick",
    ]);
    const ed = getActiveEditor(root);
    const before = ed.getText();
    const start = before.indexOf("%draft");
    const end = before.indexOf("status%") + "status%".length;
    placeCursorAtPlainOffset(root, end);
    const match = findClosedQuery(before, ed.getCursor());
    expect(match).not.toBeNull();

    const answer = "Para one: we shipped the v0.1.\n\nPara two: next week we focus on QA.";
    await runReplacement(root, match, Promise.resolve(answer));
    const after = ed.getText();

    // Everything before `start` (relative to the OLD text) should match.
    expect(after.slice(0, start)).toBe(before.slice(0, start));
    // Everything after the inserted text should match the old tail.
    const tail = before.slice(end);
    expect(after.endsWith(tail)).toBe(true);
    // The answer is wedged in the middle.
    expect(after.slice(start, after.length - tail.length)).toBe(answer);
  });
});

describe("eval: context-aware request shape", () => {
  it("editor.getContext returns text immediately around the matched range", () => {
    const root = buildGmailFixture([
      "Earlier paragraph that's the lead-in to our question.",
      "",
      "Now the actual sentence with %q% in it.",
      "",
      "And a closing paragraph that follows.",
    ]);
    const ed = getActiveEditor(root);
    const text = ed.getText();
    const start = text.indexOf("%q%");
    const end = start + 3;
    const ctx = ed.getContext(start, end, 1000, 1000);
    expect(ctx.before).toContain("Now the actual sentence with ");
    expect(ctx.after).toContain(" in it.");
  });

  it("hotkey path captures context so the LLM can complete a sentence", async () => {
    // The exact LinkedIn-style scenario from the user's screenshot.
    const root = buildGmailFixture([
      "A neuron fires when it receives enough excitatory signals to reach a threshold,",
      "leading to an action potential that propagates along its axon.",
      "%what happens after it",
    ]);
    const ed = getActiveEditor(root);
    const text = ed.getText();
    placeCursorAtPlainOffset(root, text.length);
    const match = findOpenQuery(text, ed.getCursor());
    expect(match.query).toBe("what happens after it");

    const ctx = ed.getContext(match.start, match.end);
    expect(ctx.before).toContain("propagates along its axon.");
    // The query is on the last block; AFTER-context is empty, which is fine.
    expect(ctx.after).toBe("");
  });
});
