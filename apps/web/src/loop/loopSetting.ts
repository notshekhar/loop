/**
 * One of loop's own on/off settings (`~/.loop/settings.json`), read from and
 * written to the host — for switches the app shows but loop owns, such as
 * whether the agent may draw custom UI.
 */
import { useCallback, useEffect, useState } from "react";

import { loopCall } from "./transport.ts";

interface SettingRow {
  readonly key?: unknown;
  readonly value?: unknown;
}

async function readFlag(key: string): Promise<boolean | null> {
  const rows = await loopCall<unknown>("settings.list").catch(() => null);
  if (!Array.isArray(rows)) return null;
  const row = (rows as SettingRow[]).find((r) => r?.key === key);
  return row ? row.value === true : null;
}

/**
 * `[on, set]` for one boolean loop setting. `on` is null until the host has
 * answered, and stays null on a host that does not know the setting.
 */
export function useLoopFlag(key: string): readonly [boolean | null, (on: boolean) => void] {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void readFlag(key).then((value) => {
      if (live) setOn(value);
    });
    return () => {
      live = false;
    };
  }, [key]);
  const set = useCallback(
    (next: boolean) => {
      setOn(next);
      void loopCall("settings.set", { key, value: next })
        .catch(() => undefined)
        .then(() => readFlag(key))
        .then((value) => setOn(value));
    },
    [key],
  );
  return [on, set] as const;
}
