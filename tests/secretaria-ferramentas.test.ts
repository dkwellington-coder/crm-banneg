// Secretária, the team's new tools (Wellington, 2026-12-02): simulations, the renewals portfolio (spreadsheet in,
// notices 30/15/5 days before with a message for the client) and documents made by a job after she answers.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { compareText, consorcioText, financiamentoText, money, simulateConsorcio, simulateFinanciamento } from "@/lib/secretary-sim";
import { clientMessage, csvRows, dayOf, dueStage, initialAlerted, policiesFromRows, productOf } from "@/lib/secretary-portfolio";
import type { SecretaryPolicy } from "@prisma/client";

const dbUrl = process.env.TEST_DATABASE_URL;
if (dbUrl) process.env.DATABASE_URL = dbUrl;
process.env.CRON_SECRET = "segredo-de-teste";
process.env.SUPPORT_WA_URL = "https://wa.banneg.app/";
process.env.SUPPORT_WA_ADMIN_TOKEN = "admin";

// The Files API and the skills container, stubbed: a first answer pauses, the second writes the PDF
const calls: { container?: { id?: string; skills: { skill_id: string }[] }; betas: string[]; messages: unknown[] }[] = [];
const files = { uploaded: [] as string[], deleted: [] as string[] };
// As in production on 2026-12-02: the PDF was saved outside $OUTPUT_DIR, so the first answer named no file
const mock = { savedOutside: false };
vi.mock("@anthropic-ai/sdk", async (orig) => ({
  ...(await orig<typeof import("@anthropic-ai/sdk")>()),
  default: class {
    files = {
      upload: async ({ file }: { file: File }) => {
        files.uploaded.push(file.name);
        return { id: `up_${files.uploaded.length}` };
      },
      retrieveMetadata: async (id: string) => ({ id, filename: id === "out_pdf" ? "Proposta João.pdf" : "rascunho.py" }),
      download: async () => new Response("%PDF-1.7 fake"),
      delete: async (id: string) => {
        files.deleted.push(id);
      },
    };
    beta = {
      messages: {
        stream: (req: (typeof calls)[number]) => ({ finalMessage: async () => {
          calls.push(req);
          const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
          if (calls.length === 1) return { model: "claude-opus-5-5", stop_reason: "pause_turn", container: { id: "cnt_1" }, usage, content: [] };
          if (mock.savedOutside && calls.length === 2)
            return { model: "claude-opus-5-5", stop_reason: "end_turn", container: { id: "cnt_1" }, usage, content: [{ type: "text", text: "Salvei em /mnt/user-data/outputs/proposta.pdf." }] };
          return {
            model: "claude-opus-5-5",
            stop_reason: "end_turn",
            container: { id: "cnt_1" },
            usage,
            content: [
              { type: "bash_code_execution_tool_result", content: { type: "bash_code_execution_result", content: [{ file_id: "out_py" }, { file_id: "out_pdf" }] } },
              { type: "text", text: "Fiz a proposta em PDF." },
            ],
          };
        } }),
      },
    };
  },
}));

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {}, after() {} }));

describe("arquivos do container", () => {
  it("finds file ids in any tool result, once each", async () => {
    const { outputFileIds } = await import("@/lib/secretary-docs");
    const blocks = [
      { type: "text", text: "file_id: f_txt" },
      { type: "bash_code_execution_tool_result", content: { type: "bash_code_execution_result", content: [{ type: "bash_code_execution_output", file_id: "f_1" }] } },
      { type: "text_editor_code_execution_tool_result", content: { type: "x", files: [{ file_id: "f_2" }, { file_id: "f_1" }] } },
    ];
    expect(outputFileIds(blocks as never)).toEqual(["f_1", "f_2"]);
  });
});

describe("simulações", () => {
  it("reads money the way people write it", () => {
    expect(money("80 mil")).toBe(80_000);
    expect(money("R$ 1.234,56")).toBe(1234.56);
    expect(money("1,5 mi")).toBe(1_500_000);
    expect(money("50.000")).toBe(50_000);
    expect(money(250000)).toBe(250_000);
  });

  it("matches the Consórcios guide example (R$ 50 mil, 20% in 200 months = R$ 300)", () => {
    const r = simulateConsorcio({ carta: 50_000, prazo: 200, taxaAdm: 20, meiaParcela: true });
    expect(r.parcela).toBe(300);
    expect(r.meia).toBe(150);
    expect(r.total).toBe(60_000);
    expect(r.custo).toBe(10_000);
    const text = consorcioText({ carta: 50_000, prazo: 200, taxaAdm: 20, meiaParcela: true });
    expect(text).toContain("R$ 300,00");
    expect(text).toContain("Simulação ilustrativa");
    expect(text).toContain("sem juros");
  });

  it("refuses to simulate without the group's rate", () => {
    expect(() => simulateConsorcio({ carta: 50_000, prazo: 200, taxaAdm: NaN })).toThrow(/taxa de administração/);
  });

  it("financing by Price and by SAC", () => {
    const price = simulateFinanciamento({ valor: 100_000, taxaMensal: 1, prazo: 12 });
    expect(price.primeira).toBe(8884.88);
    expect(price.juros).toBeCloseTo(6618.55, 1);
    const sac = simulateFinanciamento({ valor: 120_000, entrada: 20_000, taxaMensal: 1, prazo: 10, sistema: "sac" });
    expect(sac.financiado).toBe(100_000);
    expect(sac.primeira).toBe(11_000);
    expect(sac.ultima).toBe(10_100);
    expect(sac.juros).toBe(5_500);
    expect(financiamentoText({ valor: 100_000, taxaMensal: 1, prazo: 12 })).toMatch(/12,68% ao ano/);
    expect(compareText({ carta: 100_000, prazo: 12, taxaAdm: 5 }, { valor: 100_000, taxaMensal: 1, prazo: 12 })).toContain("a favor do consórcio");
  });
});

const policy = (p: Partial<SecretaryPolicy>): SecretaryPolicy =>
  ({ id: "p1", client: "JOÃO DA SILVA", product: "auto", insurer: "Porto", item: "Onix ABC1D23", owner: "Camila", alerted: [], status: "ativa", ...p }) as SecretaryPolicy;

describe("carteira", () => {
  it("reads dates and products", () => {
    expect(dayOf("17/12/2026")).toBe("2026-12-17");
    expect(dayOf("2026-12-17")).toBe("2026-12-17");
    expect(dayOf("01/01/26 a 01/01/27")).toBe("2027-01-01");
    expect(dayOf("31/02/2026")).toBeNull();
    expect(productOf("Automóvel")).toBe("auto");
    expect(productOf("RESIDENCIAL")).toBe("residencial");
    expect(productOf("")).toBe("outro");
  });

  it("finds the columns of a broker's spreadsheet", () => {
    const rows = csvRows(
      'Relatório de vencimentos;;;;\nSegurado;Seguradora;Ramo;Fim de Vigência;Início de Vigência;Placa;Celular;Prêmio\n"SILVA; JOÃO";Porto;Automóvel;17/12/2026;17/12/2025;ABC1D23;(17) 99123-4567;"2.345,67"\nMaria;Allianz;Residencial;05/01/2027;05/01/2026;;;\n',
    );
    const { items, columns } = policiesFromRows(rows);
    expect(columns).toMatchObject({ client: "Segurado", insurer: "Seguradora", product: "Ramo", endsAt: "Fim de Vigência", startsAt: "Início de Vigência", item: "Placa", phone: "Celular", premium: "Prêmio" });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ client: "SILVA; JOÃO", endsAt: "17/12/2026", premium: "2.345,67" });
  });

  it("warns once per stage, starting at the nearest one", () => {
    expect(initialAlerted(40)).toEqual([]);
    expect(initialAlerted(10)).toEqual([30]);
    expect(initialAlerted(3)).toEqual([30, 15]);
    expect(initialAlerted(-10)).toEqual([30, 15, 5, 0]);
    const now = new Date("2026-12-02T12:00:00-03:00");
    expect(dueStage(policy({ endsAt: new Date("2026-12-30T12:00:00-03:00"), alerted: [] }), now)).toBe(30);
    expect(dueStage(policy({ endsAt: new Date("2026-12-30T12:00:00-03:00"), alerted: [30] }), now)).toBeNull();
    expect(dueStage(policy({ endsAt: new Date("2026-12-12T12:00:00-03:00"), alerted: [30] }), now)).toBe(15);
    expect(dueStage(policy({ endsAt: new Date("2027-02-12T12:00:00-03:00") }), now)).toBeNull();
  });

  it("writes the client's message in the person's name", () => {
    const now = new Date("2026-12-02T12:00:00-03:00");
    const m = clientMessage(policy({ endsAt: new Date("2026-12-17T12:00:00-03:00") }), now);
    expect(m).toMatch(/^Olá, João! Tudo bem\? Aqui é Camila, do Banneg\./);
    expect(m).toContain("O seu seguro auto na Porto (Onix ABC1D23) vence no dia 17/12");
    expect(clientMessage(policy({ owner: null, endsAt: new Date("2026-11-30T12:00:00-03:00") }), now)).toMatch(/a equipe do Banneg.*venceu em 30\/11\/2026/);
  });
});

describe.skipIf(!dbUrl)("carteira e documentos no banco", () => {
  let db: typeof import("@/lib/db").db;
  let sec: typeof import("@/lib/secretary");
  const sent: { number: string; text: string }[] = [];

  beforeAll(async () => {
    db = (await import("@/lib/db")).db;
    sec = await import("@/lib/secretary");
    vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => {
      const path = new URL(url).pathname;
      if (path === "/send/text") {
        sent.push(JSON.parse(init.body!));
        return Response.json({ messageid: `OUT${sent.length}` });
      }
      return Response.json({ ok: true });
    });
  });

  beforeEach(async () => {
    sent.length = 0;
    await db.$executeRawUnsafe('TRUNCATE "Setting","Job","SecretaryMessage","SecretaryTask","SecretaryPolicy","SecretaryUsage" CASCADE');
    const { sealToken } = await import("@/lib/support");
    await sec.saveSecretary({
      token: sealToken("tok-sec"),
      webhookKey: "chave",
      group: { id: "120363009999@g.us", name: "Sócios" },
      name: "Jessica",
      members: [
        { name: "Wellington", phone: "17981600088", email: "", role: "socio" },
        { name: "Camila", phone: "17991226666", email: "", role: "colaborador" },
      ],
    });
  });

  it("imports, never twice, and sends each person their renewals with the client's message", async () => {
    const { savePolicies, sendRenewalNotices } = await import("@/lib/secretary-portfolio");
    const s = await sec.getSecretary();
    const now = new Date("2026-12-02T11:30:00Z");
    const items = [
      { client: "João Silva", product: "Auto", insurer: "Porto", number: "123", endsAt: "17/12/2026", owner: "Camila", phone: "17991234567" },
      { client: "Maria", product: "Residencial", insurer: "Allianz", endsAt: "2027-03-01" },
      { client: "Pedro", product: "Vida", endsAt: "30/12/2026" },
    ];
    expect(await savePolicies(items, { members: s.members, by: "Wellington", now })).toMatchObject({ added: 3, updated: 0 });
    expect(await savePolicies(items.slice(0, 1), { members: s.members, by: "Wellington", now })).toMatchObject({ added: 0, updated: 1 });

    const done = await sendRenewalNotices(s, now);
    expect(done).toEqual(["renovações Camila: 1", "renovações grupo: 1"]);
    const toCamila = sent.filter((m) => m.number === "5517991226666@s.whatsapp.net");
    expect(toCamila[0].text).toContain("Renovações");
    expect(toCamila[0].text).toContain("João Silva");
    expect(toCamila[1].text).toMatch(/^Olá, João! .*Camila, do Banneg/);
    expect(sent.find((m) => m.number === "120363009999@g.us")?.text).toContain("sem responsável");
    // Same day again: nothing new
    sent.length = 0;
    expect(await sendRenewalNotices(s, now)).toEqual([]);
    // 5 days before: João again
    expect(await sendRenewalNotices(s, new Date("2026-12-12T11:30:00Z"))).toEqual(["renovações Camila: 1"]);
  });

  it("a collaborator only sees and changes their own policies; renewing moves the end a year", async () => {
    const { runTool } = await import("@/lib/secretary-ai");
    const s = await sec.getSecretary();
    const now = new Date("2026-12-02T11:30:00Z");
    const camila = s.members[1];
    const ctx = { s, chatId: "5517991226666@s.whatsapp.net", isGroup: false, member: camila, contact: { phone: "5517991226666", name: "Camila" }, actor: "Camila", now };
    await runTool("carteira_adicionar", { apolices: [{ cliente: "Ana", produto: "auto", vencimento: "2026-12-20" }] }, ctx);
    await db.secretaryPolicy.create({ data: { client: "Outro", endsAt: new Date("2026-12-20T15:00:00Z"), owner: "Wellington" } });
    const list = (await runTool("carteira_listar", {}, ctx)) as string;
    expect(list).toContain("Ana");
    expect(list).not.toContain("Outro");
    const ana = await db.secretaryPolicy.findFirstOrThrow({ where: { client: "Ana" } });
    expect(ana.owner).toBe("Camila");
    const other = await db.secretaryPolicy.findFirstOrThrow({ where: { client: "Outro" } });
    await expect(runTool("carteira_atualizar", { id: other.id, situacao: "cancelada" }, ctx)).rejects.toThrow(/não encontrada/);
    await runTool("carteira_atualizar", { id: ana.id, situacao: "renovada" }, ctx);
    const renewed = await db.secretaryPolicy.findUniqueOrThrow({ where: { id: ana.id } });
    expect(renewed.endsAt.toISOString().slice(0, 10)).toBe("2027-12-20");
    expect(renewed.alerted).toEqual([]);
    expect(await runTool("simular", { tipo: "consorcio", valor: "50 mil", prazo: 200, taxa_adm: 20 }, ctx)).toContain("R$ 300,00");
  });

  it("a document is queued for its own run and answered right away", async () => {
    const { runTool } = await import("@/lib/secretary-ai");
    const s = await sec.getSecretary();
    const ctx = { s, chatId: "120363009999@g.us", isGroup: true, member: null, contact: { phone: "5517981600088", name: "Wellington" }, actor: "Wellington", now: new Date() };
    const out = (await runTool("gerar_documento", { tipo: "pdf", titulo: "Proposta auto · João", pedido: "Proposta de seguro auto para o João Silva, Porto, prêmio R$ 2.345,67 em 10x." }, ctx)) as string;
    expect(out).toMatch(/em produção/);
    const job = await db.job.findFirstOrThrow({ where: { type: "secretaria.documento" } });
    expect(job.maxAttempts).toBe(1);
    expect(job.payload).toMatchObject({ kind: "pdf", to: "120363009999@g.us", role: "socio" });
    // The scheduler's general run leaves it for its own run
    const { runDueJobs } = await import("@/lib/jobs");
    await runDueJobs();
    expect((await db.job.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("PENDING");
    await expect(runTool("gerar_documento", { tipo: "pdf", titulo: "x", pedido: "curto" }, ctx)).rejects.toThrow(/pedido/);
  });

  it("the document job makes the file with the skill, sends it, and puts its cost on the meter", async () => {
    const media: { number: string; docName: string; mimetype: string; text: string }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => {
      if (new URL(url).pathname === "/send/media") media.push(JSON.parse(init.body!));
      return Response.json({ messageid: "M1" });
    });
    const { runDocumentJob } = await import("@/lib/secretary-docs");
    const out = await runDocumentJob({
      chatId: "120363009999@g.us",
      to: "120363009999@g.us",
      kind: "pdf",
      title: "Proposta auto · João",
      brief: "Proposta de seguro auto para o João.",
      mediaIds: [],
      driveIds: [],
      driveAll: true,
      person: "Wellington",
      phone: "17981600088",
      role: "socio",
      model: "claude-opus-5-5",
    });
    expect(out).toMatch(/Documento enviado: Proposta João.pdf/);
    expect(calls).toHaveLength(2);
    expect(calls[0].container?.skills[0].skill_id).toBe("pdf");
    expect(calls[0].container?.id).toBeUndefined();
    expect(calls[1].container?.id).toBe("cnt_1");
    expect(media[0]).toMatchObject({ number: "120363009999@g.us", docName: "Proposta João.pdf", mimetype: "application/pdf" });
    expect(Buffer.from((media[0] as unknown as { file: string }).file, "base64").toString()).toBe("%PDF-1.7 fake");
    // The uploads and the made file are cleaned from the Files API
    expect(files.deleted).toEqual(expect.arrayContaining(["out_pdf", ...files.uploaded.map((_, i) => `up_${i + 1}`)]));
    const usage = await db.secretaryUsage.findFirstOrThrow();
    expect(usage).toMatchObject({ person: "Wellington", role: "socio", calls: 2, input: 2000, output: 1000 });
    expect(usage.costUsd).toBeCloseTo(0.028, 3);
  });

  it("when the file was saved outside $OUTPUT_DIR, asks once in the same container to copy it out", async () => {
    calls.length = 0;
    mock.savedOutside = true;
    const media: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => {
      if (new URL(url).pathname === "/send/media") media.push(JSON.parse(init.body!));
      return Response.json({ messageid: "M1" });
    });
    const { makeDocument } = await import("@/lib/secretary-docs");
    try {
      const out = await makeDocument({ kind: "pdf", title: "Proposta", brief: "Proposta de teste.", attachments: [], model: "claude-opus-5-5" });
      expect(out.name).toBe("Proposta João.pdf");
      expect(out.calls).toBe(3);
      expect(out.note).toMatch(/Salvei/);
      expect(calls[2].container?.id).toBe("cnt_1");
      expect(JSON.stringify(calls[2].messages.at(-1))).toMatch(/OUTPUT_DIR/);
    } finally {
      mock.savedOutside = false;
    }
  });
});
