import type { Lead } from "@prisma/client";
import { db } from "./db";
import { logEvent } from "./events";
import { enqueue } from "./queue";
import { CRM_URL, formatSlot, phoneLabel } from "./calendar";
import { sendEmail, type EmailAttachment } from "./email";
import { CLIENTE } from "./lead-documents";
import { REF_EVENTS } from "./portal-status";
import { getSettings, isTestContact, type CrmSettings, type QuoteNotice } from "./settings";
import { teamSender, uazapi } from "./team-alert";

/**
 * "Cotação pronta" (Wellington, 2026-12-07): when the SDR has every datum and document the quote needs, the people who
 * quote hear it at once, with what to quote from. Set per funnel (Funis > Aviso de cotação pronta):
 * - WhatsApp: from the number that posts in the team's group (connected on Banneg's own server, so no Meta template and
 *   no 24 h window), the summary and the client's photos and files;
 * - e-mail: the sheet, the lead's data, the whole conversation and the files attached.
 * Once per referral: a client referred again (a renewal) is a new quote and gets a new notice.
 */
export const QUOTE_EVENT = "quote.ready";

const digits = (v: string) => v.replace(/\D/g, "");
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** The funnel's notice, with what is typed in the form cleaned up; null when nobody is to hear. */
export function noticeOf(settings: Pick<CrmSettings, "quoteNotices">, pipelineId: string): QuoteNotice | null {
  const n = settings.quoteNotices?.[pipelineId];
  const whatsapp = [...new Set((n?.whatsapp ?? []).map(digits).filter((d) => d.length >= 10))];
  const emails = [...new Set((n?.emails ?? []).map((e) => e.trim().toLowerCase()).filter((e) => EMAIL.test(e)))];
  return whatsapp.length || emails.length ? { whatsapp, emails } : null;
}

/** What the form takes: numbers and e-mails one per line (or separated by commas). Brazilian numbers without 55 get it. */
export function parseNoticeForm(whatsapp: string, emails: string): QuoteNotice {
  const split = (v: string) =>
    v
      .split(/[\n,;]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  const phones = split(whatsapp).map((p) => {
    const d = digits(p);
    return d.length === 10 || d.length === 11 ? `55${d}` : d;
  });
  const bad = split(whatsapp).filter((_, i) => phones[i].length < 12 || phones[i].length > 13);
  if (bad.length) throw new Error(`Número de WhatsApp inválido: ${bad.join(", ")}. Use DDD e número, por exemplo 17 98100-5114.`);
  const mails = split(emails).map((e) => e.toLowerCase());
  const badMail = mails.filter((e) => !EMAIL.test(e));
  if (badMail.length) throw new Error(`E-mail inválido: ${badMail.join(", ")}.`);
  return { whatsapp: [...new Set(phones)], emails: [...new Set(mails)] };
}

/** When this referral started: the latest form or reopening (a renewal); null for a lead that never came from one. */
async function referralStart(leadId: string) {
  const last = await db.leadEvent.findFirst({ where: { leadId, type: { in: REF_EVENTS } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  return last?.createdAt ?? null;
}

/**
 * The SDR says the quote has everything: the notice goes once for this referral. Returns what happened, for the timeline
 * of the job (null when the funnel has no notice).
 */
export async function quoteReady(lead: Pick<Lead, "id" | "pipelineId">, sheet: string, actor: string) {
  const settings = await getSettings();
  const notice = noticeOf(settings, lead.pipelineId);
  if (!notice) return null;
  const since = await referralStart(lead.id);
  const sent = await db.leadEvent.findFirst({ where: { leadId: lead.id, type: QUOTE_EVENT, ...(since && { createdAt: { gte: since } }) } });
  if (sent) return "Aviso de cotação pronta já enviado nesta indicação.";
  const to = [...notice.whatsapp.map((n) => phoneLabel(n)), ...notice.emails].join(", ");
  const event = await logEvent(lead.id, QUOTE_EVENT, actor, `Dados da cotação completos: aviso para ${to}.`, { sheet: sheet.slice(0, 4000) });
  const payload = { eventId: event.id };
  if (notice.whatsapp.length) await enqueue("quote.whatsapp", { leadId: lead.id, payload, dedupeKey: `quote.whatsapp:${event.id}` });
  if (notice.emails.length) await enqueue("quote.email", { leadId: lead.id, payload, dedupeKey: `quote.email:${event.id}` });
  return `Aviso de cotação pronta para ${to}.`;
}

type NoticeLead = Pick<Lead, "id" | "name" | "phone" | "email" | "city" | "state" | "aiSummary" | "qualification"> & { pipeline: { name: string } };

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The client's line: who, the product and who referred. */
export function quoteTitle(lead: Pick<NoticeLead, "name" | "qualification">) {
  const q = (lead.qualification ?? {}) as Record<string, unknown>;
  const product = text(q.produto);
  const partner = text(q.parceiro);
  return [lead.name?.trim() || "Cliente sem nome", product, partner && `indicação ${partner}`].filter(Boolean).join(" · ");
}

/** The lead's own data, one per line, for both notices. */
function leadLines(lead: NoticeLead, bold: (s: string) => string) {
  const q = (lead.qualification ?? {}) as Record<string, unknown>;
  return [
    `${bold("Cliente:")} ${lead.name?.trim() || "sem nome"}`,
    lead.phone && `${bold("WhatsApp:")} ${phoneLabel(lead.phone)} · https://wa.me/${digits(lead.phone)}`,
    lead.email && `${bold("E-mail:")} ${lead.email}`,
    (lead.city || lead.state) && `${bold("Cidade:")} ${[lead.city, lead.state].filter(Boolean).join(" / ")}`,
    text(q.produto) && `${bold("Produto:")} ${text(q.produto)}`,
    text(q.parceiro) && `${bold("Indicado por:")} ${text(q.parceiro)}`,
    `${bold("Funil:")} ${lead.pipeline.name}`,
  ].filter((l): l is string => typeof l === "string");
}

/** The WhatsApp for whoever quotes (WhatsApp's *bold*). */
export function quoteWhatsAppText(lead: NoticeLead, sheet: string, files: string[], actor: string) {
  const b = (s: string) => `*${s}*`;
  return [
    `*Cotação pronta para fazer* (${actor} terminou a coleta)`,
    leadLines(lead, b).join("\n"),
    sheet.trim() && `*Dados para a cotação:*\n${sheet.trim()}`,
    files.length ? `*Documentos (${files.length}):* seguem abaixo` : "*Documentos:* o cliente não mandou arquivo nesta conversa",
    `*Ficha no CRM:* ${CRM_URL}/leads/${lead.id}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

const SENT: Record<string, string> = { image: "(mandou uma foto)", document: "(mandou um arquivo)", video: "(mandou um vídeo)", sticker: "(figurinha)" };
/** "[image recebido]" as a person writes it; the caption, when there is one, stays after it. */
const readable = (body: string) => body.replace(/^\[(\w+) recebido\]\n?/, (_, kind: string) => `${SENT[kind] ?? `(mandou ${kind})`} `).trim();

/** The e-mail: the same and the whole conversation, the files attached. */
export function quoteEmailText(
  lead: NoticeLead,
  sheet: string,
  files: { name: string; attached: boolean }[],
  transcript: { direction: string; author: string; body: string; createdAt: Date }[],
  actor: string,
) {
  const b = (s: string) => s;
  return [
    `${actor} terminou de coletar os dados para a cotação. Já dá para cotar.`,
    leadLines(lead, b).join("\n"),
    `DADOS PARA A COTAÇÃO\n${sheet.trim() || "(veja a conversa abaixo)"}`,
    lead.aiSummary?.trim() && `RESUMO\n${lead.aiSummary.trim()}`,
    `DOCUMENTOS DO CLIENTE\n${
      files.length
        ? files.map((f) => `- ${f.name}${f.attached ? " (em anexo)" : " (grande demais para o e-mail: abra na ficha do CRM)"}`).join("\n")
        : "O cliente não mandou arquivo nesta conversa."
    }`,
    `Ficha no CRM: ${CRM_URL}/leads/${lead.id}`,
    `CONVERSA NO WHATSAPP\n${transcript.map((m) => `[${formatSlot(m.createdAt)}] ${m.direction === "IN" ? lead.name?.trim() || "Cliente" : m.author}: ${readable(m.body)}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

async function noticeData(eventId: string) {
  const event = await db.leadEvent.findUnique({ where: { id: eventId } });
  if (!event) throw new Error("Aviso de cotação não encontrado.");
  const lead = await db.lead.findUniqueOrThrow({ where: { id: event.leadId }, include: { pipeline: { select: { name: true } } } });
  const since = (await referralStart(lead.id)) ?? new Date(0);
  // What the client sent in this referral, oldest first
  const docs = await db.leadDocument.findMany({
    where: { leadId: lead.id, kind: CLIENTE, sha256: { not: null }, createdAt: { gte: since } },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, mimeType: true, size: true },
  });
  const sheet = text((event.data as { sheet?: unknown } | null)?.sheet) ?? "";
  return { event, lead, docs, sheet, since };
}

// Files that go on WhatsApp after the text; more than this, the e-mail and the CRM have them all
const MAX_WHATSAPP_FILES = 8;
// What the mail servers take, with room for the text
const MAX_EMAIL_BYTES = 18 * 1024 * 1024;

const kindOf = (mime: string) => (/^image\/(jpeg|png|webp)$/.test(mime) ? "image" : "document");

/** The WhatsApp to each number of the funnel's notice. Throws when one did not go, so the job tries again. */
export async function sendQuoteWhatsApp(eventId: string) {
  const settings = await getSettings();
  const { event, lead, docs, sheet } = await noticeData(eventId);
  const notice = noticeOf(settings, lead.pipelineId);
  if (!notice?.whatsapp.length) return "Ignorado: o funil não avisa ninguém no WhatsApp.";
  if (!teamSender(settings)) throw new Error("Nenhum número conectado para mandar o aviso: conecte em Integrações > Grupo de reuniões.");
  const body = quoteWhatsAppText(lead, sheet, docs.map((d) => d.name), event.actor);
  const done: string[] = [];
  for (const number of notice.whatsapp) {
    if (settings.testMode && !isTestContact(settings, number)) {
      done.push(`${phoneLabel(number)} (simulado, modo teste)`);
      continue;
    }
    await uazapi("/send/text", { number, text: body, linkPreview: false }, settings);
    for (const doc of docs.slice(0, MAX_WHATSAPP_FILES)) {
      const file = await db.leadDocument.findUniqueOrThrow({ where: { id: doc.id }, select: { data: true } });
      await uazapi(
        "/send/media",
        { number, type: kindOf(doc.mimeType), file: Buffer.from(file.data).toString("base64"), docName: doc.name, mimetype: doc.mimeType, text: doc.name },
        settings,
      );
    }
    done.push(phoneLabel(number));
  }
  const result = `Aviso de cotação pronta no WhatsApp de ${done.join(", ")}${docs.length ? `, com ${Math.min(docs.length, MAX_WHATSAPP_FILES)} arquivo(s)` : ""}.`;
  await logEvent(lead.id, "quote.whatsapp", "CRM", result);
  return result;
}

/** The e-mail to the funnel's addresses, the files attached while they fit. */
export async function sendQuoteEmail(eventId: string) {
  const settings = await getSettings();
  const { event, lead, docs, sheet, since } = await noticeData(eventId);
  const notice = noticeOf(settings, lead.pipelineId);
  if (!notice?.emails.length) return "Ignorado: o funil não avisa ninguém por e-mail.";
  const to = settings.testMode ? notice.emails.filter((e) => isTestContact(settings, e)) : notice.emails;
  if (!to.length) {
    const result = `Aviso de cotação pronta por e-mail simulado (modo teste): ${notice.emails.join(", ")}.`;
    await logEvent(lead.id, "quote.email", "CRM", result);
    return result;
  }
  let room = MAX_EMAIL_BYTES;
  const attachments: EmailAttachment[] = [];
  const listed: { name: string; attached: boolean }[] = [];
  for (const doc of docs) {
    const fits = doc.size <= room;
    listed.push({ name: doc.name, attached: fits });
    if (!fits) continue;
    room -= doc.size;
    const file = await db.leadDocument.findUniqueOrThrow({ where: { id: doc.id }, select: { data: true } });
    attachments.push({ filename: doc.name, content: Buffer.from(file.data), contentType: doc.mimeType });
  }
  const transcript = await db.message.findMany({
    where: { leadId: lead.id, channel: "WHATSAPP", createdAt: { gte: since }, NOT: { direction: "OUT", status: "FAILED" } },
    orderBy: { createdAt: "asc" },
    take: 200,
    select: { direction: true, author: true, body: true, createdAt: true },
  });
  const subject = `Cotação pronta: ${quoteTitle(lead)}`.replace(/[\r\n]+/g, " ").slice(0, 200);
  await sendEmail(to.join(", "), subject, quoteEmailText(lead, sheet, listed, transcript, event.actor), attachments);
  const result = `Aviso de cotação pronta por e-mail para ${to.join(", ")}${attachments.length ? `, com ${attachments.length} anexo(s)` : ""}.`;
  await logEvent(lead.id, "quote.email", "CRM", result);
  return result;
}
