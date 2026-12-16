/**
 * Cursor Dark: the palette of Cursor's own dark theme, as Zed draws it with
 * the "cursor" extension plus the owner's overrides (brighter #F0F0F0 text,
 * a faint focus ring instead of Nord blue, Cursor's real git colours).
 *
 * The app's surfaces live in index.css under `html.palette-cursor-dark`;
 * this file holds the two palettes CSS cannot reach: code highlighting
 * (a Shiki theme) and the terminal's 16 ANSI colours.
 */
import type { ThemeRegistration } from "@pierre/diffs";

export const CURSOR_DARK_SYNTAX_THEME_NAME = "cursor-dark";

const FOREGROUND = "#D6D6DD";
const EDITOR_BACKGROUND = "#181818";

/** Zed's syntax captures for Cursor Dark, mapped onto TextMate scopes. */
export const CURSOR_DARK_SYNTAX_THEME: ThemeRegistration = {
  name: CURSOR_DARK_SYNTAX_THEME_NAME,
  type: "dark",
  colors: {
    "editor.background": EDITOR_BACKGROUND,
    "editor.foreground": FOREGROUND,
  },
  tokenColors: [
    { settings: { foreground: FOREGROUND, background: EDITOR_BACKGROUND } },
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: "#6D6D6D", fontStyle: "italic" },
    },
    {
      scope: ["keyword", "storage", "storage.type", "storage.modifier", "keyword.operator"],
      settings: { foreground: "#83D6C5" },
    },
    { scope: ["string", "punctuation.definition.string"], settings: { foreground: "#E394DC" } },
    { scope: ["string.regexp"], settings: { foreground: "#F8C762" } },
    { scope: ["constant.character.escape"], settings: { foreground: FOREGROUND } },
    { scope: ["constant.numeric"], settings: { foreground: "#EBC88D" } },
    { scope: ["constant.language", "constant.other"], settings: { foreground: "#FFFFFF5C" } },
    {
      scope: [
        "entity.name.function",
        "support.function",
        "meta.function-call entity.name.function",
      ],
      settings: { foreground: "#EFB080" },
    },
    {
      scope: [
        "entity.name.type",
        "entity.name.class",
        "support.class",
        "support.type",
        "entity.other.inherited-class",
      ],
      settings: { foreground: "#87C3FF" },
    },
    {
      scope: ["entity.name.type.interface"],
      settings: { foreground: "#87C3FF", fontStyle: "italic" },
    },
    {
      scope: ["support.type.primitive", "support.type.builtin"],
      settings: { foreground: "#81D2CE" },
    },
    {
      scope: [
        "variable.other.property",
        "variable.other.object.property",
        "support.type.property-name",
        "meta.object-literal.key",
      ],
      settings: { foreground: "#81D2CE" },
    },
    { scope: ["variable", "variable.other"], settings: { foreground: FOREGROUND } },
    { scope: ["variable.parameter"], settings: { foreground: "#F8C762", fontStyle: "italic" } },
    { scope: ["variable.language"], settings: { foreground: "#C1808A", fontStyle: "italic" } },
    { scope: ["entity.name.tag"], settings: { foreground: "#FAD075" } },
    {
      scope: ["entity.other.attribute-name"],
      settings: { foreground: "#AAA0FA", fontStyle: "italic" },
    },
    {
      scope: ["meta.preprocessor", "keyword.control.directive"],
      settings: { foreground: "#A8CC7C" },
    },
    { scope: ["punctuation"], settings: { foreground: FOREGROUND } },
    {
      scope: ["markup.heading", "entity.name.section"],
      settings: { foreground: FOREGROUND, fontStyle: "bold" },
    },
    { scope: ["markup.italic"], settings: { foreground: "#83D6C5", fontStyle: "italic" } },
    { scope: ["markup.bold"], settings: { foreground: "#F8C762", fontStyle: "bold" } },
    { scope: ["markup.underline.link", "string.other.link"], settings: { foreground: "#81A1C1" } },
    { scope: ["markup.inline.raw", "markup.raw"], settings: { foreground: "#E394DC" } },
    { scope: ["markup.inserted"], settings: { foreground: "#70B489" } },
    { scope: ["markup.deleted"], settings: { foreground: "#FC6B83" } },
    { scope: ["markup.changed"], settings: { foreground: "#F1B467" } },
  ],
};

/** ANSI 0-15, straight from the theme's `terminal.ansi.*` keys. */
export const CURSOR_DARK_TERMINAL_PALETTE = [
  "#2a2a2a",
  "#bf616a",
  "#a3be8c",
  "#ebcb8b",
  "#81a1c1",
  "#b48ead",
  "#88c0d0",
  "#d8dee9",
  "#505050",
  "#bf616a",
  "#a3be8c",
  "#ebcb8b",
  "#81a1c1",
  "#b48ead",
  "#88c0d0",
  "#ffffff",
] as const;
