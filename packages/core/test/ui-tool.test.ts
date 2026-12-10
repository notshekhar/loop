/**
 * The ui tool's core: the spec check the model gets errors from, the state
 * session behind an interactive UI, the resolved tree a renderer draws, and
 * the tool description cut from json-render's catalog prompt.
 */
import { describe, expect, test } from "bun:test";
import {
    checkUiSpec,
    createUiSession,
    formatUiSubmission,
    MAX_UI_ELEMENTS,
    promptSections,
    resolveUiTree,
    uiCatalog,
    UI_REFERENCE_SECTIONS,
    uiToolDescription,
    type UiSpec,
} from "../src/tools/ui";

const leaf = (type: string, props: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    type,
    props,
    children: [] as string[],
    ...extra,
});

function formSpec(): UiSpec {
    return {
        root: "root",
        state: { form: { name: "" }, todos: [] },
        elements: {
            root: { type: "Stack", props: {}, children: ["name", "add", "submit"] },
            name: leaf("Input", { value: { $bindState: "/form/name" } }),
            add: leaf(
                "Button",
                { label: "Add" },
                {
                    on: {
                        press: {
                            action: "pushState",
                            params: { statePath: "/todos", value: { id: "$id", title: { $state: "/form/name" } }, clearStatePath: "/form/name" },
                        },
                    },
                },
            ),
            submit: leaf("Button", { label: "Done" }, { on: { press: { action: "exit", params: { result: { $state: "/todos" } } } } }),
        },
    } as UiSpec;
}

describe("checkUiSpec", () => {
    test("accepts a valid spec", () => {
        expect(checkUiSpec(formSpec()).ok).toBe(true);
    });

    test("names an unknown component", () => {
        const bad = { root: "r", elements: { r: leaf("Stak", {}) } };
        const r = checkUiSpec(bad);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error).toContain("elements.r.type");
    });

    test("drops a child that does not exist rather than refusing the whole UI", () => {
        const bad = { root: "r", elements: { r: { type: "Stack", props: {}, children: ["ghost"] } } };
        const r = checkUiSpec(bad);
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.spec.elements.r!.children).toEqual([]);
    });

    test("names a root that does not exist", () => {
        const r = checkUiSpec({ root: "nope", elements: { t: leaf("Text", { content: "x" }) } });
        expect(r.ok).toBe(false);
    });

    test("repairs `on` written inside props", () => {
        const spec = {
            root: "b",
            elements: { b: { type: "Button", props: { label: "Go", on: { press: { action: "exit" } } }, children: [] } },
        };
        const r = checkUiSpec(spec);
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.spec.elements.b!.on?.press).toBeDefined();
    });

    test("refuses a spec over the element limit", () => {
        const elements = Object.fromEntries(
            Array.from({ length: MAX_UI_ELEMENTS + 1 }, (_, i) => [`t${i}`, leaf("Text", { content: "x" })]),
        );
        const r = checkUiSpec({ root: "t0", elements });
        expect(r.ok).toBe(false);
    });
});

describe("createUiSession", () => {
    test("pushState appends with a fresh id and clears the input; exit submits and the UI stays usable", async () => {
        const spec = formSpec();
        const s = createUiSession(spec);
        const submitted: unknown[] = [];
        s.onSubmit((sub) => submitted.push(sub.result));
        s.setValue("/form/name", "buy milk");
        await s.trigger(spec.elements.add!.on!.press!);
        const todos = s.getValue("/todos") as { id: string; title: string }[];
        expect(todos).toHaveLength(1);
        expect(todos[0]!.title).toBe("buy milk");
        expect(todos[0]!.id).toMatch(/[0-9a-f-]{36}/);
        expect(s.getValue("/form/name")).toBe("");
        await s.trigger(spec.elements.submit!.on!.press!);
        expect(submitted).toEqual([todos]);
        // Nothing closes: the user keeps going and can submit again.
        s.setValue("/form/name", "eggs");
        await s.trigger(spec.elements.add!.on!.press!);
        await s.trigger(spec.elements.submit!.on!.press!);
        expect(submitted).toHaveLength(2);
        expect(submitted[1]).toHaveLength(2);
    });

    test("an action with confirm waits for the answer", async () => {
        const s = createUiSession({ root: "r", state: { n: 0 }, elements: { r: leaf("Text", { content: "" }) } } as UiSpec);
        const done = s.trigger({ action: "setState", params: { statePath: "/n", value: 1 }, confirm: { title: "Sure?", message: "Really" } });
        expect(s.confirmation?.title).toBe("Sure?");
        expect(s.getValue("/n")).toBe(0);
        s.confirmation!.accept();
        await done;
        expect(s.getValue("/n")).toBe(1);
    });

    test("a cancelled confirm stops the rest of the chain", async () => {
        const s = createUiSession({ root: "r", state: { a: 0, b: 0 }, elements: { r: leaf("Text", { content: "" }) } } as UiSpec);
        const done = s.trigger([
            { action: "setState", params: { statePath: "/a", value: 1 }, confirm: { title: "?", message: "?" } },
            { action: "setState", params: { statePath: "/b", value: 1 } },
        ]);
        s.confirmation!.cancel();
        await done;
        expect(s.getValue("/a")).toBe(0);
        expect(s.getValue("/b")).toBe(0);
    });

    test("never writes through the prototype", () => {
        const s = createUiSession({ root: "r", elements: { r: leaf("Text", { content: "" }) } } as UiSpec);
        s.setValue("/__proto__/polluted", true);
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    test("a watch fires when its path changes", async () => {
        const spec = {
            root: "r",
            state: { country: "", city: "x" },
            elements: {
                r: leaf("Text", { content: "" }, { watch: { "/country": { action: "setState", params: { statePath: "/city", value: "" } } } }),
            },
        } as UiSpec;
        const s = createUiSession(spec);
        s.setValue("/country", "IN");
        await Bun.sleep(0);
        expect(s.getValue("/city")).toBe("");
    });
});

describe("resolveUiTree", () => {
    test("repeat draws the container once and its children per item", () => {
        const spec = {
            root: "list",
            state: { items: [{ id: "a", t: "one" }, { id: "b", t: "two" }] },
            elements: {
                list: { type: "Stack", props: {}, repeat: { statePath: "/items", key: "id" }, children: ["row"] },
                row: leaf("Text", { content: { $item: "t" } }),
            },
        } as UiSpec;
        const tree = resolveUiTree(spec, spec.state!)!;
        expect(tree.type).toBe("Stack");
        expect(tree.children.map((c) => c.props.content)).toEqual(["one", "two"]);
        expect(new Set(tree.children.map((c) => c.id)).size).toBe(2);
        expect(tree.children[1]!.scope.basePath).toBe("/items/1");
    });

    test("visible hides an element and $bindState keeps its path", () => {
        const spec = {
            root: "r",
            state: { show: false, name: "ann" },
            elements: {
                r: { type: "Stack", props: {}, children: ["hidden", "field"] },
                hidden: leaf("Text", { content: "x" }, { visible: { $state: "/show" } }),
                field: leaf("Input", { value: { $bindState: "/name" } }),
            },
        } as UiSpec;
        const tree = resolveUiTree(spec, spec.state!)!;
        expect(tree.children.map((c) => c.key)).toEqual(["field"]);
        expect(tree.children[0]!.props.value).toBe("ann");
        expect(tree.children[0]!.bindings.value).toBe("/name");
    });
});

describe("submission message", () => {
    test("names the UI and carries result and state as JSON", () => {
        const text = formatUiSubmission("Setup", { result: { a: 1 }, state: { a: 1 } });
        expect(text.split("\n")[0]).toBe("[ui: Setup] submitted");
        expect(JSON.parse(text.split("\n")[1]!)).toEqual({ result: { a: 1 }, state: { a: 1 } });
    });
});

describe("tool description", () => {
    test("carries every reference section from json-render's catalog prompt", () => {
        // If json-render renames a heading, this fails instead of the model
        // silently losing the component reference.
        const sections = promptSections(uiCatalog.prompt());
        for (const name of UI_REFERENCE_SECTIONS) expect(sections.has(name)).toBe(true);
        const description = uiToolDescription();
        expect(description).toContain("AVAILABLE COMPONENTS");
        expect(description).toContain("Listbox");
        // The patch-stream format is for a different way of generating; the tool takes one spec.
        expect(description).not.toContain("Output ONLY JSONL patches");
    });
});
