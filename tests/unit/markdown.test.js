import { describe, it, expect, beforeEach } from "vitest";
import { renderMarkdown, parseBlocks, renderInline } from "../../src/markdown.js";

const html = (target) => target.outerHTML;
const div = () => document.createElement("div");
beforeEach(() => { document.body.innerHTML = ""; });

describe("renderMarkdown — block elements", () => {
  it("paragraphs", () => {
    const d = div(); renderMarkdown("hello world", d);
    expect(d.children).toHaveLength(1);
    expect(d.firstElementChild.tagName).toBe("P");
    expect(d.firstElementChild.textContent).toBe("hello world");
  });

  it("headers h1..h6", () => {
    const d = div(); renderMarkdown("# Title\n## Sub\n### Smaller", d);
    expect(d.children[0].tagName).toBe("H1");
    expect(d.children[1].tagName).toBe("H2");
    expect(d.children[2].tagName).toBe("H3");
  });

  it("unordered list with mixed - and *", () => {
    const d = div(); renderMarkdown("- one\n- two\n* three", d);
    const ul = d.firstElementChild;
    expect(ul.tagName).toBe("UL");
    expect(ul.children).toHaveLength(3);
    expect(ul.children[0].textContent).toBe("one");
    expect(ul.children[2].textContent).toBe("three");
  });

  it("ordered list", () => {
    const d = div(); renderMarkdown("1. alpha\n2. beta", d);
    const ol = d.firstElementChild;
    expect(ol.tagName).toBe("OL");
    expect(ol.children).toHaveLength(2);
  });

  it("fenced code block keeps content verbatim and tags <pre><code>", () => {
    const d = div(); renderMarkdown("```js\nconst x = 1;\nconst y = 2;\n```", d);
    const pre = d.firstElementChild;
    expect(pre.tagName).toBe("PRE");
    expect(pre.firstElementChild.tagName).toBe("CODE");
    expect(pre.firstElementChild.textContent).toBe("const x = 1;\nconst y = 2;");
    expect(pre.firstElementChild.className).toBe("lang-js");
  });

  it("blockquote", () => {
    const d = div(); renderMarkdown("> a quote\n> continued", d);
    expect(d.firstElementChild.tagName).toBe("BLOCKQUOTE");
  });
});

describe("renderMarkdown — inline", () => {
  it("**bold** and __bold__ → <strong>", () => {
    const out = renderInline("hello **world** and __there__");
    const c = container(out);
    expect(c.querySelectorAll("strong")).toHaveLength(2);
    expect(c.querySelectorAll("strong")[0].textContent).toBe("world");
    expect(c.querySelectorAll("strong")[1].textContent).toBe("there");
  });

  it("*italic* and _italic_ → <em>", () => {
    const out = renderInline("a *thing* and _stuff_");
    const c = container(out);
    expect(c.querySelectorAll("em")).toHaveLength(2);
  });

  it("`inline code` → <code>", () => {
    const out = renderInline("run `npm test` now");
    const c = container(out);
    expect(c.querySelector("code").textContent).toBe("npm test");
  });

  it("[text](url) renders an <a> with target=_blank, rel=noreferrer noopener", () => {
    const out = renderInline("see [docs](https://example.com)");
    const c = container(out);
    const a = c.querySelector("a");
    expect(a.textContent).toBe("docs");
    expect(a.href).toBe("https://example.com/");
    expect(a.target).toBe("_blank");
    expect(a.rel).toContain("noopener");
    expect(a.rel).toContain("noreferrer");
  });

  it("does NOT render javascript: URLs (only http/https are matched)", () => {
    const out = renderInline("[click](javascript:alert(1))");
    const c = container(out);
    expect(c.querySelector("a")).toBeNull();
    expect(c.textContent).toContain("[click]");
  });
});

describe("renderMarkdown — security", () => {
  it("does not interpret raw <script> tags from the model", () => {
    const d = div(); renderMarkdown("<script>alert('x')</script> hi", d);
    expect(d.querySelector("script")).toBeNull();
    expect(d.textContent).toContain("<script>");
  });
  it("does not interpret raw <img onerror>", () => {
    const d = div(); renderMarkdown('<img src="x" onerror="alert(1)">', d);
    expect(d.querySelector("img")).toBeNull();
  });
});

describe("parseBlocks — mixed content", () => {
  it("interleaves paragraphs and lists correctly", () => {
    const out = parseBlocks("intro line\n\n- a\n- b\n\noutro");
    const tags = out.map((n) => n.tagName);
    expect(tags).toEqual(["P", "UL", "P"]);
  });
});

function container(nodes) {
  const c = document.createElement("div");
  c.append(...nodes);
  return c;
}
