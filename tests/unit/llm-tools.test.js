// Tests for the tool-calling loop, datetime injection, and Anthropic cache
// markers. Mocks `fetch` so we never hit a real provider.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { callLLM, buildUserMessage, formatNow, _internals } from "../../src/llm.js";

let originalFetch;
beforeEach(() => { originalFetch = globalThis.fetch; });
afterEach(() => { globalThis.fetch = originalFetch; });

// ---- helpers --------------------------------------------------------------

function mockFetchSeq(responses) {
  const calls = [];
  let i = 0;
  globalThis.fetch = vi.fn(async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, init, body });
    const resp = responses[Math.min(i, responses.length - 1)];
    i++;
    return new Response(JSON.stringify(resp), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  return calls;
}

// ---- datetime injection ---------------------------------------------------

describe("datetime injection", () => {
  it("buildUserMessage starts with a [CURRENT TIME: ...] preamble", () => {
    const fixed = new Date("2026-05-09T10:00:00Z");
    const msg = buildUserMessage({
      query: "what's the date",
      context: { before: "", after: "" },
      now: fixed,
    });
    expect(msg.startsWith("[CURRENT TIME:")).toBe(true);
    expect(msg).toContain("2026-05-09");
  });

  it("the SYSTEM prompt does NOT contain a datetime — it stays static so it can be cached", () => {
    expect(_internals.SYSTEM_PROMPT).not.toMatch(/CURRENT TIME/);
    expect(_internals.SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("formatNow returns iso, utc, and local strings", () => {
    const now = new Date("2026-05-09T10:00:00Z");
    const t = formatNow(now);
    expect(t.iso).toBe("2026-05-09T10:00:00.000Z");
    expect(typeof t.utc).toBe("string");
    expect(typeof t.local).toBe("string");
  });
});

// ---- OpenAI tool-call loop ------------------------------------------------

describe("OpenAI tool-call loop", () => {
  it("does not include `tools` when web search is disabled", async () => {
    const calls = mockFetchSeq([
      { choices: [{ message: { content: "no-tool answer" } }] },
    ]);
    const out = await callLLM({
      provider: "openai", apiKey: "sk-x",
      query: "what is 2+2",
      context: { before: "", after: "" },
    });
    expect(out).toBe("no-tool answer");
    expect(calls).toHaveLength(1);
    expect(calls[0].body.tools).toBeUndefined();
  });

  it("includes the web_search tool when enabled and a Tavily key is set", async () => {
    const calls = mockFetchSeq([
      { choices: [{ message: { content: "fine" } }] },
    ]);
    await callLLM({
      provider: "openai", apiKey: "sk-x",
      query: "what's elon worth today",
      context: { before: "", after: "" },
      tavilyApiKey: "tvly-x", enableWebSearch: true,
    });
    expect(calls[0].body.tools).toBeDefined();
    expect(calls[0].body.tools[0].function.name).toBe("web_search");
    expect(calls[0].body.tool_choice).toBe("auto");
  });

  it("dispatches a tool_call to Tavily, sends the result back, returns the final answer", async () => {
    let fetchIdx = 0;
    globalThis.fetch = vi.fn(async (url, init) => {
      fetchIdx++;
      const body = init.body ? JSON.parse(init.body) : null;
      // Order:
      //   1. OpenAI #1 → returns tool_calls (web_search)
      //   2. Tavily search → returns answer + results
      //   3. OpenAI #2 → returns final text content
      if (url.includes("openai") && body && body.messages.length === 2) {
        return new Response(JSON.stringify({
          choices: [{
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{
                id: "call_1",
                type: "function",
                function: { name: "web_search", arguments: JSON.stringify({ query: "elon worth" }) },
              }],
            },
          }],
        }), { status: 200 });
      }
      if (url.includes("tavily")) {
        return new Response(JSON.stringify({
          answer: "About $230B as of mid-2026.",
          results: [{ title: "Bloomberg", url: "https://bloomberg.example", content: "live billionaires index." }],
        }), { status: 200 });
      }
      // Final OpenAI call — messages now include the tool result
      if (url.includes("openai")) {
        // Verify the previous tool result was attached
        const tool = body.messages.find((m) => m.role === "tool");
        expect(tool).toBeDefined();
        expect(tool.content).toContain("$230B");
        return new Response(JSON.stringify({
          choices: [{ message: { content: "Elon's net worth is about $230B (mid-2026)." } }],
        }), { status: 200 });
      }
      throw new Error("unexpected fetch: " + url);
    });

    const out = await callLLM({
      provider: "openai", apiKey: "sk-x",
      query: "elon's net worth right now",
      context: { before: "", after: "" },
      tavilyApiKey: "tvly-x", enableWebSearch: true,
    });
    expect(out).toContain("$230B");
    expect(fetchIdx).toBe(3);
  });

  it("aborts with a clear error when MAX_TOOL_ITERATIONS is exceeded", async () => {
    // Provider keeps returning tool_calls forever.
    globalThis.fetch = vi.fn(async (url) => {
      if (url.includes("openai")) {
        return new Response(JSON.stringify({
          choices: [{ message: { tool_calls: [{ id: "x", type: "function", function: { name: "web_search", arguments: "{}" } }] } }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ answer: "x", results: [] }), { status: 200 });
    });
    await expect(callLLM({
      provider: "openai", apiKey: "sk-x",
      query: "x", context: { before: "", after: "" },
      tavilyApiKey: "tvly-x", enableWebSearch: true,
    })).rejects.toThrow(/MAX_TOOL_ITERATIONS/);
  });
});

// ---- Anthropic: cache markers + tool-call loop ----------------------------

describe("Anthropic", () => {
  it("attaches cache_control: ephemeral on the system block", async () => {
    const calls = mockFetchSeq([
      { content: [{ type: "text", text: "hi" }] },
    ]);
    await callLLM({
      provider: "anthropic", apiKey: "ant-x",
      query: "hello",
      context: { before: "", after: "" },
    });
    const sys = calls[0].body.system;
    expect(Array.isArray(sys)).toBe(true);
    expect(sys[0].type).toBe("text");
    expect(sys[0].cache_control).toEqual({ type: "ephemeral" });
  });

  it("processes a tool_use block and sends a tool_result message back", async () => {
    let fetchIdx = 0;
    globalThis.fetch = vi.fn(async (url, init) => {
      fetchIdx++;
      const body = init.body ? JSON.parse(init.body) : null;
      if (url.includes("anthropic") && body.messages.length === 1) {
        return new Response(JSON.stringify({
          content: [
            { type: "tool_use", id: "tool_1", name: "web_search", input: { query: "elon worth" } },
          ],
        }), { status: 200 });
      }
      if (url.includes("tavily")) {
        return new Response(JSON.stringify({
          answer: "About $230B as of 2026.",
          results: [],
        }), { status: 200 });
      }
      if (url.includes("anthropic")) {
        // Final call — should include a `tool_result` content block.
        const last = body.messages[body.messages.length - 1];
        expect(last.role).toBe("user");
        expect(Array.isArray(last.content)).toBe(true);
        expect(last.content[0].type).toBe("tool_result");
        expect(last.content[0].content).toContain("$230B");
        return new Response(JSON.stringify({
          content: [{ type: "text", text: "Elon is worth about $230B." }],
        }), { status: 200 });
      }
      throw new Error("unexpected fetch");
    });
    const out = await callLLM({
      provider: "anthropic", apiKey: "ant-x",
      query: "elon worth?",
      context: { before: "", after: "" },
      tavilyApiKey: "tvly-x", enableWebSearch: true,
    });
    expect(out).toBe("Elon is worth about $230B.");
    expect(fetchIdx).toBe(3);
  });
});
