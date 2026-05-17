// Selection-driven UI: when the user has text selected on a page, show a
// floating toolbar near the selection with buttons (Summarize / Rewrite / etc.).
// Results either appear in a popup (read-only review) or in a popup with a
// "Replace selection" button (when the selection is in an editable area).
//
// All UI is rendered into a Shadow DOM root so the page's CSS can't bleed in or
// out. The host element is `position: fixed` and uses `pointer-events: none`
// so the toolbar/popup don't interfere with normal page interaction outside
// their own bounds.

import { SELECTION_ACTIONS } from "./selection-actions.js";
import { getActiveEditor, _internals as editorInternals } from "./editor.js";
import { platformInfo } from "./platforms.js";
import { renderMarkdown } from "./markdown.js";

const Z = 2147483647;
const HOST_ID = "passpartu-selection-host";
const SENTINEL_ATTR = "data-passpartu-host"; // marker so we can detect "click was inside our UI"

// Shown when chrome.runtime is gone or the extension was reloaded/updated
// underneath an existing tab. The content script's runtime reference is dead
// in that case and only a page refresh restores it.
const STALE_CONTEXT_MSG = "Passpartu was updated — refresh this page to keep using it.";
function friendlyRuntimeError(raw) {
  if (!raw) return STALE_CONTEXT_MSG;
  if (/context invalidated|receiving end does not exist|extension context/i.test(raw)) return STALE_CONTEXT_MSG;
  return raw;
}

const STYLES = `
  :host { all: initial; }
  .root { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; font-size: 13px; color-scheme: light dark; }

  .toolbar {
    position: fixed;
    z-index: ${Z};
    background: #0f172a; color: #e2e8f0;
    border-radius: 999px;
    padding: 4px;
    display: inline-flex; gap: 2px; align-items: center;
    box-shadow: 0 6px 20px rgba(0,0,0,0.25);
    pointer-events: auto;
  }
  .toolbar .brand { padding: 6px 4px 6px 10px; opacity: 0.7; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; }
  .toolbar button {
    all: unset; cursor: pointer;
    padding: 6px 10px; border-radius: 999px;
    font-size: 12px; font-weight: 600;
  }
  .toolbar button:hover { background: #1e293b; }
  .toolbar form { display: flex; gap: 4px; align-items: center; padding-left: 4px; }
  .toolbar form input {
    all: unset; background: #1e293b; padding: 6px 10px; border-radius: 999px;
    min-width: 260px; color: #e2e8f0; font-size: 12px;
  }

  .popup {
    position: fixed;
    z-index: ${Z};
    background: white; color: #0f172a;
    border-radius: 12px;
    box-shadow: 0 12px 32px rgba(0,0,0,0.25);
    max-width: 520px; min-width: 320px;
    padding: 14px;
    pointer-events: auto;
  }
  @media (prefers-color-scheme: dark) {
    .popup { background: #0f172a; color: #e2e8f0; box-shadow: 0 12px 32px rgba(0,0,0,0.5); }
  }
  .popup .header { font-size: 11px; font-weight: 700; opacity: 0.6; text-transform: uppercase; letter-spacing: 0.08em; margin: -4px -4px 8px; padding: 8px 4px; cursor: move; user-select: none; }
  .popup .header:hover { opacity: 0.9; }
  .popup .banner {
    background: #16a34a; color: white;
    padding: 6px 10px; border-radius: 6px; font-size: 12px; font-weight: 600;
    margin-bottom: 8px;
  }
  .popup .body { white-space: pre-wrap; max-height: 320px; overflow-y: auto; line-height: 1.5; font-size: 14px; }
  .popup .body.loading { opacity: 0.6; font-style: italic; }
  .popup .footer { display: flex; gap: 6px; justify-content: flex-end; margin-top: 12px; }
  .popup button {
    all: unset; cursor: pointer;
    padding: 6px 12px; font-size: 12px; font-weight: 600;
    border-radius: 6px; border: 1px solid currentColor;
    opacity: 0.7;
  }
  .popup button:hover { opacity: 1; }
  .popup button.primary { background: #2563eb; color: white; border-color: #2563eb; opacity: 1; }

  /* ----- Resize handles (left / right / bottom edges) ---------------- */
  .resize-handle { position: absolute; background: transparent; transition: background 0.12s ease; }
  .resize-handle:hover, .resize-handle:active { background: color-mix(in srgb, currentColor 12%, transparent); }
  .resize-left   { left: -3px;  top: 0; bottom: 0; width: 6px;  cursor: ew-resize; }
  .resize-right  { right: -3px; top: 0; bottom: 0; width: 6px;  cursor: ew-resize; }
  .resize-bottom { left: 0; right: 0; bottom: -3px; height: 6px; cursor: ns-resize; }

  /* ----- Cursor button (Grammarly-style, anchored to focused editor) -- */
  .cursor-btn {
    position: fixed; z-index: ${Z};
    width: 36px; height: 36px; border-radius: 999px;
    background: #0f172a; color: #22d3ee;
    display: flex; align-items: center; justify-content: center;
    font: 800 16px/1 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    box-shadow: 0 4px 14px rgba(0,0,0,0.18), 0 1px 2px rgba(0,0,0,0.12);
    cursor: pointer; pointer-events: auto;
    transition: transform 0.14s ease, box-shadow 0.14s ease;
    user-select: none;
  }
  .cursor-btn:hover { transform: scale(1.06); box-shadow: 0 6px 18px rgba(0,0,0,0.22), 0 2px 4px rgba(0,0,0,0.14); }
  .cursor-btn:active { transform: scale(0.96); }

  /* ----- Chat popup -------------------------------------------------- */
  .chat {
    position: fixed; z-index: ${Z};
    background: white; color: #0f172a;
    border-radius: 12px;
    box-shadow: 0 12px 32px rgba(0,0,0,0.25);
    width: 420px; max-width: 90vw;
    display: flex; flex-direction: column;
    pointer-events: auto;
    /* No max-height on the container — Chrome was forcing the panel to
       max-height even when content was small (it interprets max-height +
       flex column as an implicit height bound that flex items can claim).
       The inner .messages caps with its own max-height: 320px, so the
       whole panel can never exceed ~header(36) + messages(320) + form(50)
       ≈ 406px. That naturally fits any viewport. */
  }
  @media (prefers-color-scheme: dark) {
    .chat { background: #0f172a; color: #e2e8f0; box-shadow: 0 12px 32px rgba(0,0,0,0.5); }
  }
  .chat .header {
    flex-shrink: 0;
    display: flex; align-items: center; justify-content: space-between;
    padding: 10px 12px; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
    font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
    opacity: 0.85; cursor: move; user-select: none;
  }
  .chat .header .close {
    all: unset; cursor: pointer; font-size: 16px; padding: 0 4px; opacity: 0.6;
  }
  .chat .header .close:hover { opacity: 1; }
  .chat .context {
    flex-shrink: 0;
    padding: 8px 12px;
    background: color-mix(in srgb, currentColor 6%, transparent);
    border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent);
    font-size: 11px;
  }
  .chat .context .label { font-weight: 700; opacity: 0.5; letter-spacing: 0.06em; text-transform: uppercase; margin-bottom: 4px; }
  .chat .context .body {
    max-height: 64px; overflow-y: auto;
    line-height: 1.4;
    color: color-mix(in srgb, currentColor 80%, transparent);
  }
  .chat .messages {
    /* flex: 0 1 auto — explicitly DON'T grow. In Chrome, "flex: 1 1 auto"
       inside a flex column whose parent has max-height but no explicit
       height causes the child to claim the entire max-height as available
       space, leaving a giant empty area below the content. Firefox sizes
       to content. Sticking with no-grow keeps both browsers identical:
       messages = content size, clamped between min/max-height below. */
    flex: 0 1 auto;
    max-height: 320px;
    min-height: 80px;
    overflow-y: auto;
    padding: 10px 12px;
    display: flex; flex-direction: column; gap: 8px;
    font-size: 13px; line-height: 1.5;
  }
  .chat .msg { padding: 8px 10px; border-radius: 10px; max-width: 92%; white-space: pre-wrap; word-wrap: break-word; }
  .chat .msg.user {
    align-self: flex-end;
    background: #2563eb; color: white;
  }
  .chat .msg.ai {
    align-self: flex-start;
    background: color-mix(in srgb, currentColor 8%, transparent);
  }
  .chat .msg.ai.loading { font-style: italic; opacity: 0.7; }
  /* Markdown typography — clean, calm, Apple-style. Tight vertical rhythm. */
  .md p { margin: 0 0 6px 0; } .md p:last-child { margin-bottom: 0; }
  .md h1, .md h2, .md h3, .md h4, .md h5, .md h6 { margin: 8px 0 4px; font-weight: 700; line-height: 1.3; }
  .md h1 { font-size: 17px; } .md h2 { font-size: 15px; } .md h3 { font-size: 14px; } .md h4, .md h5, .md h6 { font-size: 13px; }
  .md ul, .md ol { margin: 4px 0 6px; padding-left: 18px; }
  .md li { margin: 2px 0; }
  .md code { font: 12px ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace; background: color-mix(in srgb, currentColor 10%, transparent); padding: 1px 5px; border-radius: 4px; }
  .md pre { margin: 6px 0; padding: 8px 10px; border-radius: 8px; background: color-mix(in srgb, currentColor 7%, transparent); overflow-x: auto; }
  .md pre code { background: transparent; padding: 0; font-size: 11.5px; line-height: 1.5; }
  .md a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .md blockquote { margin: 4px 0; padding: 2px 10px; border-left: 3px solid color-mix(in srgb, currentColor 30%, transparent); opacity: 0.85; }
  .md strong { font-weight: 700; } .md em { font-style: italic; }
  /* User bubbles get higher-contrast inline code on the blue background. */
  .chat .msg.user .md code { background: rgba(255,255,255,0.22); }
  .chat .msg.user .md pre { background: rgba(255,255,255,0.14); }
  .chat form {
    flex-shrink: 0;
    display: flex; gap: 6px;
    padding: 8px 10px;
    border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  }
  .chat form input {
    all: unset; flex: 1 1 auto;
    background: color-mix(in srgb, currentColor 6%, transparent);
    color: inherit;
    padding: 8px 10px; border-radius: 8px; font-size: 13px;
  }
  .chat form input::placeholder { color: color-mix(in srgb, currentColor 50%, transparent); }
  .chat form button {
    all: unset; cursor: pointer;
    background: #2563eb; color: white;
    padding: 8px 14px; border-radius: 8px;
    font-size: 12px; font-weight: 700;
  }
  .chat form button[disabled] { opacity: 0.5; cursor: not-allowed; }
`;

export class SelectionTools {
  constructor({ api, getPlatform, debug = false } = {}) {
    this.api = api;
    this.getPlatform = getPlatform || (() => null);
    this.debug = debug;
    this.host = null;
    this.shadow = null;
    this.root = null;
    this.activeSelection = null;
    this.chatSession = null;
    this._focusedEditor = null;   // currently-focused editable element (for cursor button)
    this._blurTimer = null;
    this._mounted = false;

    this._onSelChange = debounce(() => this._handleSelectionChange(), 80);
    this._onScroll = () => this._reposition();
    this._onKeyDown = (e) => this._handleKeyDown(e);
    // Same shielding for keyup / keypress: if the event originated inside our
    // shadow, stop it from leaking to the page where editors might react.
    this._onKeyShield = (e) => {
      const path = (e.composedPath ? e.composedPath() : []) || [];
      if (this.host && path.includes(this.host)) e.stopImmediatePropagation();
    };
    this._onMouseDown = (e) => this._onOutsideClick(e);
    this._onResize = () => this._reposition();
    this._onFocusIn = (e) => this._handleFocusIn(e);
    this._onFocusOut = (e) => this._handleFocusOut(e);
    this._lastJTap = 0;
  }

  // Escape closes UI. ⌘J J (or Ctrl+J twice within 600ms) opens the global
  // chat. We preventDefault on every Cmd/Ctrl+J so the chord takes priority
  // over Chrome/Firefox's "open Downloads" shortcut. We moved off ⌘P because
  // macOS hooks Cmd+P at the system level for printing — preventDefault
  // sometimes loses the race and the print dialog still appears. Cmd+J has
  // no OS-level binding, so our handler reliably wins. Listener is
  // registered on BOTH window and document (capture) — pages occasionally
  // call stopPropagation at document-capture and would otherwise block us;
  // window-capture fires first so we still see the event.
  _handleKeyDown(e) {
    if (e.__passpartuHandled) return;            // dedupe between window + document
    e.__passpartuHandled = true;

    // Detect events originating INSIDE our shadow DOM (chat input, popup,
    // toolbar). KeyboardEvent is composed:true so events leak out, and page
    // editors (X's Lexical, LinkedIn's contenteditable, Medium, etc.)
    // preventDefault on Backspace / arrow keys / Cmd+A — which would break
    // our chat input. stopImmediatePropagation here keeps the event local:
    // page handlers don't run; the input's default action still fires
    // because we never call preventDefault.
    const path = (e.composedPath ? e.composedPath() : []) || [];
    const fromOurShadow = !!this.host && path.includes(this.host);

    if (e.key === "Escape") {
      this._hideUI();
      if (fromOurShadow) e.stopImmediatePropagation();
      return;
    }
    const k = (e.key || "").toLowerCase();
    const cmd = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
    if (cmd && k === "j") {
      e.preventDefault(); e.stopPropagation();
      const inEditor = !!(e.target && getActiveEditor(e.target));
      this._dlog("⌘J", { meta: e.metaKey, ctrl: e.ctrlKey, target: e.target?.tagName, inEditor, sinceLast: Date.now() - this._lastJTap });
      const now = Date.now();
      if (now - this._lastJTap < 600) {
        this._lastJTap = 0;
        if (this.chatSession) {
          this._dlog("⌘J J → closing global chat");
          this._hideUI();
        } else {
          this._dlog("⌘J J → opening global chat");
          this._openGlobalChat();
        }
        return;
      }
      this._lastJTap = now;
      return;
    }

    // Shadow-originated typing (Backspace, letters, arrows, Cmd+A, etc):
    // shield from page-level handlers but DO NOT preventDefault — the
    // input's default action must still run.
    if (fromOurShadow) e.stopImmediatePropagation();
  }

  _openGlobalChat() {
    this._dlog("_openGlobalChat called", { mounted: this._mounted, hasRoot: !!this.root, hasHost: !!this.host, alreadyChatting: !!this.chatSession });
    if (this.chatSession) {
      this._dlog("_openGlobalChat: already chatting — bringing existing chat forward");
      this._renderChat();
      return;
    }
    if (!this._mounted) {
      this._dlog("_openGlobalChat: not mounted, attaching host");
      this.attach();
    }
    this.activeSelection = {
      text: "",
      range: { getBoundingClientRect: () => null },
      isEditable: false,
      editor: null,
      plainStart: -1, plainEnd: -1,
      sticky: true,
    };
    this.chatSession = {
      messages: [], selectedText: "", contextLabel: null, pending: false,
    };
    // Defer to next tick if the host hasn't been mounted yet (document_start
    // before <body> exists). _renderChat would silently bail on null root.
    if (!this.root) {
      const tryRender = () => {
        if (!this.chatSession) return;
        if (this.root) { this._renderChat(); return; }
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(tryRender);
        else setTimeout(tryRender, 16);
      };
      tryRender();
      return;
    }
    this._renderChat();
    const chatEl = this.root && this.root.querySelector(".chat");
    this._dlog("_openGlobalChat done", {
      chatInRoot: !!chatEl,
      hostConnected: !!(this.host && this.host.isConnected),
      rootChildren: this.root ? this.root.children.length : -1,
    });
  }

  attach() {
    if (this._mounted || typeof document === "undefined") return;
    this._mounted = true;

    // Register all event listeners SYNCHRONOUSLY. These don't need <body> to
    // exist — they attach to document/window. Critical: this must happen
    // before any await so that at document_start our handlers register
    // before the page's scripts get a chance to register theirs.
    document.addEventListener("selectionchange", this._onSelChange);
    document.addEventListener("scroll", this._onScroll, true);
    document.addEventListener("keydown", this._onKeyDown, true);
    document.addEventListener("keyup", this._onKeyShield, true);
    document.addEventListener("keypress", this._onKeyShield, true);
    document.addEventListener("mousedown", this._onMouseDown, true);
    document.addEventListener("focusin", this._onFocusIn, true);
    document.addEventListener("focusout", this._onFocusOut, true);
    if (typeof window !== "undefined") {
      window.addEventListener("resize", this._onResize);
      window.addEventListener("keydown", this._onKeyDown, true);
      window.addEventListener("keyup", this._onKeyShield, true);
      window.addEventListener("keypress", this._onKeyShield, true);
    }

    // Mount the shadow host. document.body may not exist yet at
    // document_start; defer to DOMContentLoaded if so. Render methods
    // (showToolbar / showPopup / renderCursorButton) all early-return when
    // this.root is null, so listeners that fire before mount are safely no-op.
    const mountWhenReady = () => {
      this._mountHost();
      // Re-do the initial activeElement check now that the host is mounted —
      // body may have had an autofocused editor on page load.
      try {
        const active = document.activeElement;
        if (active && active !== document.body && active !== document.documentElement) {
          this._handleFocusIn({ target: active });
        }
      } catch { /* */ }
    };
    if (document.body) mountWhenReady();
    else document.addEventListener("DOMContentLoaded", mountWhenReady, { once: true });
  }

  detach() {
    if (!this._mounted) return;
    this._mounted = false;
    document.removeEventListener("selectionchange", this._onSelChange);
    document.removeEventListener("scroll", this._onScroll, true);
    document.removeEventListener("keydown", this._onKeyDown, true);
    document.removeEventListener("keyup", this._onKeyShield, true);
    document.removeEventListener("keypress", this._onKeyShield, true);
    document.removeEventListener("mousedown", this._onMouseDown, true);
    document.removeEventListener("focusin", this._onFocusIn, true);
    document.removeEventListener("focusout", this._onFocusOut, true);
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this._onResize);
      window.removeEventListener("keydown", this._onKeyDown, true);
      window.removeEventListener("keyup", this._onKeyShield, true);
      window.removeEventListener("keypress", this._onKeyShield, true);
    }
    this._unmountHost();
  }

  _mountHost() {
    // If a previous host element is still in DOM (e.g. our reference was
    // cleared mid-cycle), remove it and start fresh. We use closed shadow
    // (mode: "closed"), so element.shadowRoot is null from outside — we
    // can't recover the shadow tree, only re-create.
    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();
    this.host = document.createElement("div");
    this.host.id = HOST_ID;
    this.host.setAttribute(SENTINEL_ATTR, "true");
    // Use cssText with !important so aggressive page CSS (Medium uses global
    // resets that can match our host) can't hide / re-position us.
    this.host.style.cssText = [
      "position: fixed !important",
      "top: 0 !important",
      "left: 0 !important",
      "right: auto !important",
      "bottom: auto !important",
      "width: 0 !important",
      "height: 0 !important",
      `z-index: ${Z} !important`,
      "pointer-events: none !important",
      "display: block !important",
      "visibility: visible !important",
      "opacity: 1 !important",
      "transform: none !important",
      "margin: 0 !important",
      "padding: 0 !important",
    ].join("; ") + ";";
    this.shadow = this.host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLES;
    this.shadow.appendChild(style);
    this.root = document.createElement("div");
    this.root.className = "root";
    this.shadow.appendChild(this.root);
    document.body.appendChild(this.host);
  }

  _unmountHost() {
    if (this.host) this.host.remove();
    this.host = null; this.shadow = null; this.root = null;
    this.activeSelection = null;
  }

  // ---- Selection tracking ------------------------------------------------

  _handleSelectionChange() {
    // Sticky popups (inline-marker mode) ignore selectionchange. Without this,
    // typing the closing `%` in an editor moves the cursor → selectionchange
    // fires with an empty selection → we'd hide the popup we just opened.
    // Only the selection-driven toolbar reacts to selectionchange; the
    // inline-marker popup is dismissed only by Close/Escape.
    if (this.activeSelection && this.activeSelection.sticky) return;

    const sel = (typeof window !== "undefined" && window.getSelection) ? window.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return this._hideUI();
    let text = "";
    try { text = sel.toString(); } catch { /* */ }
    if (!text || text.trim().length < 2) return this._hideUI();

    const range = sel.getRangeAt(0);

    // Don't react to selections inside our own UI.
    if (this.host && this.host.contains(range.commonAncestorContainer)) return;

    const meta = this._describeSelection(range, text);
    this.activeSelection = meta;
    this._showToolbar();
  }

  _describeSelection(range, text) {
    // Find the editor (textarea / input / contenteditable) that holds the
    // selection, if any. Anchor for editor lookup is the common ancestor.
    const anchor = range.startContainer.nodeType === 3
      ? range.startContainer.parentElement
      : range.startContainer;
    const editor = getActiveEditor(anchor);
    const isEditable = !!editor;

    // Plain-text offsets so we can call editor.replaceRange later.
    let plainStart = -1, plainEnd = -1;
    if (editor) {
      if (editor.kind === "text-input") {
        plainStart = editor.el.selectionStart ?? -1;
        plainEnd = editor.el.selectionEnd ?? -1;
      } else {
        // contenteditable — convert (node, offset) to plain offsets using the
        // editor's own offset model.
        plainStart = editorInternals.plainOffsetTo(editor.root, range.startContainer, range.startOffset);
        plainEnd = editorInternals.plainOffsetTo(editor.root, range.endContainer, range.endOffset);
      }
    }
    return { text, range, isEditable, editor, plainStart, plainEnd };
  }

  // ---- Toolbar -----------------------------------------------------------

  _showToolbar() {
    if (!this.root || !this.activeSelection) return;
    this.root.innerHTML = "";
    const tb = document.createElement("div");
    tb.className = "toolbar";

    // Critical: clicking a button in shadow DOM still clears the page's text
    // selection (browser default behavior on mousedown anywhere). When the
    // selection clears, our selectionchange handler fires _hideUI which wipes
    // activeSelection BEFORE our click handler runs. preventDefault on the
    // mousedown stops the focus shift and the selection survives.
    tb.addEventListener("mousedown", (e) => e.preventDefault());

    const brand = document.createElement("span");
    brand.className = "brand";
    brand.textContent = "% Passpartu";
    tb.appendChild(brand);

    for (const action of SELECTION_ACTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = action.label;
      btn.dataset.actionId = action.id;
      btn.addEventListener("click", () => this._onClickAction(action));
      tb.appendChild(btn);
    }

    this.root.appendChild(tb);
    this._positionFloating(tb, this.activeSelection.range);
  }

  _onClickAction(action) {
    // The user committed to this action — make the activeSelection sticky so
    // any stray selectionchange / mousedown can't kill the popup mid-flow.
    if (this.activeSelection) this.activeSelection.sticky = true;
    if (action.chatMode) return this._openChat();
    this._runAction(action, null);
  }

  // (the previous "Ask…" inline-form path was deprecated — Ask now opens
  //  a multi-turn chat directly via _openChat, controlled by action.chatMode.)

  // ---- Action runner -----------------------------------------------------

  async _runAction(action, customPrompt) {
    const sel = this.activeSelection;
    if (!sel) return;
    this._showResultPopup(action, "[...ai writing...]", { isLoading: true });
    try {
      const answer = await this._sendToBackground(action, sel.text, customPrompt);
      this._showResultPopup(action, answer, { isLoading: false });
    } catch (err) {
      this._showResultPopup(action, `[Passpartu error: ${err && err.message ? err.message : err}]`, { isLoading: false, isError: true });
    }
  }

  _sendToBackground(action, selection, customPrompt) {
    return new Promise((resolve, reject) => {
      if (!this.api || !this.api.runtime || !this.api.runtime.sendMessage) {
        return reject(new Error(STALE_CONTEXT_MSG));
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error("request timed out")); }
      }, 60_000);
      const msg = {
        type: "passpartu:selection",
        actionId: action.id,
        selection,
        customPrompt,
        host: typeof location !== "undefined" ? location.hostname : "",
        platform: platformInfo(this.getPlatform()),
      };
      try {
        this.api.runtime.sendMessage(msg, (resp) => {
          if (settled) return;
          settled = true; clearTimeout(timer);
          if (this.api.runtime.lastError) return reject(new Error(friendlyRuntimeError(this.api.runtime.lastError.message)));
          if (!resp) return reject(new Error("no response from background"));
          if (!resp.ok) return reject(new Error(resp.error || "background error"));
          resolve(resp.answer);
        });
      } catch (err) {
        if (settled) return;
        settled = true; clearTimeout(timer);
        reject(new Error(friendlyRuntimeError(err && err.message ? err.message : String(err))));
      }
    });
  }

  // ---- Result popup ------------------------------------------------------

  _showResultPopup(action, body, { isLoading = false, isError = false, copied = false } = {}) {
    if (!this.root || !this.activeSelection) return;
    this.root.innerHTML = "";
    const popup = document.createElement("div");
    popup.className = "popup";
    popup.addEventListener("mousedown", (e) => e.preventDefault());

    const header = document.createElement("div");
    header.className = "header";
    header.textContent = `Passpartu — ${action.label}`;
    header.title = "Drag to move";

    // Status banner: when we auto-copied, tell the user to paste with the OS
    // hotkey. This is the smoothest possible Medium UX (one keystroke).
    let banner = null;
    if (copied && !isLoading && !isError) {
      banner = document.createElement("div");
      banner.className = "banner";
      const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || "");
      banner.textContent = `Copied to clipboard — paste with ${isMac ? "⌘V" : "Ctrl+V"} to replace your %query%.`;
    }

    const bodyEl = document.createElement("div");
    bodyEl.className = "body md" + (isLoading ? " loading" : "");
    if (isLoading) bodyEl.textContent = body; else renderMarkdown(body, bodyEl);

    const footer = document.createElement("div");
    footer.className = "footer";

    if (!isLoading && !isError) {
      // Explain (and any future popup-mode action with chatFollowup) → "Ask
      // more in chat" instead of Copy. Clicking transitions to the chat with
      // the action label as turn 0 and the answer pre-filled as turn 1.
      if (action.chatFollowup) {
        const chatBtn = document.createElement("button");
        chatBtn.type = "button";
        chatBtn.textContent = "Ask more in chat";
        chatBtn.className = "primary";
        chatBtn.addEventListener("click", () => this._openChatFromAction({ action, answer: body }));
        footer.appendChild(chatBtn);
      } else {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.textContent = copied ? "Copy again" : "Copy";
        copyBtn.addEventListener("click", () => this._copyToClipboard(body));
        footer.appendChild(copyBtn);
      }
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "Close";
    closeBtn.addEventListener("click", () => this._hideUI());
    footer.appendChild(closeBtn);

    popup.appendChild(header);
    if (banner) popup.appendChild(banner);
    popup.appendChild(bodyEl);
    popup.appendChild(footer);
    this.root.appendChild(popup);
    const sel = this.activeSelection;
    if (sel?.size) { popup.style.width = `${sel.size.w}px`; popup.style.height = `${sel.size.h}px`; }
    if (sel?.position) { popup.style.left = `${sel.position.left}px`; popup.style.top = `${sel.position.top}px`; }
    else this._positionFloating(popup, sel.range);
    makeDraggable(popup, header, (left, top) => {
      if (this.activeSelection) {
        this.activeSelection.userMoved = true;
        this.activeSelection.position = { left, top };
      }
    });
    makeResizable(popup, ["left", "right", "bottom"], 320, 160, (w, h, l, top) => {
      if (this.activeSelection) {
        this.activeSelection.userMoved = true;
        this.activeSelection.size = { w, h };
        this.activeSelection.position = { left: l, top };
      }
    });
  }

  async _copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  // ---- Positioning -------------------------------------------------------

  _positionFloating(el, range) {
    el.style.visibility = "hidden";
    const place = () => {
      const elRect = el.getBoundingClientRect();
      const margin = 24;
      const vw = (typeof window !== "undefined" ? window.innerWidth : 800);
      const vh = (typeof window !== "undefined" ? window.innerHeight : 600);

      let anchor = null;
      try { anchor = range && range.getBoundingClientRect && range.getBoundingClientRect(); } catch { /* */ }

      let top, left;
      const hasAnchor = anchor && (anchor.width > 0 || anchor.height > 0 || anchor.top !== 0 || anchor.left !== 0);
      if (hasAnchor) {
        top = anchor.bottom + margin;
        left = anchor.left + (anchor.width / 2) - (elRect.width / 2);
        if (top + elRect.height > vh - margin) {
          top = anchor.top - elRect.height - margin;
        }
      } else {
        // No anchor (or detached Range / 0×0 rect on heavy-DOM-churn editors
        // like Medium). Center in viewport so the popup is always visible.
        top = (vh - elRect.height) / 2;
        left = (vw - elRect.width) / 2;
      }

      const maxLeft = vw - elRect.width - margin;
      left = Math.max(margin, Math.min(left, maxLeft));
      const maxTop = vh - elRect.height - margin;
      top = Math.max(margin, Math.min(top, maxTop));

      el.style.top = `${top}px`;
      el.style.left = `${left}px`;
      el.style.visibility = "visible";
      if (typeof console !== "undefined" && this.debug) {
        // eslint-disable-next-line no-console
        console.log("%c[Passpartu]", "color:#22d3ee;font-weight:700", "popup positioned", { top, left, vw, vh, hasAnchor });
      }
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(place);
    else place();
  }

  _reposition() {
    if (!this.root) return;
    const cur = this.root.querySelector(".cursor-btn");
    if (cur) { this._positionCursorButton(cur); return; }
    if (!this.activeSelection) return;
    // If the user has dragged the panel manually, don't fight them on scroll
    // / resize — leave it pinned at its dragged position.
    if (this.activeSelection.userMoved) return;
    const ui = this.root.querySelector(".toolbar, .popup, .chat");
    if (!ui) return;
    this._positionFloating(ui, this.activeSelection.range);
  }

  // ---- Outside-click handling --------------------------------------------

  _onOutsideClick(e) {
    if (!this.host) return;
    // Sticky popups (inline-marker mode) survive outside clicks — the user
    // very likely needs to click into the editor to paste the answer over
    // their %query%, and we don't want to dismiss the popup before they do.
    if (this.activeSelection && this.activeSelection.sticky) return;
    const path = typeof e.composedPath === "function" ? e.composedPath() : [];
    for (const n of path) if (n === this.host) return;
    setTimeout(() => {
      const sel = window.getSelection ? window.getSelection() : null;
      const text = sel ? sel.toString() : "";
      if (!text || text.trim().length < 2) this._hideUI();
    }, 0);
  }

  // ---- Cursor button (Grammarly-style) -----------------------------------

  _handleFocusIn(e) {
    if (this._blurTimer) { clearTimeout(this._blurTimer); this._blurTimer = null; }
    const t = e.target;
    if (!t || (this.host && this.host.contains(t))) return; // focus inside our shadow
    const editor = getActiveEditor(t);
    if (!editor) { this._dlog("focusin: no editor", t.tagName, t.getAttribute && t.getAttribute("contenteditable")); this._focusedEditor = null; this._maybeHideCursorButton(); return; }
    // Policy: <textarea> and contenteditable are always long-form writing
    // surfaces — show the button regardless of current rect (the editor may
    // not yet be laid out; we retry positioning on next frame). Only skip
    // tiny single-line <input> fields (search boxes / form fields under
    // ~240px wide).
    if (editor.kind === "text-input" && editor.el && editor.el.tagName === "INPUT") {
      const r = editor.el.getBoundingClientRect();
      if (r.width < 240) { this._dlog("focusin: input too small", { w: r.width }); this._focusedEditor = null; this._maybeHideCursorButton(); return; }
    }
    this._focusedEditor = editor;
    this._dlog("focusin: editor accepted", editor.kind, t.tagName);
    if (this.activeSelection || this.chatSession) return; // a popup is up
    this._renderCursorButton();
  }

  _dlog(...args) { if (this.debug && typeof console !== "undefined") console.log("%c[Passpartu]", "color:#22d3ee;font-weight:700", ...args); }

  _handleFocusOut(_e) {
    // Defer the hide so focus can move into our shadow (chat input, button)
    // without flashing the button off and on.
    if (this._blurTimer) clearTimeout(this._blurTimer);
    this._blurTimer = setTimeout(() => {
      const active = typeof document !== "undefined" ? document.activeElement : null;
      if (active && this.host && this.host.contains(active)) return;
      const stillEditor = active ? getActiveEditor(active) : null;
      if (stillEditor) { this._focusedEditor = stillEditor; this._renderCursorButton(); return; }
      this._focusedEditor = null;
      this._maybeHideCursorButton();
    }, 80);
  }

  _renderCursorButton() {
    if (!this.root || !this._focusedEditor) return;
    if (this.activeSelection || this.chatSession) return; // popup/toolbar/chat owns the root
    this.root.innerHTML = "";
    const btn = document.createElement("div");
    btn.className = "cursor-btn";
    btn.setAttribute("role", "button");
    btn.setAttribute("aria-label", "Ask Passpartu");
    btn.title = "Ask Passpartu about your draft";
    btn.textContent = "%";
    // mousedown.preventDefault keeps the editor focused (Apple-style: the
    // user's cursor stays exactly where it was).
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => this._openChatFromCursor());
    this.root.appendChild(btn);
    this._positionCursorButton(btn);
  }

  _positionCursorButton(btn, retries = 5) {
    const ed = this._focusedEditor; if (!ed) return;
    const root = ed.root || ed.el;
    let r; try { r = root.getBoundingClientRect(); } catch { r = null; }
    // Modal-mounted editors (X.com tweet composer in a dialog, LinkedIn share
    // box) may report a 0×0 rect for a frame or two while they animate in.
    // Retry on the next animation frame instead of placing the button at the
    // viewport corner.
    if (!r || (r.width === 0 && r.height === 0)) {
      if (retries > 0 && typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => this._positionCursorButton(btn, retries - 1));
        return;
      }
      this._dlog("button position: rect is 0; giving up after retries");
      return;
    }
    const m = 10, size = 36;
    const vw = (typeof window !== "undefined" ? window.innerWidth : 800);
    const vh = (typeof window !== "undefined" ? window.innerHeight : 600);
    const left = Math.min(Math.max(m, r.right - size - m), vw - size - m);
    const top = Math.min(Math.max(m, r.bottom - size - m), vh - size - m);
    btn.style.left = `${left}px`;
    btn.style.top = `${top}px`;
    this._dlog("button positioned", { left, top, editor: { right: Math.round(r.right), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) } });
  }

  _maybeHideCursorButton() {
    if (!this.root) return;
    if (this.activeSelection || this.chatSession) return;
    // If the only thing in root is the cursor button, clear it.
    const cur = this.root.querySelector(".cursor-btn");
    if (cur) this.root.innerHTML = "";
  }

  _openChatFromCursor() {
    const ed = this._focusedEditor; if (!ed) return;
    const text = ed.getText() || "";
    const root = ed.root || ed.el;
    this.activeSelection = {
      text,
      range: { getBoundingClientRect: () => root.getBoundingClientRect() },
      isEditable: true,
      editor: ed,
      plainStart: -1, plainEnd: -1,
      sticky: true,
    };
    this.chatSession = {
      messages: [],
      selectedText: text,
      contextLabel: "Your draft",
      pending: false,
    };
    this._renderChat();
  }

  // ---- Chat popup --------------------------------------------------------

  _openChat() {
    const sel = this.activeSelection;
    if (!sel) return;
    const selectedText = sel.text || "";
    this.activeSelection = { ...sel, sticky: true };
    this.chatSession = { messages: [], selectedText, pending: false };
    this._renderChat();
  }

  // Continue a one-shot action (e.g. Explain) inside the chat. The action's
  // label becomes the user's first turn and the existing answer becomes the
  // assistant's first reply, so the user can ask follow-ups without redoing
  // the request.
  _openChatFromAction({ action, answer }) {
    const sel = this.activeSelection;
    if (!sel) return;
    this.activeSelection = { ...sel, sticky: true };
    this.chatSession = {
      messages: [
        { role: "user", content: action.label },
        { role: "assistant", content: answer },
      ],
      selectedText: sel.text || "",
      pending: false,
    };
    this._renderChat();
  }

  _renderChat() {
    if (!this.root || !this.chatSession) { this._dlog("_renderChat aborted", { hasRoot: !!this.root, hasSession: !!this.chatSession }); return; }
    this._dlog("_renderChat", { msgs: this.chatSession.messages.length, hasContext: !!this.chatSession.selectedText, sticky: this.activeSelection?.sticky });
    this.root.innerHTML = "";
    const session = this.chatSession;

    const wrap = document.createElement("div");
    wrap.className = "chat";
    // Same trick as the toolbar: stop the click from clearing the page's
    // selection. We exempt the input field so typing still focuses it.
    wrap.addEventListener("mousedown", (e) => {
      const path = typeof e.composedPath === "function" ? e.composedPath() : [];
      const onInput = path.some((n) => n && n.tagName === "INPUT");
      if (!onInput) e.preventDefault();
    });

    // Header
    const header = document.createElement("div");
    header.className = "header";
    const title = document.createElement("span");
    title.textContent = "Passpartu — Ask";
    header.appendChild(title);
    const close = document.createElement("button");
    close.className = "close";
    close.setAttribute("aria-label", "Close");
    close.textContent = "×";
    close.addEventListener("click", () => this._hideUI());
    header.appendChild(close);

    // Selected-text context preview — omitted entirely for the global chat
    // (no selection / no draft), keeping that UI as a clean "ask anything" pane.
    let ctx = null;
    if (session.selectedText && String(session.selectedText).trim()) {
      ctx = document.createElement("div");
      ctx.className = "context";
      const ctxLabel = document.createElement("div");
      ctxLabel.className = "label";
      ctxLabel.textContent = session.contextLabel || "Selected text";
      const ctxBody = document.createElement("div");
      ctxBody.className = "body";
      ctxBody.textContent = truncatePreview(session.selectedText, 320);
      ctx.appendChild(ctxLabel);
      ctx.appendChild(ctxBody);
    }

    // Messages — AI replies render as markdown (bold/lists/code/links); user
    // messages stay plain text so we never re-interpret what the user typed.
    const messagesEl = document.createElement("div");
    messagesEl.className = "messages";
    for (const m of session.messages) {
      const msg = document.createElement("div");
      msg.className = "msg " + (m.role === "user" ? "user" : "ai");
      if (m.loading) msg.classList.add("loading");
      if (m.role === "assistant" && !m.loading) {
        const md = document.createElement("div"); md.className = "md";
        renderMarkdown(m.content, md); msg.appendChild(md);
      } else { msg.textContent = m.content; }
      messagesEl.appendChild(msg);
    }
    if (session.messages.length === 0) {
      const hint = document.createElement("div");
      hint.className = "msg ai loading";
      hint.textContent = session.selectedText
        ? "Ask anything about the selected text. Follow-ups stay in this chat."
        : "Ask anything. Follow-ups stay in this chat.";
      messagesEl.appendChild(hint);
    }

    // Input form
    const form = document.createElement("form");
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = "Ask anything…";
    input.autocomplete = "off";
    if (session.pending) input.disabled = true;
    const send = document.createElement("button");
    send.type = "submit";
    send.textContent = "Send";
    if (session.pending) send.disabled = true;
    form.appendChild(input);
    form.appendChild(send);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text || session.pending) return;
      input.value = "";
      this._chatSend(text);
    });

    wrap.appendChild(header);
    if (ctx) wrap.appendChild(ctx);
    wrap.appendChild(messagesEl);
    wrap.appendChild(form);
    this.root.appendChild(wrap);
    // Restore size/position if the user previously dragged or resized this
    // session — re-renders (each new turn) would otherwise lose them.
    const sel = this.activeSelection;
    if (sel?.size) { wrap.style.width = `${sel.size.w}px`; wrap.style.height = `${sel.size.h}px`; }
    if (sel?.position) {
      // Clamp restored position so a previously off-screen drag doesn't keep
      // the panel hidden under browser chrome (e.g. Chrome's bookmarks bar).
      const margin = 24;
      const left = Math.max(margin, sel.position.left);
      const top = Math.max(margin, sel.position.top);
      wrap.style.left = `${left}px`;
      wrap.style.top = `${top}px`;
    }
    makeDraggable(wrap, header, (left, top) => {
      if (this.activeSelection) {
        this.activeSelection.userMoved = true;
        this.activeSelection.position = { left, top };
      }
    });
    makeResizable(wrap, ["left", "right", "bottom"], 320, 200, (w, h, l, top) => {
      if (this.activeSelection) {
        this.activeSelection.userMoved = true;
        this.activeSelection.size = { w, h };
        this.activeSelection.position = { left: l, top };
      }
    });

    // Scroll messages to bottom and focus input.
    messagesEl.scrollTop = messagesEl.scrollHeight;
    setTimeout(() => { try { input.focus(); } catch { /* */ } }, 0);

    // Position the chat — but ONLY if the user hasn't already dragged or
    // resized it. If they have, sel.position was applied above and must not
    // be clobbered by the auto-anchor recomputation on every new turn.
    if (this.activeSelection && !sel?.position) {
      this._positionFloating(wrap, this.activeSelection.range);
    }
  }

  async _chatSend(userText) {
    if (!this.chatSession) return;
    const session = this.chatSession;
    session.messages.push({ role: "user", content: userText });
    session.messages.push({ role: "assistant", content: "thinking…", loading: true });
    session.pending = true;
    this._renderChat();

    try {
      const answer = await this._chatRequest(session);
      // Replace the trailing "thinking…" placeholder with the real answer.
      session.messages[session.messages.length - 1] = { role: "assistant", content: answer };
    } catch (err) {
      session.messages[session.messages.length - 1] = {
        role: "assistant",
        content: `[Passpartu error: ${(err && err.message) || err}]`,
      };
    } finally {
      session.pending = false;
      this._renderChat();
    }
  }

  _chatRequest(session) {
    return new Promise((resolve, reject) => {
      if (!this.api || !this.api.runtime || !this.api.runtime.sendMessage) {
        return reject(new Error(STALE_CONTEXT_MSG));
      }
      // 60-second timeout so a dead background or hung worker can't leave the
      // chat input disabled forever (pending=true clears in _chatSend's
      // finally — that finally only runs if this promise settles).
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error("chat request timed out")); }
      }, 60_000);
      const outbound = session.messages
        .filter((m) => !m.loading)
        .map((m) => ({ role: m.role, content: m.content }));
      const msg = {
        type: "passpartu:chat",
        messages: outbound,
        selectedText: session.selectedText,
        host: typeof location !== "undefined" ? location.hostname : "",
        platform: platformInfo(this.getPlatform()),
      };
      try {
        this.api.runtime.sendMessage(msg, (resp) => {
          if (settled) return;
          settled = true; clearTimeout(timer);
          if (this.api.runtime.lastError) return reject(new Error(friendlyRuntimeError(this.api.runtime.lastError.message)));
          if (!resp) return reject(new Error("no response from background"));
          if (!resp.ok) return reject(new Error(resp.error || "background error"));
          resolve(resp.answer);
        });
      } catch (err) {
        if (settled) return;
        settled = true; clearTimeout(timer);
        reject(new Error(friendlyRuntimeError(err && err.message ? err.message : String(err))));
      }
    });
  }

  _hideUI() {
    if (this.root) this.root.innerHTML = "";
    this.activeSelection = null;
    this.chatSession = null;
    // Re-show the cursor button if an editor is still focused — this keeps the
    // Grammarly-style affordance visible after the user closes a popup/chat.
    if (this._focusedEditor) this._renderCursorButton();
  }

  // Public: render a result popup not tied to a selection. Used by the
  // inline-marker flow on platforms in popup mode (Medium), where we never
  // touch the editor DOM — we auto-copy the answer to the clipboard and show
  // a "paste with Cmd+V" prompt.
  //
  // The caller passes a FROZEN anchorRect (a snapshot taken at fire time),
  // not a live Range — heavy-DOM-churn editors (Medium) detach Ranges so
  // getBoundingClientRect() returns a 0x0 rect that drops the popup off-screen.
  //
  // Returns a controller with { showLoading, showAnswer, showError, close }.
  showAnsweringPopup({ label = "Answer", anchorRect = null, anchorEl = null, autoCopy = true, sticky = true } = {}) {
    if (!this._mounted) this.attach();
    const rect = freezeAnchorRect(anchorRect, anchorEl);
    this.activeSelection = {
      text: "",
      range: rectToRangeLike(rect),
      isEditable: false,
      editor: null,
      plainStart: -1,
      plainEnd: -1,
      // Sticky: don't auto-hide on selectionchange / outside-click. The
      // inline-marker popup must survive the user moving their cursor (which
      // happens automatically when typing the closing %) and clicking back
      // into the editor to paste.
      sticky,
    };
    const action = { id: "_inline-answer", label, resultMode: "popup" };
    this._showResultPopup(action, "[...ai writing...]", { isLoading: true });
    return {
      showLoading: () => this._showResultPopup(action, "[...ai writing...]", { isLoading: true }),
      showAnswer: async (text) => {
        let copied = false;
        if (autoCopy) {
          copied = await this._copyToClipboard(text);
        }
        this._showResultPopup(action, text, { isLoading: false, copied });
      },
      showError: (msg) => this._showResultPopup(action, `[Passpartu error: ${msg}]`, { isLoading: false, isError: true }),
      close: () => this._hideUI(),
    };
  }
}

function freezeAnchorRect(rect, el) {
  if (rect && (rect.width > 0 || rect.height > 0 || rect.left || rect.top)) {
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
  }
  if (el && typeof el.getBoundingClientRect === "function") {
    try {
      const r = el.getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) {
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      }
    } catch { /* */ }
  }
  return null; // signal "no anchor" — positioning falls back to viewport center
}

function rectToRangeLike(rect) {
  // The positioning code expects something with .getBoundingClientRect. When
  // we have no rect, return null and the positioner falls back to center.
  if (!rect) return { getBoundingClientRect: () => null };
  return { getBoundingClientRect: () => rect };
}

// ---- Helpers --------------------------------------------------------------

function debounce(fn, ms) {
  let t = null;
  return function (...args) {
    if (t) clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms);
  };
}

function truncatePreview(s, n) {
  if (!s) return "";
  const cleaned = s.replace(/\s+/g, " ").trim();
  return cleaned.length > n ? cleaned.slice(0, n) + "…" : cleaned;
}

// makeDraggable: header.mousedown → drag `panel` by left/top delta. `onChange`
// fires on every position update (after the first 2px of movement, so a click
// on the close button doesn't count as a drag).
function makeDraggable(panel, handle, onChange) {
  if (!panel || !handle) return;
  let drag = null, fired = false;
  handle.addEventListener("mousedown", (e) => {
    if (e.target && e.target.tagName === "BUTTON") return; // skip the close-X
    e.preventDefault(); e.stopPropagation();
    const r = panel.getBoundingClientRect();
    drag = { sx: e.clientX, sy: e.clientY, l: r.left, t: r.top };
    fired = false;
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  });
  function onMove(ev) {
    if (!drag) return;
    const dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy;
    let left = drag.l + dx, top = drag.t + dy;
    // Clamp to viewport so the user can't drag the panel off-screen — the
    // header (drag handle) must stay reachable and the panel must stay clear
    // of browser chrome like Chrome's bookmarks bar.
    const margin = 24;
    const vw = (typeof window !== "undefined" ? window.innerWidth : 800);
    const vh = (typeof window !== "undefined" ? window.innerHeight : 600);
    const r = panel.getBoundingClientRect();
    const maxLeft = vw - r.width - margin;
    const maxTop = vh - r.height - margin;
    left = Math.max(margin, Math.min(left, Math.max(margin, maxLeft)));
    top = Math.max(margin, Math.min(top, Math.max(margin, maxTop)));
    if (!fired && (Math.abs(dx) + Math.abs(dy)) >= 2) fired = true;
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    if (fired && onChange) onChange(left, top);
  }
  function onUp() {
    drag = null;
    document.removeEventListener("mousemove", onMove);
    document.removeEventListener("mouseup", onUp);
  }
}
// makeResizable: appends invisible drag handles to `panel` for the given
// edges, each adjusting width/height (and left for the left edge so the
// right edge stays anchored). `onResize(width, height, left, top)` fires
// during the drag so the caller can persist dimensions across re-renders.
function makeResizable(panel, edges = ["left", "right", "bottom"], minW = 280, minH = 160, onResize) {
  if (!panel) return;
  for (const edge of edges) {
    const h = document.createElement("div");
    h.className = `resize-handle resize-${edge}`;
    panel.appendChild(h);
    h.addEventListener("mousedown", (e) => {
      e.preventDefault(); e.stopPropagation();
      const r = panel.getBoundingClientRect();
      const start = { x: e.clientX, y: e.clientY, w: r.width, h: r.height, l: r.left, t: r.top };
      const onMove = (ev) => {
        const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
        let w = start.w, hgt = start.h, l = start.l, top = start.t;
        if (edge === "right")  w = Math.max(minW, start.w + dx);
        if (edge === "left")   { w = Math.max(minW, start.w - dx); l = start.l + (start.w - w); }
        if (edge === "bottom") hgt = Math.max(minH, start.h + dy);
        panel.style.width = `${w}px`;
        panel.style.height = `${hgt}px`;
        panel.style.left = `${l}px`;
        panel.style.top = `${top}px`;
        if (onResize) onResize(w, hgt, l, top);
      };
      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
      };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    });
  }
}

// Exported for tests.
export const _internals = { makeDraggable, makeResizable };
