// Eval: surrounding gaps (blank lines, whitespace patterns) are preserved
// EXACTLY across replacement. The placement rule is "place the answer at the
// matched range, byte-for-byte; don't touch anything outside it" — including
// any empty <div><br></div> blocks the user typed BEFORE or AFTER the marker.
//
// This is the regression suite for: "if there's a 3-blank-line gap before
// %query% and a 1-line gap after, those gaps should still be there afterwards.
// not hardcoded in our code".

import { describe, it, expect, beforeEach } from "vitest";
import { getActiveEditor } from "../../src/editor.js";
import { findClosedQuery, findOpenQuery } from "../../src/parser.js";
import { runReplacement } from "../../src/replacer.js";
import { buildTwitterFixture, buildGmailFixture, placeCursorAtPlainOffset } from "./_helpers.js";

beforeEach(() => { document.body.innerHTML = ""; });

// Helper: prefix / suffix outside the match should be byte-identical.
function assertSurroundingPreserved(beforeText, afterText, matchStart, matchEnd, finalLength) {
  const prefix = beforeText.slice(0, matchStart);
  const suffix = beforeText.slice(matchEnd);
  expect(afterText.slice(0, prefix.length)).toBe(prefix);
  expect(afterText.slice(afterText.length - suffix.length)).toBe(suffix);
  // The wedge in the middle has any length — that's the answer.
  if (typeof finalLength === "number") expect(afterText.length).toBe(finalLength);
}

describe("eval: gap preservation around the marker", () => {
  it("textarea: 3 blank lines BEFORE and 1 blank-line AFTER the marker survive byte-for-byte", async () => {
    const ta = document.createElement("textarea");
    ta.value =
      "It works by stabilizing electrical activity in the brain, helping to prevent seizures from occurring.\n\n\n\n" +
      "%what makes neuron fire%\n" +
      "A neuron is a specialized cell in the nervous system that transmits information through electrical and chemical signals.";
    document.body.appendChild(ta);
    ta.focus();
    const before = ta.value;
    const matchStart = before.indexOf("%what");
    const matchEnd = before.indexOf("fire%") + "fire%".length;
    ta.setSelectionRange(matchEnd, matchEnd);
    const editor = getActiveEditor(ta);
    const match = findClosedQuery(editor.getText(), editor.getCursor());
    expect(match).not.toBeNull();
    expect(match.start).toBe(matchStart);
    expect(match.end).toBe(matchEnd);

    const answer = "Voltage-gated sodium channels open when the membrane crosses threshold.";
    await runReplacement(ta, match, Promise.resolve(answer));

    const after = ta.value;
    // Surrounding text must be byte-identical.
    assertSurroundingPreserved(before, after, matchStart, matchEnd, before.length - (matchEnd - matchStart) + answer.length);
    // The 4 newlines (3 blank lines) immediately before the answer must remain.
    expect(after).toContain("from occurring.\n\n\n\n");
    // The newline immediately after the answer must remain.
    expect(after).toContain(`${answer}\nA neuron`);
  });

  it("textarea: gaps survive a multi-line answer too", async () => {
    const ta = document.createElement("textarea");
    ta.value = "intro line.\n\n\n\n%draft a 2-paragraph status%\n\n\nclosing line.";
    document.body.appendChild(ta);
    const before = ta.value;
    const matchStart = before.indexOf("%draft");
    const matchEnd = before.indexOf("status%") + "status%".length;
    ta.setSelectionRange(matchEnd, matchEnd);
    const editor = getActiveEditor(ta);
    const match = findClosedQuery(editor.getText(), editor.getCursor());

    const answer = "Para 1: shipped v0.1.\n\nPara 2: QA next.";
    await runReplacement(ta, match, Promise.resolve(answer));

    const after = ta.value;
    assertSurroundingPreserved(before, after, matchStart, matchEnd);
    expect(after).toContain("intro line.\n\n\n\n"); // pre-gap intact
    expect(after).toContain("\n\n\nclosing line."); // post-gap intact
    expect(after).toContain(answer); // answer is in the middle, with its own internal \n\n
  });

  it("contenteditable (X-shape): empty <div><br></div> blocks BEFORE and AFTER the marker remain untouched", async () => {
    const root = buildTwitterFixture([
      "It works by stabilizing electrical activity in the brain.",
      "", // empty block
      "", // empty block
      "", // empty block
      "%what makes neuron fire%",
      "A neuron is a specialized cell in the nervous system.",
    ]);
    const ed = getActiveEditor(root);
    const before = ed.getText();
    expect(before).toContain("\n\n\n\n%what makes neuron fire%\nA neuron");

    const matchStart = before.indexOf("%what");
    const matchEnd = before.indexOf("fire%") + "fire%".length;
    placeCursorAtPlainOffset(root, matchEnd);
    const match = findClosedQuery(before, ed.getCursor());
    expect(match).not.toBeNull();

    const answer = "Voltage-gated sodium channels open at threshold.";
    await runReplacement(root, match, Promise.resolve(answer));

    const after = ed.getText();
    assertSurroundingPreserved(before, after, matchStart, matchEnd, before.length - (matchEnd - matchStart) + answer.length);

    // Structural check: the same number of [data-block] children as before
    // (we replaced text in one block, no blocks added/removed for a single-line answer).
    const blocks = root.querySelectorAll('[data-block="true"]');
    expect(blocks.length).toBe(6);
    expect(blocks[0].textContent).toContain("It works");
    // Three empty blocks must still be empty (still have their <br>).
    expect(blocks[1].querySelector("br")).not.toBeNull();
    expect(blocks[2].querySelector("br")).not.toBeNull();
    expect(blocks[3].querySelector("br")).not.toBeNull();
    expect(blocks[1].textContent).toBe("");
    expect(blocks[2].textContent).toBe("");
    expect(blocks[3].textContent).toBe("");
    // The answer landed in the original marker block, replacing only its content.
    expect(blocks[4].textContent).toBe(answer);
    // Post-marker block unchanged.
    expect(blocks[5].textContent).toBe("A neuron is a specialized cell in the nervous system.");
  });

  it("contenteditable (X-shape): multi-line answer expands the marker block but doesn't touch surrounding empty blocks", async () => {
    const root = buildTwitterFixture([
      "previous paragraph.",
      "", "", // 2 blank lines before
      "%continue%",
      "", // 1 blank line after
      "next paragraph.",
    ]);
    const ed = getActiveEditor(root);
    const before = ed.getText();
    const matchStart = before.indexOf("%continue%");
    const matchEnd = matchStart + "%continue%".length;
    placeCursorAtPlainOffset(root, matchEnd);
    const match = findClosedQuery(before, ed.getCursor());
    expect(match).not.toBeNull();

    const answer = "line A\nline B\nline C";
    await runReplacement(root, match, Promise.resolve(answer));

    const after = ed.getText();
    // Surrounding text outside the matched range is byte-identical.
    assertSurroundingPreserved(before, after, matchStart, matchEnd, before.length - (matchEnd - matchStart) + answer.length);

    // Structurally: 2 empty blocks before, 3 answer blocks, 1 empty after, 1 closing — plus the leading paragraph.
    const blocks = root.querySelectorAll('[data-block="true"]');
    expect(blocks.length).toBe(1 + 2 + 3 + 1 + 1); // = 8
    expect(blocks[0].textContent).toBe("previous paragraph.");
    expect(blocks[1].textContent).toBe(""); expect(blocks[1].querySelector("br")).not.toBeNull();
    expect(blocks[2].textContent).toBe(""); expect(blocks[2].querySelector("br")).not.toBeNull();
    expect(blocks[3].textContent).toBe("line A");
    expect(blocks[4].textContent).toBe("line B");
    expect(blocks[5].textContent).toBe("line C");
    expect(blocks[6].textContent).toBe(""); expect(blocks[6].querySelector("br")).not.toBeNull();
    expect(blocks[7].textContent).toBe("next paragraph.");
  });

  it("Gmail-shape: blank lines around marker preserved", async () => {
    const root = buildGmailFixture([
      "Hi team,",
      "",
      "",
      "%draft a status%",
      "",
      "",
      "Thanks,",
      "Patrick",
    ]);
    const ed = getActiveEditor(root);
    const before = ed.getText();
    const matchStart = before.indexOf("%draft");
    const matchEnd = before.indexOf("status%") + "status%".length;
    placeCursorAtPlainOffset(root, matchEnd);
    const match = findClosedQuery(before, ed.getCursor());
    expect(match).not.toBeNull();

    const answer = "Shipped v0.1.";
    await runReplacement(root, match, Promise.resolve(answer));

    const after = ed.getText();
    assertSurroundingPreserved(before, after, matchStart, matchEnd, before.length - (matchEnd - matchStart) + answer.length);
    expect(after).toContain("Hi team,\n\n\n");
    expect(after).toContain("\n\n\nThanks,");
  });

  it("hotkey path: 3 blank lines before %query (no closing %) preserved on hotkey trigger", async () => {
    const ta = document.createElement("textarea");
    ta.value = "Earlier text.\n\n\n\n%what makes a neuron fire";
    document.body.appendChild(ta);
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    const before = ta.value;
    const editor = getActiveEditor(ta);
    const match = findOpenQuery(editor.getText(), editor.getCursor());
    expect(match).not.toBeNull();

    const matchStart = match.start;
    const matchEnd = match.end;
    const answer = "Voltage-gated sodium channels.";
    await runReplacement(ta, match, Promise.resolve(answer));

    const after = ta.value;
    assertSurroundingPreserved(before, after, matchStart, matchEnd, before.length - (matchEnd - matchStart) + answer.length);
    expect(after).toBe("Earlier text.\n\n\n\nVoltage-gated sodium channels.");
  });

  it("trailing spaces on either side of the marker are preserved", async () => {
    const ta = document.createElement("textarea");
    // Note the trailing spaces around the marker on the same line.
    ta.value = "prefix    %q%    suffix";
    document.body.appendChild(ta);
    const before = ta.value;
    const matchStart = before.indexOf("%q%");
    const matchEnd = matchStart + 3;
    ta.setSelectionRange(matchEnd, matchEnd);
    const editor = getActiveEditor(ta);
    const match = findClosedQuery(editor.getText(), editor.getCursor());

    await runReplacement(ta, match, Promise.resolve("ANS"));
    const after = ta.value;
    expect(after).toBe("prefix    ANS    suffix");
  });
});
