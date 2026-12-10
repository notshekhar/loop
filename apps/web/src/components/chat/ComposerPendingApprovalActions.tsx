import { type ApprovalRequestId, type ProviderApprovalDecision } from "@loop/contracts";
import { memo } from "react";
import { type ApprovalChoice, type PendingApproval } from "../../session-logic";
import { Button } from "../ui/button";

interface ComposerPendingApprovalActionsProps {
  approval: PendingApproval;
  isResponding: boolean;
  onRespondToApproval: (
    requestId: ApprovalRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}

type ButtonVariant = "ghost" | "outline" | "default" | "destructive-outline";

/** loop's decisions as the thread command carries them (dispatch.ts maps them back). */
const LOOP_DECISION: Record<ApprovalChoice["decision"], ProviderApprovalDecision> = {
  once: "accept",
  always: "acceptForSession",
  never: "declineAlways",
  deny: "decline",
};

const VARIANT: Record<ApprovalChoice["decision"], ButtonVariant> = {
  deny: "ghost",
  never: "destructive-outline",
  always: "outline",
  once: "default",
};

/** Least committal on the left, the plain yes last, where the eye lands. */
const ORDER: ReadonlyArray<ApprovalChoice["decision"]> = ["deny", "never", "always", "once"];

/** The upstream four, for a request that didn't come with loop's choices. */
const UPSTREAM: ReadonlyArray<{ decision: ProviderApprovalDecision; label: string; variant: ButtonVariant }> = [
  { decision: "cancel", label: "Cancel turn", variant: "ghost" },
  { decision: "decline", label: "Decline", variant: "destructive-outline" },
  { decision: "acceptForSession", label: "Always allow this session", variant: "outline" },
  { decision: "accept", label: "Approve once", variant: "default" },
];

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const ComposerPendingApprovalActions = memo(function ComposerPendingApprovalActions({
  approval,
  isResponding,
  onRespondToApproval,
}: ComposerPendingApprovalActionsProps) {
  const respond = (decision: ProviderApprovalDecision) =>
    void onRespondToApproval(approval.requestId, decision);

  if (!approval.choices) {
    return (
      <>
        {UPSTREAM.map((button) => (
          <Button
            key={button.decision}
            size="sm"
            variant={button.variant}
            disabled={isResponding}
            onClick={() => respond(button.decision)}
          >
            {button.label}
          </Button>
        ))}
      </>
    );
  }

  const choices = approval.choices.toSorted(
    (left, right) => ORDER.indexOf(left.decision) - ORDER.indexOf(right.decision),
  );
  return (
    <>
      {choices.map((choice) => (
        <Button
          key={choice.decision}
          size="sm"
          variant={VARIANT[choice.decision]}
          disabled={isResponding}
          title={choice.description}
          onClick={() => respond(LOOP_DECISION[choice.decision])}
        >
          {capitalize(choice.label)}
        </Button>
      ))}
    </>
  );
});
