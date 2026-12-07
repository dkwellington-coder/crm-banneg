import { db } from "./db";
import { inReferralFunnel, leadPortalRefs } from "./portal";
import { REF_EVENTS } from "./portal-status";
import { leadOfReferral } from "./portal-referral";

/**
 * The conversation of a store's referral, for the store to follow in the portal (GET /api/portal/conversa): only to see
 * where it stands, never to answer. Only WhatsApp messages that went out or came in (no notes, no e-mail, no failures),
 * only while the lead answers for this referral (from the moment it arrived until another referral took the lead over),
 * and with what the store does not need hidden: files become a line saying one was sent, and long numbers (CPF, CNH, RG,
 * phone, CEP, card) and e-mail addresses are masked.
 */

// The most messages the portal gets: the newest ones
export const MAX_PORTAL_MESSAGES = 300;
export const HIDDEN = "•••";

/** What the client sent instead of text, as the webhook writes it ("[image recebido]"), in the store's words. */
const FILES: Record<string, string> = {
  image: "uma foto",
  document: "um documento",
  video: "um vídeo",
  sticker: "uma figurinha",
  location: "uma localização",
  contacts: "um contato",
  audio: "um áudio",
  reaction: "uma reação",
};

/**
 * Masks what identifies the client beyond the name: e-mail addresses and runs of 7 or more digits (with dots, dashes,
 * slashes, spaces or brackets between them). Money is kept: "R$ 1.500.000,00" and "1.500.000,00" stay as they are.
 */
export function maskSensitive(text: string) {
  return text
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, HIDDEN)
    .replace(/\(?\d[\d.\-/() ]*\d/g, (run, offset: number, all: string) => {
      const digits = run.replace(/\D/g, "").length;
      if (digits < 7) return run;
      const before = all.slice(Math.max(0, offset - 4), offset);
      const after = all.slice(offset + run.length, offset + run.length + 3);
      if (/R\$\s*$/.test(before) || /^,\d\d/.test(after)) return run;
      // Keep the space the run may have swallowed at its edges
      const lead = run.match(/^\s*/)?.[0] ?? "";
      const tail = run.match(/\s*$/)?.[0] ?? "";
      return `${lead}${HIDDEN}${tail}`;
    });
}

export type PortalMessage = {
  id: string;
  // CLIENTE: the client; ATENDENTE: the funnel's AI SDR (Alice); EQUIPE: someone on the team or an automation
  de: "CLIENTE" | "ATENDENTE" | "EQUIPE";
  nome: string | null;
  texto: string;
  // What the client sent instead of text, in words ("uma foto"); null for a text
  anexo: string | null;
  audio: boolean;
  em: string;
};

export type PortalConversation =
  | { disponivel: true; atendente: string | null; mensagens: PortalMessage[]; ate: string | null; cortada: boolean }
  | { disponivel: false; motivo: "outro_funil" | "fora_da_indicacao" };

/**
 * When this referral reached the lead and, when another referral took the lead over (or a won deal started over), when
 * that happened. null: the lead does not answer for it.
 */
async function window(lead: { id: string; externalId: string | null; stageEnteredAt: Date }, ref: string) {
  const events = await db.leadEvent.findMany({
    where: { leadId: lead.id, type: { in: REF_EVENTS } },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true, data: true },
  });
  const dataOf = (d: unknown) => (d ?? {}) as { ref?: unknown; closedRefs?: unknown; reachedAt?: unknown };
  const own = lead.externalId === ref;
  const arrived = own ? null : events.find((e) => dataOf(e.data).ref === ref)?.createdAt;
  if (!own && !arrived) return null;
  const current = (await leadPortalRefs(lead)).includes(ref);
  if (current) return { from: arrived ?? null, to: null };
  // Closed for this store: until the event that closed it (a referral that found it closed, or the won deal reopened)
  const closing = events.find((e) => {
    const d = dataOf(e.data);
    return Array.isArray(d.closedRefs) && d.closedRefs.includes(ref) && (!arrived || e.createdAt >= arrived);
  });
  if (closing) {
    const reached = dataOf(closing.data).reachedAt;
    return { from: arrived ?? null, to: typeof reached === "string" ? new Date(reached) : closing.createdAt };
  }
  // It reached the lead while it was closed and the lead never opened again for it: it still follows from its arrival
  return { from: arrived ?? null, to: null };
}

// A photo or a file with a caption comes as "[image recebido]" and the caption on the line below
const fileOf = (body: string) => {
  const kind = /^\[(\w+) recebido\]$/.exec(body.trim().split("\n")[0].trim())?.[1];
  return kind ? (FILES[kind] ?? "um arquivo") : null;
};
const captionOf = (body: string) => body.trim().split("\n").slice(1).join("\n").trim();

/** The conversation the store sees for a referral ("portal:<id>"); null when the referral never became a lead. */
export async function portalConversation(ref: string): Promise<PortalConversation | null> {
  const leadId = await leadOfReferral(ref);
  if (!leadId) return null;
  const lead = await db.lead.findUnique({
    where: { id: leadId },
    select: { id: true, externalId: true, stageEnteredAt: true, pipelineId: true, qualification: true, sdr: { select: { name: true } } },
  });
  if (!lead) return null;
  if (!inReferralFunnel(lead)) return { disponivel: false, motivo: "outro_funil" };
  const span = await window(lead, ref);
  if (!span) return { disponivel: false, motivo: "fora_da_indicacao" };

  const rows = await db.message.findMany({
    where: {
      leadId: lead.id,
      channel: "WHATSAPP",
      status: { in: ["SENT", "DELIVERED", "READ", "RECEIVED", "SIMULATED"] },
      createdAt: { ...(span.from && { gte: span.from }), ...(span.to && { lte: span.to }) },
    },
    orderBy: { createdAt: "desc" },
    take: MAX_PORTAL_MESSAGES + 1,
    select: { id: true, direction: true, body: true, author: true, mediaKind: true, createdAt: true },
  });
  const cortada = rows.length > MAX_PORTAL_MESSAGES;
  const sdr = lead.sdr?.name ?? null;
  const mensagens = rows
    .slice(0, MAX_PORTAL_MESSAGES)
    .reverse()
    .map((m): PortalMessage => {
      const audio = m.mediaKind === "audio";
      const anexo = audio ? null : fileOf(m.body);
      // An audio that was not transcribed comes as "[audio recebido]": no transcript to show
      const texto = anexo ? maskSensitive(captionOf(m.body)) : audio && fileOf(m.body) ? "" : maskSensitive(m.body);
      const de = m.direction === "IN" ? "CLIENTE" : sdr && m.author === sdr ? "ATENDENTE" : "EQUIPE";
      return { id: m.id, de, nome: de === "ATENDENTE" ? sdr : null, texto, anexo, audio, em: m.createdAt.toISOString() };
    });
  return { disponivel: true, atendente: sdr, mensagens, ate: span.to?.toISOString() ?? null, cortada };
}
