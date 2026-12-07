// The conversation a store follows in the portal (GET /api/portal/conversa): only the portal's token, only WhatsApp
// messages that went out or came in, only while the lead answers for that referral, with files as a line and long numbers
// and e-mails masked. The masking always runs; the route only when TEST_DATABASE_URL is set.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Stage } from "@prisma/client";
import { HIDDEN, maskSensitive } from "@/lib/portal-conversation";
import { REFERRAL_FUNNEL } from "@/lib/plan";

const dbUrl = process.env.TEST_DATABASE_URL;
if (dbUrl) process.env.DATABASE_URL = dbUrl;

describe("masking", () => {
  it("hides CPF, CNH, RG, phone, CEP, dates and e-mail, and keeps money, plates, years and short numbers", () => {
    expect(maskSensitive("Meu CPF é 123.456.789-09 e a CNH 01234567890")).toBe(`Meu CPF é ${HIDDEN} e a CNH ${HIDDEN}`);
    expect(maskSensitive("RG 12.345.678-9, CEP 15015-100")).toBe(`RG ${HIDDEN}, CEP ${HIDDEN}`);
    expect(maskSensitive("me liga (17) 99679-0187 ou 17996790187")).toBe(`me liga ${HIDDEN} ou ${HIDDEN}`);
    expect(maskSensitive("nasci em 12/05/1990")).toBe(`nasci em ${HIDDEN}`);
    expect(maskSensitive("e-mail: maria.souza+1@gmail.com.br, ok?")).toBe(`e-mail: ${HIDDEN}, ok?`);
    expect(maskSensitive("O seguro fica R$ 3.200,00 em 3x, o carro vale R$ 1.500.000,00 e 150.000,00 de FIPE")).toBe(
      "O seguro fica R$ 3.200,00 em 3x, o carro vale R$ 1.500.000,00 e 150.000,00 de FIPE",
    );
    expect(maskSensitive("Placa ABC1D23, Onix 2022, 45 mil km, Pedido K3J9QX")).toBe("Placa ABC1D23, Onix 2022, 45 mil km, Pedido K3J9QX");
  });
});

describe.skipIf(!dbUrl)("conversation route", () => {
  let db: typeof import("@/lib/db").db;
  let api: typeof import("@/app/api/portal/conversa/route");
  let st: Record<"contato" | "ganho", Stage>;
  let cotacoes: { id: string };
  let alice: { id: string; name: string };
  const token = process.env.PORTAL_LEADS_TOKEN;
  const get = (ref: string, auth = "Bearer portal-token") =>
    api.GET(new Request(`http://x/api/portal/conversa?ref=${encodeURIComponent(ref)}`, { headers: { authorization: auth } }));
  const answer = async (ref: string) => {
    const res = await get(ref);
    return { status: res.status, body: await res.json() };
  };
  const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 12, min));
  const say = (leadId: string, min: number, direction: "IN" | "OUT", body: string, over: Record<string, unknown> = {}) =>
    db.message.create({
      data: { leadId, channel: "WHATSAPP", direction, body, author: direction === "IN" ? "Maria" : alice.name, status: direction === "IN" ? "RECEIVED" : "DELIVERED", createdAt: at(min), ...over },
    });

  beforeAll(async () => {
    db = (await import("@/lib/db")).db;
    api = await import("@/app/api/portal/conversa/route");
  });
  afterAll(() => {
    if (token === undefined) delete process.env.PORTAL_LEADS_TOKEN;
    else process.env.PORTAL_LEADS_TOKEN = token;
  });
  beforeEach(async () => {
    process.env.PORTAL_LEADS_TOKEN = "portal-token";
    await db.$executeRawUnsafe('TRUNCATE "Job","LeadEvent","Message","Lead","SdrAgent","Stage","Pipeline","User","Setting" CASCADE');
    cotacoes = await db.pipeline.create({ data: { name: "Cotações", slug: "parceiro-veiculos" } });
    st = {
      contato: await db.stage.create({ data: { pipelineId: cotacoes.id, name: "Em contato", position: 1 } }),
      ganho: await db.stage.create({ data: { pipelineId: cotacoes.id, name: "Ganho", position: 2, kind: "WON" } }),
    };
    alice = await db.sdrAgent.create({ data: { name: "Alice", persona: "x" } });
  });

  const newLead = (externalId: string | null, over: Record<string, unknown> = {}) =>
    db.lead.create({
      data: {
        name: "Maria Souza",
        phone: `55179${Math.floor(Math.random() * 1e8)}`,
        source: "Parceiro Lotus",
        externalId,
        pipelineId: cotacoes.id,
        stageId: st.contato.id,
        sdrId: alice.id,
        qualification: { parceiro: "Lotus Veículos", [REFERRAL_FUNNEL]: cotacoes.id },
        createdAt: at(0),
        stageEnteredAt: at(0),
        ...over,
      },
    });

  it("refuses another token and a bad ref, and answers lead_nao_encontrado for a referral the CRM never got", async () => {
    await newLead("portal:cli1");
    expect((await get("portal:cli1", "Bearer outro")).status).toBe(401);
    expect((await get("portal:cli1", "")).status).toBe(401);
    expect((await get("site:abc")).status).toBe(400);
    expect((await get("portal:a b")).status).toBe(400);
    expect(await answer("portal:outra")).toEqual({ status: 404, body: { error: "lead_nao_encontrado" } });
  });

  it("shows the WhatsApp conversation in order, masked, with files as a line, and leaves out notes, e-mail and failures", async () => {
    const lead = await newLead("portal:cli1");
    await say(lead.id, 1, "IN", "Oi, Alice! Sou Maria, vim pela Lotus. Pedido LI1ABC");
    await say(lead.id, 2, "OUT", "Oi, Maria! Me manda seu CPF e a CNH, por favor.");
    await say(lead.id, 3, "IN", "123.456.789-09");
    await say(lead.id, 4, "IN", "[image recebido]");
    await say(lead.id, 4, "IN", "[document recebido]\nminha apólice 12345678", { createdAt: new Date(at(4).getTime() + 30_000) });
    await say(lead.id, 5, "IN", "Quero a cotação até sexta", { mediaKind: "audio" });
    await say(lead.id, 6, "IN", "[audio recebido]", { mediaKind: "audio" });
    await say(lead.id, 7, "OUT", "Recebi! Já passo sua cotação.", { author: "Wellington" });
    await say(lead.id, 8, "OUT", "não saiu", { status: "FAILED" });
    await say(lead.id, 9, "OUT", "na fila", { status: "QUEUED" });
    await db.message.create({ data: { leadId: lead.id, channel: "NOTE", direction: "OUT", body: "Cliente chato", author: "Wellington", createdAt: at(10) } });
    await db.message.create({ data: { leadId: lead.id, channel: "EMAIL", direction: "OUT", body: "Proposta", author: "Wellington", status: "SENT", createdAt: at(11) } });

    const { status, body } = await answer("portal:cli1");
    expect(status).toBe(200);
    expect(body).toMatchObject({ disponivel: true, atendente: "Alice", ate: null, cortada: false });
    expect(body.mensagens.map((m: Record<string, unknown>) => [m.de, m.nome, m.texto, m.anexo, m.audio])).toEqual([
      ["CLIENTE", null, "Oi, Alice! Sou Maria, vim pela Lotus. Pedido LI1ABC", null, false],
      ["ATENDENTE", "Alice", "Oi, Maria! Me manda seu CPF e a CNH, por favor.", null, false],
      ["CLIENTE", null, HIDDEN, null, false],
      ["CLIENTE", null, "", "uma foto", false],
      ["CLIENTE", null, `minha apólice ${HIDDEN}`, "um documento", false],
      ["CLIENTE", null, "Quero a cotação até sexta", null, true],
      ["CLIENTE", null, "", null, true],
      ["EQUIPE", null, "Recebi! Já passo sua cotação.", null, false],
    ]);
    expect(body.mensagens[0].em).toBe(at(1).toISOString());
  });

  it("a referral that reached a lead the CRM already had sees only from its arrival on", async () => {
    const lead = await newLead(null, { externalId: null });
    await say(lead.id, 1, "IN", "Conversa antiga de outro assunto");
    await db.leadEvent.create({ data: { leadId: lead.id, type: "lead.form", actor: "Portal", summary: "Indicação.", data: { ref: "portal:cli2" }, createdAt: at(5) } });
    await say(lead.id, 6, "OUT", "Oi, Maria! A Lotus indicou você.");
    const { body } = await answer("portal:cli2");
    expect(body.mensagens.map((m: { texto: string }) => m.texto)).toEqual(["Oi, Maria! A Lotus indicou você."]);
  });

  it("a referral another one took over (after a sale) sees up to when the other arrived, and the new one only after", async () => {
    const lead = await newLead("portal:cli1", { stageId: st.ganho.id, stageEnteredAt: at(3) });
    await say(lead.id, 1, "IN", "Fechado!");
    await db.leadEvent.create({
      data: {
        leadId: lead.id,
        type: "lead.form",
        actor: "Portal",
        summary: "Indicação.",
        data: { ref: "portal:cli3", closedRefs: ["portal:cli1"], closedAt: at(3).toISOString(), reachedAt: at(10).toISOString(), openedAt: at(10).toISOString() },
        createdAt: at(10),
      },
    });
    await db.lead.update({ where: { id: lead.id }, data: { stageId: st.contato.id, stageEnteredAt: at(10) } });
    await say(lead.id, 12, "IN", "Agora quero consórcio");
    expect((await answer("portal:cli1")).body).toMatchObject({ ate: at(10).toISOString(), mensagens: [{ texto: "Fechado!" }] });
    expect((await answer("portal:cli3")).body).toMatchObject({ ate: null, mensagens: [{ texto: "Agora quero consórcio" }] });
  });

  it("a lead the team took to another funnel shows nothing", async () => {
    const other = await db.pipeline.create({ data: { name: "Vida", slug: "vida" } });
    const stage = await db.stage.create({ data: { pipelineId: other.id, name: "Novo", position: 0 } });
    const lead = await newLead("portal:cli1", { pipelineId: other.id, stageId: stage.id });
    await say(lead.id, 1, "IN", "Oi");
    expect((await answer("portal:cli1")).body).toEqual({ disponivel: false, motivo: "outro_funil" });
  });
});
