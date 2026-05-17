import { describe, it, expect, beforeEach } from "vitest";
import { getActiveEditor } from "../../src/editor.js";
import { findClosedQuery, findOpenQuery } from "../../src/parser.js";
import { runReplacement } from "../../src/replacer.js";
import { detectPlatform } from "../../src/platforms.js";
import { buildGmailFixture, placeCursorAtPlainOffset } from "./_helpers.js";

beforeEach(() => { document.body.innerHTML = ""; });

describe("eval: Gmail compose body", () => {
  it("detects platform from mail.google.com", () => {
    expect(detectPlatform("mail.google.com")?.id).toBe("gmail");
  });

  it("auto-fires on closing % in a one-line draft", async () => {
    const root = buildGmailFixture(["Hi team, %draft a 2-sentence intro for the deck%"]);
    const ed = getActiveEditor(root);
    const text = ed.getText();
    placeCursorAtPlainOffset(root, text.length);
    const match = findClosedQuery(text, ed.getCursor());
    expect(match.query).toBe("draft a 2-sentence intro for the deck");
    await runReplacement(root, match, Promise.resolve("Welcome aboard. We'll cover X and Y."));
    expect(ed.getText()).toBe("Hi team, Welcome aboard. We'll cover X and Y.");
  });

  it("hotkey path on a multi-line draft", async () => {
    const root = buildGmailFixture([
      "Hi Alex,",
      "",
      "Quick question: %is the meeting still at 3pm",
    ]);
    const ed = getActiveEditor(root);
    placeCursorAtPlainOffset(root, ed.getText().length);
    const match = findOpenQuery(ed.getText(), ed.getCursor());
    expect(match.query).toBe("is the meeting still at 3pm");
    await runReplacement(root, match, Promise.resolve("yes still on at 3pm"));
    expect(ed.getText()).toContain("yes still on at 3pm");
    // Earlier lines preserved (textContent — newlines from <br> only).
    expect(ed.getText()).toContain("Hi Alex,");
    expect(ed.getText()).toContain("Quick question: ");
  });

  it("does not corrupt the closing signature lines", async () => {
    const root = buildGmailFixture([
      "Hi,",
      "",
      "Thoughts on %the Q3 plan%? Let me know.",
      "",
      "Thanks,",
      "Patrick",
    ]);
    const ed = getActiveEditor(root);
    const text = ed.getText();
    const end = text.indexOf("%? Let") + 1; // position right after closing %
    placeCursorAtPlainOffset(root, end);
    const match = findClosedQuery(ed.getText(), ed.getCursor());
    expect(match).not.toBeNull();
    await runReplacement(root, match, Promise.resolve("the new draft"));
    expect(ed.getText()).toContain("Thoughts on the new draft? Let me know.");
    expect(ed.getText()).toContain("Patrick");
  });
});
