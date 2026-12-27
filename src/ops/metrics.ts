export type MetricConversation = {
  awb?: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  owner: string;
};
export type MetricAction = { awb?: string; type: string; status: string };
export type MetricCohort = "CONTROL" | "TREATMENT" | "HISTORICAL";
export type MetricCohortAssignment = { awb: string; ndrId: string; cohort: MetricCohort };
export type MetricOutcome = {
  awb: string;
  ndrId: string;
  cohort: MetricCohort;
  outcome: "DELIVERED" | "RTO";
  occurredAt: Date;
};

function outcomeKey(value: { awb: string; ndrId: string }): string {
  return `${value.awb}\u0000${value.ndrId}`;
}

function latestOutcomes(outcomes: MetricOutcome[]): MetricOutcome[] {
  const latest = new Map<string, MetricOutcome>();
  for (const outcome of outcomes) {
    const key = outcomeKey(outcome);
    const current = latest.get(key);
    if (!current || outcome.occurredAt.valueOf() > current.occurredAt.valueOf()) {
      latest.set(key, outcome);
    }
  }
  return [...latest.values()];
}

function cohortSummary(
  cohort: "CONTROL" | "TREATMENT",
  assignments: MetricCohortAssignment[],
  outcomes: MetricOutcome[]
) {
  const assigned = new Set(
    assignments.filter((assignment) => assignment.cohort === cohort).map(outcomeKey)
  );
  const cohortOutcomes = outcomes.filter((outcome) => outcome.cohort === cohort && assigned.has(outcomeKey(outcome)));
  const delivered = cohortOutcomes.filter((outcome) => outcome.outcome === "DELIVERED").length;
  const rto = cohortOutcomes.filter((outcome) => outcome.outcome === "RTO").length;
  const completed = delivered + rto;
  return {
    assigned: assigned.size,
    outcomesReported: completed,
    delivered,
    rto,
    deliveryRatePercent: completed === 0 ? null : Math.round((delivered / completed) * 10_000) / 100
  };
}

export function calculateOpsMetrics(
  conversations: MetricConversation[],
  actions: MetricAction[],
  uncontactedInboxCount: number,
  cohortAssignments: MetricCohortAssignment[] = [],
  recordedOutcomes: MetricOutcome[] = []
) {
  const contacted = conversations.length;
  const resolved = conversations.filter((conversation) => conversation.status === "RESOLVED").length;
  const humanOwned = conversations.filter((conversation) => conversation.owner === "HUMAN").length;
  const optOuts = conversations.filter((conversation) => conversation.status === "OPTED_OUT").length;
  const humanHandoffs = conversations.filter((conversation) => conversation.status === "HUMAN_QUEUE" || conversation.status === "HUMAN_OWNED").length;
  const resolvedMinutes = conversations
    .filter((conversation) => conversation.status === "RESOLVED")
    .map((conversation) => Math.max(0, (conversation.updatedAt.valueOf() - conversation.createdAt.valueOf()) / 60_000))
    .sort((left, right) => left - right);
  const middle = Math.floor(resolvedMinutes.length / 2);
  const medianTimeToResolveMinutes = resolvedMinutes.length === 0
    ? null
    : resolvedMinutes.length % 2
      ? resolvedMinutes[middle]!
      : (resolvedMinutes[middle - 1]! + resolvedMinutes[middle]!) / 2;
  const outcomes = latestOutcomes(recordedOutcomes);
  const experimentalAssignments = cohortAssignments.filter((assignment) => assignment.cohort !== "HISTORICAL");
  const assignmentsByKey = new Map(experimentalAssignments.map((assignment) => [outcomeKey(assignment), assignment]));
  const assigned = new Set(assignmentsByKey.keys());
  const matchedOutcomes = outcomes.flatMap((outcome) => {
    const assignment = assignmentsByKey.get(outcomeKey(outcome));
    return assignment ? [{ ...outcome, cohort: assignment.cohort }] : [];
  });
  const reportedDelivered = matchedOutcomes.filter((outcome) => outcome.outcome === "DELIVERED").length;
  const reportedRto = matchedOutcomes.filter((outcome) => outcome.outcome === "RTO").length;

  return {
    inboxOpen: uncontactedInboxCount,
    contacted,
    resolved,
    successfulTmsWrites: actions.filter((action) => action.status === "SUCCEEDED").length,
    humanOwned,
    optOuts,
    humanHandoffs,
    medianTimeToResolveMinutes,
    outcomeCoveragePercent: assigned.size === 0 ? null : Math.round((matchedOutcomes.length / assigned.size) * 10_000) / 100,
    reportedDelivered,
    reportedRto,
    pilot: {
      treatment: cohortSummary("TREATMENT", cohortAssignments, outcomes),
      control: cohortSummary("CONTROL", cohortAssignments, outcomes)
    }
  };
}
