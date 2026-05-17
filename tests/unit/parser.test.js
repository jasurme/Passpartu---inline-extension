import { describe, it, expect } from "vitest";
import { findOpenQuery, findClosedQuery } from "../../src/parser.js";

describe("findOpenQuery", () => {
  it("finds a query when cursor is right after %query", () => {
    const text = "hello %what is the weather";
    const cursor = text.length;
    const m = findOpenQuery(text, cursor);
    expect(m).toEqual({ start: 6, end: cursor, query: "what is the weather" });
  });

  it("finds the most recent unescaped %", () => {
    const text = "first % was a stray, %real query here";
    const cursor = text.length;
    const m = findOpenQuery(text, cursor);
    expect(m.start).toBe(text.indexOf("%real"));
    expect(m.query).toBe("real query here");
  });

  it("returns null when there is no % before the cursor", () => {
    const text = "no percent here";
    expect(findOpenQuery(text, text.length)).toBeNull();
  });

  it("returns null for an empty query", () => {
    expect(findOpenQuery("hello %", 7)).toBeNull();
    expect(findOpenQuery("hello %  ", 9)).toBeNull();
  });

  it("respects the escape character \\%", () => {
    // The literal `\%` is escaped; parser walks past it to find the real %.
    const text = "the price is 30\\% off and %why is that";
    const cursor = text.length;
    const m = findOpenQuery(text, cursor);
    expect(m.start).toBe(text.indexOf("%why"));
    expect(m.query).toBe("why is that");
  });

  it("stops scanning at a blank line", () => {
    const text = "% earlier query\n\nnow asking foo";
    const cursor = text.length;
    expect(findOpenQuery(text, cursor)).toBeNull();
  });

  it("handles cursor in the middle of text", () => {
    const text = "hello %what is X and more text after";
    const cursor = text.indexOf(" and");
    const m = findOpenQuery(text, cursor);
    expect(m.query).toBe("what is X");
  });

  it("returns null for cursor at 0", () => {
    expect(findOpenQuery("%hello", 0)).toBeNull();
  });
});

describe("findClosedQuery", () => {
  it("fires when cursor is just after the closing %", () => {
    const text = "tweet about %elon musk net worth%";
    const cursor = text.length;
    const m = findClosedQuery(text, cursor);
    expect(m).toEqual({
      start: text.indexOf("%elon"),
      end: cursor,
      query: "elon musk net worth",
    });
  });

  it("does not fire on a stray %", () => {
    const text = "hello world %";
    expect(findClosedQuery(text, text.length)).toBeNull();
  });

  it("does not fire on empty %% (closing right after opening)", () => {
    const text = "type %%";
    expect(findClosedQuery(text, text.length)).toBeNull();
  });

  it("does not fire if the closing % is escaped", () => {
    const text = "literal 50\\%";
    expect(findClosedQuery(text, text.length)).toBeNull();
  });

  it("range covers both percent signs", () => {
    const text = "X %a%";
    const m = findClosedQuery(text, text.length);
    expect(text.slice(m.start, m.end)).toBe("%a%");
  });

  it("does not require the cursor to be at end of input", () => {
    const text = "before %query% after";
    const cursor = text.indexOf(" after");
    const m = findClosedQuery(text, cursor);
    expect(m.query).toBe("query");
    expect(text.slice(m.start, m.end)).toBe("%query%");
  });

  it("returns null when called somewhere with no closing % at cursor-1", () => {
    const text = "hello %query";
    expect(findClosedQuery(text, text.length)).toBeNull();
  });

  it("handles multi-word queries with spaces and punctuation", () => {
    const text = "p.s. %what's elon's net worth in 2026?%";
    const m = findClosedQuery(text, text.length);
    expect(m.query).toBe("what's elon's net worth in 2026?");
  });
});
