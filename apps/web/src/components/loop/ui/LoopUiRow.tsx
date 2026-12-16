/**
 * A `ui` call in the transcript: the model's json-render spec, drawn with
 * json-render's own React renderer — state, bindings, visibility, repeat,
 * watchers and the built-in actions all come from it, so the desktop runs the
 * spec exactly as written. A spec's `animate` block plays into the same
 * state store (useUiMotion.ts). Nothing of the tool shows: no name, no card, no
 * frame of our own; the UI is the row, as in the terminal.
 *
 * The call returned the moment it was drawn, so the UI stays live for as long
 * as the thread is open. A button bound to `exit` sends the UI's answer as a
 * new user message (see loop/uiTool.ts).
 */
import { createStateStore, type Spec, type StateStore } from "@json-render/core";
import {
  ActionProvider,
  Renderer,
  StateProvider,
  useActions,
  VisibilityProvider,
  type ComponentRegistry,
} from "@json-render/react";
import { memo, useMemo, useRef } from "react";

import { formatUiSubmission } from "../../../loop/uiTool";
import type { LoopToolEntry } from "../loopEntry";

import { Markdown, Text } from "./content";
import { Meter, Table } from "./data";
import { Button, CheckboxGroup, Input, Listbox, Textarea } from "./inputs";
import { Dialog, ScrollArea, Stack, Tabs } from "./layout";
import { Canvas, Chart, Sparkline } from "./plot";
import { uiAnimationOf, uiSpecOf, uiTitleOf } from "./spec";
import { useUiMotion } from "./useUiMotion";

export { isLoopUiCall } from "./spec";

const REGISTRY: ComponentRegistry = {
  Stack,
  Text,
  Markdown,
  Listbox,
  Table,
  Dialog,
  Input,
  Textarea,
  CheckboxGroup,
  Tabs,
  ScrollArea,
  Button,
  Meter,
  Sparkline,
  Chart,
  Canvas,
};

/**
 * Each finished UI's state, by call. The timeline virtualizes its rows, so a
 * UI scrolled out of view unmounts; keeping its store here means what the user
 * typed or picked is still there when it scrolls back.
 */
const stores = new Map<string, StateStore>();
/** Plenty for one app session; the oldest UIs give their state back first. */
const MAX_KEPT_STORES = 200;

function storeFor(callId: string, spec: Spec): StateStore {
  const kept = stores.get(callId);
  if (kept) return kept;
  const store = createStateStore(structuredClone(spec.state ?? {}));
  stores.set(callId, store);
  if (stores.size > MAX_KEPT_STORES) stores.delete(stores.keys().next().value!);
  return store;
}

export const LoopUiRow = memo(function LoopUiRow(props: {
  callId: string;
  tool: LoopToolEntry;
  onSubmit: ((text: string) => void) | undefined;
}) {
  const { callId, tool, onSubmit } = props;
  const spec = useMemo(() => uiSpecOf(tool), [tool]);
  const streaming = tool.isPartial;
  // While the call streams, its state is still arriving: draw from a throwaway
  // store rebuilt as the state grows, and keep one only once the spec is final.
  const previewState = streaming ? JSON.stringify(spec?.state ?? {}) : "{}";
  const previewStore = useMemo(() => createStateStore(JSON.parse(previewState)), [previewState]);
  const store = spec && !streaming ? storeFor(callId, spec) : previewStore;
  const animation = useMemo(() => uiAnimationOf(tool), [tool]);
  useUiMotion(callId, store, spec ? animation : null);
  // json-render's ActionProvider reads its handlers once, at mount; the ref
  // lets that one handler always reach the current sender and title.
  const latest = useRef({ onSubmit, title: uiTitleOf(tool) });
  latest.current = { onSubmit, title: uiTitleOf(tool) };
  const handlers = useMemo(
    () => ({
      exit: (params: Record<string, unknown>) => {
        const { onSubmit: send, title } = latest.current;
        send?.(formatUiSubmission(title, { result: params?.result, state: store.getSnapshot() }));
      },
    }),
    [store],
  );
  if (!spec) return streaming ? <DrawingHint /> : null;
  return (
    <div className="py-1.5 pl-1" data-loop-ui="">
      <StateProvider store={store}>
        <VisibilityProvider>
          <ActionProvider key={streaming ? "preview" : "live"} handlers={handlers}>
            <Renderer spec={spec} registry={REGISTRY} loading={streaming} />
            <ConfirmPrompt />
          </ActionProvider>
        </VisibilityProvider>
      </StateProvider>
      {streaming ? <DrawingHint /> : null}
    </div>
  );
});

function DrawingHint() {
  return <div className="animate-pulse py-1 pl-1 text-xs text-muted-foreground">drawing…</div>;
}

/**
 * An action the spec marked `confirm`, asked in place under the UI rather
 * than in a modal over the whole app — the question belongs to this UI.
 */
function ConfirmPrompt() {
  const { pendingConfirmation, confirm, cancel } = useActions();
  const ask = pendingConfirmation?.action.confirm;
  if (!ask) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <div className="min-w-0">
        {ask.title ? <span className="font-medium text-foreground">{ask.title} </span> : null}
        <span className="text-muted-foreground">{ask.message}</span>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={confirm}
          className={
            ask.variant === "danger"
              ? "h-7 cursor-pointer rounded-md bg-destructive/10 px-3 font-medium text-destructive hover:bg-destructive/18"
              : "h-7 cursor-pointer rounded-md bg-primary px-3 font-medium text-primary-foreground hover:bg-primary/90"
          }
        >
          {ask.confirmLabel ?? "Confirm"}
        </button>
        <button
          type="button"
          onClick={cancel}
          className="h-7 cursor-pointer rounded-md px-3 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {ask.cancelLabel ?? "Cancel"}
        </button>
      </div>
    </div>
  );
}
