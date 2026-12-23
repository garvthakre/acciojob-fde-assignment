export type MetricConversation = { awb?: string; status: string; createdAt: Date; updatedAt: Date; owner: string };
export type MetricAction = { awb?: string; type: string; status: string };

export function calculateOpsMetrics(conversations: MetricConversation[], actions: MetricAction[], uncontactedInboxCount: number, automationCaseCostInr = 1.5) {
  const contacted = conversations.length;
  const resolved = conversations.filter((conversation) => conversation.status === "RESOLVED").length;

  const rescueActions = actions.filter((action) => action.status === "SUCCEEDED" && ["REATEMPT", "ADDRESS_UPDATE", "PREPAID"].includes(action.type));
  const rescuedAwbs = new Set<string>();
  let unkeyedRescues = 0;
  for (const action of rescueActions) {
    if (action.awb) rescuedAwbs.add(action.awb);
    else unkeyedRescues += 1;
  }
  const rescued = rescuedAwbs.size + unkeyedRescues;

  const rtoActions = actions.filter((action) => action.status === "SUCCEEDED" && action.type === "RTO");
  const rtoAwbs = new Set<string>();
  let unkeyedRtos = 0;
  for (const action of rtoActions) {
    if (action.awb) rtoAwbs.add(action.awb);
    else unkeyedRtos += 1;
  }
  const rto = rtoAwbs.size + unkeyedRtos;

  const humanOwned = conversations.filter((conversation) => conversation.owner === "HUMAN").length;
  const optOuts = conversations.filter((conversation) => conversation.status === "OPTED_OUT").length;
  const humanHandoffs = conversations.filter((conversation) => conversation.status === "HUMAN_QUEUE" || conversation.status === "HUMAN_OWNED").length;
  const resolvedMinutes = conversations
    .filter((conversation) => conversation.status === "RESOLVED")
    .map((conversation) => Math.max(0, (conversation.updatedAt.valueOf() - conversation.createdAt.valueOf()) / 60_000))
    .sort((left, right) => left - right);
  const middle = Math.floor(resolvedMinutes.length / 2);
  const medianTimeToResolveMinutes = resolvedMinutes.length === 0 ? null : resolvedMinutes.length % 2 ? resolvedMinutes[middle]! : (resolvedMinutes[middle - 1]! + resolvedMinutes[middle]!) / 2;
  return {
    inboxOpen: uncontactedInboxCount, contacted, resolved, rescued, rto, humanOwned, optOuts, humanHandoffs,
    rescuedPercent: contacted === 0 ? 0 : Math.round((rescued / contacted) * 10_000) / 100,
    medianTimeToResolveMinutes,
    estimatedCostPerRescuedInr: rescued === 0 ? null : Math.round((contacted * automationCaseCostInr / rescued) * 100) / 100
  };
}
