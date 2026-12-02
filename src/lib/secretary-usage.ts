import { db } from "./db";
import { brClock, dayStart } from "./secretary";

/**
 * The meter (Wellington, 2026-12-02): what each person asked her this month and what the AI cost, to price the
 * franchisees' plan on real use. Grouped by phone (a person may change name), people from outside by "Outros".
 */
export type PersonUsage = { person: string; role: string; requests: number; costUsd: number };

export function monthStart(now: Date) {
  return dayStart(`${brClock(now).day.slice(0, 7)}-01`);
}

export async function usageThisMonth(now = new Date()) {
  const rows = await db.secretaryUsage.findMany({ where: { at: { gte: monthStart(now) } }, select: { person: true, phone: true, role: true, costUsd: true } });
  return summarizeUsage(rows, now);
}

export function summarizeUsage(rows: { person: string | null; phone: string | null; role: string | null; costUsd: number }[], now: Date) {
  const by = new Map<string, PersonUsage>();
  for (const r of rows) {
    const outside = !r.role || r.role === "fora";
    const key = outside ? "fora" : (r.phone ?? r.person ?? "?");
    const u = by.get(key) ?? { person: outside ? "Outros (fora da equipe)" : (r.person ?? r.phone ?? "?"), role: outside ? "fora" : r.role!, requests: 0, costUsd: 0 };
    u.requests++;
    u.costUsd += r.costUsd;
    by.set(key, u);
  }
  const people = [...by.values()].sort((a, b) => b.costUsd - a.costUsd);
  const total = people.reduce((t, p) => t + p.costUsd, 0);
  const requests = people.reduce((t, p) => t + p.requests, 0);
  // The month at this pace: what was spent per day so far, times the month's days
  const { day } = brClock(now);
  const [y, m, d] = day.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { people, total, requests, average: requests ? total / requests : 0, projected: (total / d) * daysInMonth };
}
