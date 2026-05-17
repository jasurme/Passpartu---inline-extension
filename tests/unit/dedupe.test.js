// Regression tests for the auto-fire dedupe decision. Pinned by the bug we
// hit on Medium: after the popup answer arrived, a stray input event from
// Medium's auto-save (or another extension on the page) re-found the same
// `%query%` and re-fired, replacing the answered popup with a fresh loading
// popup. The fix is dedupe-by-marker; these tests lock that in.

import { describe, it, expect } from "vitest";
import { dedupeDecision } from "../../src/dedupe.js";

const M1 = { start: 10, end: 25, query: "hello there" };
const M1_DUP = { start: 10, end: 25, query: "hello there" }; // identical
const M2 = { start: 10, end: 26, query: "hello theres" }; // user typed one more char
const M_NEW_RANGE = { start: 100, end: 115, query: "different marker" };

describe("dedupeDecision", () => {
  it("first fire on a fresh marker: fire = true, record the match", () => {
    const d = dedupeDecision(null, M1);
    expect(d.fire).toBe(true);
    expect(d.record).toEqual(M1);
    expect(d.clearLast).toBe(false);
  });

  it("second input with the IDENTICAL marker: fire = false, do not clear (the bug we fixed)", () => {
    const d = dedupeDecision(M1, M1_DUP);
    expect(d.fire).toBe(false);
    expect(d.clearLast).toBe(false);
  });

  it("user types more chars (different end / query): fire = true with new record", () => {
    const d = dedupeDecision(M1, M2);
    expect(d.fire).toBe(true);
    expect(d.record).toEqual(M2);
  });

  it("user moves to a totally different marker: fire = true with new record", () => {
    const d = dedupeDecision(M1, M_NEW_RANGE);
    expect(d.fire).toBe(true);
    expect(d.record).toEqual(M_NEW_RANGE);
  });

  it("input with no match: fire = false, clearLast = true (so re-typing works)", () => {
    const d = dedupeDecision(M1, null);
    expect(d.fire).toBe(false);
    expect(d.clearLast).toBe(true);
  });

  it("re-typing scenario: marker → no-match clears → re-typed marker fires again", () => {
    let last = null;
    // (1) initial fire
    let d = dedupeDecision(last, M1);
    expect(d.fire).toBe(true);
    last = d.record;
    // (2) user deletes closing %; no match
    d = dedupeDecision(last, null);
    expect(d.fire).toBe(false);
    if (d.clearLast) last = null;
    // (3) user re-types closing % → identical marker; should fire again
    d = dedupeDecision(last, M1_DUP);
    expect(d.fire).toBe(true);
    expect(d.record).toEqual(M1_DUP);
  });

  it("dedupe is per-marker, not time-based: stays blocked indefinitely until the marker changes", () => {
    let last = M1;
    for (let i = 0; i < 100; i++) {
      const d = dedupeDecision(last, M1_DUP);
      expect(d.fire).toBe(false);
      // No clearLast — record persists across stray input events.
      expect(d.clearLast).toBe(false);
    }
  });
});
