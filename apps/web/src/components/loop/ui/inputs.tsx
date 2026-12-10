/**
 * The catalog's input widgets, drawn in the app's own style. Each writes its
 * value where the spec bound it (`$bindState`/`$bindItem`), or keeps it
 * locally when unbound, then fires the spec's events — the same contract as
 * the terminal's click handling (packages/cli/src/interactive/ui-spec/click.ts).
 */
import { useBoundProp, type ComponentRenderProps } from "@json-render/react";
import { CheckIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { cn } from "~/lib/utils";

import { asItems, asText, rowsPx, toneText } from "./look";

type Props = ComponentRenderProps<Record<string, unknown>>;

/** A widget's value: the bound state path when there is one, else local state seeded from the prop. */
export function useValue<T>(prop: T | undefined, path: string | undefined): [T | undefined, (v: T) => void] {
  const [bound, setBound] = useBoundProp<T>(prop, path);
  const [local, setLocal] = useState<T | undefined>(prop);
  return path ? [bound, setBound] : [local, setLocal];
}

function FieldLabel({ text }: { text: unknown }) {
  const label = asText(text);
  if (!label) return null;
  return <div className="mb-1 text-xs font-medium text-muted-foreground">{label}</div>;
}

/** A list cap: `size` rows tall, scrolling past it. */
function listStyle(size: unknown) {
  return typeof size === "number" && size > 0 ? { maxHeight: rowsPx(size, size) * 1.6 } : undefined;
}

export function Listbox({ element, bindings, emit }: Props) {
  const p = element.props;
  const [value, setValue] = useValue<string>(asText(p.value) || undefined, bindings?.value);
  const [, setHighlighted] = useValue<string>(undefined, bindings?.highlighted);
  const pick = (next: string) => {
    setValue(next);
    setHighlighted(next);
    emit("change");
    emit("select");
  };
  return (
    <div className="min-w-0">
      <FieldLabel text={p.label} />
      <div className="flex flex-col overflow-y-auto" style={listStyle(p.size)}>
        {asItems(p.items).map((item) => {
          const chosen = item.value === value;
          return (
            <button
              key={item.value}
              type="button"
              onClick={() => pick(item.value)}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1 text-left text-sm transition-colors hover:bg-accent/60",
                chosen ? "text-foreground" : "text-foreground/80",
              )}
            >
              <span
                className={cn(
                  "flex size-3.5 shrink-0 items-center justify-center rounded-full border transition-colors",
                  chosen ? "border-primary" : "border-muted-foreground/40",
                )}
              >
                {chosen ? <span className="size-1.5 rounded-full bg-primary" /> : null}
              </span>
              <span className="min-w-0 truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CheckboxGroup({ element, bindings, emit }: Props) {
  const p = element.props;
  const initial = Array.isArray(p.value) ? (p.value as string[]) : [];
  const [value, setValue] = useValue<string[]>(initial, bindings?.value);
  const ticked = new Set(Array.isArray(value) ? value : []);
  const toggle = (item: string) => {
    const next = ticked.has(item) ? [...ticked].filter((v) => v !== item) : [...ticked, item];
    setValue(next);
    emit("change");
  };
  return (
    <div className="min-w-0">
      <FieldLabel text={p.label} />
      <div className="flex flex-col overflow-y-auto" style={listStyle(p.size)}>
        {asItems(p.items).map((item) => {
          const on = ticked.has(item.value);
          return (
            <button
              key={item.value}
              type="button"
              onClick={() => toggle(item.value)}
              className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1 text-left text-sm text-foreground/85 transition-colors hover:bg-accent/60"
            >
              <span
                className={cn(
                  "flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
                  on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40",
                )}
              >
                {on ? <CheckIcon className="size-2.5" strokeWidth={3} /> : null}
              </span>
              <span className="min-w-0 truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const FIELD_CLASS =
  "w-full rounded-md border border-input bg-transparent px-2.5 py-1.5 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 hover:border-ring/50 focus:border-ring focus:ring-2 focus:ring-ring/20";

export function Input({ element, bindings, emit }: Props) {
  const p = element.props;
  const [value, setValue] = useValue<string>(asText(p.value), bindings?.value);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      emit("submit");
    }
  };
  return (
    <label className="block min-w-0">
      <FieldLabel text={p.label} />
      <input
        className={FIELD_CLASS}
        value={value ?? ""}
        placeholder={asText(p.placeholder)}
        onChange={(e) => {
          setValue(e.target.value);
          emit("change");
        }}
        onKeyDown={onKeyDown}
      />
    </label>
  );
}

export function Textarea({ element, bindings, emit }: Props) {
  const p = element.props;
  const [value, setValue] = useValue<string>(asText(p.value), bindings?.value);
  const enterSubmits = p.submitShortcut === "enter";
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter") return;
    const mod = e.metaKey || e.ctrlKey;
    if (enterSubmits ? !e.shiftKey : mod) {
      e.preventDefault();
      emit("submit");
    }
  };
  return (
    <label className="block min-w-0">
      <FieldLabel text={p.label} />
      <textarea
        className={cn(FIELD_CLASS, "resize-y leading-relaxed")}
        rows={typeof p.size === "number" && p.size > 0 ? p.size : 3}
        value={value ?? ""}
        placeholder={asText(p.placeholder)}
        onChange={(e) => {
          setValue(e.target.value);
          emit("change");
        }}
        onKeyDown={onKeyDown}
      />
    </label>
  );
}

/** Button faces per tone: one strong fill for the main action, quiet ones for the rest. */
const BUTTON_TONE: Record<string, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  selected: "bg-primary text-primary-foreground hover:bg-primary/90",
  success: "bg-success/12 text-success hover:bg-success/20",
  destructive: "bg-destructive/10 text-destructive hover:bg-destructive/18",
  muted: "text-muted-foreground hover:bg-accent hover:text-foreground",
};
const BUTTON_DEFAULT = "border border-border bg-transparent text-foreground hover:bg-accent";

export function Button({ element, emit }: Props) {
  const p = element.props;
  const tone = typeof p.tone === "string" ? p.tone : "default";
  return (
    <button
      type="button"
      data-ui-fixed=""
      disabled={p.disabled === true}
      onClick={() => emit("press")}
      className={cn(
        "inline-flex h-8 w-fit shrink-0 cursor-pointer items-center justify-center self-start rounded-md px-3.5 text-sm font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45",
        BUTTON_TONE[tone] ?? BUTTON_DEFAULT,
        tone === "code" || tone === "link" ? toneText(tone) : null,
      )}
    >
      {asText(p.label)}
    </button>
  );
}
