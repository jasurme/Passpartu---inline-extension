// Registry of selection-driven actions.
//
// Each action has:
//   id           — stable identifier
//   label        — toolbar button text
//   prompt       — the instruction the LLM gets, with `${selection}` substituted
//                  into the SELECTED-TEXT block at request build time. Null for
//                  the chat-mode action (the user supplies the prompt).
//   resultMode   — "popup" (read-only single-shot answer) or "chat" (opens a
//                  multi-turn mini chat with the selection as context)
//   chatFollowup — popup result shows an "Ask more in chat" button
//   chatMode     — opens a chat instead of a one-shot popup

// Toolbar: [Explain] [Ask…] — same buttons whether the selection is editable
// or read-only. Clean and minimal.

export const SELECTION_ACTIONS = [
  {
    id: "explain",
    label: "Explain",
    prompt:
      "Explain the SELECTED TEXT clearly and simply. If it contains jargon, define it. " +
      "Output only the explanation, no preamble. Markdown formatting (bold, lists, " +
      "inline `code`) is welcome when it aids clarity.",
    resultMode: "popup",
    chatFollowup: true,
  },
  {
    id: "ask",
    label: "Ask…",
    prompt: null,
    resultMode: "chat",
    chatMode: true,
  },
];

export function findAction(id) {
  return SELECTION_ACTIONS.find((a) => a.id === id) || null;
}
