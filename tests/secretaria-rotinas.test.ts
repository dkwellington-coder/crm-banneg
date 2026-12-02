// Rotinas e listas da equipe (Wellington, 2026-12-02: "libera a Jessica para ser secretária dos colaboradores do Banneg
// também para rotinas e diárias"). The rules are pure; the flow (done opens the next, nobody did it moves to today, the
// collaborator's private list at 8h) runs with TEST_DATABASE_URL.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildRepeat,
  firstOccurrence,
  nextOccurrence,
  normalizeRepeat,
  repeatLabel,
  repeatsOn,
  rolledOccurrence,
  weekdayFrom,
} from "@/lib/task-repeat";
import { memberMorningText, morningText } from "@/lib/secretary";

const br = (iso: string) => new Date(`${iso}:00-03:00`);

describe("routine rules", () => {
  it("reads what the AI and the screen ask", () => {
    expect(buildRepeat("todo_dia")).toBe("diaria");
    expect(buildRepeat("dias_uteis")).toBe("uteis");
    expect(buildRepeat("semanal", { weekdays: ["Sexta-feira", "seg"] })).toBe("semanal:1,5");
    // Weekly with no day: the first due day's (2026-12-04 is a Friday)
    expect(buildRepeat("semanal", { base: br("2026-12-04T10:00") })).toBe("semanal:5");
    expect(buildRepeat("mensal", { monthDay: 5 })).toBe("mensal:5");
    expect(buildRepeat("mensal", { base: br("2026-12-15T10:00") })).toBe("mensal:15");
    expect(buildRepeat("nao")).toBeNull();
    expect(buildRepeat("")).toBeNull();
    expect(weekdayFrom("sábado")).toBe(6);
    expect(normalizeRepeat("semanal:9")).toBeNull();
    expect(normalizeRepeat("mensal:0")).toBeNull();
  });

  it("knows the days", () => {
    expect(repeatsOn("uteis", "2026-12-05")).toBe(false); // Saturday
    expect(repeatsOn("uteis", "2026-12-07")).toBe(true);
    expect(repeatsOn("semanal:1,3", "2026-12-02")).toBe(true); // Wednesday
    // Day 31 in a 30-day month: the last day
    expect(repeatsOn("mensal:31", "2026-11-30")).toBe(true);
    expect(repeatsOn("mensal:31", "2026-12-30")).toBe(false);
    expect(repeatLabel("semanal:1,3,5")).toBe("toda semana: seg, qua e sex");
    expect(repeatLabel("uteis")).toBe("dias úteis");
    expect(repeatLabel("mensal:5")).toBe("todo dia 5");
  });

  it("first, next and rolled occurrences keep the time", () => {
    const now = br("2026-12-02T10:00"); // Wednesday
    // Today 9h already passed: tomorrow
    expect(firstOccurrence("diaria", br("2026-12-02T09:00"), now)).toEqual(br("2026-12-03T09:00"));
    // No date: today at 18h
    expect(firstOccurrence("uteis", null, now)).toEqual(br("2026-12-02T18:00"));
    // Friday's done on Friday: Monday
    expect(nextOccurrence("uteis", br("2026-12-04T18:00"), br("2026-12-04T17:00"))).toEqual(br("2026-12-07T18:00"));
    // Monday's done late on Wednesday: Wednesday's own is next
    expect(nextOccurrence("uteis", br("2026-11-30T18:00"), now)).toEqual(br("2026-12-02T18:00"));
    expect(nextOccurrence("mensal:5", br("2026-12-05T09:00"), br("2026-12-05T11:00"))).toEqual(br("2027-01-05T09:00"));
    // Nobody did Monday's: it moves to today; today's is left alone
    expect(rolledOccurrence("uteis", br("2026-11-30T18:00"), now)).toEqual(br("2026-12-02T18:00"));
    expect(rolledOccurrence("uteis", br("2026-12-02T08:00"), now)).toBeNull();
  });
});

describe("the morning lists", () => {
  const now = br("2026-12-02T08:05");
  const tasks = [
    { title: "Conferir os boletos", assignee: "Camila", dueAt: br("2026-12-02T09:00"), kind: "tarefa", repeat: "uteis" },
    { title: "Ligar para a Porto", assignee: "Camila", dueAt: br("2026-12-02T15:00"), kind: "tarefa", repeat: null },
    { title: "Mandar o contrato", assignee: "Camila", dueAt: br("2026-11-30T18:00"), kind: "tarefa", repeat: null },
    { title: "Fechar comissões", assignee: "Wellington", dueAt: br("2026-12-02T17:00"), kind: "tarefa", repeat: "mensal:2" },
  ];

  it("the group counts the team's routines and lists the partners' in full", () => {
    const text = morningText({ weekly: false, today: "2026-12-02", tasks, meetings: [], now, fullRoutines: ["Wellington"] })!;
    expect(text).toContain("*Camila:*");
    expect(text).toContain("Ligar para a Porto");
    expect(text).toContain("🔁 1 rotina de hoje");
    expect(text).not.toContain("Conferir os boletos");
    expect(text).toContain("🔁 Fechar comissões");
  });

  it("Camila's own list: late, today, routines and her meetings", () => {
    const meetings = [
      { startsAt: br("2026-12-02T14:00"), title: "Camila · Reunião com a Porto", meet: "https://meet.google.com/abc" },
    ];
    const text = memberMorningText({ name: "Camila Souza", weekly: false, today: "2026-12-02", tasks: tasks.slice(0, 3), meetings, now })!;
    expect(text).toMatch(/^\*Bom dia, Camila!\* Seu dia/);
    expect(text).toContain("*Atrasadas:*\n▫️ Mandar o contrato · *atrasada*");
    expect(text).toContain("*Para hoje:*\n▫️ Ligar para a Porto · até hoje às 15:00");
    expect(text).toContain("*Rotinas de hoje:*\n🔁 Conferir os boletos · até hoje");
    expect(text).toContain("Camila · Reunião com a Porto");
    expect(text).not.toContain("Ligar para a Porto · Camila");
  });

  it("nothing for her: no message", () => {
    expect(memberMorningText({ name: "Bruna", weekly: false, today: "2026-12-02", tasks: [], meetings: [], now })).toBeNull();
  });
});

const dbUrl = process.env.TEST_DATABASE_URL;
if (dbUrl) process.env.DATABASE_URL = dbUrl;
process.env.CRON_SECRET = "segredo-de-teste";
process.env.SUPPORT_WA_URL = "https://wa.banneg.app/";
process.env.SUPPORT_WA_ADMIN_TOKEN = "admin";
vi.mock("@/lib/email", async (orig) => ({ ...(await orig<typeof import("@/lib/email")>()), sendEmail: vi.fn(async () => "id1") }));
vi.mock("@/lib/secretary-agenda", () => ({ listAgenda: async () => [] }));

describe.skipIf(!dbUrl)("routines in the database", () => {
  let db: typeof import("@/lib/db").db;
  let sec: typeof import("@/lib/secretary");
  const sent: { number: string; text: string }[] = [];
  const GROUP = { id: "120363009999@g.us", name: "Tarefas Banneg" };

  beforeAll(async () => {
    db = (await import("@/lib/db")).db;
    sec = await import("@/lib/secretary");
    vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => {
      const path = new URL(url).pathname;
      if (path === "/send/text") sent.push(JSON.parse(init.body!));
      if (path === "/instance/status") return Response.json({ instance: { status: "connected" }, status: { connected: true } });
      return Response.json({ ok: true });
    });
  });

  beforeEach(async () => {
    sent.length = 0;
    await db.$executeRawUnsafe('TRUNCATE "User","Setting","Job","SecretaryMessage","SecretaryTask","SecretaryEmail" CASCADE');
    const { sealToken } = await import("@/lib/support");
    await sec.saveSecretary({
      token: sealToken("tok"),
      webhookKey: "k",
      group: GROUP,
      members: [
        { name: "Wellington", phone: "17981600088", email: "", role: "socio" },
        { name: "Camila", phone: "17991110000", email: "", role: "colaborador" },
        { name: "Bruna", phone: "17992220000", email: "", role: "colaborador" },
      ],
    });
  });

  it("done opens the next one; canceled stops; reopened takes the next one back", async () => {
    const t = await db.secretaryTask.create({
      data: { title: "Conferir boletos", assignee: "Camila", assigneePhone: "17991110000", dueAt: br("2026-12-02T09:00"), remindAt: br("2026-12-02T08:45"), repeat: "uteis" },
    });
    const { next } = await sec.setTaskStatus(t.id, "feita", "Camila", br("2026-12-02T09:30"));
    expect(next).toMatchObject({ title: "Conferir boletos", assignee: "Camila", repeat: "uteis", status: "aberta" });
    expect(next!.dueAt).toEqual(br("2026-12-03T09:00"));
    expect(next!.remindAt).toEqual(br("2026-12-03T08:45"));
    await sec.setTaskStatus(t.id, "aberta", "Camila", br("2026-12-02T09:40"));
    expect(await db.secretaryTask.count({ where: { status: "aberta" } })).toBe(1);
    await sec.setTaskStatus(t.id, "cancelada", "Wellington", br("2026-12-02T09:50"));
    expect(await db.secretaryTask.count({ where: { status: "aberta" } })).toBe(0);
  });

  it("at 8h: yesterday's routine moves to today, each collaborator gets her list in private, once", async () => {
    await db.secretaryTask.createMany({
      data: [
        { title: "Conferir boletos", assignee: "Camila", assigneePhone: "17991110000", dueAt: br("2026-12-01T09:00"), repeat: "uteis" },
        { title: "Ligar para a Porto", assignee: "Camila", assigneePhone: "17991110000", dueAt: br("2026-12-02T15:00") },
      ],
    });
    const at = br("2026-12-02T08:03");
    await sec.runSecretaryCron(at);
    await sec.runSecretaryCron(new Date(at.getTime() + 60_000));
    const rolled = await db.secretaryTask.findFirstOrThrow({ where: { repeat: "uteis" } });
    expect(rolled.dueAt).toEqual(br("2026-12-02T09:00"));
    expect(rolled.nudges).toBe(0);
    const mine = sent.filter((m) => m.number === "5517991110000@s.whatsapp.net");
    expect(mine).toHaveLength(1);
    expect(mine[0].text).toContain("Bom dia, Camila!");
    expect(mine[0].text).toContain("🔁 Conferir boletos");
    expect(mine[0].text).toContain("Ligar para a Porto");
    // Bruna has nothing: no message
    expect(sent.some((m) => m.number.startsWith("5517992220000"))).toBe(false);
    // The partners' group gets the day with Camila's routine counted
    const group = sent.find((m) => m.number === GROUP.id)!;
    expect(group.text).toContain("🔁 1 rotina de hoje");
  });

  it("the switch turns the private lists off", async () => {
    await sec.saveSecretary({ teamDaily: false });
    await db.secretaryTask.create({ data: { title: "Ligar", assignee: "Camila", assigneePhone: "17991110000", dueAt: br("2026-12-02T15:00") } });
    await sec.runSecretaryCron(br("2026-12-02T08:03"));
    expect(sent.some((m) => m.number.startsWith("5517991110000"))).toBe(false);
  });
});
