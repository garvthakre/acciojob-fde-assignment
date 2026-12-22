import type { ReattemptPayload } from "../domain/actions.js";

const validSlots = new Set(["morning", "afternoon", "evening"]);

function istDateString(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function addDays(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

export function validateReattempt(payload: ReattemptPayload, now = new Date()): void {
  if (!validSlots.has(payload.slot)) throw new Error("Invalid delivery slot");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) throw new Error("Date must use YYYY-MM-DD");

  const today = istDateString(now);
  const latest = addDays(today, 3);
  if (payload.date < today || payload.date > latest) {
    throw new Error("Re-attempt date must be today through three days ahead in IST");
  }
  if (new Date(`${payload.date}T00:00:00.000Z`).getUTCDay() === 0) {
    throw new Error("Re-attempts cannot be scheduled on Sunday");
  }
}
