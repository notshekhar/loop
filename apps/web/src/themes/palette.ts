/**
 * A colour palette laid over the dark appearance (Cursor Dark).
 *
 * The palette is a class on <html> next to `dark`, so CSS, the terminal and
 * the code highlighter all read the one place the theme hook writes.
 */
export type ThemePalette = "cursor-dark";

export const CURSOR_DARK_PALETTE_CLASS = "palette-cursor-dark";

export function activePalette(): ThemePalette | null {
  if (typeof document === "undefined") return null;
  return document.documentElement.classList.contains(CURSOR_DARK_PALETTE_CLASS)
    ? "cursor-dark"
    : null;
}

export function applyPalette(palette: ThemePalette | null): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle(CURSOR_DARK_PALETTE_CLASS, palette === "cursor-dark");
}
