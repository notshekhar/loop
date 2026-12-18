import { describe, expect, it } from "vitest";
import { isWindowsPlatform } from "./utils";

describe("isWindowsPlatform", () => {
  it("matches Windows platform identifiers", () => {
    expect(isWindowsPlatform("Win32")).toBe(true);
    expect(isWindowsPlatform("Windows")).toBe(true);
    expect(isWindowsPlatform("windows_nt")).toBe(true);
  });

  it("does not match darwin", () => {
    expect(isWindowsPlatform("darwin")).toBe(false);
  });
});
