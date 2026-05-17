// Content script — injected into every page.
//
// Lifecycle:
//   - Listen globally for `keydown` (capture phase).
//   - When the user presses plain Enter inside an editor with an open
//     `%query` before the cursor, intercept Enter and fire. Otherwise Enter
//     passes through to the page's editor as normal.
//   - Trigger handler: insert a unique sentinel in place of the matched range,
//     send the query to the background script, and swap the sentinel for the
//     answer when it returns.

import { findOpenQuery } from "./parser.js";
import { getActiveEditor, _internals as editorInternals } from "./editor.js";
import { runReplacement } from "./replacer.js";
import { detectPlatform, resolveEditorRoot, platformInfo, inlineReplaceMode } from "./platforms.js";
import { SelectionTools } from "./selection-tools.js";
import { dedupeDecision } from "./dedupe.js";

const api = globalThis.browser ?? globalThis.chrome;

// Per-page mutable state.
const state = {
  enabled: true,
  debug: true, // verbose console logs while we're proving it works
  platform: detectPlatform(location.hostname),
  inFlight: new WeakSet(), // editor roots currently waiting on a response
  // Dedupe per editor root: on popup-mode platforms (e.g. Medium) we don't
  // touch the editor DOM, so the `%query` stays in place — a second Enter
  // would re-fire the same match. Record { start, end, query } at fire time
  // and skip identical re-fires until the query changes.
  lastFire: new WeakMap(),
};

const LOG_TAG = "%c[Passpartu]";
const LOG_STYLE = "color:#22d3ee;font-weight:700";

function log(...args) {
  if (!state.debug) return;
  // eslint-disable-next-line no-console
  console.log(LOG_TAG, LOG_STYLE, ...args);
}
function logWarn(...args) {
  // eslint-disable-next-line no-console
  console.warn(LOG_TAG, LOG_STYLE, ...args);
}

// SYNCHRONOUS SETUP — runs at module load, with no awaits, so our
// capture-phase listener is registered BEFORE the page's own scripts can
// register theirs. With manifest run_at: document_start + this synchronous
// path, our listener is always first in capture order, which means
// preventDefault on Enter actually shields the keypress from page handlers
// (e.g. Discord/Slack's "Enter sends message" shortcut).
document.addEventListener("keydown", onKeyDown, true);
state.selectionTools = new SelectionTools({
  api,
  getPlatform: () => state.platform,
  debug: state.debug,
});
state.selectionTools.attach();
hydrateState();

async function hydrateState() {
  try {
    const stored = await api.storage.local.get(["settings", "apiKey"]);
    const s = stored?.settings || {};
    state.enabled = s.enabled !== false;
    if (typeof s.debug === "boolean") state.debug = s.debug;
    log("loaded", {
      hostname: location.hostname,
      platform: state.platform?.id || "(generic)",
      enabled: state.enabled,
      apiKey: stored?.apiKey ? "(set)" : "(MISSING — set in options)",
    });
  } catch (err) {
    logWarn("hydrate failed:", err);
  }
  api.storage?.onChanged?.addListener?.((changes) => {
    if (changes.settings?.newValue) {
      const s = changes.settings.newValue;
      state.enabled = s.enabled !== false;
      if (typeof s.debug === "boolean") {
        state.debug = s.debug;
        if (state.selectionTools) state.selectionTools.debug = s.debug;
      }
      log("settings changed", s);
    }
  });
}

function onKeyDown(ev) {
  if (!state.enabled) return;
  // Skip events that originate inside our own UI (chat input, popup buttons).
  // keydown is composed:true and bubbles out of shadow DOM with target
  // retargeted to our host. Without this guard, pressing Enter in our chat
  // input would try to trigger inline-replacement on the chat input itself.
  if (isFromOurShadow(ev)) return;

  // Only intercept plain Enter. Shift+Enter stays a soft newline, Cmd/Ctrl/
  // Alt+Enter pass through to the page's own shortcuts.
  if (ev.key !== "Enter") return;
  if (ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  // IME composition: pressing Enter to confirm a CJK candidate must not fire.
  if (ev.isComposing || ev.keyCode === 229) return;

  const target = effectiveTarget(ev);
  const editor = getActiveEditor(target);
  if (!editor) return;
  const cursor = editor.getCursor();
  if (cursor < 0) return;
  const text = editor.getText();
  const match = findOpenQuery(text, cursor);
  if (!match) return; // no open %query — let Enter through to the editor

  const root = editor.root || editor.el;
  const decision = dedupeDecision(root ? state.lastFire.get(root) : null, match);
  if (decision.clearLast && root) state.lastFire.delete(root);
  if (!decision.fire) {
    log("enter fire skipped — same marker already fired");
    ev.preventDefault();
    ev.stopPropagation();
    return;
  }
  if (root && decision.record) state.lastFire.set(root, decision.record);

  ev.preventDefault();
  ev.stopPropagation();
  log("enter fire match", match);
  fire(target, editor, match, "enter");
}

// True when `ev` originated inside our SelectionTools shadow host. Both
// `input` and `keydown` are composed:true and bubble out of shadow DOM with
// `event.target` retargeted to the host — so we can't trust `event.target`
// alone. composedPath() exposes the real propagation chain including the
// shadow nodes, which is what we check here.
function isFromOurShadow(ev) {
  const tools = state.selectionTools;
  if (!tools || !tools.host) return false;
  const path = typeof ev.composedPath === "function" ? ev.composedPath() : null;
  if (path) return path.includes(tools.host);
  // Fallback for environments without composedPath: use the retargeted
  // event.target — if it's our host (or a descendant), the event came from us.
  const t = ev.target;
  return !!t && (t === tools.host || (typeof tools.host.contains === "function" && tools.host.contains(t)));
}

function effectiveTarget(ev) {
  // composedPath() handles shadow DOM (Slack, Reddit, etc.).
  const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
  for (const node of path) {
    if (node && node.nodeType === 1 && (node.isContentEditable || node.tagName === "TEXTAREA" || node.tagName === "INPUT")) {
      return resolveEditorRoot(node, state.platform);
    }
  }
  const t = ev.target;
  return resolveEditorRoot(t, state.platform);
}

function fire(target, editor, match, source) {
  const root = editor.root || editor.el;
  if (root && state.inFlight.has(root)) {
    log("fire skipped — already in flight on this editor");
    return;
  }
  if (root) state.inFlight.add(root);
  const ctx = editor.getContext(match.start, match.end);
  const mode = inlineReplaceMode(state.platform);
  log("fire", {
    source,
    query: match.query,
    range: [match.start, match.end],
    mode,
    platform: state.platform?.id,
    contextBefore: ctx.before.length,
    contextAfter: ctx.after.length,
  });

  if (mode === "popup") {
    // Last-resort safe path: never touch the page's DOM.
    firePopupMode(target, editor, match, ctx, root);
    return;
  }

  if (mode === "trusted-only") {
    // Medium-class editors: try execCommand exclusively (only path that emits
    // isTrusted=true events the editor accepts). On failure, fall back to
    // popup so the user can copy/paste manually.
    fireTrustedOnly(target, editor, match, ctx, root);
    return;
  }

  // Default direct-replace path.
  const promise = sendQuery(match.query, ctx)
    .then((answer) => { log("answer received", { length: answer?.length, preview: (answer || "").slice(0, 80) }); return answer; })
    .catch((err) => { logWarn("LLM call failed:", err.message); throw err; });
  runReplacement(target, match, promise)
    .then((res) => log("replacement done", res))
    .catch((err) => logWarn("replacement failed:", err))
    .finally(() => { if (root) state.inFlight.delete(root); });
}

function fireTrustedOnly(target, editor, match, ctx, root) {
  // Insert a sentinel via the trusted path so the user gets immediate visual
  // feedback. If sentinel insertion fails, immediately fall back to popup.
  const SENTINEL = "[...ai writing...]";
  const inserted = editor.replaceRangeTrusted
    ? editor.replaceRangeTrusted(match.start, match.end, SENTINEL)
    : false;
  if (!inserted) {
    log("trusted-only insert failed; falling back to popup mode");
    firePopupMode(target, editor, match, ctx, root);
    return;
  }
  log("trusted-only sentinel inserted");
  sendQuery(match.query, ctx)
    .then((answer) => {
      log("trusted-only answer received", { length: answer?.length });
      // Find the sentinel in the current editor text and swap via the trusted
      // path. If the sentinel was lost (user edited it away or editor
      // re-rendered), open a popup with the answer instead.
      const live = editor; // editor reference is still valid in this content script
      const text = live.getText();
      const idx = text.indexOf(SENTINEL);
      if (idx >= 0 && live.replaceRangeTrusted(idx, idx + SENTINEL.length, answer)) {
        log("trusted-only swap done");
        return;
      }
      logWarn("trusted-only swap failed (sentinel lost or editor rejected); showing popup");
      const tools = state.selectionTools;
      if (tools) tools.showAnsweringPopup({ label: "Answer (paste manually)", anchorEl: editor.root || editor.el }).showAnswer(answer);
    })
    .catch((err) => {
      logWarn("trusted-only LLM call failed:", err.message);
      // Best-effort: try to clean up the sentinel and surface error in popup.
      const text = editor.getText();
      const idx = text.indexOf(SENTINEL);
      if (idx >= 0) editor.replaceRangeTrusted(idx, idx + SENTINEL.length, "");
      const tools = state.selectionTools;
      if (tools) tools.showAnsweringPopup({ label: "Error", anchorEl: editor.root || editor.el }).showError(err.message || "unknown error");
    })
    .finally(() => { if (root) state.inFlight.delete(root); });
}

function firePopupMode(target, editor, match, ctx, root) {
  const tools = state.selectionTools;
  if (!tools) {
    logWarn("popup mode requested but selection tools not attached");
    if (root) state.inFlight.delete(root);
    return;
  }
  // Capture the anchor RECT at fire time. Live Ranges become unreliable on
  // editors that re-render heavily (Medium does), so we freeze the geometry
  // immediately and use it for popup positioning.
  const anchorEl = editor.root || editor.el;
  const anchorRect = computeAnchorRectFromMatch(editor, match) || (anchorEl?.getBoundingClientRect?.() || null);
  log("popup-mode opening", {
    anchorRect: anchorRect && { x: Math.round(anchorRect.left), y: Math.round(anchorRect.top), w: Math.round(anchorRect.width), h: Math.round(anchorRect.height) },
  });
  const popup = tools.showAnsweringPopup({
    label: "Answer",
    anchorRect,
    anchorEl,
  });
  sendQuery(match.query, ctx)
    .then((answer) => {
      log("popup-mode answer", { length: answer?.length });
      popup.showAnswer(answer);
    })
    .catch((err) => {
      logWarn("popup-mode LLM call failed:", err.message);
      popup.showError(err.message || "unknown error");
    })
    .finally(() => { if (root) state.inFlight.delete(root); });
}

function computeAnchorRectFromMatch(editor, match) {
  if (editor.kind !== "contenteditable") return null;
  try {
    const startPos = editorInternals.locatePlainOffset(editor.root, match.start);
    const endPos = editorInternals.locatePlainOffset(editor.root, match.end);
    if (!startPos || !endPos) return null;
    const r = (editor.root.ownerDocument || document).createRange();
    r.setStart(startPos.node, startPos.offset);
    r.setEnd(endPos.node, endPos.offset);
    const rect = r.getBoundingClientRect();
    if (rect && (rect.width > 0 || rect.height > 0)) {
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
    }
  } catch { /* */ }
  return null;
}

const STALE_CONTEXT_MSG = "Passpartu was updated — refresh this page to keep using it.";
function friendlyRuntimeError(raw) {
  if (!raw) return STALE_CONTEXT_MSG;
  if (/context invalidated|receiving end does not exist|extension context/i.test(raw)) return STALE_CONTEXT_MSG;
  return raw;
}

function sendQuery(query, context) {
  return new Promise((resolve, reject) => {
    if (!api || !api.runtime || !api.runtime.sendMessage) return reject(new Error(STALE_CONTEXT_MSG));
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error("request timed out"));
      }
    }, 60_000);
    try {
      const msg = {
        type: "passpartu:query",
        query,
        context: context || { before: "", after: "" },
        host: location.hostname,
        platform: platformInfo(state.platform),
      };
      api.runtime.sendMessage(msg, (resp) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (api.runtime.lastError) return reject(new Error(friendlyRuntimeError(api.runtime.lastError.message)));
        if (!resp) return reject(new Error("no response from background"));
        if (!resp.ok) return reject(new Error(resp.error || "background error"));
        resolve(resp.answer);
      });
    } catch (err) {
      settled = true;
      clearTimeout(timer);
      reject(new Error(friendlyRuntimeError(err && err.message ? err.message : String(err))));
    }
  });
}

// Exposed for in-page debugging via `window.__passpartu`. Wrapped in a guard so
// it's a no-op when content scripts run in their own isolated world (Firefox).
try {
  if (typeof window !== "undefined") {
    window.__passpartu = {
      version: "0.1.2",
      state,
      detectPlatform,
    };
  }
} catch { /* */ }

