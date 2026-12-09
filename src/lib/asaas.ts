import { db } from "./db";

/**
 * Asaas (Wellington, 2026-12-09): the CRM reads Banneg's billing on days 05 and 20 and keeps a summary, so Jessica answers
 * Michele (financeiro) and the partners with current numbers. No AI in the reading; only the summary is stored (totals
 * and who is overdue), never card or bank data. The key is ASAAS_API_KEY in Vercel.
 */

const BASE = (process.env.ASAAS_API_URL ?? "https://api.asaas.com/v3").replace(/\/$/, "");
const KEY = "asaas_resumo";
const BR = "America/Sao_Paulo";

export const asaasConfigured = () => !!process.env.ASAAS_API_KEY;

type Payment = { id: string; customer: string; value: number; netValue?: number; dueDate: string; paymentDate?: string | null; clientPaymentDate?: string | null; status: string; description?: string | null };
type Page<T> = { data?: T[]; hasMore?: boolean };

async function asaas<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
  const url = new URL(`${BASE}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, { headers: { access_token: process.env.ASAAS_API_KEY!, "User-Agent": "crm-banneg" }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 401) throw new Error("O Asaas recusou a chave (ASAAS_API_KEY).");
  if (!res.ok) throw new Error(`Asaas ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Every payment matching the filter, 100 at a time (at most 5.000). */
async function payments(filter: Record<string, string>) {
  const out: Payment[] = [];
  for (let offset = 0; offset < 5_000; offset += 100) {
    const page = await asaas<Page<Payment>>("/payments", { ...filter, offset, limit: 100 });
    out.push(...(page.data ?? []));
    if (!page.hasMore) break;
  }
  return out;
}

const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: BR });
const round = (n: number) => Math.round(n * 100) / 100;
const sum = (list: Payment[], net = false) => round(list.reduce((t, p) => t + (net ? (p.netValue ?? p.value) : p.value), 0));

export type AsaasSummary = {
  at: string;
  month: string;
  recebido: { total: number; liquido: number; qtd: number };
  recebidoMesPassado: { total: number; qtd: number };
  aReceber: { total: number; qtd: number; prox30: number; prox30Qtd: number };
  vencido: { total: number; qtd: number; clientes: { nome: string; total: number; qtd: number; desde: string }[] };
  saldo: number | null;
};

const RECEIVED = ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"];

/** Reads Asaas now and keeps the summary. */
export async function refreshAsaas(now = new Date()): Promise<AsaasSummary> {
  if (!asaasConfigured()) throw new Error("O Asaas ainda não está ligado: falta a chave ASAAS_API_KEY no Vercel.");
  const today = day(now);
  const [y, m] = today.split("-").map(Number);
  const monthStart = `${today.slice(0, 7)}-01`;
  const prev = new Date(Date.UTC(m === 1 ? y - 1 : y, m === 1 ? 11 : m - 2, 1));
  const prevStart = prev.toISOString().slice(0, 10);
  const prevEnd = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  const in30 = day(new Date(now.getTime() + 30 * 86_400_000));

  const received = (from: string, to: string) =>
    Promise.all(RECEIVED.map((status) => payments({ status, "paymentDate[ge]": from, "paymentDate[le]": to }))).then((l) => l.flat());
  const [thisMonth, lastMonth, pending, overdue, balance] = await Promise.all([
    received(monthStart, today),
    received(prevStart, prevEnd),
    payments({ status: "PENDING" }),
    payments({ status: "OVERDUE" }),
    asaas<{ balance?: number }>("/finance/balance").then((b) => b.balance ?? null).catch(() => null),
  ]);

  // Who owes, biggest first, with the name of the 30 largest
  const byCustomer = new Map<string, { total: number; qtd: number; desde: string }>();
  for (const p of overdue) {
    const c = byCustomer.get(p.customer) ?? { total: 0, qtd: 0, desde: p.dueDate };
    byCustomer.set(p.customer, { total: c.total + p.value, qtd: c.qtd + 1, desde: p.dueDate < c.desde ? p.dueDate : c.desde });
  }
  const top = [...byCustomer].sort((a, b) => b[1].total - a[1].total).slice(0, 30);
  const clientes = [];
  for (const [id, c] of top) {
    const nome = await asaas<{ name?: string }>(`/customers/${id}`).then((x) => x.name || id).catch(() => id);
    clientes.push({ nome, total: round(c.total), qtd: c.qtd, desde: c.desde });
  }

  const soon = pending.filter((p) => p.dueDate <= in30);
  const summary: AsaasSummary = {
    at: now.toISOString(),
    month: today.slice(0, 7),
    recebido: { total: sum(thisMonth), liquido: sum(thisMonth, true), qtd: thisMonth.length },
    recebidoMesPassado: { total: sum(lastMonth), qtd: lastMonth.length },
    aReceber: { total: sum(pending), qtd: pending.length, prox30: sum(soon), prox30Qtd: soon.length },
    vencido: { total: sum(overdue), qtd: overdue.length, clientes },
    saldo: balance === null ? null : round(balance),
  };
  await db.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: summary }, update: { value: summary } });
  return summary;
}

export async function asaasSummary() {
  return ((await db.setting.findUnique({ where: { key: KEY } }))?.value as AsaasSummary | undefined) ?? null;
}

/** On days 05 and 20 (Wellington's choice), once, from 8h. */
export const asaasDay = (now: Date) => {
  const { d, h } = { d: Number(day(now).slice(8, 10)), h: Number(now.toLocaleString("en-GB", { timeZone: BR, hour: "2-digit", hourCycle: "h23" })) };
  return (d === 5 || d === 20) && h >= 8;
};

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/ /g, " ");
const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** The summary as Jessica tells it, always with the day it is from. */
export function asaasText(s: AsaasSummary) {
  const when = new Date(s.at).toLocaleString("pt-BR", { timeZone: BR, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const owe = s.vencido.clientes.slice(0, 15).map((c) => `• ${c.nome}: ${brl(c.total)} (${c.qtd} cobrança${c.qtd > 1 ? "s" : ""}, vencida desde ${dmy(c.desde)})`);
  return [
    `*Financeiro (Asaas)* · dados de ${when}`,
    `Recebido no mês (${s.month.slice(5)}/${s.month.slice(0, 4)}): ${brl(s.recebido.total)} em ${s.recebido.qtd} cobranças (líquido ${brl(s.recebido.liquido)})`,
    `Mês passado inteiro: ${brl(s.recebidoMesPassado.total)} em ${s.recebidoMesPassado.qtd}`,
    `A receber: ${brl(s.aReceber.total)} em ${s.aReceber.qtd} cobranças, ${brl(s.aReceber.prox30)} nos próximos 30 dias`,
    `Vencido: ${brl(s.vencido.total)} em ${s.vencido.qtd} cobranças`,
    s.saldo !== null ? `Saldo na conta Asaas: ${brl(s.saldo)}` : null,
    owe.length ? `\n*Quem está devendo (maiores):*\n${owe.join("\n")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}
