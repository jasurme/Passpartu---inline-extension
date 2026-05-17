import { describe, it, expect, beforeEach, vi } from "vitest";
import { SelectionTools } from "../../src/selection-tools.js";

beforeEach(() => { document.body.innerHTML = ""; });

function makeBigEditor(kind = "textarea") {
  const el = document.createElement(kind === "ce" ? "div" : "textarea");
  if (kind === "ce") el.setAttribute("contenteditable", "true");
  el.value = el.value || "";
  el.textContent = "draft so far";
  // Make it large enough to qualify (>= 200×60).
  el.getBoundingClientRect = () => ({ left: 100, top: 100, right: 600, bottom: 300, width: 500, height: 200 });
  document.body.appendChild(el);
  return el;
}

const fakeApi = () => ({ runtime: { sendMessage: () => {} } });

describe("Cursor button — appears when an editable element is focused", () => {
  it("focusin on a large textarea renders the cursor button at the editor's bottom-right", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const ta = makeBigEditor();
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    const btn = t.root.querySelector(".cursor-btn");
    expect(btn).not.toBeNull();
    // Bottom-right of the editor: editor.right=600, editor.bottom=300, button=36px, margin=10
    // → left = min(max(10, 600-36-10), vw-46) = 554
    // → top  = min(max(10, 300-36-10), vh-46) = 254
    expect(btn.style.left).toBe("554px");
    expect(btn.style.top).toBe("254px");
    t.detach();
  });

  it("skips tiny <input> fields (search boxes / form fields under ~240px wide)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const tiny = document.createElement("input");
    tiny.type = "text";
    tiny.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 30, width: 200, height: 30 });
    document.body.appendChild(tiny);
    tiny.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(t.root.querySelector(".cursor-btn")).toBeNull();
    t.detach();
  });

  it("ALWAYS shows on contenteditable, even when small (LinkedIn-style collapsed comment box)", () => {
    // Bug we hit: LinkedIn's compose box is ~280×40 when first focused, only
    // expands after the user starts typing. A height threshold of 60 missed it.
    // Now: contenteditable always qualifies regardless of rect size.
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const ce = document.createElement("div");
    ce.setAttribute("contenteditable", "true");
    ce.getBoundingClientRect = () => ({ left: 100, top: 100, right: 380, bottom: 140, width: 280, height: 40 });
    document.body.appendChild(ce);
    ce.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(t.root.querySelector(".cursor-btn")).not.toBeNull();
    t.detach();
  });

  it("ALWAYS shows on <textarea>, regardless of rect size", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const ta = document.createElement("textarea");
    ta.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 });
    document.body.appendChild(ta);
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(t.root.querySelector(".cursor-btn")).not.toBeNull();
    t.detach();
  });

  it("contenteditable also gets the cursor button when sufficiently large", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const ce = makeBigEditor("ce");
    ce.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(t.root.querySelector(".cursor-btn")).not.toBeNull();
    t.detach();
  });

  it("catches already-focused editor at attach time (autofocus / modal-opened-before-attach)", () => {
    // The editor is focused BEFORE attach() runs. Without catching this,
    // there's no focusin event and the button never shows.
    const ta = document.createElement("textarea");
    ta.getBoundingClientRect = () => ({ left: 100, top: 100, right: 600, bottom: 300, width: 500, height: 200 });
    document.body.appendChild(ta);
    ta.focus();
    expect(document.activeElement).toBe(ta);
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    expect(t.root.querySelector(".cursor-btn")).not.toBeNull();
    expect(t._focusedEditor?.el).toBe(ta);
    t.detach();
  });
});

describe("Cursor button — hides when popup/toolbar/chat takes over", () => {
  it("does NOT render while a chat is already open", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    // Pretend a chat is open.
    t.activeSelection = { text: "x", range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) }, isEditable: false, editor: null, plainStart: -1, plainEnd: -1, sticky: true };
    t.chatSession = { messages: [], selectedText: "x", pending: false };
    t._renderChat();
    expect(t.root.querySelector(".chat")).not.toBeNull();
    const ta = makeBigEditor();
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    // Chat stays; cursor button is NOT injected.
    expect(t.root.querySelector(".chat")).not.toBeNull();
    expect(t.root.querySelector(".cursor-btn")).toBeNull();
    t.detach();
  });

  it("re-renders after the chat is closed (cursor button comes back if editor still focused)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const ta = makeBigEditor();
    ta.focus();
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    // Simulate user clicking the cursor button → chat opens.
    expect(t.root.querySelector(".cursor-btn")).not.toBeNull();
    t._openChatFromCursor();
    expect(t.root.querySelector(".chat")).not.toBeNull();
    expect(t.root.querySelector(".cursor-btn")).toBeNull();
    // Close chat.
    t._hideUI();
    // Cursor button should be back (focused editor still set).
    expect(t.root.querySelector(".cursor-btn")).not.toBeNull();
    t.detach();
  });
});

describe("Cursor button — opens chat seeded with editor text as 'Your draft'", () => {
  it("clicking the button captures editor text and opens chat with contextLabel='Your draft'", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const ta = makeBigEditor();
    ta.value = "I'm working on a tweet about neurons. They are…";
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    const btn = t.root.querySelector(".cursor-btn");
    btn.click();
    expect(t.root.querySelector(".chat")).not.toBeNull();
    expect(t.chatSession.contextLabel).toBe("Your draft");
    expect(t.chatSession.selectedText).toBe("I'm working on a tweet about neurons. They are…");
    // Context preview header reflects the label.
    const ctxLabel = t.root.querySelector(".chat .context .label");
    expect(ctxLabel.textContent).toBe("Your draft");
    t.detach();
  });

  it("button mousedown is preventDefaulted (keeps editor focused, doesn't shift caret)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const ta = makeBigEditor();
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    const btn = t.root.querySelector(".cursor-btn");
    let prevented = false;
    const ev = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    const orig = ev.preventDefault.bind(ev);
    ev.preventDefault = () => { prevented = true; orig(); };
    btn.dispatchEvent(ev);
    expect(prevented).toBe(true);
    t.detach();
  });
});

describe("Cursor button — focusout hides after debounce, focusin re-shows", () => {
  it("focusout from editor removes the button (after the blur timer fires)", async () => {
    vi.useFakeTimers();
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const ta = makeBigEditor();
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(t.root.querySelector(".cursor-btn")).not.toBeNull();
    ta.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    // Button still there until debounce fires.
    expect(t.root.querySelector(".cursor-btn")).not.toBeNull();
    vi.advanceTimersByTime(100);
    expect(t.root.querySelector(".cursor-btn")).toBeNull();
    t.detach();
    vi.useRealTimers();
  });
});
