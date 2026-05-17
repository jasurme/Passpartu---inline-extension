# Passpartu — Firefox extension

Type `%free text question%` in any text box on the web. The LLM answer replaces the question, in place. No popup, no copy-paste, no slash-commands — anything after `%` is the prompt.

```
draft tweet → "thinking about %elon's net worth in 2026% lately…"
                                                          ↓
draft tweet → "thinking about $230B (per Bloomberg index) lately…"
```

Works on plain `<textarea>`, `<input>`, and the rich contenteditable editors used by X/Twitter, Gmail, Slack, Discord, LinkedIn, Reddit, GitHub.

## How to use

Two ways to fire a query:

1. **Auto-fire on closing `%`** (default). Type `%your question%` — the moment you type the second `%`, it fires.
2. **Hotkey** for free-text questions that already contain `%`. Type `%your question`, press `Ctrl+Shift+Enter` (or `Cmd+Shift+Enter` on Mac).

The query is replaced by a tiny loading sentinel (`⟦…⟧`) while the LLM thinks, then the sentinel is swapped for the answer. If you keep typing while it's thinking, your edits are preserved — only the sentinel gets replaced.

To type a literal `%` without triggering, escape it with `\%`.

## Install

```bash
npm install
npm run build
```

Then in Firefox:

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Pick `manifest.json` in this directory.
4. Open the extension's options (puzzle-piece icon → Passpartu → ⚙).
5. Paste an OpenAI API key (or Anthropic — pick provider in the dropdown). Save.

That's it. Try `%hello world%` in any text box on any page.

## How the inline replacement actually works

This is the part that's easy to get wrong on framework editors (X, Slack, Gmail, Discord, Reddit). The recipe:

1. Resolve the editor: a `<textarea>`/`<input>` is straightforward; for contenteditable we climb to the topmost editable ancestor (so we get the editor root, not an inner `<span>`).
2. Compute a plain-text view of the editor: text node concatenation, `<br>` → `\n`. Cursor offset is computed by walking from the editor root to the selection's end container.
3. Find the `%query%` (or `%query` + hotkey) in the plain-text view, get a `[start, end)` plain-offset range.
4. Map the plain offsets back to DOM `(node, offset)` pairs and place the native selection over the range.
5. Try `document.execCommand('insertText', false, replacement)`. In a real browser this dispatches a `beforeinput` event with `inputType: 'insertText'` and `data: replacement`, which Lexical (X, Slack), Draft.js (Reddit legacy), ProseMirror, Slate (Discord), and Gmail's editor all listen for and apply as a normal user edit. This preserves their internal state, undo stack, and link/mention detection.
6. If `execCommand` returns false (some browsers in some contexts), fall back to dispatching a synthetic `beforeinput`; if not cancelled, manipulate the DOM directly and dispatch `input`.

This is the sequence that keeps frameworks happy. Naïve `el.value = ...` or direct DOM mutation breaks React-controlled inputs, and naïve `range.insertNode` breaks Lexical/Slate state.

## Architecture

```
src/
  parser.js          ← findOpenQuery / findClosedQuery (pure string fns)
  editor.js          ← TextInputEditor / ContentEditableEditor abstractions
  replacer.js        ← sentinel-based insert→swap orchestration
  platforms.js       ← X/Twitter, Gmail, Slack, Discord, LinkedIn, GitHub, Reddit detectors
  llm.js             ← OpenAI + Anthropic clients
  background.js      ← receives query messages, calls llm.js
  content.js         ← injected into pages: input/keydown listeners, fires the flow
  ui/
    popup.html|js    ← toolbar popup (enable/disable + link to settings)
    options.html|js  ← API key, model, hotkey, auto-fire toggle
    style.css

dist/                ← esbuild output (committed by build, referenced by manifest)
icons/               ← extension icons
manifest.json        ← Firefox MV3 manifest
build.js             ← esbuild driver

tests/
  unit/
    parser.test.js     ← 16 tests for query detection edge cases
    editor.test.js     ← 14 tests for editor abstraction (textarea + ce)
    replacer.test.js   ← 8 tests for sentinel insert/swap
  evals/
    textarea.test.js          ← plain <textarea> behavior
    contenteditable.test.js   ← generic contenteditable with mixed inline tags
    twitter.test.js           ← X/Twitter Lexical-shaped composer
    gmail.test.js             ← Gmail compose body
    slack.test.js             ← Slack ql-editor
    discord.test.js           ← Discord Slate-shaped editor
    _helpers.js               ← realistic DOM fixture builders
```

## Tests & evals

```bash
npm test            # run everything (unit + platform evals)
npm run test:unit   # parser + editor + replacer unit tests
npm run test:eval   # platform-specific DOM-shape evals
npm run test:watch  # vitest watch mode
```

Current status: **65 tests passing** across 9 files.

The platform evals are the closest thing to real-world correctness checks without spinning up a real browser. They build the same DOM shapes that X, Gmail, Slack, and Discord ship (multi-`<div>` lines, nested `<span data-text>`, `ql-editor`, etc.), then drive the editor abstraction end-to-end and assert on the resulting plain text. Because jsdom doesn't implement `document.execCommand('insertText')` for contenteditable, the eval flow exercises the InputEvent fallback path. Real browsers take the `execCommand` fast path, but both end with the same result.

## Settings (stored in `browser.storage.local`)

| Key | Default | Description |
|---|---|---|
| `apiKey` | `""` | OpenAI or Anthropic key — never sent anywhere except the configured provider |
| `settings.provider` | `"openai"` | `"openai"` or `"anthropic"` |
| `settings.model` | `"gpt-4o-mini"` | Model name |
| `settings.enabled` | `true` | Master on/off |
| `settings.autoFireOnClosingPercent` | `true` | Whether typing the closing `%` fires immediately |
| `settings.hotkey` | `Ctrl+Shift+Enter` | Hotkey for open-query firing |

## Limitations and known edge cases

- The plain-text offset model uses `textContent`-style concatenation: `<br>` produces `\n`, but block-element boundaries do not. This matches `Range.toString()` and keeps offsets stable, but it means very-long multi-line content with `<div>`-per-line structure (like X) reads as a single concatenated string. The parser's "stop at blank line" rule still works for the same reason — the user's `%query` lives within a single block in practice.
- The extension does not stream tokens. Answers appear all at once when the LLM responds. Streaming could be added by replacing `swapSentinel` with an editing loop.
- Code editors (Monaco, CodeMirror 6) use their own input model and aren't supported by the contenteditable path. Adding adapters for them is straightforward but not done here.
- Shadow-DOM editors are reachable via `composedPath()` in the content script, but if the host blocks event capture entirely, we won't see the input. This is rare.

## Why this design

- **Free text, not commands.** Anything after `%` is sent verbatim — no slash-command DSL to learn, no per-command parser. Models follow natural language fine; baking command syntax in would only restrict expressiveness.
- **`%query%` as the trigger.** `%` is rare in normal prose, easy to type, and the closing `%` gives an unambiguous end-of-query marker that auto-fires without needing a hotkey. The hotkey is a fallback for queries that contain literal `%`.
- **Sentinel-based insertion.** Inserting a sentinel synchronously gives the user immediate visual feedback. Re-finding the sentinel before swapping in the answer means the user can keep typing while the LLM thinks; their edits aren't clobbered.
- **`execCommand('insertText')`** is a deprecated API that real browsers still implement faithfully, and it's the only mechanism that reliably notifies framework editors. The DOM-mutation fallback exists so the offline tests can exercise the same code paths jsdom supports.
