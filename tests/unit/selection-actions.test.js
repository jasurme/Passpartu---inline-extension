import { describe, it, expect } from "vitest";
import { SELECTION_ACTIONS, findAction } from "../../src/selection-actions.js";

describe("selection-actions registry", () => {
  it("every action has id, label, and resultMode", () => {
    for (const a of SELECTION_ACTIONS) {
      expect(typeof a.id).toBe("string");
      expect(a.id.length).toBeGreaterThan(0);
      expect(typeof a.label).toBe("string");
      expect(a.label.length).toBeGreaterThan(0);
      expect(["popup", "chat"]).toContain(a.resultMode);
    }
  });

  it("toolbar is just [Explain, Ask…] — same on editable and read-only selections", () => {
    const ids = SELECTION_ACTIONS.map((a) => a.id);
    expect(ids).toEqual(["explain", "ask"]);
  });

  it("'ask' action is in chat mode (multi-turn, mini chat popup)", () => {
    const ask = findAction("ask");
    expect(ask).not.toBeNull();
    expect(ask.chatMode).toBe(true);
    expect(ask.resultMode).toBe("chat");
    expect(ask.prompt).toBeNull();
  });
});

describe("findAction", () => {
  it("returns the action by id", () => {
    expect(findAction("explain")?.id).toBe("explain");
    expect(findAction("ask")?.id).toBe("ask");
  });
  it("returns null for retired ids (rewrite/shorten/expand/fix-grammar/summarize)", () => {
    expect(findAction("rewrite")).toBeNull();
    expect(findAction("shorten")).toBeNull();
    expect(findAction("expand")).toBeNull();
    expect(findAction("fix-grammar")).toBeNull();
    expect(findAction("summarize")).toBeNull();
  });
  it("returns null for unknown ids", () => {
    expect(findAction("nope")).toBeNull();
  });
});
