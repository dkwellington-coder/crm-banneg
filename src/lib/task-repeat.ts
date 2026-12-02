/**
 * Rotinas (Wellington, 2026-12-02: "secretária dos colaboradores do Banneg também para rotinas e diárias"): a task that
 * comes back. Stored in SecretaryTask.repeat as
 *   "diaria"          every day
 *   "uteis"           Monday to Friday
 *   "semanal:1,3"     on these weekdays (0 = Sunday ... 6 = Saturday)
 *   "mensal:15"       on this day of the month (31 in a 30-day month = the last day)
 * Only one occurrence is open at a time: marking it done opens the next one, and an occurrence nobody did moves to the
 * next day it is due (the morning list shows it again) instead of piling up as late.
 */

const TZ = "-03:00";
const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;

export type RepeatKind = "todo_dia" | "dias_uteis" | "semanal" | "mensal";

const weekdayOf = (day: string) => new Date(`${day}T12:00:00${TZ}`).getUTCDay();
const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const brDay = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
const brTime = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(11, 16);

function lastDayOfMonth(day: string) {
  const [y, m] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** "seg", "segunda", "Quarta-feira", "sab", "3" → weekday number; null when it is not one. */
export function weekdayFrom(v: unknown): number | null {
  const s = String(v ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
  if (/^[0-6]$/.test(s)) return Number(s);
  const i = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"].findIndex((w) => s.startsWith(w));
  return i >= 0 ? i : null;
}

/** A valid stored rule, or null. */
export function normalizeRepeat(rule: string | null | undefined): string | null {
  const r = String(rule ?? "").trim();
  if (r === "diaria" || r === "uteis") return r;
  const w = r.match(/^semanal:([0-6](?:,[0-6])*)$/);
  if (w) return `semanal:${[...new Set(w[1].split(",").map(Number))].sort().join(",")}`;
  const m = r.match(/^mensal:(\d{1,2})$/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 31) return `mensal:${Number(m[1])}`;
  return null;
}

/** What the AI or the screen asked for → the stored rule. Weekly and monthly default to the first due day's. */
export function buildRepeat(kind: string | null | undefined, opts: { weekdays?: unknown[]; monthDay?: unknown; base?: Date | null } = {}) {
  const base = opts.base ?? new Date();
  switch (kind) {
    case "todo_dia":
    case "diaria":
      return "diaria";
    case "dias_uteis":
    case "uteis":
      return "uteis";
    case "semanal": {
      const days = (opts.weekdays ?? []).map(weekdayFrom).filter((d): d is number => d !== null);
      return normalizeRepeat(`semanal:${(days.length ? days : [weekdayOf(brDay(base))]).join(",")}`);
    }
    case "mensal": {
      const n = Number(opts.monthDay);
      return normalizeRepeat(`mensal:${Number.isInteger(n) && n >= 1 && n <= 31 ? n : Number(brDay(base).slice(8, 10))}`);
    }
    default:
      return null;
  }
}

/** Is a routine due on this Brasília day ("2026-12-02")? */
export function repeatsOn(rule: string, day: string) {
  const r = normalizeRepeat(rule);
  if (!r) return false;
  const wd = weekdayOf(day);
  if (r === "diaria") return true;
  if (r === "uteis") return wd >= 1 && wd <= 5;
  if (r.startsWith("semanal:")) return r.slice(8).split(",").map(Number).includes(wd);
  const n = Number(r.slice(7));
  return Number(day.slice(8, 10)) === Math.min(n, lastDayOfMonth(day));
}

/** The first day on or after `day` the routine is due. */
export function repeatDayFrom(rule: string, day: string) {
  for (let i = 0; i < 400; i++) {
    const d = plusDays(day, i);
    if (repeatsOn(rule, d)) return d;
  }
  return null;
}

/** "18:00" of the occurrence (a routine with no time is due at the end of the working day). */
const timeOf = (due: Date | null) => (due ? brTime(due) : "18:00");
const at = (day: string, time: string) => new Date(`${day}T${time}:00${TZ}`);

/** The first occurrence of a new routine: today at that time if it still fits, else the next day it is due. */
export function firstOccurrence(rule: string, due: Date | null, now: Date) {
  const time = timeOf(due);
  const from = due ? brDay(due) : brDay(now);
  let day = repeatDayFrom(rule, from);
  if (day && at(day, time) <= now) day = repeatDayFrom(rule, plusDays(day, 1));
  return day ? at(day, time) : null;
}

/** Done (or skipped): the next occurrence, after this one's day and not before today. */
export function nextOccurrence(rule: string, due: Date | null, now: Date) {
  const time = timeOf(due);
  const after = due ? plusDays(brDay(due), 1) : plusDays(brDay(now), 1);
  const today = brDay(now);
  const day = repeatDayFrom(rule, after > today ? after : today);
  return day ? at(day, time) : null;
}

/** Nobody did it: an occurrence from before today moves to the first day it is due from today. Null when it is current. */
export function rolledOccurrence(rule: string, due: Date | null, now: Date) {
  const today = brDay(now);
  if (!due || brDay(due) >= today) return null;
  const day = repeatDayFrom(rule, today);
  return day ? at(day, timeOf(due)) : null;
}

/** "todo dia", "dias úteis", "toda semana: seg e qua", "todo dia 15". */
export function repeatLabel(rule: string | null | undefined) {
  const r = normalizeRepeat(rule);
  if (!r) return "";
  if (r === "diaria") return "todo dia";
  if (r === "uteis") return "dias úteis";
  if (r.startsWith("semanal:")) {
    const names = r.slice(8).split(",").map((d) => WEEKDAYS[Number(d)]);
    return `toda semana: ${names.length > 1 ? `${names.slice(0, -1).join(", ")} e ${names.at(-1)}` : names[0]}`;
  }
  return `todo dia ${r.slice(7)}`;
}
