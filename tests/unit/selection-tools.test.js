import { describe, it, expect, beforeEach, vi } from "vitest";
import { SelectionTools } from "../../src/selection-tools.js";

beforeEach(() => {
  document.body.innerHTML = "";
});

function makeRangeOver(node, startOffset, endOffset) {
  const range = document.createRange();
  range.setStart(node, startOffset);
  range.setEnd(node, endOffset);
  return range;
}

describe("SelectionTools.attach / detach", () => {
  it("mounts a single shadow host on attach and removes it on detach", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    expect(document.getElementById("passpartu-selection-host")).not.toBeNull();
    t.detach();
    expect(document.getElementById("passpartu-selection-host")).toBeNull();
  });
});

describe("SelectionTools._describeSelection", () => {
  it("flags a selection inside a textarea as editable, with correct plain offsets", () => {
    const ta = document.createElement("textarea");
    ta.value = "hello world";
    document.body.appendChild(ta);
    ta.focus();
    ta.setSelectionRange(0, 5);
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    // Build a fake range-equivalent — _describeSelection only uses range.startContainer
    // for editor lookup, not the range bounds (those come from selectionStart/End for
    // textareas).
    const fakeRange = { startContainer: ta, startOffset: 0, endContainer: ta, endOffset: 0 };
    const meta = t._describeSelection(fakeRange, "hello");
    expect(meta.isEditable).toBe(true);
    expect(meta.editor.kind).toBe("text-input");
    expect(meta.plainStart).toBe(0);
    expect(meta.plainEnd).toBe(5);
    t.detach();
  });

  it("flags a selection inside a contenteditable as editable, with correct plain offsets", () => {
    const div = document.createElement("div");
    div.setAttribute("contenteditable", "true");
    div.textContent = "hello brave world";
    document.body.appendChild(div);
    const textNode = div.firstChild;
    const range = makeRangeOver(textNode, 6, 11); // selects "brave"
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const meta = t._describeSelection(range, "brave");
    expect(meta.isEditable).toBe(true);
    expect(meta.editor.kind).toBe("contenteditable");
    expect(meta.plainStart).toBe(6);
    expect(meta.plainEnd).toBe(11);
    t.detach();
  });

  it("flags a selection in a regular paragraph (non-editable) as read-only", () => {
    const p = document.createElement("p");
    p.textContent = "this paragraph is not editable";
    document.body.appendChild(p);
    const range = makeRangeOver(p.firstChild, 5, 14);
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const meta = t._describeSelection(range, "paragraph");
    expect(meta.isEditable).toBe(false);
    expect(meta.editor).toBeNull();
    expect(meta.plainStart).toBe(-1);
    expect(meta.plainEnd).toBe(-1);
    t.detach();
  });
});

describe("SelectionTools toolbar rendering", () => {
  it("read-only selection shows ONLY Explain + Ask… (slim toolbar for articles)", () => {
    const p = document.createElement("p");
    p.textContent = "some quote on a webpage";
    document.body.appendChild(p);
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: p.textContent,
      range: makeRangeOver(p.firstChild, 0, p.firstChild.length),
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1,
    };
    t._showToolbar();
    const labels = collectButtonLabels(t);
    expect(labels).toEqual(["Explain", "Ask…"]);
    t.detach();
  });

  it("editable selection shows the same minimal toolbar [Explain, Ask…]", () => {
    const ta = document.createElement("textarea");
    ta.value = "draft sentence to rewrite";
    document.body.appendChild(ta);
    ta.setSelectionRange(0, ta.value.length);
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: ta.value,
      range: { startContainer: ta, startOffset: 0, endContainer: ta, endOffset: 0,
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) },
      isEditable: true, editor: { kind: "text-input", el: ta }, plainStart: 0, plainEnd: ta.value.length,
    };
    t._showToolbar();
    const labels = collectButtonLabels(t);
    expect(labels).toEqual(["Explain", "Ask…"]);
    t.detach();
  });
});

describe("SelectionTools._sendToBackground", () => {
  it("sends passpartu:selection with action id, selection text, host, and platform", async () => {
    const sendMessage = vi.fn((msg, cb) => cb({ ok: true, answer: "ok" }));
    const t = new SelectionTools({
      api: { runtime: { sendMessage } },
      getPlatform: () => ({ id: "x-twitter", displayName: "X", styleHint: "short" }),
    });
    const action = { id: "summarize", label: "Summarize", resultMode: "popup" };
    const result = await t._sendToBackground(action, "blob of text", null);
    expect(result).toBe("ok");
    const sent = sendMessage.mock.calls[0][0];
    expect(sent.type).toBe("passpartu:selection");
    expect(sent.actionId).toBe("summarize");
    expect(sent.selection).toBe("blob of text");
    expect(sent.platform.id).toBe("x-twitter");
  });

  it("rejects on background error response", async () => {
    const sendMessage = vi.fn((msg, cb) => cb({ ok: false, error: "no API key set" }));
    const t = new SelectionTools({ api: { runtime: { sendMessage } } });
    const action = { id: "summarize", label: "Summarize", resultMode: "popup" };
    await expect(t._sendToBackground(action, "x", null)).rejects.toThrow(/no API key/);
  });
});

describe("SelectionTools.showAnsweringPopup", () => {
  it("renders a loading popup, then transitions to the answer (with auto-copy by default)", async () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const editorEl = document.createElement("div");
    editorEl.setAttribute("contenteditable", "true");
    editorEl.textContent = "host editor";
    document.body.appendChild(editorEl);

    // Stub clipboard.writeText so the auto-copy step succeeds in jsdom.
    const writeText = vi.fn(async () => {});
    Object.defineProperty(globalThis, "navigator", {
      value: { ...globalThis.navigator, clipboard: { writeText }, platform: "MacIntel" },
      configurable: true,
    });

    const handle = t.showAnsweringPopup({ label: "Answer", anchorEl: editorEl });
    // Loading state
    let body = t.root.querySelector(".popup .body");
    expect(body).not.toBeNull();
    expect(body.textContent).toBe("[...ai writing...]");
    expect(body.classList.contains("loading")).toBe(true);
    let buttons = Array.from(t.root.querySelectorAll(".popup .footer button"));
    expect(buttons.map((b) => b.textContent)).toEqual(["Close"]);

    // Transition to answer (showAnswer is async because of the auto-copy).
    await handle.showAnswer("here is the answer");
    expect(writeText).toHaveBeenCalledWith("here is the answer");

    body = t.root.querySelector(".popup .body");
    expect(body.textContent).toBe("here is the answer");
    expect(body.classList.contains("loading")).toBe(false);

    // Banner explaining the paste-shortcut should appear when auto-copy succeeded.
    const banner = t.root.querySelector(".popup .banner");
    expect(banner).not.toBeNull();
    expect(banner.textContent.toLowerCase()).toContain("copied");
    expect(banner.textContent.toLowerCase()).toMatch(/paste with .*v/i);

    buttons = Array.from(t.root.querySelectorAll(".popup .footer button"));
    expect(buttons.map((b) => b.textContent)).toEqual(["Copy again", "Close"]);

    handle.close();
    expect(t.root.querySelector(".popup")).toBeNull();
    t.detach();
  });

  it("falls back gracefully when clipboard.writeText fails (no banner, button labelled 'Copy')", async () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    Object.defineProperty(globalThis, "navigator", {
      value: { ...globalThis.navigator, clipboard: { writeText: async () => { throw new Error("denied"); } } },
      configurable: true,
    });
    const handle = t.showAnsweringPopup({ label: "Answer" });
    await handle.showAnswer("answer text");
    expect(t.root.querySelector(".popup .banner")).toBeNull();
    const buttons = Array.from(t.root.querySelectorAll(".popup .footer button"));
    expect(buttons.map((b) => b.textContent)).toEqual(["Copy", "Close"]);
    t.detach();
  });

  it("sticky: a selectionchange event with an empty selection does NOT hide the popup", () => {
    // This is the bug we hit on Medium: typing the closing % moves the cursor
    // → selectionchange fires with toString()='' → we'd hide the popup we just
    // opened. The popup must survive that.
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const handle = t.showAnsweringPopup({ label: "Answer" });
    expect(t.root.querySelector(".popup")).not.toBeNull();
    // Simulate the selectionchange handler firing with no real selection.
    t._handleSelectionChange();
    // Popup must still be there.
    expect(t.root.querySelector(".popup")).not.toBeNull();
    expect(t.activeSelection).not.toBeNull();
    handle.close();
    t.detach();
  });

  it("sticky: an outside mousedown does NOT hide the popup", () => {
    // The user will click into the editor to paste over their %query%. The
    // popup must NOT be dismissed by that click.
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const handle = t.showAnsweringPopup({ label: "Answer" });
    const fakeEvent = { composedPath: () => [document.body] };
    t._onOutsideClick(fakeEvent);
    expect(t.root.querySelector(".popup")).not.toBeNull();
    handle.close();
    t.detach();
  });

  it("non-sticky toolbar (selection-driven) DOES hide on selectionchange-with-no-selection", () => {
    // Sanity check: we didn't break the original auto-hide behavior of the
    // selection-driven toolbar.
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    // Simulate a selection-toolbar state (non-sticky activeSelection).
    t.activeSelection = {
      text: "selected text",
      range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 20 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1,
      sticky: false,
    };
    t._showToolbar();
    expect(t.root.querySelector(".toolbar")).not.toBeNull();
    t._handleSelectionChange(); // now there's no real selection
    // selection-toolbar SHOULD be cleared
    expect(t.activeSelection).toBeNull();
    t.detach();
  });

  it("autoCopy: false suppresses the clipboard write entirely", async () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(globalThis, "navigator", {
      value: { ...globalThis.navigator, clipboard: { writeText } },
      configurable: true,
    });
    const handle = t.showAnsweringPopup({ label: "Answer", autoCopy: false });
    await handle.showAnswer("answer text");
    expect(writeText).not.toHaveBeenCalled();
    expect(t.root.querySelector(".popup .banner")).toBeNull();
    t.detach();
  });

  it("accepts a frozen anchorRect (used for Medium popup mode)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const rect = { left: 100, top: 200, right: 300, bottom: 220, width: 200, height: 20 };
    const handle = t.showAnsweringPopup({ label: "Answer", anchorRect: rect });
    expect(t.activeSelection.range.getBoundingClientRect()).toEqual(rect);
    handle.close();
    t.detach();
  });

  it("falls back to center-of-viewport when no anchor is provided (popup is always visible)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const handle = t.showAnsweringPopup({ label: "Answer" });
    // Range-like object returns null rect to signal "no anchor".
    expect(t.activeSelection.range.getBoundingClientRect()).toBeNull();
    // The popup element exists and is in the shadow root.
    expect(t.root.querySelector(".popup")).not.toBeNull();
    handle.close();
    t.detach();
  });

  it("host element uses !important inline styles (defends against page CSS)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const host = document.getElementById("passpartu-selection-host");
    expect(host).not.toBeNull();
    const css = host.style.cssText;
    // !important on the critical visibility / positioning props.
    expect(css).toMatch(/position:\s*fixed\s*!important/i);
    expect(css).toMatch(/z-index:\s*\d+\s*!important/i);
    expect(css).toMatch(/display:\s*block\s*!important/i);
    t.detach();
  });

  it("error state shows only Close (no Copy)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const handle = t.showAnsweringPopup({ label: "Answer" });
    handle.showError("network down");
    const body = t.root.querySelector(".popup .body");
    expect(body.textContent).toContain("network down");
    const buttons = Array.from(t.root.querySelectorAll(".popup .footer button"));
    expect(buttons.map((b) => b.textContent)).toEqual(["Close"]);
    t.detach();
  });
});

describe("SelectionTools toolbar click survives selection-clearing", () => {
  it("clicking an action sets activeSelection.sticky=true so a stray selectionchange can't wipe it mid-flow", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: "selected paragraph",
      range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1,
      sticky: false,
    };
    t._showToolbar();
    const askBtn = Array.from(t.root.querySelectorAll(".toolbar button"))
      .find((b) => b.textContent.startsWith("Ask"));
    expect(askBtn).toBeDefined();
    askBtn.click();
    // After click, sticky must be true; if a selectionchange fires now, the
    // popup must NOT be hidden.
    expect(t.activeSelection?.sticky).toBe(true);
    t._handleSelectionChange();
    // Chat panel still here.
    expect(t.root.querySelector(".chat")).not.toBeNull();
    t.detach();
  });

  it("toolbar mousedown calls preventDefault (stops the browser from clearing the page selection)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: "selected text",
      range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1,
      sticky: false,
    };
    t._showToolbar();
    const tb = t.root.querySelector(".toolbar");
    let prevented = false;
    const ev = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    // Wrap preventDefault so we can assert it was called.
    const origPD = ev.preventDefault.bind(ev);
    ev.preventDefault = () => { prevented = true; origPD(); };
    tb.dispatchEvent(ev);
    expect(prevented).toBe(true);
    t.detach();
  });
});

describe("SelectionTools — Explain → 'Ask more in chat'", () => {
  it("Explain result popup shows 'Ask more in chat' instead of Copy (chatFollowup)", async () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: "selected paragraph",
      range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1, sticky: true,
    };
    const explain = (await import("../../src/selection-actions.js")).findAction("explain");
    t._showResultPopup(explain, "Here is **the** explanation.", { isLoading: false });
    const labels = Array.from(t.root.querySelectorAll(".popup .footer button")).map((b) => b.textContent);
    expect(labels).toContain("Ask more in chat");
    expect(labels).not.toContain("Copy");
    expect(labels).toContain("Close");
    // Body renders markdown — bold becomes <strong>.
    const strong = t.root.querySelector(".popup .body strong");
    expect(strong?.textContent).toBe("the");
    t.detach();
  });

  it("clicking 'Ask more in chat' transitions to chat with action.label as turn 0 + answer as turn 1", async () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: "selected text",
      range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1, sticky: true,
    };
    const explain = (await import("../../src/selection-actions.js")).findAction("explain");
    t._showResultPopup(explain, "the explanation", { isLoading: false });
    const askMoreBtn = Array.from(t.root.querySelectorAll(".popup .footer button"))
      .find((b) => b.textContent === "Ask more in chat");
    askMoreBtn.click();
    // Popup gone, chat panel up with prefilled history.
    expect(t.root.querySelector(".popup")).toBeNull();
    expect(t.root.querySelector(".chat")).not.toBeNull();
    expect(t.chatSession.messages).toEqual([
      { role: "user", content: "Explain" },
      { role: "assistant", content: "the explanation" },
    ]);
    // Bubbles render: user as plain, assistant as markdown container.
    const bubbles = Array.from(t.root.querySelectorAll(".chat .messages .msg"));
    expect(bubbles.length).toBe(2);
    expect(bubbles[0].classList.contains("user")).toBe(true);
    expect(bubbles[0].textContent).toBe("Explain");
    expect(bubbles[1].classList.contains("ai")).toBe(true);
    expect(bubbles[1].querySelector(".md")).not.toBeNull();
    t.detach();
  });
});

describe("SelectionTools — chat bubbles render markdown", () => {
  it("AI reply with **bold** + - bullets renders <strong> + <ul><li>", async () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: "x",
      range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1, sticky: true,
    };
    t.chatSession = {
      messages: [
        { role: "user", content: "explain" },
        { role: "assistant", content: "**Key points:**\n\n- alpha\n- beta\n- gamma" },
      ],
      selectedText: "x",
      pending: false,
    };
    t._renderChat();
    const aiBubble = t.root.querySelectorAll(".chat .messages .msg.ai")[0];
    expect(aiBubble.querySelector("strong").textContent).toBe("Key points:");
    expect(aiBubble.querySelectorAll("li")).toHaveLength(3);
    t.detach();
  });

  it("user bubbles stay plain text (no markdown re-interpretation of what the user typed)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: "x",
      range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1, sticky: true,
    };
    t.chatSession = {
      messages: [{ role: "user", content: "what does **bold** mean here?" }],
      selectedText: "x",
      pending: false,
    };
    t._renderChat();
    const userBubble = t.root.querySelector(".chat .messages .msg.user");
    expect(userBubble.querySelector("strong")).toBeNull();
    expect(userBubble.textContent).toBe("what does **bold** mean here?");
    t.detach();
  });
});

describe("SelectionTools chat popup", () => {
  it("clicking 'Ask…' opens a chat popup with the selected text in context preview", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const p = document.createElement("p");
    p.textContent = "The nine clusters may look disparate, but they share recognizable human desires.";
    document.body.appendChild(p);
    t.activeSelection = {
      text: p.textContent,
      range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 20 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1,
      sticky: false,
    };
    t._showToolbar();
    const askBtn = Array.from(t.root.querySelectorAll(".toolbar button"))
      .find((b) => b.textContent.startsWith("Ask"));
    expect(askBtn).toBeDefined();
    askBtn.click();

    // Toolbar replaced by chat
    expect(t.root.querySelector(".toolbar")).toBeNull();
    const chat = t.root.querySelector(".chat");
    expect(chat).not.toBeNull();
    expect(chat.querySelector(".context .body").textContent).toContain("The nine clusters");
    // Empty-state hint message
    const msgs = Array.from(chat.querySelectorAll(".messages .msg"));
    expect(msgs.length).toBeGreaterThan(0);
    // Input and send button present.
    expect(chat.querySelector("form input")).not.toBeNull();
    expect(chat.querySelector("form button")).not.toBeNull();
    t.detach();
  });

  it("submitting a message renders the user bubble + 'thinking…' placeholder, then swaps in the answer", async () => {
    const sendMessage = vi.fn((msg, cb) => {
      // Emulate the background returning a chat reply.
      setTimeout(() => cb({ ok: true, answer: "Here's what it means…" }), 0);
    });
    const t = new SelectionTools({ api: { runtime: { sendMessage } } });
    t.attach();
    t.activeSelection = {
      text: "selected paragraph",
      range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1, sticky: false,
    };
    t._openChat();

    const input = t.root.querySelector(".chat form input");
    const form = t.root.querySelector(".chat form");
    input.value = "what does this mean?";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

    // After submit, render shows user bubble + loading assistant bubble.
    let bubbles = Array.from(t.root.querySelectorAll(".chat .messages .msg"));
    expect(bubbles.some((b) => b.classList.contains("user") && b.textContent === "what does this mean?")).toBe(true);
    expect(bubbles.some((b) => b.classList.contains("ai") && b.classList.contains("loading"))).toBe(true);

    // Wait for the mocked response.
    await new Promise((r) => setTimeout(r, 5));
    bubbles = Array.from(t.root.querySelectorAll(".chat .messages .msg"));
    const aiFinal = bubbles.find((b) => b.classList.contains("ai") && !b.classList.contains("loading"));
    expect(aiFinal?.textContent).toBe("Here's what it means…");

    // Verify the message we sent to the background contains the new turn.
    const sent = sendMessage.mock.calls[0][0];
    expect(sent.type).toBe("passpartu:chat");
    expect(sent.messages[sent.messages.length - 1].content).toBe("what does this mean?");
    expect(sent.selectedText).toBe("selected paragraph");
    t.detach();
  });

  it("a follow-up turn includes the prior assistant reply in the outbound history", async () => {
    let callIdx = 0;
    const sendMessage = vi.fn((msg, cb) => {
      callIdx++;
      const reply = callIdx === 1 ? "First answer." : "Second answer (with context).";
      setTimeout(() => cb({ ok: true, answer: reply }), 0);
    });
    const t = new SelectionTools({ api: { runtime: { sendMessage } } });
    t.attach();
    t.activeSelection = {
      text: "selected text",
      range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1, sticky: false,
    };
    t._openChat();

    // First turn
    let input = t.root.querySelector(".chat form input");
    let form = t.root.querySelector(".chat form");
    input.value = "first question";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 5));

    // Second turn
    input = t.root.querySelector(".chat form input");
    form = t.root.querySelector(".chat form");
    input.value = "follow-up";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 5));

    // Second background message should include both prior turns.
    const second = sendMessage.mock.calls[1][0];
    const roles = second.messages.map((m) => m.role);
    expect(roles).toEqual(["user", "assistant", "user"]);
    expect(second.messages[0].content).toBe("first question");
    expect(second.messages[1].content).toBe("First answer.");
    expect(second.messages[2].content).toBe("follow-up");
    t.detach();
  });
});

// ---- helpers --------------------------------------------------------------

function fakeApi() {
  return { runtime: { sendMessage: () => {} } };
}
function collectButtonLabels(t) {
  const out = [];
  // Reach into the closed shadow via the saved root reference (test-only).
  const root = t.root;
  if (!root) return out;
  for (const btn of root.querySelectorAll(".toolbar button")) {
    out.push(btn.textContent);
  }
  return out;
}
