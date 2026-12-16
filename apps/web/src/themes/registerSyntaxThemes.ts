/**
 * Makes the palettes' code themes known to the highlighter. Imported once at
 * startup: the diff worker pool resolves themes on this thread and ships them
 * to its workers, so registering here covers both.
 */
import { registerCustomTheme } from "@pierre/diffs";
import { CURSOR_DARK_SYNTAX_THEME, CURSOR_DARK_SYNTAX_THEME_NAME } from "./cursorDark";

registerCustomTheme(CURSOR_DARK_SYNTAX_THEME_NAME, async () => CURSOR_DARK_SYNTAX_THEME);
