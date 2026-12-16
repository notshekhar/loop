/**
 * Whether the agent may draw custom UI in the chat — loop's `ui` setting,
 * which is off by default. The desktop draws every `ui` call itself
 * (components/loop/ui), so this switch is all that stands between a user and
 * the tool.
 */
import { useLoopFlag } from "../../loop/loopSetting";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

export function CustomUiSetting() {
  const [on, setOn] = useLoopFlag("ui");
  if (on === null) return null;
  return (
    <SettingsRow
      {...searchableSetting("custom-ui")}
      description="Let the agent draw charts, tables, forms and small animated UIs right in the chat."
      control={
        <Switch
          checked={on}
          onCheckedChange={(checked) => setOn(Boolean(checked))}
          aria-label="Let the agent draw custom UI"
        />
      }
    />
  );
}
