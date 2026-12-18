import { describe, expect, it } from "vitest";

import {
  hasSpecificPierreIconForFileName,
  resolvePierreIconForEntry,
  syntheticFileNameForLanguageId,
  LOOP_PIERRE_ICONS,
} from "./pierre-icons";

describe("Pierre file icons", () => {
  it("uses Pierre exact filename and complete-set extension mappings", () => {
    expect(resolvePierreIconForEntry("Dockerfile", "file")?.token).toBe("docker");
    expect(resolvePierreIconForEntry("src/Button.tsx", "file")?.token).toBe("react");
    expect(resolvePierreIconForEntry("vite.config.ts", "file")?.token).toBe("vite");
  });

  it("extends Pierre with Loop-specific exact filename icons", () => {
    expect(resolvePierreIconForEntry("package.json", "file")?.name).toBe("loop-file-icon-package-json");
    expect(resolvePierreIconForEntry("config/tsconfig.json", "file")?.name).toBe("loop-file-icon-tsconfig");
    expect(resolvePierreIconForEntry("AGENTS.md", "file")?.name).toBe("loop-file-icon-agents");
    expect(resolvePierreIconForEntry("CLAUDE.md", "file")?.name).toBe("loop-file-icon-claude");
    expect(resolvePierreIconForEntry("README.md", "file")?.name).toBe("loop-file-icon-readme");
    expect(resolvePierreIconForEntry("pnpm-lock.yaml", "file")?.name).toBe("loop-file-icon-pnpm");
    expect(resolvePierreIconForEntry("pnpm-workspace.yaml", "file")?.name).toBe("loop-file-icon-pnpm");
  });

  it("ships every custom icon referenced by the extended resolver", () => {
    const customIconNames = new Set(Object.values(LOOP_PIERRE_ICONS.byFileName));
    for (const iconName of customIconNames) {
      expect(LOOP_PIERRE_ICONS.spriteSheet).toContain(`id="${iconName}"`);
    }
  });

  it("uses the Pierre default icon for unknown file types", () => {
    expect(resolvePierreIconForEntry("artifact.unknown-ext", "file")?.token).toBe("default");
    expect(hasSpecificPierreIconForFileName("artifact.unknown-ext")).toBe(false);
  });

  it("leaves directory rendering to the shared folder fallback", () => {
    expect(resolvePierreIconForEntry("packages/client-runtime", "directory")).toBeNull();
  });

  it("normalizes common markdown fence language aliases", () => {
    expect(syntheticFileNameForLanguageId("typescript")).toBe("file.ts");
    expect(syntheticFileNameForLanguageId("shellscript")).toBe("file.sh");
    expect(syntheticFileNameForLanguageId("python")).toBe("file.py");
  });
});
