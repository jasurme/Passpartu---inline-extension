// Platform-specific adapters.
//
// Most editors can be handled generically (textarea / text-input / contenteditable),
// but some platforms ship quirky editors (Draft.js on legacy X, Lexical on new X,
// ProseMirror on various places, Gmail's contenteditable). When `getActiveEditor`
// finds the wrong root, or when extra hooks are needed (e.g. invoking a framework's
// internal `insert` API), platform adapters override behavior.
//
// The registry below is matched on `location.hostname`. Each entry has:
//   - rootSelector: optional CSS selector to climb to the right editor root.
//   - notes: human-readable description (developer documentation).

// Each platform has:
//   - id: short stable identifier
//   - match: hostname regex
//   - rootSelector: CSS selector to climb to the right editor root from a click target
//   - notes: developer documentation (DOM/editor specifics)
//   - displayName: user-facing platform name passed to the LLM
//   - styleHint: 1-3 sentences of writing-style guidance the LLM uses to adjust
//     output to fit the platform's norms (length, register, conventions). The
//     surrounding text the user has actually typed always wins over this hint;
//     the hint is a default for when the surrounding context is sparse.
//   - inlineReplaceMode (default "direct"):
//       "direct"        — replace the matched %query% range in place via
//                         execCommand, with a DOM-mutation fallback. Works for
//                         most modern model-backed editors (Lexical, Slate,
//                         Draft, ProseMirror) and plain contenteditables.
//       "trusted-only"  — use ONLY document.execCommand('insertText'), which is
//                         the only path that fires beforeinput/input with
//                         isTrusted=true (sources: Grammarly engineering blog,
//                         dev.to/vesper_finch on ProseMirror). No DOM fallback.
//                         If execCommand returns false, the caller falls back
//                         to popup mode. Use this for editors that reconcile a
//                         private model against the DOM and reject any
//                         unauthored mutation (Medium).
//       "popup"         — never touch the editor's DOM at all. Show the answer
//                         in a floating popup; user copies and pastes manually.
//                         Use as the last-resort safe path.

export const PLATFORMS = [
  {
    id: "x-twitter",
    displayName: "X (formerly Twitter)",
    match: /(^|\.)(x|twitter)\.com$/i,
    rootSelector: '[data-testid="tweetTextarea_0"], [role="textbox"][contenteditable="true"]',
    notes:
      "X.com uses a Lexical-derived editor in a contenteditable. Setting selection " +
      "and dispatching execCommand('insertText', ...) triggers a beforeinput event " +
      "that Lexical applies as a normal user edit, preserving all internal state.",
    styleHint:
      "Posts are short and punchy. Aim for under 280 characters unless the user explicitly asks for a thread or a long post. " +
      "Tone is conversational and often opinionated; lowercase is fine if surrounding text is lowercase. " +
      "Don't add hashtags unless they're already in the surrounding text. No 'In conclusion' / 'I hope this helps' style closers.",
  },
  {
    id: "gmail",
    displayName: "Gmail compose",
    match: /(^|\.)(mail\.google\.com)$/i,
    rootSelector: 'div[contenteditable="true"][aria-label*="Message"], div[contenteditable="true"][role="textbox"]',
    notes:
      "Gmail's compose body is a plain contenteditable. execCommand('insertText') " +
      "preserves Gmail's link detection / undo stack.",
    styleHint:
      "This is an email body. Match the formality of the existing greeting and sign-off. Use full sentences, paragraph breaks for readability, no markdown headers. " +
      "Don't introduce a new salutation or signature — those are typed elsewhere.",
  },
  {
    id: "slack",
    displayName: "Slack message",
    match: /(^|\.)(slack\.com)$/i,
    rootSelector: 'div[contenteditable="true"].ql-editor, div[data-qa="message_input"] [contenteditable="true"]',
    notes:
      "Slack uses Quill (ql-editor) or Lexical depending on rollout. Both respond " +
      "to beforeinput via execCommand insertText.",
    styleHint:
      "Slack message: conversational, terse, async-chat tone. Short paragraphs or a single line is normal. " +
      "Use ``` code fences ``` for code, single backticks for inline code. Avoid corporate or essay-style writing.",
  },
  {
    id: "discord",
    displayName: "Discord message",
    match: /(^|\.)(discord\.com)$/i,
    rootSelector: 'div[role="textbox"][contenteditable="true"]',
    notes:
      "Discord uses a Slate-based editor. beforeinput → insertText is supported.",
    styleHint:
      "Discord message: very casual. Lowercase, abbreviations, gaming/dev community vibe by default. " +
      "Match the surrounding tone — if the channel reads formal, be more careful, but default to relaxed.",
  },
  {
    id: "linkedin",
    displayName: "LinkedIn",
    match: /(^|\.)(linkedin\.com)$/i,
    rootSelector: 'div[contenteditable="true"][role="textbox"], div[contenteditable="true"].ql-editor',
    notes: "LinkedIn uses a contenteditable for posts and comments.",
    styleHint:
      "LinkedIn post or comment: professional but warm; first-person 'I' is normal. " +
      "Skip the empty-calorie corporate-speak ('synergy', 'thrilled to announce', '🚀'). " +
      "Short paragraphs separated by blank lines are common in posts.",
  },
  {
    id: "github",
    displayName: "GitHub",
    match: /(^|\.)(github\.com)$/i,
    rootSelector: "textarea, .CodeMirror textarea, [contenteditable='true']",
    notes: "GitHub uses textareas for issue/PR bodies and CodeMirror for inline code.",
    styleHint:
      "GitHub issue, PR, or comment: technical and factual. Markdown is supported and idiomatic — use code fences for code, " +
      "lists for multiple items, and `inline code` for symbols. Reference issues/PRs as #N. No prose padding.",
  },
  {
    id: "reddit",
    displayName: "Reddit",
    match: /(^|\.)(reddit\.com)$/i,
    rootSelector: 'div[contenteditable="true"], textarea',
    notes: "Reddit's redesign uses Draft.js / Lexical contenteditable areas.",
    styleHint:
      "Reddit comment or post. Tone varies wildly by subreddit — match the surrounding text closely. " +
      "Markdown is supported. Avoid AI-assistant phrasing ('Certainly!', 'I hope this helps'); be direct.",
  },
  {
    id: "medium",
    displayName: "Medium",
    match: /(^|\.)(medium\.com)$/i,
    rootSelector: 'article [contenteditable="true"], div[contenteditable="true"][role="textbox"]',
    notes:
      "Medium's editor reconciles a private internal model against the DOM. " +
      "Empirically (verified 2026-05): even document.execCommand('insertText') " +
      "— which emits trusted beforeinput/input events — succeeds VISUALLY but " +
      "still trips Medium's reconciliation, breaking auto-save with the " +
      "'browser extension interfering' error. Theories from sources: Medium " +
      "diffs the resulting DOM tree against its model's expected output, not " +
      "just trust-flagging the input event. Even Grammarly avoids deep " +
      "writebacks on Medium. " +
      "Conclusion: we MUST use popup mode on Medium. To keep UX smooth, the " +
      "popup auto-copies the answer to the clipboard so the user only has to " +
      "press Cmd/Ctrl+V to paste over their %query%.",
    styleHint:
      "Medium post or comment. Long-form, well-written prose. Paragraphs separated by blank lines. " +
      "Avoid AI-assistant phrasing; sound like a human writer.",
    inlineReplaceMode: "popup",
  },
];

/**
 * Find the matching platform for the current host.
 */
export function detectPlatform(hostname) {
  for (const p of PLATFORMS) {
    if (p.match.test(hostname)) return p;
  }
  return null;
}

/**
 * Given a target element and the detected platform, return the preferred editor
 * root by climbing to a matching `rootSelector` ancestor. Falls back to the
 * target itself.
 */
export function resolveEditorRoot(target, platform) {
  if (!platform || !platform.rootSelector || !target) return target;
  if (typeof target.closest === "function") {
    const climbed = target.closest(platform.rootSelector);
    if (climbed) return climbed;
  }
  return target;
}

/**
 * Serialize a platform descriptor into a plain object safe to send across the
 * extension message channel and feed to the LLM.
 */
export function platformInfo(platform) {
  if (!platform) return null;
  return {
    id: platform.id,
    displayName: platform.displayName,
    styleHint: platform.styleHint,
  };
}

/**
 * What inline-replacement mode should we use for this platform?
 *   "direct"        — execCommand + DOM-mutation fallback (default)
 *   "trusted-only"  — execCommand ONLY; on failure, caller falls back to popup
 *   "popup"         — never mutate the DOM
 */
export function inlineReplaceMode(platform) {
  if (!platform) return "direct";
  const m = platform.inlineReplaceMode;
  if (m === "popup" || m === "trusted-only") return m;
  return "direct";
}
