import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { parsePartialJson } from "../../../loop/handlers/partialJson";
import type { LoopToolEntry } from "../loopEntry";

import { isLoopUiCall, LoopUiRow } from "./LoopUiRow";
import { uiAnimationOf, uiSpecOf } from "./spec";

const INPUT = {
  title: "Deploys",
  spec: {
    root: "root",
    state: { region: "iad1" },
    elements: {
      root: { type: "Stack", props: { gap: 1 }, children: ["head", "regions", "send"] },
      head: { type: "Text", props: { content: "Deploys \"today\"", bold: true }, children: [] },
      regions: {
        type: "Listbox",
        props: {
          label: "Region",
          items: [
            { value: "iad1", label: "Washington" },
            { value: "sfo1", label: "San Francisco" },
          ],
          value: { $bindState: "/region" },
        },
        children: [],
      },
      send: {
        type: "Button",
        props: { label: "Deploy", tone: "primary" },
        on: { press: { action: "exit", params: { result: { $state: "/region" } } } },
        children: [],
      },
    },
  },
};

const tool = (args: unknown, isPartial = false, isError = false): LoopToolEntry => ({
  name: "ui",
  args: args as Record<string, unknown>,
  isError,
  isPartial,
});

const draw = (entry: LoopToolEntry) =>
  renderToStaticMarkup(<LoopUiRow callId="call-1" tool={entry} onSubmit={undefined} />);

describe("reading a ui call while it streams", () => {
  const json = JSON.stringify(INPUT);

  it("every prefix of the input reads as an object or nothing, and the whole as itself", () => {
    for (let i = 0; i <= json.length; i++) {
      const value = parsePartialJson(json.slice(0, i));
      expect(value === undefined || (typeof value === "object" && value !== null)).toBe(true);
    }
    expect(parsePartialJson(json)).toEqual(INPUT);
  });

  it("keeps the text of a string still being written", () => {
    expect(parsePartialJson('{"title":"Dep')).toEqual({ title: "Dep" });
    expect(parsePartialJson('{"a":[1,2')).toEqual({ a: [1, 2] });
    expect(parsePartialJson('{"a":"x\\')).toEqual({ a: "x" });
  });

  it("draws what has arrived once the root element exists", () => {
    const cut = json.indexOf('"regions":{');
    const spec = uiSpecOf(tool(parsePartialJson(json.slice(0, cut)), true));
    expect(spec?.root).toBe("root");
    expect(Object.keys(spec?.elements ?? {})).toEqual(["root", "head"]);
    expect(uiSpecOf(tool(parsePartialJson(json.slice(0, json.indexOf('"elements"'))), true))).toBeNull();
  });
});

describe("a ui call in the transcript", () => {
  it("draws the UI itself, with no tool name or title row", () => {
    const html = draw(tool(INPUT));
    expect(html).toContain("Washington");
    expect(html).toContain("Deploy");
    expect(html).toContain("Deploys &quot;today&quot;");
    expect(html).not.toMatch(/>ui</);
    expect(html).not.toContain("drawing…");
  });

  it("starts from the spec's state: the bound pick is chosen", () => {
    const html = draw(tool(INPUT));
    // The chosen row carries the filled dot; there is exactly one.
    expect(html.match(/size-1\.5 rounded-full bg-primary/g)).toHaveLength(1);
  });

  it("says it is still drawing while the call streams", () => {
    expect(draw(tool(INPUT, true))).toContain("drawing…");
  });

  it("leaves a failed call to the ordinary tool row, which shows the error", () => {
    expect(isLoopUiCall(tool(INPUT, false, true))).toBe(false);
    expect(isLoopUiCall(tool(INPUT))).toBe(true);
  });
});

describe("a UI that moves", () => {
  const moving = (isPartial: boolean, animate: unknown): LoopToolEntry => ({
    name: "ui",
    args: { title: "Load", spec: { ...INPUT.spec, animate } },
    isError: false,
    isPartial,
  });
  const block = { tweens: [{ path: "/load", from: 0, to: 1, ms: 800 }] };

  it("plays its motion once the call has landed", () => {
    expect(uiAnimationOf(moving(false, block))?.tweens[0]).toMatchObject({ path: "/load", to: 1 });
  });

  it("stays still while the call is still being written", () => {
    expect(uiAnimationOf(moving(true, block))).toBeNull();
  });

  it("still draws, just still, when its motion is malformed", () => {
    const tool = moving(false, { tweens: "fast" });
    expect(uiAnimationOf(tool)).toBeNull();
    expect(uiSpecOf(tool)).not.toBeNull();
  });

  it("keeps the motion block out of the drawn spec", () => {
    expect(uiSpecOf(moving(false, block))).not.toHaveProperty("animate");
  });
});
