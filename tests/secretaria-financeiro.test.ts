// Asaas for Jessica (Wellington, 2026-12-09): the CRM reads Banneg's billing on days 05 and 20 so Michele (financeiro)
// and the partners get current numbers; collaborators never see them.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asaasDay, asaasText, type AsaasSummary } from "@/lib/asaas";

const dbUrl = process.env.TEST_DATABASE_URL;
if (dbUrl) process.env.DATABASE_URL = dbUrl;
process.env.CRON_SECRET = "segredo-de-teste";
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {}, after() {} }));

describe("quando atualiza", () => {
  it("only on days 05 and 20, from 8h Brasília", () => {
    expect(asaasDay(new Date("2026-12-05T10:59:00Z"))).toBe(false); // 7h59
    expect(asaasDay(new Date("2026-12-05T11:00:00Z"))).toBe(true); // 8h
    expect(asaasDay(new Date("2026-12-20T20:00:00Z"))).toBe(true);
    expect(asaasDay(new Date("2026-12-21T02:00:00Z"))).toBe(true); // still the 20th in Brasília (23h)
    expect(asaasDay(new Date("2026-12-09T15:00:00Z"))).toBe(false);
  });

  it("always says which day the numbers are from", () => {
    const s: AsaasSummary = {
      at: "2026-12-05T11:00:00Z",
      month: "2026-12",
      recebido: { total: 1500, liquido: 1480, qtd: 2 },
      recebidoMesPassado: { total: 9000, qtd: 10 },
      aReceber: { total: 3000, qtd: 3, prox30: 1000, prox30Qtd: 1 },
      vencido: { total: 690, qtd: 1, clientes: [{ nome: "Franqueado X", total: 690, qtd: 1, desde: "2026-11-10" }] },
      saldo: 200,
    };
    const t = asaasText(s);
    expect(t).toContain("dados de 05/12");
    expect(t).toContain("Franqueado X");
    expect(t).toContain("vencida desde 10/11/2026");
    expect(t).toMatch(/Recebido no mês \(12\/2026\): R\$\s1\.500,00/);
  });
});

describe.skipIf(!dbUrl)("financeiro no banco", () => {
  let db: typeof import("@/lib/db").db;
  let sec: typeof import("@/lib/secretary");
  const calls: string[] = [];

  beforeAll(async () => {
    db = (await import("@/lib/db")).db;
    sec = await import("@/lib/secretary");
    vi.stubEnv("ASAAS_API_KEY", "chave-teste");
    vi.stubGlobal("fetch", async (input: string | URL) => {
      const url = new URL(String(input));
      calls.push(url.pathname + url.search);
      const q = url.searchParams;
      if (url.pathname.endsWith("/finance/balance")) return Response.json({ balance: 1234.5 });
      if (url.pathname.includes("/customers/")) return Response.json({ name: "Cliente " + url.pathname.split("/").pop() });
      if (url.pathname.endsWith("/payments")) {
        const st = q.get("status");
        const thisMonth = q.get("paymentDate[ge]") === "2026-12-01";
        const rows =
          st === "RECEIVED" && thisMonth
            ? [{ id: "p1", customer: "c1", value: 1000, netValue: 990, dueDate: "2026-12-01", status: st }]
            : st === "CONFIRMED" && thisMonth
              ? [{ id: "p2", customer: "c2", value: 500, netValue: 490, dueDate: "2026-12-02", status: st }]
              : st === "RECEIVED" && !thisMonth
                ? [{ id: "p3", customer: "c1", value: 800, dueDate: "2026-11-05", status: st }]
                : st === "PENDING"
                  ? [
                      { id: "p4", customer: "c1", value: 700, dueDate: "2026-12-20", status: st },
                      { id: "p5", customer: "c2", value: 300, dueDate: "2027-02-20", status: st },
                    ]
                  : st === "OVERDUE"
                    ? [
                        { id: "p6", customer: "c3", value: 100, dueDate: "2026-11-01", status: st },
                        { id: "p7", customer: "c3", value: 100, dueDate: "2026-10-01", status: st },
                        { id: "p8", customer: "c4", value: 50, dueDate: "2026-11-20", status: st },
                      ]
                    : [];
        return Response.json({ data: rows, hasMore: false });
      }
      return Response.json({ ok: true });
    });
  });

  beforeEach(async () => {
    calls.length = 0;
    await db.$executeRawUnsafe('TRUNCATE "Setting" CASCADE');
    const { sealToken } = await import("@/lib/support");
    await sec.saveSecretary({
      token: sealToken("tok-sec"),
      webhookKey: "chave",
      group: { id: "120363009999@g.us", name: "Sócios" },
      name: "Jessica",
      members: [
        { name: "Michele", phone: "17991933365", email: "", role: "socio" },
        { name: "Camila", phone: "17991226666", email: "", role: "colaborador" },
      ],
    });
  });

  it("reads Asaas, keeps the summary and answers Michele; a collaborator is refused", async () => {
    const { refreshAsaas, asaasSummary } = await import("@/lib/asaas");
    const now = new Date("2026-12-05T11:00:00Z");
    const s = await refreshAsaas(now);
    expect(s.recebido).toEqual({ total: 1500, liquido: 1480, qtd: 2 });
    expect(s.recebidoMesPassado).toEqual({ total: 800, qtd: 1 });
    expect(s.aReceber).toEqual({ total: 1000, qtd: 2, prox30: 700, prox30Qtd: 1 });
    expect(s.vencido.total).toBe(250);
    expect(s.vencido.clientes[0]).toEqual({ nome: "Cliente c3", total: 200, qtd: 2, desde: "2026-10-01" });
    expect(s.saldo).toBe(1234.5);
    expect(calls.some((c) => c.includes("paymentDate%5Bge%5D=2026-11-01") && c.includes("paymentDate%5Ble%5D=2026-11-30"))).toBe(true);
    expect((await asaasSummary())?.at).toBe(now.toISOString());

    const { runTool } = await import("@/lib/secretary-ai");
    const cfg = await sec.getSecretary();
    calls.length = 0;
    const michele = { s: cfg, chatId: "5517991933365@s.whatsapp.net", isGroup: false, member: cfg.members[0], contact: { phone: "5517991933365", name: "Michele" }, actor: "Michele", now };
    const answer = (await runTool("financeiro", {}, michele)) as string;
    expect(answer).toContain("dados de 05/12");
    expect(calls).toEqual([]); // uses the kept summary, no new reading
    await runTool("financeiro", { atualizar: true }, michele);
    expect(calls.length).toBeGreaterThan(0);

    const camila = { ...michele, chatId: "5517991226666@s.whatsapp.net", member: cfg.members[1], contact: { phone: "5517991226666", name: "Camila" }, actor: "Camila" };
    await expect(runTool("financeiro", {}, camila)).rejects.toThrow(/Colaborador não pode/);
  });
});
