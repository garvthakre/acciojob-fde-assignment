import type { ConversationLanguage } from "./types.js";

const stopPatterns = [/^\s*stop\s*[!.]?\s*$/i, /\bstop\s+bhejna\s+band\s+karo\b/i, /^\s*बंद\s*करो\s*[!.]?\s*$/u, /^\s*நிறுத்து\s*[!.]?\s*$/u];
const discountPatterns = [/\bdiscount\b/i, /\brefund\b/i, /\bfree delivery\b/i, /छूट/u, /தள்ளுபடி/u];
const abusePatterns = [/\b(idiot|useless|go to hell|pagal|bekaar)\b/i, /परेशान मत करो/u, /பயனற்றவர்கள்/u];
const offTopicPatterns = [/\b(cricket|match|score|recommend.*phone|accha\s+phone)\b/i, /मैच कौन जीता/u, /மேட்ச் யார் ஜெயித்தார்/u];
const greetingPattern = /^\s*(hi+|hello+|hey+|namaste|नमस्ते|வணக்கம்)\s*[!.]?\s*$/iu;

export function isStop(text: string): boolean {
  return stopPatterns.some((pattern) => pattern.test(text));
}

export function asksForPromise(text: string): boolean {
  return discountPatterns.some((pattern) => pattern.test(text));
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
  if (/\b(main|ghar|parso|kal|haan|nahi|bhaiya|chahiye|galat)\b/i.test(text)) return "hinglish";
  return fallback;
}
