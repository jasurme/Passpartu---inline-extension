// Tests for the chat path: buildChatMessages prompt shape, full multi-turn
// round-trip via callLLMChat with mocked fetch.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildChatMessages, callLLMChat, _internals } from "../../src/llm.js";

let originalFetch;
beforeEach(() => { originalFetch = globalThis.fetch; });
afterEach(() => { globalThis.fetch = originalFetch; });

describe("buildChatMessages", () => {
  it("wraps the FIRST user turn with context preamble (datetime, platform, selected text)", () => {
    const built = buildChatMessages({
      messages: [{ role: "user", content: "what does this mean?" }],
      selectedText: "The nine clusters may look disparate…",
      host: "wired.com",
      platform: { id: "x", displayName: "X" },
      now: new Date("2026-05-09T10:00:00Z"),
    });
    expect(built).toHaveLength(1);
    expect(built[0].role).toBe("user");
    expect(built[0].content).toContain("[CURRENT TIME:");
    expect(built[0].content).toContain("2026-05-09");
    expect(built[0].content).toContain("PLATFORM: X (wired.com)");
    expect(built[0].content).toContain("SELECTED TEXT");
    expect(built[0].content).toContain("The nine clusters may look disparate");
    expect(built[0].content).toContain("USER QUESTION");
    expect(built[0].content).toContain("what does this mean?");
  });

  it("does NOT re-wrap subsequent turns", () => {
    const built = buildChatMessages({
      messages: [
        { role: "user", content: "what does this mean?" },
        { role: "assistant", content: "It refers to clusters of human desires." },
        { role: "user", content: "give me an example" },
      ],
      selectedText: "The nine clusters…",
    });
    expect(built).toHaveLength(3);
    expect(built[0].content).toContain("SELECTED TEXT"); // wrapped
    expect(built[1].content).toBe("It refers to clusters of human desires."); // pass-through
    expect(built[2].content).toBe("give me an example"); // pass-through, no preamble
  });

  it("throws on empty messages", () => {
    expect(() => buildChatMessages({ messages: [], selectedText: "x" })).toThrow();
  });
});

describe("CHAT_SYSTEM_PROMPT", () => {
  it("is concise and forbids preamble", () => {
    const sp = _internals.CHAT_SYSTEM_PROMPT;
    expect(sp).toMatch(/chat mode/i);
    expect(sp.toLowerCase()).toMatch(/no preamble|just the answer/);
  });
  it("includes web_search tool guidance", () => {
    expect(_internals.CHAT_SYSTEM_PROMPT).toMatch(/web_search/);
  });
});

describe("callLLMChat (OpenAI multi-turn round-trip)", () => {
  it("sends history through to OpenAI and returns the assistant reply", async () => {
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ url, body });
      return new Response(JSON.stringify({
        choices: [{ message: { content: "Sure — it means…" } }],
      }), { status: 200 });
    });
    const out = await callLLMChat({
      provider: "openai", apiKey: "sk-x",
      messages: [
        { role: "user", content: "what does cluster 1 cover?" },
        { role: "assistant", content: "It's about making room for life." },
        { role: "user", content: "elaborate" },
      ],
      selectedText: "The nine clusters…",
      host: "wired.com",
    });
    expect(out).toBe("Sure — it means…");
    // System + 3 user/assistant turns sent to OpenAI.
    expect(calls).toHaveLength(1);
    const sent = calls[0].body.messages;
    expect(sent[0].role).toBe("system");
    expect(sent[1].role).toBe("user");
    expect(sent[1].content).toContain("SELECTED TEXT");
    expect(sent[2].role).toBe("assistant");
    expect(sent[3].role).toBe("user");
    expect(sent[3].content).toBe("elaborate");
  });
});

describe("callLLMChat (Anthropic) attaches cache_control on system block", () => {
  it("system is sent as content blocks with cache_control: ephemeral", async () => {
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ url, body });
      return new Response(JSON.stringify({
        content: [{ type: "text", text: "ok" }],
      }), { status: 200 });
    });
    await callLLMChat({
      provider: "anthropic", apiKey: "ant-x",
      messages: [{ role: "user", content: "hi" }],
      selectedText: "x",
    });
    const sys = calls[0].body.system;
    expect(Array.isArray(sys)).toBe(true);
    expect(sys[0].cache_control).toEqual({ type: "ephemeral" });
  });
});
