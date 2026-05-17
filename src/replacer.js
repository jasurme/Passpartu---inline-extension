// High-level replacement orchestration:
//   1. Replace the matched `%query%` (or `%query`) range with a loading sentinel
//      ("[...ai writing...]") so the user sees something happen immediately.
//   2. After the LLM responds, find the sentinel in the (possibly-edited) text
//      and replace it with the answer.
//
// The visible text of the sentinel is "[...ai writing...]". Concurrent queries
// in the *same* editor are prevented at the call site (one in-flight per editor
// root); concurrent queries across different editors are independent because
// `swapSentinel` searches only inside the editor it's given. Zero-width
// characters are appended after the visible suffix as an invisible counter,
// keeping each sentinel literally unique while remaining unobtrusive on screen.

import { getActiveEditor } from "./editor.js";

let SENTINEL_COUNTER = 0;
export const SENTINEL_VISIBLE = "[...ai writing...]";
const ZERO_WIDTH = "​"; // zero-width space — invisible

export function makeSentinel() {
  SENTINEL_COUNTER = (SENTINEL_COUNTER + 1) % 1_000_000;
  // Encode the counter in zero-width spaces (binary). On screen it's just the
  // visible "[...ai writing...]"; in the buffer it's literally unique.
  const bits = SENTINEL_COUNTER.toString(2);
  let suffix = "";
  for (const b of bits) suffix += b === "1" ? ZERO_WIDTH : "‌"; // ZWSP / ZWNJ
  return SENTINEL_VISIBLE + suffix;
}

export function isSentinel(s) {
  return typeof s === "string" && s.startsWith(SENTINEL_VISIBLE);
}

/**
 * Replace the range [start, end) in `editor` with `sentinel`.
 * Returns true on success.
 */
export function insertSentinel(editor, start, end, sentinel) {
  return !!editor.replaceRange(start, end, sentinel);
}

/**
 * Find `sentinel` in the current editor text and replace it with `replacement`.
 * Returns true if the sentinel was found and replaced.
 */
export function swapSentinel(editor, sentinel, replacement) {
  const text = editor.getText();
  const idx = text.indexOf(sentinel);
  if (idx < 0) return false;
  return !!editor.replaceRange(idx, idx + sentinel.length, replacement);
}

/**
 * Convenience wrapper: given a target element + a parsed match + a promise for
 * the LLM result, perform the full insert→swap dance. The replacer is robust to
 * the editor element being replaced (e.g. React re-render) by re-resolving the
 * editor via the same target before each operation.
 *
 * @param {Element} target element the user was typing in
 * @param {{start:number,end:number,query:string}} match parser result
 * @param {Promise<string>} resultPromise promise resolving to the LLM answer
 * @param {(err:Error)=>string} errorFormatter optional formatter for errors
 */
export async function runReplacement(target, match, resultPromise, errorFormatter = defaultErrorFormatter) {
  const editor = getActiveEditor(target);
  if (!editor) return { ok: false, reason: "no-editor" };
  const sentinel = makeSentinel();
  const inserted = insertSentinel(editor, match.start, match.end, sentinel);
  if (!inserted) return { ok: false, reason: "insert-failed" };

  let answer;
  try {
    answer = await resultPromise;
  } catch (err) {
    answer = errorFormatter(err);
  }
  if (typeof answer !== "string") answer = String(answer ?? "");
  // Re-resolve the editor element in case React/Lexical re-rendered.
  const live = getActiveEditor(target) || editor;
  const swapped = swapSentinel(live, sentinel, answer);
  if (!swapped) return { ok: false, reason: "sentinel-lost", sentinel };
  return { ok: true };
}

function defaultErrorFormatter(err) {
  const msg = (err && err.message) ? err.message : "unknown error";
  return `[Passpartu error: ${msg}]`;
}
