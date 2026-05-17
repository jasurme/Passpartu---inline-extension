import { describe, it, expect, beforeEach } from "vitest";
import { makeSentinel, isSentinel, insertSentinel, swapSentinel, runReplacement, SENTINEL_VISIBLE } from "../../src/replacer.js";
import { TextInputEditor } from "../../src/editor.js";

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("sentinel", () => {
  it("uses the visible loading text '[...ai writing...]'", () => {
    expect(SENTINEL_VISIBLE).toBe("[...ai writing...]");
    const s = makeSentinel();
    expect(s.startsWith("[...ai writing...]")).toBe(true);
  });

  it("the visible portion stays clean — only zero-width chars after", () => {
    const s = makeSentinel();
    // Strip the visible prefix; the remainder must be only zero-width chars.
    const tail = s.slice(SENTINEL_VISIBLE.length);
    for (const ch of tail) {
      expect(["​", "‌"]).toContain(ch);
    }
  });

  it("creates unique sentinels (zero-width counter keeps them unique)", () => {
    const a = makeSentinel();
    const b = makeSentinel();
    expect(a).not.toBe(b);
    expect(isSentinel(a)).toBe(true);
    expect(isSentinel(b)).toBe(true);
  });

  it("isSentinel rejects non-sentinels", () => {
    expect(isSentinel("hello world")).toBe(false);
    expect(isSentinel("")).toBe(false);
    expect(isSentinel(null)).toBe(false);
  });
});

describe("insertSentinel & swapSentinel", () => {
  it("replaces a range with a sentinel and then swaps it for an answer", () => {
    const ta = document.createElement("textarea");
    ta.value = "tweet about %elon net worth% today";
    document.body.appendChild(ta);
    const editor = new TextInputEditor(ta);
    const sentinel = makeSentinel();

    const start = ta.value.indexOf("%elon");
    const end = ta.value.indexOf("% today") + 1;
    insertSentinel(editor, start, end, sentinel);
    expect(ta.value).toBe(`tweet about ${sentinel} today`);

    swapSentinel(editor, sentinel, "$210B as of mid-2026");
    expect(ta.value).toBe("tweet about $210B as of mid-2026 today");
  });

  it("swap survives the user typing more text while waiting", () => {
    const ta = document.createElement("textarea");
    ta.value = "%who is X%";
    document.body.appendChild(ta);
    const editor = new TextInputEditor(ta);
    const sentinel = makeSentinel();

    insertSentinel(editor, 0, 10, sentinel);
    expect(ta.value).toBe(sentinel);

    // user types more text after the sentinel while the LLM thinks
    ta.value = sentinel + " — quick edit";

    swapSentinel(editor, sentinel, "Xavier Niel");
    expect(ta.value).toBe("Xavier Niel — quick edit");
  });

  it("swapSentinel returns false if the sentinel is gone", () => {
    const ta = document.createElement("textarea");
    ta.value = "no sentinel here";
    document.body.appendChild(ta);
    const editor = new TextInputEditor(ta);
    const ok = swapSentinel(editor, makeSentinel(), "answer");
    expect(ok).toBe(false);
  });
});

describe("runReplacement", () => {
  it("orchestrates the full insert→swap dance", async () => {
    const ta = document.createElement("textarea");
    ta.value = "% who is dril %";
    document.body.appendChild(ta);
    const match = { start: 0, end: 15, query: "who is dril" };
    const promise = Promise.resolve("a posting legend");
    const result = await runReplacement(ta, match, promise);
    expect(result).toEqual({ ok: true });
    expect(ta.value).toBe("a posting legend");
  });

  it("falls back to error formatter on rejection", async () => {
    const ta = document.createElement("textarea");
    ta.value = "%why%";
    document.body.appendChild(ta);
    const match = { start: 0, end: 5, query: "why" };
    const promise = Promise.reject(new Error("network down"));
    await runReplacement(ta, match, promise);
    expect(ta.value).toContain("network down");
  });

  it("returns ok=false when no editor is found", async () => {
    const div = document.createElement("div");
    document.body.appendChild(div);
    const match = { start: 0, end: 0, query: "x" };
    const result = await runReplacement(div, match, Promise.resolve("y"));
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("no-editor");
  });
});
