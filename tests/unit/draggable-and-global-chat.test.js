import { describe, it, expect, beforeEach } from "vitest";
import { SelectionTools } from "../../src/selection-tools.js";
import { buildChatMessages } from "../../src/llm.js";

beforeEach(() => { document.body.innerHTML = ""; });
const fakeApi = () => ({ runtime: { sendMessage: () => {} } });

// ---- Drag-to-move ---------------------------------------------------------

describe("Drag-to-move on chat / popup headers", () => {
  it("dragging the chat header moves the panel and sets userMoved flag", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: "x", range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1, sticky: true,
    };
    t.chatSession = { messages: [], selectedText: "x", pending: false };
    t._renderChat();
    const wrap = t.root.querySelector(".chat");
    const header = t.root.querySelector(".chat .header");
    // Force the panel to a known starting position.
    wrap.getBoundingClientRect = () => ({ left: 100, top: 100, right: 520, bottom: 400, width: 420, height: 300 });
    header.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 200, clientY: 150 }));
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, clientX: 350, clientY: 220 }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect(wrap.style.left).toBe(`${100 + 150}px`);
    expect(wrap.style.top).toBe(`${100 + 70}px`);
    expect(t.activeSelection.userMoved).toBe(true);
    t.detach();
  });

  it("after a drag, _reposition leaves the panel where the user put it (no auto-snap-back)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: "x", range: { getBoundingClientRect: () => ({ left: 5, top: 5, width: 100, height: 20 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1, sticky: true,
      userMoved: true,
    };
    t.chatSession = { messages: [], selectedText: "x", pending: false };
    t._renderChat();
    const wrap = t.root.querySelector(".chat");
    wrap.style.left = "777px";
    wrap.style.top = "333px";
    t._reposition(); // simulate scroll
    expect(wrap.style.left).toBe("777px");
    expect(wrap.style.top).toBe("333px");
    t.detach();
  });

  it("clicking the close button inside the header does NOT start a drag", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t.activeSelection = {
      text: "x", range: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) },
      isEditable: false, editor: null, plainStart: -1, plainEnd: -1, sticky: true,
    };
    t.chatSession = { messages: [], selectedText: "x", pending: false };
    t._renderChat();
    const close = t.root.querySelector(".chat .header .close");
    close.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    // userMoved should NOT have been set.
    expect(t.activeSelection?.userMoved).toBeFalsy();
    t.detach();
  });
});

// ---- J,J → global chat ---------------------------------------------------

describe("⌘J J (double-tap J with Cmd/Ctrl held) opens a global chat", () => {
  const k = (opts) => new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true, ...opts });

  it("two ⌘J presses within 400ms open a fresh chat", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    document.dispatchEvent(k({ metaKey: true }));
    expect(t.root.querySelector(".chat")).toBeNull(); // first ⌘J just records
    document.dispatchEvent(k({ metaKey: true }));
    expect(t.root.querySelector(".chat")).not.toBeNull();
    expect(t.chatSession.selectedText).toBe("");
    expect(t.chatSession.contextLabel).toBeNull();
    t.detach();
  });

  it("Ctrl+J twice also opens (cross-platform)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    document.dispatchEvent(k({ ctrlKey: true }));
    document.dispatchEvent(k({ ctrlKey: true }));
    expect(t.root.querySelector(".chat")).not.toBeNull();
    t.detach();
  });

  it("⌘J J toggles: pressing again while chat is open closes it", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    // Open
    document.dispatchEvent(k({ metaKey: true }));
    document.dispatchEvent(k({ metaKey: true }));
    expect(t.root.querySelector(".chat")).not.toBeNull();
    expect(t.chatSession).not.toBeNull();
    // Toggle off — another double-tap closes
    document.dispatchEvent(k({ metaKey: true }));
    document.dispatchEvent(k({ metaKey: true }));
    expect(t.root.querySelector(".chat")).toBeNull();
    expect(t.chatSession).toBeNull();
    t.detach();
  });

  it("a single ⌘J does nothing (next-press timer is set, but no chat yet)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    document.dispatchEvent(k({ metaKey: true }));
    expect(t.root.querySelector(".chat")).toBeNull();
    t.detach();
  });

  it("plain J (no modifier) does NOT trigger (no longer hijacking unmodified keys)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    document.dispatchEvent(k({}));
    document.dispatchEvent(k({}));
    expect(t.root.querySelector(".chat")).toBeNull();
    t.detach();
  });

  it("preventDefault is called on every ⌘J (suppresses the browser Downloads shortcut)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const ev = k({ metaKey: true });
    let prevented = false;
    const orig = ev.preventDefault.bind(ev);
    ev.preventDefault = () => { prevented = true; orig(); };
    document.dispatchEvent(ev);
    expect(prevented).toBe(true);
    t.detach();
  });

  it("DOES trigger even while typing in an editable element — ⌘J J is a global shortcut, not typing", () => {
    // Cmd+J with a modifier is a deliberate combo, not text entry; it should
    // work everywhere including inside text fields. Real-world: user typing
    // a tweet on X.com presses ⌘J J → chat opens.
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    const ta = document.createElement("textarea");
    ta.getBoundingClientRect = () => ({ left: 0, top: 0, right: 500, bottom: 200, width: 500, height: 200 });
    document.body.appendChild(ta);
    ta.focus();
    ta.dispatchEvent(k({ metaKey: true, bubbles: true }));
    ta.dispatchEvent(k({ metaKey: true, bubbles: true }));
    expect(t.root.querySelector(".chat")).not.toBeNull();
    t.detach();
  });

  it("listener registered on BOTH window and document (defends against pages that stopPropagation on document capture)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    // Dispatch on window directly — should still trigger our handler.
    window.dispatchEvent(k({ metaKey: true, bubbles: true }));
    window.dispatchEvent(k({ metaKey: true, bubbles: true }));
    expect(t.root.querySelector(".chat")).not.toBeNull();
    t.detach();
  });

  it("dedupes between window and document so the same event doesn't double-fire (which would falsely trigger on FIRST press)", () => {
    // Each dispatched event traverses both window and document in capture
    // phase. Without dedupe the handler would run twice per event:
    //   1st run sets _lastJTap = now;
    //   2nd run sees (now - _lastJTap) ≈ 0 < 600 and triggers the chat.
    // Dedupe via e.__passpartuHandled prevents that.
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    document.dispatchEvent(k({ metaKey: true, bubbles: true }));
    // ONE press should NOT have opened the chat.
    expect(t.root.querySelector(".chat")).toBeNull();
    t.detach();
  });

  it("double-tap window is forgiving: ~500ms between presses still triggers (within 600ms budget)", async () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    document.dispatchEvent(k({ metaKey: true, bubbles: true }));
    await new Promise((r) => setTimeout(r, 500));
    document.dispatchEvent(k({ metaKey: true, bubbles: true }));
    expect(t.root.querySelector(".chat")).not.toBeNull();
    t.detach();
  });

  it("global chat: no SELECTED TEXT preview rendered (empty selectedText hides the context block)", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t._openGlobalChat();
    const chat = t.root.querySelector(".chat");
    expect(chat).not.toBeNull();
    expect(chat.querySelector(".context")).toBeNull();
    t.detach();
  });
});

// ---- Resize handles -----------------------------------------------------

describe("Resize handles on chat / popup", () => {
  it("chat panel renders resize handles for left/right/bottom edges", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t._openGlobalChat();
    const chat = t.root.querySelector(".chat");
    expect(chat.querySelector(".resize-handle.resize-left")).not.toBeNull();
    expect(chat.querySelector(".resize-handle.resize-right")).not.toBeNull();
    expect(chat.querySelector(".resize-handle.resize-bottom")).not.toBeNull();
    t.detach();
  });

  it("dragging the right edge enlarges width and persists size on activeSelection", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t._openGlobalChat();
    const chat = t.root.querySelector(".chat");
    chat.getBoundingClientRect = () => ({ left: 100, top: 100, right: 520, bottom: 400, width: 420, height: 300 });
    const right = chat.querySelector(".resize-handle.resize-right");
    right.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 520, clientY: 200 }));
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, clientX: 700, clientY: 200 }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect(chat.style.width).toBe("600px"); // 420 + 180
    expect(t.activeSelection.size.w).toBe(600);
    expect(t.activeSelection.userMoved).toBe(true);
    t.detach();
  });

  it("dragging the left edge shrinks width and shifts left to keep right edge anchored", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t._openGlobalChat();
    const chat = t.root.querySelector(".chat");
    chat.getBoundingClientRect = () => ({ left: 100, top: 100, right: 520, bottom: 400, width: 420, height: 300 });
    const left = chat.querySelector(".resize-handle.resize-left");
    left.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 100, clientY: 200 }));
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    // Width shrinks by 100 → 320; left shifts +100 → 200; right edge stays at 520
    expect(chat.style.width).toBe("320px");
    expect(chat.style.left).toBe("200px");
    t.detach();
  });

  it("dragging the bottom edge increases height", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t._openGlobalChat();
    const chat = t.root.querySelector(".chat");
    chat.getBoundingClientRect = () => ({ left: 100, top: 100, right: 520, bottom: 400, width: 420, height: 300 });
    const bottom = chat.querySelector(".resize-handle.resize-bottom");
    bottom.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 300, clientY: 400 }));
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, clientX: 300, clientY: 600 }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect(chat.style.height).toBe("500px");
    t.detach();
  });

  it("min-size enforced: shrinking past 320×200 clamps to the floor", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t._openGlobalChat();
    const chat = t.root.querySelector(".chat");
    chat.getBoundingClientRect = () => ({ left: 100, top: 100, right: 520, bottom: 400, width: 420, height: 300 });
    const right = chat.querySelector(".resize-handle.resize-right");
    right.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: 520, clientY: 200 }));
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, clientX: 0, clientY: 200 }));
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect(chat.style.width).toBe("320px"); // clamped to min
    t.detach();
  });
});

// ---- Position + size persist across chat re-renders --------------------

describe("Resized & dragged dimensions survive chat re-renders (each new turn)", () => {
  it("after a drag + resize, the next _renderChat re-applies the same left/top/width/height", () => {
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t._openGlobalChat();
    t.activeSelection.userMoved = true;
    t.activeSelection.position = { left: 700, top: 50 };
    t.activeSelection.size = { w: 560, h: 420 };
    t.chatSession.messages.push({ role: "user", content: "hi" });
    t._renderChat();
    const chat = t.root.querySelector(".chat");
    expect(chat.style.left).toBe("700px");
    expect(chat.style.top).toBe("50px");
    expect(chat.style.width).toBe("560px");
    expect(chat.style.height).toBe("420px");
    t.detach();
  });

  it("regression: _positionFloating runs in rAF and used to clobber dragged position — verify rAF DOESN'T overwrite", async () => {
    // The bug: _renderChat applied saved sel.position to style.left/top, then
    // unconditionally called _positionFloating which queued a rAF that wrote
    // a NEW (auto-computed) left/top — clobbering the user's drag. The fix
    // skips _positionFloating when sel.position exists.
    const t = new SelectionTools({ api: fakeApi() });
    t.attach();
    t._openGlobalChat();
    t.activeSelection.userMoved = true;
    t.activeSelection.position = { left: 900, top: 80 };
    t.chatSession.messages.push({ role: "user", content: "hi" });
    t._renderChat();
    // Wait for any pending requestAnimationFrame to flush.
    await new Promise((r) => requestAnimationFrame(() => r()));
    await new Promise((r) => setTimeout(r, 0));
    const chat = t.root.querySelector(".chat");
    expect(chat.style.left).toBe("900px");
    expect(chat.style.top).toBe("80px");
    t.detach();
  });
});

// ---- buildChatMessages handles empty selectedText -----------------------

describe("buildChatMessages with empty selection (global chat)", () => {
  it("omits the SELECTED TEXT block when selectedText is empty", () => {
    const built = buildChatMessages({
      messages: [{ role: "user", content: "what's 2+2" }],
      selectedText: "",
      now: new Date("2026-05-09T10:00:00Z"),
    });
    expect(built[0].content).toContain("USER QUESTION:");
    expect(built[0].content).not.toContain("SELECTED TEXT");
    expect(built[0].content).not.toMatch(/<<<\s*>>>/);
  });

  it("omits the SELECTED TEXT block when selectedText is whitespace-only", () => {
    const built = buildChatMessages({
      messages: [{ role: "user", content: "hi" }],
      selectedText: "   \n\n  ",
      now: new Date("2026-05-09T10:00:00Z"),
    });
    expect(built[0].content).not.toContain("SELECTED TEXT");
  });

  it("INCLUDES the SELECTED TEXT block when selectedText is real content", () => {
    const built = buildChatMessages({
      messages: [{ role: "user", content: "explain" }],
      selectedText: "neurons fire when threshold reached",
      now: new Date("2026-05-09T10:00:00Z"),
    });
    expect(built[0].content).toContain("SELECTED TEXT");
    expect(built[0].content).toContain("neurons fire");
  });
});
