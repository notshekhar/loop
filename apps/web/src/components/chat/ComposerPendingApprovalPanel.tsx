import { memo } from "react";
import { type PendingApproval } from "../../session-logic";

interface ComposerPendingApprovalPanelProps {
  approval: PendingApproval;
  pendingCount: number;
}

/** The headline and the label over the detail box, per kind of prompt. */
const WORDING: Record<PendingApproval["requestKind"], { summary: string; detail: string }> = {
  command: { summary: "Command approval requested", detail: "Command" },
  "file-read": { summary: "File-read approval requested", detail: "File to read" },
  "file-change": { summary: "File-change approval requested", detail: "File change" },
  bash: { summary: "Run this command?", detail: "Command" },
  path: { summary: "Allow this file access?", detail: "File" },
  tool: { summary: "Allow this tool call?", detail: "The agent's tool call" },
  plan: { summary: "The agent wants to enter plan mode", detail: "Why" },
  "exit-plan": { summary: "Plan ready — leave plan mode and implement it?", detail: "Plan" },
};

export const ComposerPendingApprovalPanel = memo(function ComposerPendingApprovalPanel({
  approval,
  pendingCount,
}: ComposerPendingApprovalPanelProps) {
  const wording = WORDING[approval.requestKind];

  return (
    <div className="px-4 py-3.5 sm:px-5 sm:py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="uppercase text-sm tracking-[0.2em]">PENDING APPROVAL</span>
        <span className="text-sm font-medium">{wording.summary}</span>
        {pendingCount > 1 ? (
          <span className="text-xs text-muted-foreground">1/{pendingCount}</span>
        ) : null}
      </div>
      {approval.title ? (
        <p className="mt-1.5 text-xs text-muted-foreground">{approval.title}</p>
      ) : null}
      {approval.detail ? (
        <div className="mt-3 rounded-lg border border-border/65 bg-background/70 p-3">
          <p className="text-xs font-medium text-muted-foreground">{wording.detail}</p>
          <pre
            aria-label={wording.detail}
            className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground"
            data-approval-detail="complete"
          >
            {approval.detail}
          </pre>
        </div>
      ) : null}
    </div>
  );
});
