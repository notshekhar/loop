import { describe, expect, it } from "vitest";

import {
  type KeybindingCommand,
  type KeybindingShortcut,
  type KeybindingWhenNode,
  type ResolvedKeybindingsConfig,
} from "@loop/contracts";
import {
  formatShortcutLabel,
  isChatNewShortcut,
  isChatNewLocalShortcut,
  isDiffToggleShortcut,
  modelPickerJumpCommandForIndex,
  modelPickerJumpIndexFromCommand,
  isOpenFavoriteEditorShortcut,
  isTerminalClearShortcut,
  isTerminalCloseShortcut,
  isTerminalNewShortcut,
  isTerminalSplitShortcut,
  isTerminalSplitVerticalShortcut,
  isTerminalToggleShortcut,
  resolveShortcutCommand,
  shouldShowModelPickerJumpHints,
  shouldShowThreadJumpHints,
  shortcutLabelForCommand,
  terminalDeleteShortcutData,
  terminalNavigationShortcutData,
  threadJumpCommandForIndex,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
  type ShortcutEventLike,
} from "./keybindings";

function event(overrides: Partial<ShortcutEventLike> = {}): ShortcutEventLike {
  return {
    key: "j",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...overrides,
  };
}

function modShortcut(
  key: string,
  overrides: Partial<Omit<KeybindingShortcut, "key">> = {},
): KeybindingShortcut {
  return {
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    modKey: true,
    ...overrides,
  };
}

function whenIdentifier(name: string): KeybindingWhenNode {
  return { type: "identifier", name };
}

function whenNot(node: KeybindingWhenNode): KeybindingWhenNode {
  return { type: "not", node };
}

function whenAnd(left: KeybindingWhenNode, right: KeybindingWhenNode): KeybindingWhenNode {
  return { type: "and", left, right };
}

interface TestBinding {
  shortcut: KeybindingShortcut;
  command: KeybindingCommand;
  whenAst?: KeybindingWhenNode;
}

function compile(bindings: TestBinding[]): ResolvedKeybindingsConfig {
  return bindings.map((binding) => ({
    command: binding.command,
    shortcut: binding.shortcut,
    ...(binding.whenAst ? { whenAst: binding.whenAst } : {}),
  }));
}

const DEFAULT_BINDINGS = compile([
  { shortcut: modShortcut("b"), command: "sidebar.toggle" },
  { shortcut: modShortcut("j"), command: "terminal.toggle" },
  { shortcut: modShortcut("b", { altKey: true }), command: "rightPanel.toggle" },
  {
    shortcut: modShortcut("d"),
    command: "terminal.split",
    whenAst: whenIdentifier("terminalFocus"),
  },
  {
    shortcut: modShortcut("d", { shiftKey: true }),
    command: "terminal.splitVertical",
    whenAst: whenIdentifier("terminalFocus"),
  },
  {
    shortcut: modShortcut("n"),
    command: "terminal.new",
    whenAst: whenIdentifier("terminalFocus"),
  },
  {
    shortcut: modShortcut("w"),
    command: "terminal.close",
    whenAst: whenIdentifier("terminalFocus"),
  },
  {
    shortcut: modShortcut("d"),
    command: "diff.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("k"),
    command: "commandPalette.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("p"),
    command: "filePicker.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("f", { shiftKey: true }),
    command: "projectSearch.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  {
    shortcut: modShortcut("m", { shiftKey: true }),
    command: "modelPicker.toggle",
    whenAst: whenNot(whenIdentifier("terminalFocus")),
  },
  { shortcut: modShortcut("o", { shiftKey: true }), command: "chat.new" },
  { shortcut: modShortcut("n", { shiftKey: true }), command: "chat.newLocal" },
  { shortcut: modShortcut("o"), command: "editor.openFavorite" },
  { shortcut: modShortcut("[", { shiftKey: true }), command: "thread.previous" },
  { shortcut: modShortcut("]", { shiftKey: true }), command: "thread.next" },
  { shortcut: modShortcut("1"), command: "thread.jump.1" },
  { shortcut: modShortcut("2"), command: "thread.jump.2" },
  { shortcut: modShortcut("3"), command: "thread.jump.3" },
  {
    shortcut: modShortcut("1"),
    command: "modelPicker.jump.1",
    whenAst: whenIdentifier("modelPickerOpen"),
  },
  {
    shortcut: modShortcut("2"),
    command: "modelPicker.jump.2",
    whenAst: whenIdentifier("modelPickerOpen"),
  },
  {
    shortcut: modShortcut("3"),
    command: "modelPicker.jump.3",
    whenAst: whenIdentifier("modelPickerOpen"),
  },
]);

describe("isTerminalToggleShortcut", () => {
  it("matches Cmd+J on macOS", () => {
    expect(isTerminalToggleShortcut(event({ metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
      })).toBe(true);
  });

  it("matches Ctrl+J on non-macOS", () => {
    expect(isTerminalToggleShortcut(event({ ctrlKey: true }), DEFAULT_BINDINGS, { platform: "Win32" })).toBe(true);
  });

  it("matches Ctrl+J on non-macOS while terminalFocus is true", () => {
    expect(isTerminalToggleShortcut(event({ ctrlKey: true }), DEFAULT_BINDINGS, {
        platform: "Win32",
        context: { terminalFocus: true },
      })).toBe(true);
  });
});

describe("split/new/close terminal shortcuts", () => {
  it("requires terminalFocus for default split/new/close bindings", () => {
    expect(isTerminalSplitShortcut(event({ key: "d", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      })).toBe(false);
    expect(isTerminalSplitVerticalShortcut(
        event({ key: "d", metaKey: true, shiftKey: true }),
        DEFAULT_BINDINGS,
        {
          platform: "MacIntel",
          context: { terminalFocus: false },
        },
      )).toBe(false);
    expect(isTerminalNewShortcut(event({ key: "n", ctrlKey: true }), DEFAULT_BINDINGS, {
        platform: "Linux",
        context: { terminalFocus: false },
      })).toBe(false);
    expect(isTerminalCloseShortcut(event({ key: "w", ctrlKey: true }), DEFAULT_BINDINGS, {
        platform: "Linux",
        context: { terminalFocus: false },
      })).toBe(false);
  });

  it("matches split/new when terminalFocus is true", () => {
    expect(isTerminalSplitShortcut(event({ key: "d", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: true },
      })).toBe(true);
    expect(isTerminalSplitVerticalShortcut(
        event({ key: "d", metaKey: true, shiftKey: true }),
        DEFAULT_BINDINGS,
        {
          platform: "MacIntel",
          context: { terminalFocus: true },
        },
      )).toBe(true);
    expect(isTerminalNewShortcut(event({ key: "n", ctrlKey: true }), DEFAULT_BINDINGS, {
        platform: "Linux",
        context: { terminalFocus: true },
      })).toBe(true);
    expect(isTerminalCloseShortcut(event({ key: "w", ctrlKey: true }), DEFAULT_BINDINGS, {
        platform: "Linux",
        context: { terminalFocus: true },
      })).toBe(true);
  });

  it("supports when expressions", () => {
    const keybindings = compile([
      {
        shortcut: modShortcut("\\"),
        command: "terminal.split",
        whenAst: whenAnd(whenIdentifier("terminalOpen"), whenNot(whenIdentifier("terminalFocus"))),
      },
      {
        shortcut: modShortcut("n", { shiftKey: true }),
        command: "terminal.new",
        whenAst: whenAnd(whenIdentifier("terminalOpen"), whenNot(whenIdentifier("terminalFocus"))),
      },
      { shortcut: modShortcut("j"), command: "terminal.toggle" },
    ]);
    expect(isTerminalSplitShortcut(event({ key: "\\", ctrlKey: true }), keybindings, {
        platform: "Win32",
        context: { terminalOpen: true, terminalFocus: false },
      })).toBe(true);
    expect(isTerminalSplitShortcut(event({ key: "\\", ctrlKey: true }), keybindings, {
        platform: "Win32",
        context: { terminalOpen: false, terminalFocus: false },
      })).toBe(false);
    expect(isTerminalNewShortcut(event({ key: "n", ctrlKey: true, shiftKey: true }), keybindings, {
        platform: "Win32",
        context: { terminalOpen: true, terminalFocus: false },
      })).toBe(true);
  });

  it("supports when boolean literals", () => {
    const keybindings = compile([
      { shortcut: modShortcut("n"), command: "terminal.new", whenAst: whenIdentifier("true") },
      { shortcut: modShortcut("m"), command: "terminal.new", whenAst: whenIdentifier("false") },
    ]);

    expect(isTerminalNewShortcut(event({ key: "n", ctrlKey: true }), keybindings, {
        platform: "Linux",
      })).toBe(true);
    expect(isTerminalNewShortcut(event({ key: "m", ctrlKey: true }), keybindings, {
        platform: "Linux",
      })).toBe(false);
  });
});

describe("shortcutLabelForCommand", () => {
  it("returns the effective binding label", () => {
    const bindings = compile([
      {
        shortcut: modShortcut("\\"),
        command: "terminal.split",
        whenAst: whenIdentifier("terminalFocus"),
      },
      {
        shortcut: modShortcut("\\", { shiftKey: true }),
        command: "terminal.split",
        whenAst: whenNot(whenIdentifier("terminalFocus")),
      },
    ]);
    expect(shortcutLabelForCommand(bindings, "terminal.split", {
        platform: "Linux",
        context: { terminalFocus: false },
      })).toBe("Ctrl+Shift+\\");
  });

  it("returns effective labels for non-terminal commands", () => {
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "sidebar.toggle", "MacIntel")).toBe("⌘B");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "chat.new", "MacIntel")).toBe("⇧⌘O");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "diff.toggle", "Linux")).toBe("Ctrl+D");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "rightPanel.toggle", "MacIntel")).toBe("⌥⌘B");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "commandPalette.toggle", "MacIntel")).toBe("⌘K");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "filePicker.toggle", "MacIntel")).toBe("⌘P");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "projectSearch.toggle", "MacIntel")).toBe("⇧⌘F");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "modelPicker.toggle", "Linux")).toBe("Ctrl+Shift+M");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "editor.openFavorite", "Linux")).toBe("Ctrl+O");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "thread.jump.3", "MacIntel")).toBe("⌘3");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "thread.previous", "Linux")).toBe("Ctrl+Shift+[");
    expect(shortcutLabelForCommand(DEFAULT_BINDINGS, "modelPicker.jump.3", {
        platform: "MacIntel",
        context: { modelPickerOpen: true },
      })).toBe("⌘3");
  });

  it("returns null for commands shadowed by a later conflicting shortcut", () => {
    const bindings = compile([
      { shortcut: modShortcut("1", { shiftKey: true }), command: "thread.jump.1" },
      { shortcut: modShortcut("1", { shiftKey: true }), command: "thread.jump.7" },
    ]);

    expect(shortcutLabelForCommand(bindings, "thread.jump.1", "MacIntel")).toBeNull();
    expect(shortcutLabelForCommand(bindings, "thread.jump.7", "MacIntel")).toBe("⇧⌘1");
  });

  it("respects when-context while resolving labels", () => {
    const bindings = compile([
      { shortcut: modShortcut("d"), command: "diff.toggle" },
      {
        shortcut: modShortcut("d"),
        command: "terminal.split",
        whenAst: whenIdentifier("terminalFocus"),
      },
    ]);

    expect(shortcutLabelForCommand(bindings, "diff.toggle", {
        platform: "Linux",
        context: { terminalFocus: false },
      })).toBe("Ctrl+D");
    expect(shortcutLabelForCommand(bindings, "diff.toggle", {
        platform: "Linux",
        context: { terminalFocus: true },
      })).toBeNull();
    expect(shortcutLabelForCommand(bindings, "terminal.split", {
        platform: "Linux",
        context: { terminalFocus: true },
      })).toBe("Ctrl+D");
  });
});

describe("thread navigation helpers", () => {
  it("maps jump commands to visible thread indices", () => {
    expect(threadJumpCommandForIndex(0)).toBe("thread.jump.1");
    expect(threadJumpCommandForIndex(2)).toBe("thread.jump.3");
    expect(threadJumpCommandForIndex(9)).toBeNull();
    expect(threadJumpIndexFromCommand("thread.jump.1")).toBe(0);
    expect(threadJumpIndexFromCommand("thread.jump.3")).toBe(2);
    expect(threadJumpIndexFromCommand("thread.next")).toBeNull();
  });

  it("maps traversal commands to directions", () => {
    expect(threadTraversalDirectionFromCommand("thread.previous")).toBe("previous");
    expect(threadTraversalDirectionFromCommand("thread.next")).toBe("next");
    expect(threadTraversalDirectionFromCommand("thread.jump.1")).toBeNull();
    expect(threadTraversalDirectionFromCommand(null)).toBeNull();
  });

  it("shows jump hints only when configured modifiers match", () => {
    expect(shouldShowThreadJumpHints(event({ metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
      })).toBe(true);
    expect(shouldShowThreadJumpHints(event({ metaKey: true, shiftKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
      })).toBe(false);
    expect(shouldShowThreadJumpHints(event({ ctrlKey: true }), DEFAULT_BINDINGS, {
        platform: "Linux",
      })).toBe(true);
  });
});

describe("model picker navigation helpers", () => {
  it("maps jump commands to visible model indices", () => {
    expect(modelPickerJumpCommandForIndex(0)).toBe("modelPicker.jump.1");
    expect(modelPickerJumpCommandForIndex(2)).toBe("modelPicker.jump.3");
    expect(modelPickerJumpCommandForIndex(9)).toBeNull();
    expect(modelPickerJumpIndexFromCommand("modelPicker.jump.1")).toBe(0);
    expect(modelPickerJumpIndexFromCommand("modelPicker.jump.3")).toBe(2);
    expect(modelPickerJumpIndexFromCommand("thread.jump.1")).toBeNull();
  });

  it("shows jump hints only while the model picker context is active", () => {
    expect(shouldShowModelPickerJumpHints(event({ metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { modelPickerOpen: false },
      })).toBe(false);
    expect(shouldShowModelPickerJumpHints(event({ metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { modelPickerOpen: true },
      })).toBe(true);
  });
});

describe("chat/editor shortcuts", () => {
  it("matches chat.new shortcut", () => {
    expect(isChatNewShortcut(event({ key: "o", metaKey: true, shiftKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
      })).toBe(true);
    expect(isChatNewShortcut(event({ key: "o", ctrlKey: true, shiftKey: true }), DEFAULT_BINDINGS, {
        platform: "Linux",
      })).toBe(true);
  });

  it("matches chat.newLocal shortcut", () => {
    expect(isChatNewLocalShortcut(event({ key: "n", metaKey: true, shiftKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
      })).toBe(true);
    expect(isChatNewLocalShortcut(event({ key: "n", ctrlKey: true, shiftKey: true }), DEFAULT_BINDINGS, {
        platform: "Linux",
      })).toBe(true);
  });

  it("matches editor.openFavorite shortcut", () => {
    expect(isOpenFavoriteEditorShortcut(event({ key: "o", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
      })).toBe(true);
    expect(isOpenFavoriteEditorShortcut(event({ key: "o", ctrlKey: true }), DEFAULT_BINDINGS, {
        platform: "Linux",
      })).toBe(true);
  });

  it("matches commandPalette.toggle shortcut outside terminal focus", () => {
    expect(resolveShortcutCommand(event({ key: "k", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      })).toBe("commandPalette.toggle");
    expect(resolveShortcutCommand(event({ key: "k", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: true },
      })).not.toBe("commandPalette.toggle");
  });

  it("matches filePicker.toggle shortcut outside terminal focus", () => {
    expect(resolveShortcutCommand(event({ key: "p", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      })).toBe("filePicker.toggle");
    expect(resolveShortcutCommand(event({ key: "p", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: true },
      })).not.toBe("filePicker.toggle");
  });

  it("matches projectSearch.toggle shortcut outside terminal focus", () => {
    expect(resolveShortcutCommand(event({ key: "f", metaKey: true, shiftKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      })).toBe("projectSearch.toggle");
    expect(resolveShortcutCommand(event({ key: "f", metaKey: true, shiftKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: true },
      })).not.toBe("projectSearch.toggle");
  });

  it("matches diff.toggle shortcut outside terminal focus", () => {
    expect(isDiffToggleShortcut(event({ key: "d", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      })).toBe(true);
    expect(isDiffToggleShortcut(event({ key: "d", metaKey: true }), DEFAULT_BINDINGS, {
        platform: "MacIntel",
        context: { terminalFocus: true },
      })).toBe(false);
  });
});

describe("cross-command precedence", () => {
  it("uses when + order so a later focused rule overrides a global rule", () => {
    const keybindings = compile([
      { shortcut: modShortcut("n"), command: "chat.new" },
      {
        shortcut: modShortcut("n"),
        command: "terminal.new",
        whenAst: whenIdentifier("terminalFocus"),
      },
    ]);

    expect(isTerminalNewShortcut(event({ key: "n", metaKey: true }), keybindings, {
        platform: "MacIntel",
        context: { terminalFocus: true },
      })).toBe(true);
    expect(isChatNewShortcut(event({ key: "n", metaKey: true }), keybindings, {
        platform: "MacIntel",
        context: { terminalFocus: true },
      })).toBe(false);
    expect(isTerminalNewShortcut(event({ key: "n", metaKey: true }), keybindings, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      })).toBe(false);
    expect(isChatNewShortcut(event({ key: "n", metaKey: true }), keybindings, {
        platform: "MacIntel",
        context: { terminalFocus: false },
      })).toBe(true);
  });

  it("still lets a later global rule win when both rules match", () => {
    const keybindings = compile([
      {
        shortcut: modShortcut("n"),
        command: "terminal.new",
        whenAst: whenIdentifier("terminalFocus"),
      },
      { shortcut: modShortcut("n"), command: "chat.new" },
    ]);

    expect(isTerminalNewShortcut(event({ key: "n", ctrlKey: true }), keybindings, {
        platform: "Linux",
        context: { terminalFocus: true },
      })).toBe(false);
    expect(isChatNewShortcut(event({ key: "n", ctrlKey: true }), keybindings, {
        platform: "Linux",
        context: { terminalFocus: true },
      })).toBe(true);
  });
});

describe("resolveShortcutCommand", () => {
  it("returns dynamic script commands", () => {
    const keybindings = compile([{ shortcut: modShortcut("r"), command: "script.setup.run" }]);

    expect(resolveShortcutCommand(event({ key: "r", ctrlKey: true }), keybindings, {
        platform: "Linux",
      })).toBe("script.setup.run");
  });

  it("matches bracket shortcuts using the physical key code", () => {
    expect(resolveShortcutCommand(
        event({ key: "{", code: "BracketLeft", metaKey: true, shiftKey: true }),
        DEFAULT_BINDINGS,
        {
          platform: "MacIntel",
        },
      )).toBe("thread.previous");
    expect(resolveShortcutCommand(
        event({ key: "}", code: "BracketRight", ctrlKey: true, shiftKey: true }),
        DEFAULT_BINDINGS,
        {
          platform: "Linux",
        },
      )).toBe("thread.next");
  });

  it("matches Option-modified letters using the physical key code on macOS", () => {
    expect(resolveShortcutCommand(
        event({ key: "∫", code: "KeyB", metaKey: true, altKey: true }),
        DEFAULT_BINDINGS,
        { platform: "MacIntel" },
      )).toBe("rightPanel.toggle");
  });
});

describe("formatShortcutLabel", () => {
  it("formats labels for macOS", () => {
    expect(formatShortcutLabel(modShortcut("d", { shiftKey: true }), "MacIntel")).toBe("⇧⌘D");
  });

  it("formats labels for non-macOS", () => {
    expect(formatShortcutLabel(modShortcut("d", { shiftKey: true }), "Linux")).toBe("Ctrl+Shift+D");
  });

  it("formats labels for plus key", () => {
    expect(formatShortcutLabel(modShortcut("+"), "MacIntel")).toBe("⌘+");
    expect(formatShortcutLabel(modShortcut("+"), "Linux")).toBe("Ctrl++");
  });
});

describe("isTerminalClearShortcut", () => {
  it("matches Ctrl+L on all platforms", () => {
    expect(isTerminalClearShortcut(event({ key: "l", ctrlKey: true }), "Linux")).toBe(true);
    expect(isTerminalClearShortcut(event({ key: "l", ctrlKey: true }), "MacIntel")).toBe(true);
  });

  it("matches Cmd+K on macOS", () => {
    expect(isTerminalClearShortcut(event({ key: "k", metaKey: true }), "MacIntel")).toBe(true);
  });

  it("ignores non-keydown events", () => {
    expect(isTerminalClearShortcut(event({ type: "keyup", key: "l", ctrlKey: true }), "Linux")).toBe(false);
  });
});

describe("terminalDeleteShortcutData", () => {
  it("maps Cmd+Backspace on macOS to delete-to-line-start", () => {
    expect(terminalDeleteShortcutData(event({ key: "Backspace", metaKey: true }), "MacIntel")).toBe("\u0015");
  });

  it("ignores non-macOS platforms and modified variants", () => {
    expect(terminalDeleteShortcutData(event({ key: "Backspace", metaKey: true }), "Linux")).toBeNull();
    expect(terminalDeleteShortcutData(
        event({ key: "Backspace", metaKey: true, altKey: true }),
        "MacIntel",
      )).toBeNull();
  });

  it("ignores non-keydown events", () => {
    expect(terminalDeleteShortcutData(
        event({ type: "keyup", key: "Backspace", metaKey: true }),
        "MacIntel",
      )).toBeNull();
  });
});

describe("terminalNavigationShortcutData", () => {
  it("maps Option+Arrow on macOS to word movement", () => {
    expect(terminalNavigationShortcutData(event({ key: "ArrowLeft", altKey: true }), "MacIntel")).toBe("\u001bb");
    expect(terminalNavigationShortcutData(event({ key: "ArrowRight", altKey: true }), "MacIntel")).toBe("\u001bf");
  });

  it("maps Cmd+Arrow on macOS to line movement", () => {
    expect(terminalNavigationShortcutData(event({ key: "ArrowLeft", metaKey: true }), "MacIntel")).toBe("\u0001");
    expect(terminalNavigationShortcutData(event({ key: "ArrowRight", metaKey: true }), "MacIntel")).toBe("\u0005");
  });

  it("maps Ctrl+Arrow on non-macOS to word movement", () => {
    expect(terminalNavigationShortcutData(event({ key: "ArrowLeft", ctrlKey: true }), "Win32")).toBe("\u001bb");
    expect(terminalNavigationShortcutData(event({ key: "ArrowRight", ctrlKey: true }), "Linux")).toBe("\u001bf");
  });

  it("rejects unsupported combinations", () => {
    expect(terminalNavigationShortcutData(
        event({ key: "ArrowLeft", shiftKey: true, altKey: true }),
        "MacIntel",
      )).toBeNull();
    expect(terminalNavigationShortcutData(event({ key: "ArrowLeft", metaKey: true }), "Linux")).toBeNull();
    expect(terminalNavigationShortcutData(event({ key: "a", altKey: true }), "MacIntel")).toBeNull();
  });

  it("ignores non-keydown events", () => {
    expect(terminalNavigationShortcutData(
        event({ type: "keyup", key: "ArrowLeft", altKey: true }),
        "MacIntel",
      )).toBeNull();
  });
});

describe("plus key parsing", () => {
  it("matches the plus key shortcut", () => {
    const plusBindings = compile([{ shortcut: modShortcut("+"), command: "terminal.toggle" }]);
    expect(isTerminalToggleShortcut(event({ key: "+", metaKey: true }), plusBindings, {
        platform: "MacIntel",
      })).toBe(true);
    expect(isTerminalToggleShortcut(event({ key: "+", ctrlKey: true }), plusBindings, {
        platform: "Linux",
      })).toBe(true);
  });
});
