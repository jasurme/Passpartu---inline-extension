// Tiny pure helper for the auto-fire dedupe decision. Extracted so it can be
// unit-tested without spinning up the full content script.
//
// Why it exists: on platforms in popup mode (Medium) we don't touch the
// editor DOM, so the user's `%query%` text stays in place. Stray input events
// — Medium's own auto-save, focus changes, other extensions — re-arrive after
// our fire, find the same marker, and would re-fire forever. The dedupe key
// is the (start, end, query) tuple. Identical → skip. No match → clear the
// record so re-typing a fresh `%query%` is allowed to fire again.

/**
 * @param {{start:number,end:number,query:string}|null|undefined} lastFire
 * @param {{start:number,end:number,query:string}|null|undefined} match
 * @returns {{ fire: boolean, clearLast: boolean, record?: {start:number,end:number,query:string} }}
 */
export function dedupeDecision(lastFire, match) {
  if (!match) return { fire: false, clearLast: true };
  if (
    lastFire &&
    lastFire.start === match.start &&
    lastFire.end === match.end &&
    lastFire.query === match.query
  ) {
    return { fire: false, clearLast: false };
  }
  return {
    fire: true,
    clearLast: false,
    record: { start: match.start, end: match.end, query: match.query },
  };
}
