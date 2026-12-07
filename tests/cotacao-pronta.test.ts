// "Cotação pronta" (Wellington, 2026-12-07): when the client has sent the SDR every datum and document of the quote,
// Bruna hears it on WhatsApp (from the number that posts in the team's group) and seguros@ and suporte.seguros@ by
// e-mail, with the client's files. Meta, Uazapi (fetch), the SDR and SMTP are stubbed. The database part runs only when
// TEST_DATABASE_URL is set.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SdrDecision } from "@/lib/sdr";
import { buildSystemPrompt } from "@/lib/sdr";
import { installDefaultPipeline } from "@/lib/pipeline-defaults";
import { noticeOf, parseNoticeForm, quoteWhatsAppText } from "@/lib/quote-notice";
import { inboundFile, messageText } from "@/lib/whatsapp";
import { clientFileName } from "@/lib/lead-documents";
import { DEFAULT_SETTINGS } from "@/lib/settings";

const dbUrl = process.env.TEST_DATABASE_URL;
if (dbUrl) process.env.DATABASE_URL = dbUrl;
process.env.WHATSAPP_TOKEN = "t";
process.env.WHATSAPP_PHONE_NUMBER_ID = "123";
process.env.SDR_DEBOUNCE_MS = "0";
process.env.UAZAPI_URL = "https://banneg.uazapi.com/";
process.env.UAZAPI_TOKEN = "tok";

const mails = vi.hoisted(() => [] as { to: string; subject: string; body: string; attachments: { filename: string; content?: Buffer; contentType?: string }[] }[]);
vi.mock("@/lib/email", async (orig) => ({
  ...(await orig<typeof import("@/lib/email")>()),
  sendEmail: vi.fn(async (to: string, subject: string, body: string, attachments: never[] = []) => {
    mails.push({ to, subject, body, attachments });
    return "<id@x>";
  }),
}));

const nextDecision = vi.hoisted(() => ({ value: null as SdrDecision | null }));
vi.mock("@/lib/sdr", async (orig) => ({
  ...(await orig<typeof import("@/lib/sdr")>()),
  runSdrTurn: vi.fn(async () => nextDecision.value),
}));

const BRUNA = "5517981005114";
const EMAILS = ["seguros@banneg.com.br", "suporte.seguros@banneg.com.br"];
// A JPEG's first bytes, enough for the type
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

describe("pieces", () => {
  it("the form takes numbers and e-mails one per line, adds 55 and refuses what is wrong", () => {
    expect(parseNoticeForm("17 98100-5114\n(11) 3192-8925", "Seguros@banneg.com.br, suporte.seguros@banneg.com.br")).toEqual({
      whatsapp: [BRUNA, "551131928925"],
      emails: EMAILS,
    });
    expect(parseNoticeForm("", "")).toEqual({ whatsapp: [], emails: [] });
    expect(() => parseNoticeForm("123", "")).toThrow("Número de WhatsApp inválido: 123");
    expect(() => parseNoticeForm("", "seguros@")).toThrow("E-mail inválido: seguros@");
  });

  it("a funnel without anyone to tell has no notice", () => {
    expect(noticeOf({ quoteNotices: {} }, "p1")).toBeNull();
    expect(noticeOf({ quoteNotices: { p1: { whatsapp: [], emails: [] } } }, "p1")).toBeNull();
    expect(noticeOf({ quoteNotices: { p1: { whatsapp: [BRUNA], emails: ["x"] } } }, "p1")).toEqual({ whatsapp: [BRUNA], emails: [] });
  });

  it("the SDR is told about the quote only in a funnel with the notice", () => {
    const base = { agentName: "Alice", persona: "x", settings: DEFAULT_SETTINGS, knowledge: [] };
    const funnel = { id: "p1", name: "Cotações", goal: "Cotar", questions: ["CNH"] };
    expect(buildSystemPrompt({ ...base, funnel: { ...funnel, quoteNotice: true } })).toContain("Cotação pronta: quando todos os dados");
    expect(buildSystemPrompt({ ...base, funnel })).not.toContain("Cotação pronta");
  });

  it("a photo keeps its caption on the line below, and its file is picked up", () => {
    const m = { from: "1", id: "w", timestamp: "1", type: "image", image: { id: "media1", mime_type: "image/jpeg", caption: " minha CNH " } };
    expect(messageText(m)).toBe("[image recebido]\nminha CNH");
    expect(messageText({ ...m, image: { id: "media1" } })).toBe("[image recebido]");
    expect(inboundFile(m)).toEqual({ id: "media1", kind: "image", mimeType: "image/jpeg", filename: undefined });
    const doc = { from: "1", id: "w", timestamp: "1", type: "document", document: { id: "media2", mime_type: "application/pdf", filename: "apolice.pdf" } };
    expect(inboundFile(doc)).toEqual({ id: "media2", kind: "document", mimeType: "application/pdf", filename: "apolice.pdf" });
    expect(inboundFile({ from: "1", id: "w", timestamp: "1", type: "text", text: { body: "oi" } })).toBeUndefined();
  });

  it("a photo without a name gets one with the day and time", () => {
    expect(clientFileName({ kind: "image" }, "image/jpeg", new Date("2026-12-07T14:10:49Z"))).toBe("Foto do cliente 07-12 11h10.jpg");
    expect(clientFileName({ kind: "document", filename: "apolice/2025.pdf" }, "application/pdf", new Date())).toBe("apolice 2025.pdf");
  });

  it("the WhatsApp says who, what to quote and where the files are", () => {
    const text = quoteWhatsAppText(
      { id: "l1", name: "Camila", phone: "5517999990000", email: null, city: null, state: null, aiSummary: null, qualification: { produto: "Seguro auto", parceiro: "Vitória" }, pipeline: { name: "Cotações" } },
      "Placa: ABC1D23\nCEP: 15047-335",
      ["Foto do cliente 07-12 11h10.jpg"],
      "Alice",
    );
    expect(text).toContain("*Cotação pronta para fazer* (Alice terminou a coleta)");
    expect(text).toContain("*Produto:* Seguro auto\n*Indicado por:* Vitória");
    expect(text).toContain("*Dados para a cotação:*\nPlaca: ABC1D23\nCEP: 15047-335");
    expect(text).toContain("*Documentos (1):* seguem abaixo");
    expect(text).toContain("/leads/l1");
  });
});

describe.skipIf(!dbUrl)("quote-ready notice", () => {
  let db: typeof import("@/lib/db").db;
  let leads: typeof import("@/lib/leads");
  let jobs: typeof import("@/lib/jobs");
  let settings: typeof import("@/lib/settings");
  const uazapi: { url: string; body: Record<string, unknown> }[] = [];
  let uazapiDown = false;
  let cot: { id: string };

  const drain = async () => {
    for (let i = 0; i < 6; i++) if ((await jobs.runDueJobs()).length === 0) break;
  };
  const decision = (over: Partial<SdrDecision> = {}): SdrDecision => ({
    reply: "Anotado!",
    extracted: { name: null, email: null, city: null, state: null, capital: null, timeline: null, experience: null, decisionMaker: null },
    score: 50,
    temperature: "morno",
    decision: "continue",
    slotIndex: null,
    handoffTo: null,
    sendCof: false,
    quoteReady: false,
    quoteSheet: "",
    reason: "coletando",
    summary: "Camila quer cotar o seguro do carro.",
    ...over,
  });
  const READY = { quoteReady: true, quoteSheet: "Placa: CXV6635\nCEP: 15047-335\nUso: trabalho", reply: "Recebi tudo, Camila! A equipe do Banneg vai preparar a cotação." };

  beforeAll(async () => {
    db = (await import("@/lib/db")).db;
    leads = await import("@/lib/leads");
    jobs = await import("@/lib/jobs");
    settings = await import("@/lib/settings");
    vi.stubGlobal("fetch", async (url: string, init: { method?: string; body?: string } = {}) => {
      if (url.startsWith("https://banneg.uazapi.com")) {
        uazapi.push({ url, body: init.body ? JSON.parse(init.body) : {} });
        if (uazapiDown) return Response.json({ error: "disconnected" }, { status: 503 });
        return Response.json({ messageid: "m1" });
      }
      // Meta: where the photo is, then the photo itself
      if (url === "https://lookaside.fbsbx.com/media1") return new Response(JPEG, { headers: { "content-type": "image/jpeg" } });
      if (url.endsWith("/media1")) return Response.json({ url: "https://lookaside.fbsbx.com/media1", mime_type: "image/jpeg" });
      return Response.json({ messages: [{ id: `wamid.${Math.random()}` }] });
    });
  });

  beforeEach(async () => {
    uazapi.length = 0;
    mails.length = 0;
    uazapiDown = false;
    await db.$executeRawUnsafe(
      'TRUNCATE "Job","LeadEvent","LeadDocument","Message","Meeting","Task","Lead","SdrAgent","AutomationRule","Stage","Pipeline","Goal","User","Session","WhatsAppTemplate","EmailTemplate","Setting" CASCADE',
    );
    await installDefaultPipeline(db);
    const alice = await db.sdrAgent.create({ data: { name: "Alice", persona: "x" } });
    cot = await db.pipeline.create({ data: { name: "Cotações/ Seguros e Consórcios", slug: "parceiro-veiculos", position: 6, sdrId: alice.id } });
    await db.stage.create({ data: { pipelineId: cot.id, name: "Novo", position: 0 } });
    await db.stage.create({ data: { pipelineId: cot.id, name: "Em contato", position: 1 } });
    await db.setting.create({ data: { key: "crm", value: { testMode: false, quoteNotices: { [cot.id]: { whatsapp: [BRUNA], emails: EMAILS } } } } });
  });

  async function camila() {
    const { lead } = await leads.createLead(
      { name: "Camila Ayala", phone: "5517999990000", source: "Portal", pipelineId: cot.id, qualification: { produto: "Seguro auto", parceiro: "Vitória" } },
      "teste",
    );
    await db.leadEvent.create({ data: { leadId: lead.id, type: "lead.form", actor: "Portal", summary: "Indicação" } });
    nextDecision.value = decision({ reply: "Oi, Camila! Me manda a CNH e a placa?" });
    await leads.handleInbound({ phone: "5517999990000", body: "Oi, Alice! Pedido 5INYKT", externalId: "w1", at: new Date() });
    await drain();
    return lead;
  }

  it("keeps the client's photo, and once the data is complete tells Bruna and both boxes, with the photo, once", async () => {
    const lead = await camila();
    nextDecision.value = decision({ reply: "Recebi a CNH e a placa!" });
    await leads.handleInbound({ phone: "5517999990000", body: "[image recebido]", externalId: "w2", at: new Date(), file: { id: "media1", kind: "image", mimeType: "image/jpeg" } });
    await leads.handleInbound({ phone: "5517999990000", body: "CXV6635", externalId: "w3", at: new Date() });
    await drain();
    const docs = await db.leadDocument.findMany({ where: { leadId: lead.id } });
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ kind: "CLIENTE", mimeType: "image/jpeg", size: JPEG.length, uploadedBy: "Camila Ayala" });
    expect(docs[0].sha256).toBeTruthy();
    expect(docs[0].name).toMatch(/^Foto do cliente \d\d-\d\d \d\dh\d\d\.jpg$/);
    // Not yet complete: nobody hears anything
    expect(uazapi).toEqual([]);
    expect(mails).toEqual([]);

    nextDecision.value = decision(READY);
    await leads.handleInbound({ phone: "5517999990000", body: "Rua Kalil 328, 15047335, só trabalho, solteira, sem seguro, só eu dirijo", externalId: "w4", at: new Date() });
    await drain();

    const text = uazapi.filter((c) => c.url.endsWith("/send/text"));
    expect(text).toHaveLength(1);
    expect(text[0].body).toMatchObject({ number: BRUNA, linkPreview: false });
    expect(String(text[0].body.text)).toContain("*Dados para a cotação:*\nPlaca: CXV6635");
    const media = uazapi.filter((c) => c.url.endsWith("/send/media"));
    expect(media).toHaveLength(1);
    expect(media[0].body).toMatchObject({ number: BRUNA, type: "image", mimetype: "image/jpeg", file: Buffer.from(JPEG).toString("base64"), docName: docs[0].name });

    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe(EMAILS.join(", "));
    expect(mails[0].subject).toBe("Cotação pronta: Camila Ayala · Seguro auto · indicação Vitória");
    expect(mails[0].body).toContain("DADOS PARA A COTAÇÃO\nPlaca: CXV6635");
    expect(mails[0].body).toContain(`- ${docs[0].name} (em anexo)`);
    expect(mails[0].body).toContain("Camila Ayala: CXV6635");
    expect(mails[0].body).toContain("Camila Ayala: (mandou uma foto)");
    expect(mails[0].body).toContain("Alice: Recebi a CNH e a placa!");
    expect(mails[0].attachments).toHaveLength(1);
    expect(mails[0].attachments[0]).toMatchObject({ filename: docs[0].name, contentType: "image/jpeg" });
    expect(new Uint8Array(mails[0].attachments[0].content!)).toEqual(JPEG);

    const summaries = (await db.leadEvent.findMany({ where: { leadId: lead.id, type: { startsWith: "quote." } }, orderBy: { createdAt: "asc" } })).map((e) => e.summary);
    expect(summaries).toContain("Dados da cotação completos: aviso para (17) 98100-5114, seguros@banneg.com.br, suporte.seguros@banneg.com.br.");
    expect(summaries).toContain("Aviso de cotação pronta no WhatsApp de (17) 98100-5114, com 1 arquivo(s).");
    expect(summaries).toContain("Aviso de cotação pronta por e-mail para seguros@banneg.com.br, suporte.seguros@banneg.com.br, com 1 anexo(s).");

    // The SDR says it again: no second notice for the same referral
    nextDecision.value = decision(READY);
    await leads.handleInbound({ phone: "5517999990000", body: "Obrigada!", externalId: "w5", at: new Date() });
    await drain();
    expect(uazapi.filter((c) => c.url.endsWith("/send/text"))).toHaveLength(1);
    expect(mails).toHaveLength(1);

    // Referred again (a renewal): a new quote, a new notice
    await db.leadEvent.create({ data: { leadId: lead.id, type: "lead.form", actor: "Portal", summary: "Nova indicação" } });
    nextDecision.value = decision(READY);
    await leads.handleInbound({ phone: "5517999990000", body: "Quero renovar", externalId: "w6", at: new Date() });
    await drain();
    expect(mails).toHaveLength(2);
    // The photo was for the earlier referral
    expect(mails[1].attachments).toEqual([]);
  });

  it("a funnel without the notice: the SDR is not told and nobody hears", async () => {
    await settings.saveSettings({ quoteNotices: {} });
    const sdr = await import("@/lib/sdr");
    await camila();
    nextDecision.value = decision(READY);
    await leads.handleInbound({ phone: "5517999990000", body: "pronto", externalId: "w2", at: new Date() });
    await drain();
    const ctx = vi.mocked(sdr.runSdrTurn).mock.lastCall![0];
    expect(ctx.funnel?.quoteNotice).toBe(false);
    expect(uazapi).toEqual([]);
    expect(mails).toEqual([]);
  });

  it("WhatsApp down: the e-mail still goes and the WhatsApp tries again later", async () => {
    const lead = await camila();
    uazapiDown = true;
    nextDecision.value = decision(READY);
    await leads.handleInbound({ phone: "5517999990000", body: "pronto", externalId: "w2", at: new Date() });
    await drain();
    expect(mails).toHaveLength(1);
    const job = await db.job.findFirstOrThrow({ where: { leadId: lead.id, type: "quote.whatsapp" } });
    expect(job.status).toBe("PENDING");
    expect(job.lastError).toContain("503");
  });

  it("test mode: only test contacts really get it", async () => {
    await settings.saveSettings({ testMode: true, testContacts: ["5517999990000", "seguros@banneg.com.br"], answerInbound: true });
    const lead = await camila();
    nextDecision.value = decision(READY);
    await leads.handleInbound({ phone: "5517999990000", body: "pronto", externalId: "w2", at: new Date() });
    await drain();
    expect(uazapi).toEqual([]);
    expect(mails.map((m) => m.to)).toEqual(["seguros@banneg.com.br"]);
    const summaries = (await db.leadEvent.findMany({ where: { leadId: lead.id, type: "quote.whatsapp" } })).map((e) => e.summary);
    expect(summaries).toEqual(["Aviso de cotação pronta no WhatsApp de (17) 98100-5114 (simulado, modo teste)."]);
  });

  it("a photo Meta does not hand over only leaves a line on the timeline", async () => {
    const lead = await camila();
    nextDecision.value = decision();
    await leads.handleInbound({ phone: "5517999990000", body: "[image recebido]", externalId: "w2", at: new Date(), file: { id: "sumiu", kind: "image" } });
    expect(await db.leadDocument.count()).toBe(0);
    const event = await db.leadEvent.findFirstOrThrow({ where: { leadId: lead.id, type: "whatsapp.file_failed" } });
    expect(event.summary).toMatch(/^Não deu para guardar o arquivo que o cliente mandou/);
  });
});
