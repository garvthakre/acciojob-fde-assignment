export type MetricConversation = { status: string; createdAt: Date; updatedAt: Date; owner: string };
export type MetricAction = { type: string; status: string };

export function calculateOpsMetrics(conversations: MetricConversation[], actions: MetricAction[], inboxCount: number) {
  const contacted = conversations.length;
  const resolved = conversations.filter((conversation) => conversation.status === "RESOLVED").length;
  const rescued = actions.filter((action) => action.status === "SUCCEEDED" && ["REATEMPT", "ADDRESS_UPDATE", "PREPAID"].includes(action.type)).length;
  const rto = actions.filter((action) => action.status === "SUCCEEDED" && action.type === "RTO").length;
  const humanOwned = conversations.filter((conversation) => conversation.owner === "HUMAN").length;
  const resolvedMinutes = conversations
    .filter((conversation) => conversation.status === "RESOLVED")
    .map((conversation) => Math.max(0, (conversation.updatedAt.valueOf() - conversation.createdAt.valueOf()) / 60_000))
    .sort((left, right) => left - right);
  const middle = Math.floor(resolvedMinutes.length / 2);
  const medianTimeToResolveMinutes = resolvedMinutes.length === 0 ? null : resolvedMinutes.length % 2 ? resolvedMinutes[middle]! : (resolvedMinutes[middle - 1]! + resolvedMinutes[middle]!) / 2;
  return {
    inboxOpen: inboxCount, contacted, resolved, rescued, rto, humanOwned,
    rescuedPercent: contacted === 0 ? 0 : Math.round((rescued / contacted) * 10_000) / 100,
    medianTimeToResolveMinutes
  };
}
