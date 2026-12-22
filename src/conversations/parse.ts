import type { PendingOutcome } from "./types.js";

const affirmative = [/^\s*(yes|y|haan|ha|हाँ|ஆம்|correct|sahi)\s*[!.]?\s*$/iu];

export function isAffirmative(text: string): boolean {
  return affirmative.some((pattern) => pattern.test(text));
}

export function extractSlot(text: string): "morning" | "afternoon" | "evening" | null {
  if (/\b(morning|subah)\b|सुबह|காலை/iu.test(text)) return "morning";
  if (/\b(afternoon|dopahar)\b|दोपहर|மதியம்/iu.test(text)) return "afternoon";
  if (/\b(evening|shaam)\b|शाम|மாலை/iu.test(text)) return "evening";
  return null;
}

export type PartialReattempt = { date: string | null; slot: "morning" | "afternoon" | "evening" | null };

function istDateParts(now: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  return { year: value("year"), month: value("month"), day: value("day") };
}

function dateAtOffset(offset: number, now: Date): string {
  const today = istDateParts(now);
  const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
  return date.toISOString().slice(0, 10);
}

function dateForWeekday(text: string, now: Date): string | null {
  const weekdayWords: Array<[RegExp, number]> = [
    [/\bmonday\b|सोमवार|திங்கள்/iu, 1], [/\btuesday\b|मंगलवार|செவ்வாய்/iu, 2],
    [/\bwednesday\b|बुधवार|புதன்/iu, 3], [/\bthursday\b|गुरुवार|வியாழன்/iu, 4],
    [/\bfriday\b|शुक्रवार|வெள்ளி/iu, 5], [/\bsaturday\b|शनिवार|சனி/iu, 6], [/\bsunday\b|रविवार|ஞாயிறு/iu, 0]
  ];
  const match = weekdayWords.find(([pattern]) => pattern.test(text));
  if (!match) return null;
  const today = istDateParts(now);
  const base = new Date(Date.UTC(today.year, today.month - 1, today.day));
  const offset = (match[1] - base.getUTCDay() + 7) % 7;
  return dateAtOffset(offset, now);
}

export function extractReattemptDraft(text: string, now: Date): PartialReattempt {
  const slot = extractSlot(text);
  const isoDate = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1];
  const explicitMonth = text.match(/\b(\d{1,2})\s*(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i);
  const months: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  let date: string | null = isoDate ?? null;
  if (!date && explicitMonth) {
    const today = istDateParts(now);
    const month = months[explicitMonth[2]!.slice(0, 3).toLowerCase()]!;
    date = new Date(Date.UTC(today.year, month, Number(explicitMonth[1]))).toISOString().slice(0, 10);
  }
  if (!date && /\b(today|aaj)\b|आज|இன்று/iu.test(text)) date = dateAtOffset(0, now);
  if (!date && /\b(tomorrow|tommorow|kal)\b|कल|நாளை/iu.test(text)) date = dateAtOffset(1, now);
  if (!date && /\b(day after tomorrow|parso)\b|परसों|நாளை மறுநாள்/iu.test(text)) date = dateAtOffset(2, now);
  if (!date) date = dateForWeekday(text, now);
  return { date, slot };
}

export function extractReattempt(text: string, now: Date): Extract<PendingOutcome, { type: "REATEMPT" }> | null {
  const { date, slot } = extractReattemptDraft(text, now);
  return date && slot ? { type: "REATEMPT", payload: { date, slot } } : null;
}

export function extractAddress(text: string, defaultCity: string): Extract<PendingOutcome, { type: "ADDRESS_UPDATE" }> | null {
  const pin = text.match(/(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு)\s*[:=-]?\s*(\d{6})\b/iu)?.[1] ?? text.match(/\b(\d{6})\b/)?.[1];
  const landmark = text.match(/(?:near|landmark)\s+([^,|.]+)/iu)?.[1]?.trim()
    ?? text.match(/([^,|.]+?)\s+(?:ke paas|के पास|அருகில்)/iu)?.[1]?.trim();
  if (!pin || !landmark) return null;
  const beforeLandmark = text.split(/(?:near|landmark|ke paas|के पास|அருகில்)/iu)[0] ?? text;
  const line1 = beforeLandmark
    .replace(/^(?:the address is wrong\.?\s*(?:it is\s*)?|address galat hai\.?\s*|ghar ka number missing tha\.?\s*|घर का नंबर missing था\.?\s*|house no is missing\.?\s*(?:full address:\s*)?|full address:\s*|पता गलत है।?\s*|முகவரி தவறு।?\s*)/iu, "")
    .replace(/(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு).*/iu, "")
    .replace(/[,:\s]+$/, "")
    .trim();
  return line1 ? { type: "ADDRESS_UPDATE", payload: { line1, landmark, city: defaultCity, pincode: pin } } : null;
}

export function extractOutcome(text: string, now: Date, city: string): PendingOutcome | null {
  if (/\b(prepaid|online payment|pay online|upi|pay karta)\b|ऑनलाइन भुगतान|ஆன்லைனில்/iu.test(text)) {
    return { type: "PREPAID", payload: { mode: "prepaid" } };
  }
  if (/\b(cancel|return|never ordered|refuse|order hi nahi|wapas le jao)\b|वापस ले जाइए|नहीं चाहिए|रद्द कीजिए|आदेश नहीं किया|ஆர்டர் செய்யவில்லை|ரத்து செய்யுங்கள்|ரிட்டர்ன்/iu.test(text)) {
    return { type: "RTO", payload: { reason: "Customer requested return" } };
  }
  return extractAddress(text, city) ?? extractReattempt(text, now);
}
