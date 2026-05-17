// Pure-string query parser.
//
// The user types `%free text` anywhere; we find the most recent `%` before the
// cursor and treat everything from there to the cursor as the query.
//
// - findOpenQuery: cursor sits in an unclosed `%query` — fired when the user
//   presses Enter inside an editor. This is the production trigger path.
// - findClosedQuery: cursor sits right after a closing `%` of `%query%`.
//   Retained as a pure utility used by the eval test suite to verify the
//   parser handles the legacy closed form; not wired up in production.

export const TRIGGER_CHAR = "%";
export const MAX_QUERY_LENGTH = 4000;

// Hard delimiters: scanning back stops here. We don't want a `%` from a previous
// paragraph being matched as the opener of the current query.
const HARD_DELIMITERS = ["\n\n"];

/**
 * Find an open query: the most recent `%` before `cursor`, with non-empty text after it.
 * @param {string} text
 * @param {number} cursor offset into `text`
 * @returns {{start:number,end:number,query:string}|null}
 */
export function findOpenQuery(text, cursor) {
  if (typeof text !== "string") return null;
  if (cursor < 1 || cursor > text.length) return null;
  return scanForTrigger(text, cursor);
}

/**
 * Detect that the user just typed the closing `%` of a `%query%` pattern.
 * The character at `cursor - 1` must be `%`. We look further back for the opener.
 * @param {string} text
 * @param {number} cursor
 * @returns {{start:number,end:number,query:string}|null} `end` is the cursor (after closing %)
 */
export function findClosedQuery(text, cursor) {
  if (typeof text !== "string") return null;
  if (cursor < 2) return null;
  if (text[cursor - 1] !== TRIGGER_CHAR) return null;
  // Don't fire on `%%` with nothing between (also covers escaped `\%`).
  if (text[cursor - 2] === TRIGGER_CHAR) return null;
  if (text[cursor - 2] === "\\") return null;

  const inner = scanForTrigger(text, cursor - 1);
  if (!inner) return null;
  // Closed range covers BOTH percent signs.
  return { start: inner.start, end: cursor, query: inner.query };
}

function scanForTrigger(text, cursor) {
  const limit = Math.max(0, cursor - MAX_QUERY_LENGTH);
  for (let i = cursor - 1; i >= limit; i--) {
    const ch = text[i];
    if (ch === "\n" && i > 0 && text[i - 1] === "\n") return null; // blank line
    if (ch === TRIGGER_CHAR) {
      // Skip escaped `\%`
      if (i > 0 && text[i - 1] === "\\") continue;
      const query = text.slice(i + 1, cursor);
      if (!query.trim()) return null;
      return { start: i, end: cursor, query };
    }
  }
  return null;
}

// Indirectly used: keep references so unused-import linters don't drop them.
export const _hardDelimiters = HARD_DELIMITERS;
