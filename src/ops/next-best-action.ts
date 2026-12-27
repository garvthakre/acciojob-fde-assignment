export type NextBestAction = {
  action: string;
  rationale: string;
  basis: "COHORT_POLICY" | "CONVERSATION_STATE" | "NDR_REASON";
};

export function recommendNextBestAction(input: {
  reason: string;
  status: string;
  owner: string;
  cohort?: string;
}): NextBestAction {
  if (input.cohort === "CONTROL") {
    return {
      action: "Continue the existing desk workflow",
      rationale: "This shipment is assigned to the control cohort and must not enter the automated treatment flow.",
      basis: "COHORT_POLICY"
    };
  }
  if (input.status === "PENDING_WRITE") {
    return {
      action: "Review the TMS action ledger and reconcile the pending write",
      rationale: "The conversation has a TMS update whose final state is not yet confirmed.",
      basis: "CONVERSATION_STATE"
    };
  }
  if (input.owner === "HUMAN" || input.status === "HUMAN_QUEUE" || input.status === "HUMAN_OWNED") {
    return {
      action: "Review the conversation and continue human-assisted recovery",
      rationale: "The case is already assigned or queued for an operator.",
      basis: "CONVERSATION_STATE"
    };
  }

  const reasonActions: Record<string, Omit<NextBestAction, "basis">> = {
    CUSTOMER_NOT_REACHABLE: {
      action: "Ask whether the customer still wants the shipment and offer supported next steps",
      rationale: "The NDR reason is CUSTOMER_NOT_REACHABLE; confirm intent before suggesting a re-attempt."
    },
    ADDRESS_ISSUE: {
      action: "Ask the customer to confirm the complete delivery address",
      rationale: "The NDR reason is ADDRESS_ISSUE; verify required address details before any TMS update."
    },
    FUTURE_DELIVERY_REQUESTED: {
      action: "Confirm a valid delivery date and time window",
      rationale: "The NDR reason is FUTURE_DELIVERY_REQUESTED; a supported delivery slot is needed."
    },
    CUSTOMER_REFUSED: {
      action: "Confirm the customer's preference without pressuring them",
      rationale: "The NDR reason is CUSTOMER_REFUSED; respect the customer's choice and confirm before an action."
    },
    COD_NOT_READY: {
      action: "Explain supported payment and delivery choices",
      rationale: "The NDR reason is COD_NOT_READY; offer only currently supported options."
    }
  };
  const recommendation = reasonActions[input.reason];
  if (!recommendation) {
    return {
      action: "Review the NDR and verify its source details",
      rationale: "No next-best-action rule exists for this NDR reason.",
      basis: "NDR_REASON"
    };
  }
  return { ...recommendation, basis: "NDR_REASON" };
}
