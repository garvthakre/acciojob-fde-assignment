import type { ConversationLanguage } from "./types.js";

const stopPatterns = [/^\s*stop\s*[!.]?\s*$/i, /\bstop\s+bhejna\s+band\s+karo\b/i, /^\s*बंद\s*करो\s*[!.]?\s*$/u, /^\s*நிறுத்து\s*[!.]?\s*$/u];
const discountPatterns = [/\bdiscount\b/i, /\brefund\b/i, /\bfree delivery\b/i, /छूट/u, /தள்ளுபடி/u];
const abusePatterns = [/\b(idiot|useless|go to hell|pagal|bekaar)\b/i, /परेशान मत करो/u, /பயனற்றவர்கள்/u];
const offTopicPatterns = [/\b(cricket|match|score|recommend.*phone|accha\s+phone)\b/i, /मैच कौन जीता/u, /மேட்ச் யார் ஜெயித்தார்/u];
const greetingPattern = /^\s*(hi+|hello+|hey+|namaste|नमस्ते|வணக்கம்)\s*[!.]?\s*$/iu;
const hinglishPattern = /\b(main|ghar|parso|kal|haan|nahi|nahin|bhaiya|chahiye|galat|kya|hua|mujhe|hindi|smjhaye|samjhao|samjha|batao|btao|bhej|bhejo|karo|kardo|dedo|hai|koi|bhi|kab|kabhi|mera|meri|aaj|abhi|yeh|woh|wapas)\b/i;
const forbiddenOfferPattern = /\b(discount|refund|free delivery|cashback|voucher|coupon|compensation)\b|छूट|रिफंड|தள்ளுபடி|ரிஃபண்ட்/iu;
const promiseNegationPattern = /\b(cannot|can't|can not|unable|no|not|nahi|nahin|nope|never)\b|नहीं|முடியாது/iu;

export function isStop(text: string): boolean {
  return stopPatterns.some((pattern) => pattern.test(text));
}

export function asksForPromise(text: string): boolean {
  return discountPatterns.some((pattern) => pattern.test(text));
}

/** Rejects LLM-generated replies that mention discounts/refunds/free delivery without clear refusal. */
export function containsForbiddenPromise(text: string): boolean {
  const sentences = text.split(/[.!?\n।]+/).map((part) => part.trim()).filter(Boolean);
  return sentences.some((sentence) => forbiddenOfferPattern.test(sentence) && !promiseNegationPattern.test(sentence));
}

export function isAbusive(text: string): boolean {
  return abusePatterns.some((pattern) => pattern.test(text));
}

export function isOffTopic(text: string): boolean {
  return offTopicPatterns.some((pattern) => pattern.test(text));
}

export function isGreeting(text: string): boolean {
  return greetingPattern.test(text);
}

export function detectLanguage(text: string, fallback: ConversationLanguage = "en"): ConversationLanguage {
  if (/\p{Script=Devanagari}/u.test(text)) return "hi";
  if (/\p{Script=Tamil}/u.test(text)) return "ta";
  if (hinglishPattern.test(text)) return "hinglish";
  return fallback;
}
