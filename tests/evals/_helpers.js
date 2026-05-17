// Shared eval helpers. These build up realistic DOM shapes for each platform
// and provide utilities for placing the cursor accurately.

import { _internals } from "../../src/editor.js";

export function placeCursorAtEndOfTextNode(node, offset) {
  const sel = window.getSelection();
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

export function placeCursorAtPlainOffset(root, target) {
  // Reuse the editor's offset-mapping logic so the test cursor matches what the
  // editor actually computes via getCursor().
  const pos = _internals.locatePlainOffset(root, target);
  if (!pos) return;
  placeCursorAtEndOfTextNode(pos.node, pos.offset);
}

// Twitter-like editor: each line is a <div>, with <br> for empty lines, and
// text nested inside <span data-text="true">.
export function buildTwitterFixture(lines) {
  const root = document.createElement("div");
  root.setAttribute("data-testid", "tweetTextarea_0");
  root.setAttribute("contenteditable", "true");
  root.setAttribute("role", "textbox");
  for (const line of lines) {
    const div = document.createElement("div");
    div.setAttribute("data-block", "true");
    if (line === "") {
      div.appendChild(document.createElement("br"));
    } else {
      const span = document.createElement("span");
      span.setAttribute("data-text", "true");
      span.textContent = line;
      div.appendChild(span);
    }
    root.appendChild(div);
  }
  document.body.appendChild(root);
  return root;
}

// Gmail compose body: a contenteditable div with nested <div> blocks.
export function buildGmailFixture(lines) {
  const root = document.createElement("div");
  root.setAttribute("contenteditable", "true");
  root.setAttribute("role", "textbox");
  root.setAttribute("aria-label", "Message Body");
  for (const line of lines) {
    const div = document.createElement("div");
    if (line === "") {
      div.appendChild(document.createElement("br"));
    } else {
      div.textContent = line;
    }
    root.appendChild(div);
  }
  document.body.appendChild(root);
  return root;
}

// Slack-like editor: ql-editor class on a contenteditable div.
export function buildSlackFixture(text) {
  const wrap = document.createElement("div");
  wrap.setAttribute("data-qa", "message_input");
  const editor = document.createElement("div");
  editor.className = "ql-editor";
  editor.setAttribute("contenteditable", "true");
  // Slack puts each line in a <p>.
  const p = document.createElement("p");
  p.textContent = text;
  editor.appendChild(p);
  wrap.appendChild(editor);
  document.body.appendChild(wrap);
  return editor;
}

// Discord-like editor: Slate.js shape, with editable text spans.
export function buildDiscordFixture(text) {
  const root = document.createElement("div");
  root.setAttribute("role", "textbox");
  root.setAttribute("contenteditable", "true");
  const para = document.createElement("div");
  const span = document.createElement("span");
  span.textContent = text;
  para.appendChild(span);
  root.appendChild(para);
  document.body.appendChild(root);
  return root;
}
