import { describe, it, expect, beforeEach } from "vitest";
import { getActiveEditor } from "../../src/editor.js";
import { findClosedQuery, findOpenQuery } from "../../src/parser.js";
import { runReplacement } from "../../src/replacer.js";
import { detectPlatform } from "../../src/platforms.js";
import { buildDiscordFixture, placeCursorAtPlainOffset } from "./_helpers.js";

beforeEach(() => { document.body.innerHTML = ""; });

describe("eval: Discord message box", () => {
  it("detects discord.com", () => {
    expect(detectPlatform("discord.com")?.id).toBe("discord");
  });

  it("auto-fires on closing %", async () => {
    const root = buildDiscordFixture("can someone explain %what gguf is% briefly");
    const ed = getActiveEditor(root);
    const text = ed.getText();
    const end = text.indexOf("% briefly") + 1;
    placeCursorAtPlainOffset(root, end);
    const match = findClosedQuery(ed.getText(), ed.getCursor());
    expect(match.query).toBe("what gguf is");
    await runReplacement(root, match, Promise.resolve("a quantized model file format"));
    expect(ed.getText()).toBe("can someone explain a quantized model file format briefly");
  });

  it("hotkey path replaces an open query at end of line", async () => {
    const root = buildDiscordFixture("draft: %tldr llm tokenizers");
    const ed = getActiveEditor(root);
    placeCursorAtPlainOffset(root, ed.getText().length);
    const match = findOpenQuery(ed.getText(), ed.getCursor());
    expect(match.query).toBe("tldr llm tokenizers");
    await runReplacement(root, match, Promise.resolve("split text into ints"));
    expect(ed.getText()).toBe("draft: split text into ints");
  });
});
