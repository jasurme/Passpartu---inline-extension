// Tiny markdown → DOM renderer. Safe by construction: builds Text/Element
// nodes via createElement/textContent, NEVER uses innerHTML; URL parsing only
// admits http/https so injection paths like javascript: aren't reachable.
// Supports: headers (# … ######), bullet & ordered lists, fenced code blocks,
// blockquotes, paragraphs, **bold**, *italic*, _italic_, __bold__, `code`,
// [text](url), and explicit line-breaks via two trailing spaces.

const BLOCK_RX = { fence: /^```/, head: /^(#{1,6})\s+(.+)$/, ul: /^[-*]\s+/, ol: /^\d+\.\s+/, quote: /^>\s?/ };
const INLINE_RX = /`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_/g;

export function renderMarkdown(text, target) {
  if (!target) return;
  target.replaceChildren(...parseBlocks(String(text == null ? "" : text)));
}

export function parseBlocks(src) {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const ln = lines[i];
    if (BLOCK_RX.fence.test(ln)) {
      const lang = ln.replace(/^```/, "").trim();
      const code = []; i++;
      while (i < lines.length && !BLOCK_RX.fence.test(lines[i])) { code.push(lines[i]); i++; }
      if (i < lines.length) i++; // skip closing fence
      const pre = elt("pre"), c = elt("code", code.join("\n"));
      if (lang) c.className = `lang-${lang.replace(/[^\w-]/g, "")}`;
      pre.appendChild(c); out.push(pre); continue;
    }
    const h = BLOCK_RX.head.exec(ln);
    if (h) { out.push(inlineBlock(`h${h[1].length}`, h[2])); i++; continue; }
    if (BLOCK_RX.ul.test(ln) || BLOCK_RX.ol.test(ln)) {
      const ordered = BLOCK_RX.ol.test(ln);
      const list = elt(ordered ? "ol" : "ul");
      const re = ordered ? BLOCK_RX.ol : BLOCK_RX.ul;
      while (i < lines.length && re.test(lines[i])) {
        list.appendChild(inlineBlock("li", lines[i].replace(re, "")));
        i++;
      }
      out.push(list); continue;
    }
    if (BLOCK_RX.quote.test(ln)) {
      const q = elt("blockquote");
      const buf = [];
      while (i < lines.length && BLOCK_RX.quote.test(lines[i])) { buf.push(lines[i].replace(BLOCK_RX.quote, "")); i++; }
      q.appendChild(inlineBlock("p", buf.join(" ")));
      out.push(q); continue;
    }
    if (!ln.trim()) { i++; continue; }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) { buf.push(lines[i]); i++; }
    out.push(inlineBlock("p", buf.join("\n")));
  }
  return out;
}

function isBlockStart(ln) {
  return BLOCK_RX.fence.test(ln) || BLOCK_RX.head.test(ln) || BLOCK_RX.ul.test(ln) || BLOCK_RX.ol.test(ln) || BLOCK_RX.quote.test(ln);
}

function elt(tag, text) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  return e;
}

function inlineBlock(tag, text) {
  const e = document.createElement(tag);
  e.append(...renderInline(text));
  return e;
}

export function renderInline(text) {
  // matchAll clones the regex internally, so recursive calls (via inlineBlock
  // for nested **bold _and_ italic**) don't clobber the parent's lastIndex.
  // Single newlines within a paragraph collapse to spaces (markdown convention);
  // hard line-breaks are signalled with two trailing spaces and become <br>.
  const out = [];
  const src = String(text == null ? "" : text);
  const segs = src.split(/  \n/);
  const txt = (s) => document.createTextNode(s.replace(/\n/g, " "));
  segs.forEach((seg, idx) => {
    let last = 0;
    for (const m of seg.matchAll(INLINE_RX)) {
      if (m.index > last) out.push(txt(seg.slice(last, m.index)));
      if (m[1] != null) out.push(elt("code", m[1]));
      else if (m[2] != null) {
        const a = elt("a"); a.textContent = m[2]; a.href = m[3];
        a.target = "_blank"; a.rel = "noreferrer noopener";
        out.push(a);
      }
      else if (m[4] != null || m[5] != null) out.push(inlineBlock("strong", m[4] || m[5]));
      else if (m[6] != null || m[7] != null) out.push(inlineBlock("em", m[6] || m[7]));
      last = m.index + m[0].length;
    }
    if (last < seg.length) out.push(txt(seg.slice(last)));
    if (idx < segs.length - 1) out.push(document.createElement("br"));
  });
  return out;
}
