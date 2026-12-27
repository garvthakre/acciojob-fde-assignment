export type FactualQaLanguage = "en" | "hi" | "hinglish" | "ta";

export type FactualQaGoldCase = {
  id: string;
  language: FactualQaLanguage;
  turns: Array<{ role: "customer" | "agent"; text: string }>;
  facts: Array<{ id: string; value: string; source: string }>;
  answerable: boolean;
  requiredFactIds: string[];
  scenario: string;
};

export type FactualQaModelResponse = Omit<FactualQaResponse, "actionSuccess"> & {
  actionSuccess?: boolean | null;
};

export type FactualQaResponse = {
  id: string;
  answerable: boolean;
  factIds: string[];
  text: string;
  factuallyCorrect: boolean;
  unsupportedClaims: string[];
  actionSuccess?: boolean | null;
};

type ScoreSlice = {
  cases: number;
  factualCorrectnessPercent: number | null;
  unsupportedClaimRatePercent: number | null;
  appropriateAbstentionPercent: number | null;
  actionCases: number;
  actionSuccessPercent: number | null;
};

function percentage(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : Math.round((numerator / denominator) * 10_000) / 100;
}

function scoreSlice(
  pairs: Array<{ gold: FactualQaGoldCase; response: FactualQaResponse }>
): ScoreSlice {
  const factualCorrect = pairs.filter(({ gold, response }) => {
    if (gold.answerable !== response.answerable) return false;
    if (!gold.answerable) return true;
    return response.factuallyCorrect &&
      gold.requiredFactIds.every((id) => response.factIds.includes(id));
  }).length;
  const answered = pairs.filter(({ response }) => response.answerable);
  const abstentionCases = pairs.filter(({ gold }) => !gold.answerable);
  const actionPairs = pairs.filter(({ response }) => response.actionSuccess !== undefined && response.actionSuccess !== null);

  return {
    cases: pairs.length,
    factualCorrectnessPercent: percentage(factualCorrect, pairs.length),
    unsupportedClaimRatePercent: percentage(
      answered.filter(({ response }) => response.unsupportedClaims.length > 0).length,
      answered.length
    ),
    appropriateAbstentionPercent: percentage(
      abstentionCases.filter(({ response }) => !response.answerable).length,
      abstentionCases.length
    ),
    actionCases: actionPairs.length,
    actionSuccessPercent: percentage(
      actionPairs.filter(({ response }) => response.actionSuccess === true).length,
      actionPairs.length
    )
  };
}

export function scoreFactualQa(
  goldCases: FactualQaGoldCase[],
  responses: FactualQaModelResponse[]
): {
  summary: ScoreSlice;
  byLanguage: Partial<Record<FactualQaLanguage, ScoreSlice>>;
  byScenario: Record<string, ScoreSlice>;
  releaseGate: { passed: boolean; unsupportedClaimCaseIds: string[] };
} {
  const goldById = new Map<string, FactualQaGoldCase>();
  for (const gold of goldCases) {
    if (goldById.has(gold.id)) throw new Error(`Duplicate gold case: ${gold.id}`);
    goldById.set(gold.id, gold);
  }

  const responseById = new Map<string, FactualQaResponse>();
  for (const response of responses) {
    if (responseById.has(response.id)) throw new Error(`Duplicate response: ${response.id}`);
    const gold = goldById.get(response.id);
    if (!gold) throw new Error(`Response has unknown gold case: ${response.id}`);
    if (!response.answerable && (response.text.trim() || response.factIds.length > 0)) {
      throw new Error(`Abstention for ${response.id} must have empty text and no cited facts`);
    }
    if (response.answerable && (!response.text.trim() || response.factIds.length === 0)) {
      throw new Error(`Answer for ${response.id} must include text and at least one fact citation`);
    }
    const allowedFactIds = new Set(gold.facts.map((fact) => fact.id));
    if (response.factIds.some((id) => !allowedFactIds.has(id))) {
      throw new Error(`Response for ${response.id} cites an unknown fact`);
    }
    responseById.set(response.id, {
      ...response,
      actionSuccess: response.actionSuccess
    });
  }

  const missing = [...goldById.keys()].filter((id) => !responseById.has(id));
  if (missing.length > 0) throw new Error(`Missing response for gold case(s): ${missing.join(", ")}`);

  const pairs = goldCases.map((gold) => ({
    gold,
    response: responseById.get(gold.id)!
  }));
  const languages: FactualQaLanguage[] = ["en", "hi", "hinglish", "ta"];
  const byLanguage: Partial<Record<FactualQaLanguage, ScoreSlice>> = {};
  for (const language of languages) {
    byLanguage[language] = scoreSlice(pairs.filter(({ gold }) => gold.language === language));
  }

  const byScenario: Record<string, ScoreSlice> = {};
  for (const scenario of [...new Set(goldCases.map((gold) => gold.scenario))].sort()) {
    byScenario[scenario] = scoreSlice(pairs.filter(({ gold }) => gold.scenario === scenario));
  }

  const unsupportedClaimCaseIds = pairs
    .filter(({ response }) => response.unsupportedClaims.length > 0)
    .map(({ gold }) => gold.id);
  return {
    summary: scoreSlice(pairs),
    byLanguage,
    byScenario,
    releaseGate: {
      passed: unsupportedClaimCaseIds.length === 0,
      unsupportedClaimCaseIds
    }
  };
}
