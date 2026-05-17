import { describe, it, expect, beforeEach } from "vitest";
import { getActiveEditor } from "../../src/editor.js";
import { findClosedQuery } from "../../src/parser.js";
import { runReplacement } from "../../src/replacer.js";
import { detectPlatform } from "../../src/platforms.js";
import { buildSlackFixture, placeCursorAtPlainOffset } from "./_helpers.js";

beforeEach(() => { document.body.innerHTML = ""; });

describe("eval: Slack message input", () => {
  it("detects slack.com", () => {
    expect(detectPlatform("app.slack.com")?.id).toBe("slack");
    expect(detectPlatform("foo.slack.com")?.id).toBe("slack");
  });

  it("auto-fires on closing % in a one-line message", async () => {
    const root = buildSlackFixture("hey, %what's the agenda for standup%");
    const ed = getActiveEditor(root);
    const text = ed.getText();
    placeCursorAtPlainOffset(root, text.length);
    const match = findClosedQuery(text, ed.getCursor());
    expect(match.query).toBe("what's the agenda for standup");
    await runReplacement(root, match, Promise.resolve("metrics review + Q3 roadmap"));
    expect(ed.getText()).toBe("hey, metrics review + Q3 roadmap");
  });

  it("does not change Slack's enclosing markup beyond the text node", async () => {
    const root = buildSlackFixture("ping @channel about %the demo time%");
    const ed = getActiveEditor(root);
    const text = ed.getText();
    placeCursorAtPlainOffset(root, text.length);
    const match = findClosedQuery(text, ed.getCursor());
    await runReplacement(root, match, Promise.resolve("3pm PT"));
    // Slack's <p> wrapper should still exist.
    expect(root.querySelector("p")).not.toBeNull();
    expect(ed.getText()).toBe("ping @channel about 3pm PT");
  });
});
