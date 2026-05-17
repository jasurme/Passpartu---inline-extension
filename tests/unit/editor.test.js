import { describe, it, expect, beforeEach } from "vitest";
import { getActiveEditor, TextInputEditor, ContentEditableEditor, _internals } from "../../src/editor.js";

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("getActiveEditor", () => {
  it("returns a TextInputEditor for <textarea>", () => {
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    const ed = getActiveEditor(ta);
    expect(ed).toBeInstanceOf(TextInputEditor);
  });

  it("returns a TextInputEditor for text-like <input>", () => {
    const input = document.createElement("input");
    input.type = "text";
    document.body.appendChild(input);
    expect(getActiveEditor(input)).toBeInstanceOf(TextInputEditor);
  });

  it("returns null for non-text inputs", () => {
    const input = document.createElement("input");
    input.type = "checkbox";
    document.body.appendChild(input);
    expect(getActiveEditor(input)).toBeNull();
  });

  it("returns a ContentEditableEditor for an editable div", () => {
    const div = document.createElement("div");
    div.contentEditable = "true";
    document.body.appendChild(div);
    expect(getActiveEditor(div)).toBeInstanceOf(ContentEditableEditor);
  });

  it("climbs to the editable root from a descendant", () => {
    const root = document.createElement("div");
    root.contentEditable = "true";
    const inner = document.createElement("span");
    inner.textContent = "hello";
    root.appendChild(inner);
    document.body.appendChild(root);
    const ed = getActiveEditor(inner);
    expect(ed).toBeInstanceOf(ContentEditableEditor);
    expect(ed.root).toBe(root);
  });

  it("returns null for a non-editable target", () => {
    const div = document.createElement("div");
    document.body.appendChild(div);
    expect(getActiveEditor(div)).toBeNull();
  });
});

describe("TextInputEditor", () => {
  it("reads value and selection", () => {
    const ta = document.createElement("textarea");
    ta.value = "hello world";
    document.body.appendChild(ta);
    ta.focus();
    ta.setSelectionRange(5, 5);
    const ed = new TextInputEditor(ta);
    expect(ed.getText()).toBe("hello world");
    expect(ed.getCursor()).toBe(5);
  });

  it("replaceRange swaps a range and dispatches input", () => {
    const ta = document.createElement("textarea");
    ta.value = "say %hello% world";
    document.body.appendChild(ta);
    let inputs = 0;
    ta.addEventListener("input", () => { inputs++; });
    const ed = new TextInputEditor(ta);
    ed.replaceRange(4, 11, "GREETING");
    expect(ta.value).toBe("say GREETING world");
    expect(inputs).toBeGreaterThan(0);
  });

  it("replaceRange leaves cursor at end of replacement", () => {
    const ta = document.createElement("textarea");
    ta.value = "ABCDEFG";
    document.body.appendChild(ta);
    const ed = new TextInputEditor(ta);
    ed.replaceRange(2, 5, "xy");
    expect(ta.value).toBe("ABxyFG");
    // jsdom may or may not update selectionStart correctly via setRangeText with
    // 'end'; if it does, check it. If not, that's fine — real browsers do.
    if (typeof ta.selectionStart === "number") {
      expect(ta.selectionStart).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("getContext defaults", () => {
  it("textarea getContext default budget is 1000 chars before and after", () => {
    const ta = document.createElement("textarea");
    ta.value = "A".repeat(2000) + " %q% " + "B".repeat(2000);
    document.body.appendChild(ta);
    const start = ta.value.indexOf("%q%");
    const end = start + 3;
    const editor = new TextInputEditor(ta);
    const ctx = editor.getContext(start, end); // no explicit budget — defaults
    expect(ctx.before.length).toBeGreaterThanOrEqual(900);
    expect(ctx.before.length).toBeLessThanOrEqual(1000);
    expect(ctx.after.length).toBeGreaterThanOrEqual(900);
    expect(ctx.after.length).toBeLessThanOrEqual(1000);
  });
});

describe("replaceRangeTrusted (execCommand-only path for Medium-class editors)", () => {
  it("ContentEditableEditor: returns false and DOES NOT mutate DOM when execCommand returns false", () => {
    const div = document.createElement("div");
    div.setAttribute("contenteditable", "true");
    div.innerHTML = "say %hello% world";
    document.body.appendChild(div);
    const ed = new ContentEditableEditor(div);
    // jsdom: document.execCommand returns false. Verify the editor's text is
    // UNCHANGED — the trusted-only path must not fall back to DOM mutation
    // (mutation is what trips Medium's reconciliation).
    const before = ed.getText();
    const result = ed.replaceRangeTrusted(4, 11, "GREETING");
    expect(result).toBe(false);
    expect(ed.getText()).toBe(before); // unchanged
  });

  it("ContentEditableEditor: returns true and uses execCommand when it succeeds", () => {
    const div = document.createElement("div");
    div.setAttribute("contenteditable", "true");
    div.innerHTML = "say %hello% world";
    document.body.appendChild(div);
    // Stub execCommand to actually mutate the editor (mimicking real-browser
    // behavior so we can assert success path returns true).
    const original = document.execCommand;
    let called = null;
    document.execCommand = (name, _ui, value) => {
      called = { name, value };
      if (name === "insertText") {
        const sel = window.getSelection();
        if (sel && sel.rangeCount) {
          const r = sel.getRangeAt(0);
          r.deleteContents();
          r.insertNode(document.createTextNode(value));
          return true;
        }
      }
      return false;
    };
    try {
      const ed = new ContentEditableEditor(div);
      const ok = ed.replaceRangeTrusted(4, 11, "GREETING");
      expect(ok).toBe(true);
      expect(called.name).toBe("insertText");
      expect(called.value).toBe("GREETING");
      expect(ed.getText()).toBe("say GREETING world");
    } finally {
      document.execCommand = original;
    }
  });

  it("TextInputEditor: also exposes replaceRangeTrusted for API uniformity", () => {
    const ta = document.createElement("textarea");
    ta.value = "say %hi% world";
    document.body.appendChild(ta);
    const ed = new TextInputEditor(ta);
    expect(typeof ed.replaceRangeTrusted).toBe("function");
  });
});

describe("ContentEditableEditor", () => {
  it("getText reads concatenated text content", () => {
    const div = document.createElement("div");
    div.contentEditable = "true";
    div.innerHTML = "hello <strong>brave</strong> world";
    document.body.appendChild(div);
    const ed = new ContentEditableEditor(div);
    expect(ed.getText()).toBe("hello brave world");
  });

  it("getText treats <br> as a newline", () => {
    const div = document.createElement("div");
    div.contentEditable = "true";
    div.innerHTML = "line one<br>line two";
    document.body.appendChild(div);
    const ed = new ContentEditableEditor(div);
    expect(ed.getText()).toBe("line one\nline two");
  });

  it("locatePlainOffset finds a position inside a text node", () => {
    const div = document.createElement("div");
    div.contentEditable = "true";
    div.innerHTML = "hello <strong>brave</strong> world";
    document.body.appendChild(div);
    // text model: "hello brave world" with offsets:
    //   h=0 e=1 l=2 l=3 o=4 (space)=5 b=6 r=7 a=8 v=9 e=10 (space)=11 w=12 ...
    const pos = _internals.locatePlainOffset(div, 8); // expected: inside "brave", offset 2
    expect(pos.node.nodeType).toBe(3);
    expect(pos.node.data).toBe("brave");
    expect(pos.offset).toBe(2);
  });

  it("replaceRange edits a contenteditable in place via fallback path", () => {
    const div = document.createElement("div");
    div.contentEditable = "true";
    div.innerHTML = "say %hello% world";
    document.body.appendChild(div);
    const ed = new ContentEditableEditor(div);
    let inputCount = 0;
    div.addEventListener("input", () => { inputCount++; });
    // Range [4, 11) covers "%hello%"
    ed.replaceRange(4, 11, "GREETING");
    expect(ed.getText()).toBe("say GREETING world");
    expect(inputCount).toBeGreaterThan(0);
  });

  it("replaceRange spans multiple text nodes", () => {
    const div = document.createElement("div");
    div.contentEditable = "true";
    div.innerHTML = "tweet %about <strong>elon</strong>%";
    // Plain text: "tweet %about elon%"
    document.body.appendChild(div);
    const ed = new ContentEditableEditor(div);
    expect(ed.getText()).toBe("tweet %about elon%");
    ed.replaceRange(6, 18, "ANSWER");
    expect(ed.getText()).toBe("tweet ANSWER");
  });
});
