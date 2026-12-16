import type { EnvironmentId } from "@loop/contracts";

import { clientThreadIdFor } from "../../loop/handlers/dispatch";
import type { SessionBranches } from "../../loop/useSessionBranches";
import { ParentCrumb } from "./ParentCrumb";

/** `original /` ahead of a forked thread's title: the way back to where it came from. */
export function ForkCrumb(props: {
  readonly environmentId: EnvironmentId;
  readonly branches: SessionBranches | null;
}) {
  const source = props.branches?.forkedFrom;
  if (!source) return null;
  return (
    <ParentCrumb
      environmentId={props.environmentId}
      threadId={clientThreadIdFor(source.sessionId)}
      title={source.title}
      hint="Back to the thread this was forked from"
    />
  );
}
