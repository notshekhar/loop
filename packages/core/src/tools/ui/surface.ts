/**
 * Whether anything can draw a `ui` spec. Core cannot draw, so the interactive
 * TUI says so at startup — print mode and RPC never do, and runTurn never
 * offers the tool where nothing would show it.
 */
let available = false;

export function setUiAvailable(on: boolean): void {
    available = on;
}

export function isUiAvailable(): boolean {
    return available;
}
