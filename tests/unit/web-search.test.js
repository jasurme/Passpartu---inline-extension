import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  tavilySearch,
  formatResults,
  WEB_SEARCH_TOOL,
  executeWebSearchToolCall,
} from "../../src/tools/web-search.js";

let originalFetch;
beforeEach(() => { originalFetch = globalThis.fetch; });
afterEach(() => { globalThis.fetch = originalFetch; });

describe("tavilySearch", () => {
  it("hits the Tavily endpoint with Bearer auth and a JSON body", async () => {
    let received = null;
    globalThis.fetch = vi.fn(async (url, init) => {
      received = { url, init };
      return new Response(JSON.stringify({
        answer: "Some synthesized answer.",
        results: [{ title: "T", url: "https://x", content: "c" }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const out = await tavilySearch({ apiKey: "tvly-XYZ", query: "elon net worth", useDevKeys: true });
    expect(received.url).toBe("https://api.tavily.com/search");
    expect(received.init.method).toBe("POST");
    expect(received.init.headers["Authorization"]).toBe("Bearer tvly-XYZ");
    const body = JSON.parse(received.init.body);
    expect(body.query).toBe("elon net worth");
    expect(body.include_answer).toBe(true);
    expect(out).toContain("Some synthesized answer.");
    expect(out).toContain("https://x");
  });

  it("free mode (default): hits the proxy endpoint, sends NO Authorization header", async () => {
    let received = null;
    globalThis.fetch = vi.fn(async (url, init) => {
      received = { url, init };
      return new Response(JSON.stringify({ answer: "x", results: [] }), { status: 200 });
    });
    await tavilySearch({ query: "elon", apiKey: "" });
    // Proxy URL is empty in tests (no .env injection), so the URL ends with /tavily/search.
    expect(received.url).toMatch(/tavily\/search$/);
    expect(received.init.headers["Authorization"]).toBeUndefined();
  });

  it("dev mode: throws on missing API key (user opted in but didn't paste one)", async () => {
    await expect(tavilySearch({ apiKey: "", query: "x", useDevKeys: true })).rejects.toThrow(/Tavily key/);
  });

  it("free mode: does NOT throw on missing API key (proxy holds it)", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ answer: "ok", results: [] }), { status: 200 }));
    await expect(tavilySearch({ apiKey: "", query: "x" })).resolves.toBeTruthy();
  });

  it("throws on empty query", async () => {
    await expect(tavilySearch({ apiKey: "k", query: "", useDevKeys: true })).rejects.toThrow(/empty/);
  });

  it("surfaces Tavily HTTP errors with status code", async () => {
    globalThis.fetch = vi.fn(async () => new Response("rate limited", { status: 429 }));
    await expect(tavilySearch({ apiKey: "k", query: "x", useDevKeys: true })).rejects.toThrow(/Tavily 429/);
  });
});

describe("formatResults", () => {
  it("includes the synthesized answer first, then sources", () => {
    const out = formatResults({
      answer: "GDP grew 2.1%.",
      results: [
        { title: "BLS", url: "https://bls", content: "raw content here" },
      ],
    });
    expect(out.indexOf("SUMMARY ANSWER")).toBeLessThan(out.indexOf("TOP SOURCES"));
    expect(out).toContain("https://bls");
  });

  it("returns '(no results)' when nothing useful comes back", () => {
    expect(formatResults({})).toBe("(no results)");
    expect(formatResults({ results: [] })).toBe("(no results)");
  });

  it("truncates very long source content so we don't blow the context", () => {
    const long = "x".repeat(2000);
    const out = formatResults({ results: [{ title: "T", url: "u", content: long }] });
    expect(out.length).toBeLessThan(long.length / 2);
  });
});

describe("WEB_SEARCH_TOOL schemas", () => {
  it("OpenAI shape: type=function with name, description, parameters", () => {
    const t = WEB_SEARCH_TOOL.openai;
    expect(t.type).toBe("function");
    expect(t.function.name).toBe("web_search");
    expect(typeof t.function.description).toBe("string");
    expect(t.function.parameters.required).toContain("query");
    expect(t.function.parameters.properties.query.type).toBe("string");
  });
  it("Anthropic shape: name, description, input_schema", () => {
    const t = WEB_SEARCH_TOOL.anthropic;
    expect(t.name).toBe("web_search");
    expect(typeof t.description).toBe("string");
    expect(t.input_schema.required).toContain("query");
    expect(t.input_schema.properties.query.type).toBe("string");
  });
});

describe("executeWebSearchToolCall", () => {
  it("returns the formatted results string from Tavily on success", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      answer: "An answer", results: [],
    }), { status: 200 }));
    const out = await executeWebSearchToolCall({ query: "x" }, { tavilyApiKey: "k" });
    expect(out).toContain("An answer");
  });

  it("returns an error STRING (not throw) so the LLM loop can recover", async () => {
    globalThis.fetch = vi.fn(async () => new Response("nope", { status: 401 }));
    const out = await executeWebSearchToolCall({ query: "x" }, { tavilyApiKey: "bad" });
    expect(out).toContain("[web_search error:");
    expect(out).toContain("Tavily 401");
  });
});
