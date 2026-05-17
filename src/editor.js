// Editor abstraction.
//
// Two concrete editor types:
//   - TextInputEditor — for <textarea> and text-like <input>.
//   - ContentEditableEditor — for any element where `isContentEditable === true`.
//
// Both implement the same surface:
//   getText(): string                 — full plain-text content
//   getCursor(): number               — offset into getText() at the selection end
//   replaceRange(start, end, str)     — replace the [start, end) range with `str`
//                                       in a way that frameworks (React, Lexical,
//                                       Draft.js, ProseMirror) accept as user input.
//
// Strategy for replaceRange:
//   1. Place native selection over [start, end).
//   2. Try `document.execCommand('insertText', false, str)`. This dispatches a
//      `beforeinput` event with `inputType: 'insertText'` and `data: str`, which
//      the framework editors listen for and update their internal state from.
//   3. If execCommand returns false (some browsers in strict mode), fall back to
//      manual DOM manipulation + manual InputEvent dispatch.

const TEXT_INPUT_TYPES = new Set([
  "text", "search", "url", "tel", "email", "password",
]);

export function getActiveEditor(target) {
  if (!target || target.nodeType !== 1) return null;
  if (target.tagName === "TEXTAREA") return new TextInputEditor(target);
  if (target.tagName === "INPUT") {
    const t = (target.getAttribute("type") || "text").toLowerCase();
    if (TEXT_INPUT_TYPES.has(t)) return new TextInputEditor(target);
    return null;
  }
  const ce = closestContentEditable(target);
  if (ce) return new ContentEditableEditor(ce);
  return null;
}

function isEditable(el) {
  if (!el || el.nodeType !== 1) return false;
  // Real browsers: isContentEditable reflects inheritance from ancestors.
  if (el.isContentEditable === true) return true;
  // IDL property (some engines fail to wire this to the attribute reactively).
  const ce = el.contentEditable;
  if (ce === "" || ce === "true" || ce === "plaintext-only") return true;
  // Fall back to the attribute directly.
  if (typeof el.getAttribute === "function") {
    const v = el.getAttribute("contenteditable");
    if (v === "" || v === "true" || v === "plaintext-only") return true;
  }
  return false;
}

function closestContentEditable(el) {
  for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    if (isEditable(cur)) {
      // Walk to the topmost contiguous contenteditable region so we get the
      // editor root, not an inner span. Stop when the parent is not editable.
      let root = cur;
      for (let p = cur.parentElement; p && isEditable(p); p = p.parentElement) {
        root = p;
      }
      return root;
    }
  }
  return null;
}

// ----- TextInputEditor ------------------------------------------------------

export class TextInputEditor {
  constructor(el) {
    this.el = el;
    this.kind = "text-input";
  }
  getText() {
    return this.el.value ?? "";
  }
  getCursor() {
    const s = this.el.selectionStart;
    return typeof s === "number" ? s : this.getText().length;
  }
  getContext(start, end, maxBefore = 1000, maxAfter = 1000) {
    return extractContext(this.getText(), start, end, maxBefore, maxAfter);
  }
  replaceRange(start, end, replacement) {
    const el = this.el;
    el.focus();
    try { el.setSelectionRange(start, end); } catch { /* type may not support */ }
    if (tryExecInsertText(replacement)) return true;
    // Fallback: setRangeText preserves undo stack on inputs/textareas.
    if (typeof el.setRangeText === "function") {
      el.setRangeText(replacement, start, end, "end");
    } else {
      const v = this.getText();
      el.value = v.slice(0, start) + replacement + v.slice(end);
      const pos = start + replacement.length;
      try { el.setSelectionRange(pos, pos); } catch { /* */ }
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  // Trusted-only path: same shape as the contenteditable variant. Textareas
  // don't have the Medium-style reconciliation problem, but we keep the API
  // uniform so the call site can branch on platform mode without branching
  // on editor type.
  replaceRangeTrusted(start, end, replacement) {
    const el = this.el;
    el.focus();
    try { el.setSelectionRange(start, end); } catch { /* */ }
    return tryExecInsertText(replacement);
  }
}

// ----- ContentEditableEditor ------------------------------------------------

export class ContentEditableEditor {
  constructor(root) {
    this.root = root;
    this.kind = "contenteditable";
  }
  getText() {
    return readPlainText(this.root);
  }
  getCursor() {
    const sel = ownerSelection(this.root);
    if (!sel || sel.rangeCount === 0) return -1;
    const r = sel.getRangeAt(0);
    if (!this.root.contains(r.endContainer)) return -1;
    return plainOffsetTo(this.root, r.endContainer, r.endOffset);
  }
  getContext(start, end, maxBefore = 1000, maxAfter = 1000) {
    return extractContext(this.getText(), start, end, maxBefore, maxAfter);
  }
  replaceRange(start, end, replacement) {
    const range = this._selectPlainRange(start, end);
    if (!range) return false;
    if (tryExecInsertMultiline(replacement)) return true;
    // Fallback (jsdom + rare browsers without execCommand): manually delete
    // the range, then insert new sibling blocks of the same tag as the
    // wrapping block when applicable.
    const doc = this.root.ownerDocument || document;
    const sel = ownerSelection(this.root);
    const beforeInput = makeInputEvent(doc, "beforeinput", replacement, true);
    const notCancelled = this.root.dispatchEvent(beforeInput);
    if (notCancelled) {
      insertReplacementFallback(this.root, range, replacement, doc, sel);
    }
    this.root.dispatchEvent(makeInputEvent(doc, "input", replacement, false));
    return true;
  }

  // Strict execCommand-only insert. Used on platforms (Medium) that reconcile
  // a private model against the DOM and reject any unauthored DOM mutation.
  // Returns true ONLY if every execCommand step succeeded; the caller must
  // fall back to popup mode on a false return — we never mutate the DOM
  // ourselves in this path. Rationale:
  //   - execCommand emits beforeinput/input with isTrusted=true, which the
  //     editor's pipeline accepts as legitimate user input.
  //   - Manual DOM mutation (range.deleteContents, insertNode, ...) trips
  //     Medium's reconciliation and shows the "extension interfering" error.
  // Sources: Grammarly engineering blog, dev.to/vesper_finch on ProseMirror,
  // MDN execCommand docs.
  replaceRangeTrusted(start, end, replacement) {
    const range = this._selectPlainRange(start, end);
    if (!range) return false;
    return tryExecInsertMultiline(replacement);
  }

  _selectPlainRange(start, end) {
    const startPos = locatePlainOffset(this.root, start);
    const endPos = locatePlainOffset(this.root, end);
    if (!startPos || !endPos) return null;
    const range = (this.root.ownerDocument || document).createRange();
    range.setStart(startPos.node, startPos.offset);
    range.setEnd(endPos.node, endPos.offset);
    const sel = ownerSelection(this.root);
    if (!sel) return null;
    if (this.root && typeof this.root.focus === "function") {
      try { this.root.focus(); } catch { /* */ }
    }
    sel.removeAllRanges();
    sel.addRange(range);
    return range;
  }
}

function tryExecInsertMultiline(text) {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const lines = text.split("\n");
  let allOk = true;
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) {
      // Treat the boundary like the user pressing Enter.
      let stepOk = false;
      try { stepOk = document.execCommand("insertParagraph"); } catch { /* */ }
      if (!stepOk) {
        // Some editors only support insertLineBreak (soft break).
        try { stepOk = document.execCommand("insertLineBreak"); } catch { /* */ }
      }
      if (!stepOk) {
        // Last resort: insert a literal "\n" character.
        try { stepOk = document.execCommand("insertText", false, "\n"); } catch { /* */ }
      }
      if (!stepOk) return false;
    }
    if (lines[i]) {
      let stepOk = false;
      try { stepOk = document.execCommand("insertText", false, lines[i]); } catch { /* */ }
      if (!stepOk) return false;
      allOk = allOk && stepOk;
    }
  }
  return allOk;
}

function insertReplacementFallback(root, range, replacement, doc, sel) {
  const lines = replacement.split("\n");
  range.deleteContents();

  if (lines.length === 1) {
    if (replacement) range.insertNode(doc.createTextNode(replacement));
    range.collapse(false);
    if (sel) { sel.removeAllRanges(); sel.addRange(range); }
    return;
  }

  // Find the wrapping block of the cursor position. If none, fall back to
  // soft-break insertion (<br>) — better than nothing for non-block contexts
  // like a single-line search input wrapped in a contenteditable shim.
  const block = findBlockAncestor(range.startContainer, root);
  if (!block || block === root) {
    const frag = doc.createDocumentFragment();
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) frag.appendChild(doc.createElement("br"));
      if (lines[i]) frag.appendChild(doc.createTextNode(lines[i]));
    }
    range.insertNode(frag);
    range.collapse(false);
    if (sel) { sel.removeAllRanges(); sel.addRange(range); }
    return;
  }

  // Insert the first line at the cursor position (inside the original block).
  if (lines[0]) range.insertNode(doc.createTextNode(lines[0]));

  // For each remaining line, create a NEW sibling block of the same tag as
  // the original. Copy data-* attributes (X.com Lexical relies on data-block).
  let prev = block;
  const tag = block.tagName;
  for (let i = 1; i < lines.length; i++) {
    const newBlock = doc.createElement(tag);
    for (const attr of Array.from(block.attributes || [])) {
      if (attr.name.startsWith("data-")) newBlock.setAttribute(attr.name, attr.value);
    }
    if (lines[i]) {
      newBlock.appendChild(doc.createTextNode(lines[i]));
    } else {
      newBlock.appendChild(doc.createElement("br"));
    }
    if (prev.parentNode) {
      prev.parentNode.insertBefore(newBlock, prev.nextSibling);
    }
    prev = newBlock;
  }

  // Move selection to the end of the last inserted block.
  const tail = doc.createRange();
  if (prev.lastChild && prev.lastChild.nodeType === 3) {
    tail.setStart(prev.lastChild, prev.lastChild.data.length);
  } else if (prev.lastChild) {
    tail.setStartAfter(prev.lastChild);
  } else {
    tail.setStart(prev, 0);
  }
  tail.collapse(true);
  if (sel) { sel.removeAllRanges(); sel.addRange(tail); }
}

function findBlockAncestor(node, root) {
  let cur = node;
  if (cur && cur.nodeType === 3) cur = cur.parentNode;
  while (cur && cur !== root && cur.nodeType === 1) {
    if (BLOCK_TAGS.has(cur.tagName)) return cur;
    cur = cur.parentNode;
  }
  return null;
}

// ----- Plain-text reading & offset mapping ----------------------------------
//
// Plain-text model:
//   - Text nodes contribute their `data`.
//   - <br> contributes "\n".
//   - Entering a block-level element (DIV/P/LI/etc.) that's NOT the root and
//     where the previously-emitted character isn't already "\n" contributes
//     "\n". This matches user-visible line breaks on sites like X (each line is
//     a separate <div>).
//
// All three functions below — readPlainText, plainOffsetTo, locatePlainOffset —
// must walk the tree with the SAME rule, otherwise offsets won't round-trip.

const BLOCK_TAGS = new Set([
  "DIV", "P", "LI", "UL", "OL", "BLOCKQUOTE", "PRE",
  "SECTION", "ARTICLE", "HEADER", "FOOTER", "ASIDE", "MAIN", "NAV",
  "TABLE", "TR", "TD", "TH",
  "H1", "H2", "H3", "H4", "H5", "H6",
  "FIGURE", "FIGCAPTION",
]);

// `lastChar` is tracked across the walk to decide whether to add a synthetic
// block-newline. We intentionally don't add `\n` if the previous emission was
// already `\n` (e.g. a <br>) — avoids doubling line breaks at block transitions.

function readPlainText(root) {
  let out = "";
  walkText(root, {
    onText: (node) => { out += node.data; },
    onBr: () => { out += "\n"; },
    needsBlockNewline: () => out.length > 0 && out[out.length - 1] !== "\n",
    onBlockNewline: () => { out += "\n"; },
  });
  return out;
}

function plainOffsetTo(root, container, offset) {
  let total = 0;
  let lastWasNewline = false;
  let stopped = false;

  function emit(s) {
    total += s.length;
    if (s.length) lastWasNewline = s[s.length - 1] === "\n";
  }
  function partialEmit(s) {
    total += s.length;
    if (s.length) lastWasNewline = s[s.length - 1] === "\n";
  }

  function go(node, isRoot = false) {
    if (stopped) return;
    if (node === container) {
      if (node.nodeType === 3) {
        partialEmit(node.data.slice(0, offset));
        stopped = true;
        return;
      }
      // Element container: walk children whose index < offset.
      const n = Math.min(offset, node.childNodes.length);
      for (let i = 0; i < n; i++) {
        go(node.childNodes[i]);
        if (stopped) return;
      }
      stopped = true;
      return;
    }
    if (node.nodeType === 3) { emit(node.data); return; }
    if (node.nodeType !== 1) return;
    if (node.tagName === "BR") { emit("\n"); return; }
    if (!isRoot && BLOCK_TAGS.has(node.tagName) && total > 0 && !lastWasNewline) {
      emit("\n");
    }
    for (const c of node.childNodes) {
      go(c);
      if (stopped) return;
    }
  }
  go(root, true);
  return total;
}

function locatePlainOffset(root, target) {
  let consumed = 0;
  let lastWasNewline = false;
  let result = null;
  // Weak candidate: a position that's "valid" but where a stronger match
  // (e.g. inside the upcoming block) is preferred. This fixes the ambiguity
  // at block-boundary newlines: the position "after the last <br> of an empty
  // block" and the position "at the start of the next block" represent the
  // SAME plain-text offset, but only the latter keeps an insertion INSIDE
  // the next block. Without this, range.deleteContents would cross the block
  // boundary and eat surrounding empty blocks.
  let candidate = null;

  function go(node, isRoot = false) {
    if (result) return;
    if (node.nodeType === 3) {
      const len = node.data.length;
      if (target <= consumed + len) {
        result = { node, offset: Math.max(0, target - consumed) };
        return;
      }
      consumed += len;
      lastWasNewline = len > 0 ? node.data[len - 1] === "\n" : lastWasNewline;
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === "BR") {
      if (target <= consumed) { result = nodePosition(node, "before"); return; }
      if (target === consumed + 1) {
        // After-BR is a candidate; if the next block at the same offset
        // contributes a "start of block" position, prefer that.
        if (!candidate) candidate = nodePosition(node, "after");
      }
      consumed += 1;
      lastWasNewline = true;
      return;
    }
    if (!isRoot && BLOCK_TAGS.has(node.tagName)) {
      if (consumed > 0 && !lastWasNewline) {
        // Synthetic block-newline.
        if (target <= consumed) { result = nodePosition(node, "before"); return; }
        if (target === consumed + 1) { result = startOfElement(node); return; }
        consumed += 1;
        lastWasNewline = true;
      } else if (consumed > 0 && lastWasNewline && target === consumed) {
        // We're already at \n (e.g. previous block ended with a BR) AND target
        // is exactly this offset — entering this block at offset 0 is the
        // strong match; supersede any candidate.
        result = startOfElement(node);
        return;
      }
    }
    for (const c of node.childNodes) {
      go(c);
      if (result) return;
    }
  }
  go(root, true);
  if (result) return result;
  if (candidate) return candidate;
  const lastText = lastTextNode(root);
  if (lastText) return { node: lastText, offset: lastText.data.length };
  return { node: root, offset: root.childNodes.length };
}

function startOfElement(el) {
  // Position at child index 0 inside `el`. If the first child is a text node,
  // (textNode, 0) is equivalent and works better with selection insertion.
  if (el.firstChild && el.firstChild.nodeType === 3) {
    return { node: el.firstChild, offset: 0 };
  }
  return { node: el, offset: 0 };
}

function nodePosition(el, where) {
  const parent = el.parentNode;
  if (!parent) return { node: el, offset: 0 };
  const idx = Array.prototype.indexOf.call(parent.childNodes, el);
  return { node: parent, offset: where === "before" ? idx : idx + 1 };
}

function lastTextNode(root) {
  let last = null;
  walkText(root, {
    onText: (node) => { last = node; },
    onBr: () => {},
    needsBlockNewline: () => false,
    onBlockNewline: () => {},
  });
  return last;
}

function walkText(root, hooks) {
  function go(node, isRoot = false) {
    if (node.nodeType === 3) { hooks.onText(node); return; }
    if (node.nodeType !== 1) return;
    if (node.tagName === "BR") { hooks.onBr(node); return; }
    if (!isRoot && BLOCK_TAGS.has(node.tagName) && hooks.needsBlockNewline()) {
      hooks.onBlockNewline(node);
    }
    for (const c of node.childNodes) go(c);
  }
  go(root, true);
}

// ----- Context extraction ---------------------------------------------------
//
// Pull text immediately before and after the matched range so the LLM can
// match style, tone, and pick up where the user left off mid-sentence. We
// trim to whole-word boundaries on the BEFORE side (so we don't feed half a
// word) and to clean break points on the AFTER side. Both sides are also
// snapped to the nearest blank-line boundary if one exists within the budget,
// because in long documents the *current paragraph* is more relevant context
// than a random chunk of an earlier one.

function extractContext(fullText, start, end, maxBefore, maxAfter) {
  if (typeof fullText !== "string") return { before: "", after: "" };
  const safeStart = Math.max(0, Math.min(start, fullText.length));
  const safeEnd = Math.max(safeStart, Math.min(end, fullText.length));

  // BEFORE
  let beforeStart = Math.max(0, safeStart - maxBefore);
  // Snap to the nearest blank-line boundary inside the window (the *current*
  // paragraph is more relevant context than a fragment of an earlier one).
  const paraB = fullText.lastIndexOf("\n\n", safeStart - 1);
  if (paraB >= beforeStart) {
    beforeStart = paraB + 2;
  } else if (beforeStart > 0) {
    // Otherwise advance to the next whitespace WITHIN A SMALL HEAD WINDOW so we
    // don't cut a word at the start. We deliberately cap the search distance —
    // scanning the whole budget would happily snap to any whitespace near the
    // cursor and leave the context nearly empty.
    const headLimit = Math.min(safeStart, beforeStart + 30);
    const ws = nextWhitespace(fullText, beforeStart, headLimit);
    if (ws >= 0 && ws < safeStart) beforeStart = ws + 1;
  }
  const before = fullText.slice(beforeStart, safeStart);

  // AFTER
  let afterEnd = Math.min(fullText.length, safeEnd + maxAfter);
  const paraA = fullText.indexOf("\n\n", safeEnd);
  if (paraA >= 0 && paraA <= afterEnd) {
    afterEnd = paraA;
  } else if (afterEnd < fullText.length) {
    // Same cap on the AFTER side: only snap to whitespace at the tail of the
    // window so we don't cut a word, not anywhere in the budget.
    const tailLimit = Math.max(safeEnd, afterEnd - 30);
    const ws = prevWhitespace(fullText, afterEnd - 1, tailLimit);
    if (ws > safeEnd) afterEnd = ws;
  }
  const after = fullText.slice(safeEnd, afterEnd);

  return { before, after };
}

function nextWhitespace(s, from, until) {
  for (let i = from; i < until; i++) if (/\s/.test(s[i])) return i;
  return -1;
}
function prevWhitespace(s, from, until) {
  for (let i = from; i > until; i--) if (/\s/.test(s[i])) return i;
  return -1;
}

// ----- Helpers --------------------------------------------------------------

function tryExecInsertText(text) {
  try {
    if (typeof document.execCommand !== "function") return false;
    return document.execCommand("insertText", false, text);
  } catch {
    return false;
  }
}

function ownerSelection(node) {
  const win = (node.ownerDocument || document).defaultView || window;
  return win.getSelection ? win.getSelection() : null;
}

function makeInputEvent(doc, type, data, cancelable) {
  const InputEventCtor = (doc.defaultView && doc.defaultView.InputEvent) || globalThis.InputEvent;
  if (typeof InputEventCtor === "function") {
    try {
      return new InputEventCtor(type, {
        bubbles: true,
        cancelable: !!cancelable,
        inputType: "insertText",
        data,
      });
    } catch { /* fall through */ }
  }
  // Last-ditch fallback for environments without InputEvent.
  const ev = new (doc.defaultView?.Event || Event)(type, { bubbles: true, cancelable: !!cancelable });
  try { ev.data = data; ev.inputType = "insertText"; } catch { /* */ }
  return ev;
}

// Exported for tests:
export const _internals = {
  readPlainText,
  locatePlainOffset,
  plainOffsetTo,
  closestContentEditable,
  extractContext,
};
