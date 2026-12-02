import type { SecretaryPolicy } from "@prisma/client";
import { db } from "./db";
import { phoneLabel } from "./calendar";
import { addDays, brClock, memberByName, memberByPhone, secretarySend, waNumber, type SecretaryMember, type SecretarySettings } from "./secretary";

/**
 * Carteira e renovações (Wellington, 2026-12-02): the policies the team follows. They come from a spreadsheet the
 * person sends, from a policy she reads in a photo or PDF, or one by one in the chat. 30, 15 and 5 days before the end
 * (and on the day it ends, if nobody renewed it) the person responsible gets a notice in private with a message ready
 * to send to the client; policies without anyone responsible go to the partners' group.
 */

export const STAGES = [30, 15, 5, 0] as const;
// A day's notice per person holds at most this many policies (the rest come the next day)
const PER_NOTICE = 15;

export const PRODUCT_LABEL: Record<string, string> = {
  auto: "auto",
  vida: "de vida",
  residencial: "residencial",
  empresarial: "empresarial",
  saude: "saúde",
  consorcio: "consórcio",
  outro: "",
};

const norm = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

export function productOf(v: string | null | undefined) {
  const n = norm(v ?? "");
  if (!n) return "outro";
  if (/auto|carro|veic|moto|caminh|frota/.test(n)) return "auto";
  if (/vida|acident|funeral/.test(n)) return "vida";
  if (/resid|casa|apart|condom/.test(n)) return "residencial";
  if (/empres|comerc|loja|rc |respons/.test(n)) return "empresarial";
  if (/saude|odonto|medic/.test(n)) return "saude";
  if (/consorc/.test(n)) return "consorcio";
  return "outro";
}

/** A day "AAAA-MM-DD" from "2026-12-17", "17/12/2026", "17/12/26", "17-12-2026"; the last date in the text wins ("01/01/26 a 01/01/27"). */
export function dayOf(v: string | null | undefined): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const all = [
    ...[...s.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)].map((m) => ({ at: m.index ?? 0, day: `${m[1]}-${m[2]}-${m[3]}` })),
    ...[...s.matchAll(/(?<![\d-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?![\d-])/g)].map((m) => {
      const y = m[3].length === 2 ? `20${m[3]}` : m[3];
      return { at: m.index ?? 0, day: `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` };
    }),
  ].sort((a, b) => a.at - b.at);
  const day = all.at(-1)?.day;
  if (!day) return null;
  const d = new Date(`${day}T12:00:00-03:00`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day ? null : day;
}

export const noonBr = (day: string) => new Date(`${day}T12:00:00-03:00`);

/** Days from today (Brasília) to the policy's end: 0 = ends today, negative = already ended. */
export function daysLeft(endsAt: Date, now: Date) {
  return Math.round((Date.parse(brClock(endsAt).day) - Date.parse(brClock(now).day)) / 86_400_000);
}

/** The notice due now: the nearest stage not yet warned (a policy added 10 days before warns as the 15-day one). */
export function dueStage(p: Pick<SecretaryPolicy, "endsAt" | "alerted">, now: Date): number | null {
  const left = daysLeft(p.endsAt, now);
  if (left > STAGES[0] || left < -3) return null;
  const open = STAGES.filter((st) => left <= st && !p.alerted.includes(st));
  return open.length ? Math.min(...open) : null;
}

const money = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ");
const ddmm = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });
// "JOÃO DA SILVA" from a spreadsheet greets as "João"
const first = (v: string | null | undefined) => {
  const w = (v ?? "").trim().split(/\s+/)[0] ?? "";
  return w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : "";
};

export function policyLine(p: SecretaryPolicy, now: Date) {
  const left = daysLeft(p.endsAt, now);
  const when = left > 1 ? `vence em ${left} dias (${ddmm(p.endsAt)})` : left === 1 ? `vence amanhã (${ddmm(p.endsAt)})` : left === 0 ? "vence hoje" : `venceu em ${ddmm(p.endsAt)}`;
  return [
    `*${p.client}*`,
    PRODUCT_LABEL[p.product] ? `seguro ${PRODUCT_LABEL[p.product]}`.replace("seguro consórcio", "consórcio") : null,
    p.insurer,
    p.item,
    p.number && `nº ${p.number}`,
    when,
    p.premium ? `prêmio ${money(p.premium)}` : null,
    p.phone && `WhatsApp ${phoneLabel(waNumber(p.phone))}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The message ready for the client, signed by whoever looks after the policy. */
export function clientMessage(p: SecretaryPolicy, now: Date) {
  const what = p.product === "consorcio" ? "o seu consórcio" : `o seu seguro${PRODUCT_LABEL[p.product] ? ` ${PRODUCT_LABEL[p.product]}` : ""}`;
  const detail = [p.insurer && `na ${p.insurer}`, p.item && `(${p.item})`].filter(Boolean).join(" ");
  const left = daysLeft(p.endsAt, now);
  const hello = `Olá${first(p.client) ? `, ${first(p.client)}` : ""}! Tudo bem? Aqui é ${first(p.owner) ? `${first(p.owner)}, do Banneg` : "a equipe do Banneg"}.`;
  if (left < 0)
    return `${hello} ${what[0].toUpperCase()}${what.slice(1)} ${detail ? `${detail} ` : ""}venceu em ${ddmm(p.endsAt)}. Para você não ficar sem proteção, consigo renovar ainda hoje. Posso te mandar a cotação agora?`;
  const when = left === 0 ? "vence hoje" : left === 1 ? "vence amanhã" : `vence no dia ${ddmm(p.endsAt).slice(0, 5)}`;
  return `${hello} ${what[0].toUpperCase()}${what.slice(1)} ${detail ? `${detail} ` : ""}${when}. Já estou cuidando da renovação para você não ficar descoberto e vou comparar as seguradoras para buscar a melhor condição. Posso te mandar a cotação? Se mudou alguma coisa (endereço, carro, quem dirige), me conta por aqui.`;
}

// ---------- Reading a spreadsheet ----------

/** CSV ("," or ";", quotes) into rows. */
export function csvRows(text: string): string[][] {
  const sep = (text.split("\n")[0].match(/;/g)?.length ?? 0) >= (text.split("\n")[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((v) => v.trim()));
}

type Field = "client" | "phone" | "email" | "insurer" | "product" | "number" | "item" | "endsAt" | "startsAt" | "premium" | "owner" | "notes";

// In this order: "Seguradora" before "Seguro", "Fim de vigência" before "Início de vigência"
const HEADERS: [Field, RegExp][] = [
  ["email", /e-?mail/],
  ["insurer", /seguradora|^cia|companhia|administradora|congenere/],
  ["endsAt", /venc|fim|termino|final|validade|ate$|renova/],
  ["startsAt", /inicio|emissao|contratac|^de$/],
  ["phone", /telefone|celular|whats|fone|contato/],
  ["owner", /respons|vendedor|corretor|produtor|atendente|consultor/],
  ["client", /segurado|cliente|nome|razao|titular|proponente/],
  ["product", /ramo|produto|tipo|seguro|modalidade/],
  ["number", /apolice|proposta|^n[o°º.]|numero|contrato|cota|grupo/],
  ["item", /placa|veiculo|modelo|item|bem|objeto|endereco|risco/],
  ["premium", /premio|valor|parcela/],
  ["notes", /obs|nota|coment/],
  ["endsAt", /vigencia/],
];

export type PolicyRow = Partial<Record<Field, string>>;

/** The policies in a spreadsheet: the header row is found by its names (Segurado, Vencimento, Seguradora...). */
export function policiesFromRows(rows: string[][]): { items: PolicyRow[]; columns: Partial<Record<Field, string>> } {
  for (let h = 0; h < Math.min(rows.length, 15); h++) {
    const map = new Map<number, Field>();
    const used = new Set<Field>();
    rows[h].forEach((title, col) => {
      const n = norm(title);
      if (!n) return;
      const hit = HEADERS.find(([f, re]) => !used.has(f) && re.test(n));
      if (hit) {
        map.set(col, hit[0]);
        used.add(hit[0]);
      }
    });
    if (!used.has("client") || !used.has("endsAt")) continue;
    const columns: Partial<Record<Field, string>> = {};
    for (const [col, f] of map) columns[f] = rows[h][col];
    const items = rows
      .slice(h + 1)
      .map((r) => {
        const out: PolicyRow = {};
        for (const [col, f] of map) if (r[col]?.trim()) out[f] = r[col].trim();
        return out;
      })
      .filter((r) => r.client && r.endsAt);
    return { items, columns };
  }
  return { items: [], columns: {} };
}

// ---------- Saving ----------

export type PolicyInput = PolicyRow & { premiumValue?: number };

const premiumOf = (v: string | undefined) => {
  if (!v) return null;
  let s = v.replace(/r\$\s*/i, "").trim();
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Stages already behind when a policy comes in: one 10 days from the end warns once, as the 15-day one; one long past, never. */
export function initialAlerted(left: number): number[] {
  if (left < -3) return [...STAGES];
  const nearest = Math.min(...STAGES.filter((st) => left <= st), Infinity);
  return STAGES.filter((st) => st > nearest);
}

/** New policies, or the same policy (number + insurer, or client + product + end) updated. */
export async function savePolicies(items: PolicyInput[], opts: { members: SecretaryMember[]; owner?: SecretaryMember | null; by: string; now: Date }) {
  let added = 0;
  let updated = 0;
  const skipped: string[] = [];
  for (const it of items.slice(0, 1000)) {
    const client = (it.client ?? "").trim().slice(0, 160);
    const end = dayOf(it.endsAt);
    if (!client || !end) {
      skipped.push(`${client || "(sem nome)"}: ${end ? "sem nome" : "vencimento inválido"}`);
      continue;
    }
    const member = it.owner ? memberByName(opts.members, it.owner) : (opts.owner ?? null);
    const start = dayOf(it.startsAt);
    const endsAt = noonBr(end);
    const product = productOf(it.product ?? it.item);
    const data = {
      client,
      phone: (it.phone ?? "").replace(/\D/g, "").slice(-13) || null,
      email: it.email?.trim().toLowerCase() || null,
      product,
      insurer: it.insurer?.trim() || null,
      number: it.number?.trim() || null,
      item: it.item?.trim() || null,
      startsAt: start ? noonBr(start) : null,
      endsAt,
      premium: it.premiumValue ?? premiumOf(it.premium),
      owner: member?.name ?? (it.owner?.trim() || null),
      ownerPhone: member?.phone || null,
      notes: it.notes?.trim() || null,
    };
    // Long past: kept for the record, no notice about it
    const left = daysLeft(endsAt, opts.now);
    const alerted = initialAlerted(left);
    const same = await db.secretaryPolicy.findFirst({
      where: {
        status: "ativa",
        OR: [...(data.number ? [{ number: data.number, insurer: data.insurer }] : []), { client: { equals: client, mode: "insensitive" as const }, product, endsAt }],
      },
    });
    if (same) {
      const moved = same.endsAt.getTime() !== endsAt.getTime();
      await db.secretaryPolicy.update({
        where: { id: same.id },
        data: { ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null)), ...(moved && { alerted: [], renewedAt: opts.now }) },
      });
      updated++;
    } else {
      // Bigger stages already behind are not warned again (a policy added 10 days before warns once as the 15-day one)
      await db.secretaryPolicy.create({ data: { ...data, alerted, createdBy: opts.by } });
      added++;
    }
  }
  return { added, updated, skipped };
}

/** Who sees a policy: the partners all, a collaborator theirs. */
export function policyFilter(member: SecretaryMember | null, partner: boolean) {
  if (partner || !member) return {};
  return { OR: [{ owner: { equals: member.name, mode: "insensitive" as const } }, { ownerPhone: member.phone || "-" }, { createdBy: member.name }] };
}

// ---------- The daily notice ----------

/** Once a day: each person gets their policies about to end, with a message ready for each client. */
export async function sendRenewalNotices(s: SecretarySettings, now: Date) {
  const soon = noonBr(addDays(brClock(now).day, STAGES[0]));
  const policies = await db.secretaryPolicy.findMany({ where: { status: "ativa", endsAt: { lte: soon } }, orderBy: { endsAt: "asc" }, take: 2000 });
  const due = policies.map((p) => ({ p, stage: dueStage(p, now) })).filter((x): x is { p: SecretaryPolicy; stage: number } => x.stage !== null);
  if (!due.length) return [];
  // Grouped by where the notice goes: the person's private chat, or the partners' group
  const groups = new Map<string, { label: string; items: typeof due }>();
  for (const x of due) {
    const member = memberByPhone(s.members, x.p.ownerPhone) ?? memberByName(s.members, x.p.owner);
    const chat = member?.phone ? `${waNumber(member.phone)}@s.whatsapp.net` : s.group?.id;
    if (!chat) continue;
    const g = groups.get(chat) ?? { label: member?.name ?? "grupo", items: [] };
    g.items.push(x);
    groups.set(chat, g);
  }
  const out: string[] = [];
  for (const [chat, g] of groups) {
    const now5 = g.items.slice(0, PER_NOTICE);
    const header = [
      `📅 *Renovações${g.label === "grupo" ? " sem responsável" : ""}*: ${g.items.length === 1 ? "1 apólice vencendo" : `${g.items.length} apólices vencendo`}`,
      "",
      ...now5.map((x, i) => `${i + 1}. ${policyLine(x.p, now)}`),
      g.items.length > now5.length ? `\n…e mais ${g.items.length - now5.length} amanhã (ou me peça a lista).` : null,
      "",
      "Logo abaixo, a mensagem pronta para cada cliente: é só copiar e mandar. Quando renovar, me avise (ex.: \"renovei o João, novo vencimento 17/12/2027\") que eu atualizo a carteira.",
    ]
      .filter((v) => v !== null)
      .join("\n");
    try {
      await secretarySend(chat, header, s);
      for (const x of now5) await secretarySend(chat, clientMessage(x.p, now), s);
      for (const x of now5) {
        const left = daysLeft(x.p.endsAt, now);
        await db.secretaryPolicy.update({ where: { id: x.p.id }, data: { alerted: [...new Set([...x.p.alerted, ...STAGES.filter((st) => st >= left)])] } });
      }
      out.push(`renovações ${g.label}: ${now5.length}`);
    } catch (e) {
      out.push(`renovações ${g.label} falharam: ${(e as Error).message}`);
    }
  }
  return out;
}

export function policyForAi(p: SecretaryPolicy, now: Date) {
  return `${p.id} · ${policyLine(p, now).replace(/\*/g, "")}${p.owner ? ` · responsável ${p.owner}` : ""}${p.status !== "ativa" ? ` · ${p.status}` : ""}${p.notes ? ` · obs: ${p.notes}` : ""}`;
}
