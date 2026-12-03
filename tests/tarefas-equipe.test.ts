// Tarefas for the team (Wellington, 2026-12-03): a collaborator with the screen sees and ticks only their own; partners all.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { canTouchPolicy, canTouchTask, policyWhere, taskScopeOf, taskWhere } from "@/lib/task-scope";
import type { SecretaryMember } from "@/lib/secretary";

const dbUrl = process.env.TEST_DATABASE_URL;
if (dbUrl) process.env.DATABASE_URL = dbUrl;

const members: SecretaryMember[] = [
  { name: "Wellington", phone: "17981600088", email: "wellington@banneg.com.br", role: "socio" },
  { name: "Michele", phone: "17991933365", email: "", role: "socio" },
  { name: "Camila", phone: "17991226666", email: "", role: "colaborador" },
  { name: "Laiane", phone: "17992578338", email: "laiane@banneg.com.br", role: "colaborador" },
];

describe("quem vê o quê", () => {
  it("owner and partners see everything, a collaborator only theirs", () => {
    expect(taskScopeOf({ role: "OWNER", name: "Wellington", email: "wellington@banneg.com.br" }, members).all).toBe(true);
    expect(taskScopeOf({ role: "SELLER", name: "Michele Souza", email: "michele@x.com" }, members)).toMatchObject({ all: true, name: "Michele" });
    const camila = taskScopeOf({ role: "SELLER", name: "Camila", email: "camila@banneg.com.br" }, members);
    expect(camila).toMatchObject({ all: false, name: "Camila" });
    // By e-mail even when the login's name differs
    expect(taskScopeOf({ role: "SELLER", name: "Lai", email: "LAIANE@banneg.com.br" }, members)).toMatchObject({ all: false, name: "Laiane" });
    expect(canTouchTask(camila, { assignee: "camila", assigneePhone: null, createdBy: "Jessica" })).toBe(true);
    expect(canTouchTask(camila, { assignee: null, assigneePhone: "17991226666", createdBy: null })).toBe(true);
    expect(canTouchTask(camila, { assignee: "Laiane", assigneePhone: "17992578338", createdBy: "Wellington" })).toBe(false);
    expect(canTouchPolicy(camila, { owner: "Laiane", ownerPhone: null, createdBy: "Laiane" })).toBe(false);
    expect(canTouchPolicy(camila, { owner: "Camila", ownerPhone: null, createdBy: null })).toBe(true);
  });
});

describe.skipIf(!dbUrl)("na lista", () => {
  let db: typeof import("@/lib/db").db;
  beforeAll(async () => {
    db = (await import("@/lib/db")).db;
  });
  beforeEach(async () => {
    await db.$executeRawUnsafe('TRUNCATE "SecretaryTask","SecretaryPolicy" CASCADE');
    await db.secretaryTask.createMany({
      data: [
        { title: "Ligar para o João", assignee: "Camila", assigneePhone: "17991226666" },
        { title: "Cobrar boleto", assignee: "Laiane", createdBy: "Camila" },
        { title: "Enviar proposta", assignee: "Laiane", createdBy: "Wellington" },
        { title: "Sem dono" },
      ],
    });
    const endsAt = new Date(Date.now() + 10 * 86_400_000);
    await db.secretaryPolicy.createMany({
      data: [
        { client: "Ana", endsAt, owner: "Camila" },
        { client: "Bia", endsAt, owner: "Laiane" },
      ],
    });
  });

  it("filters tasks and policies for the collaborator", async () => {
    const camila = taskScopeOf({ role: "SELLER", name: "Camila", email: "camila@banneg.com.br" }, members);
    const tasks = await db.secretaryTask.findMany({ where: taskWhere(camila), orderBy: { title: "asc" } });
    expect(tasks.map((t) => t.title)).toEqual(["Cobrar boleto", "Ligar para o João"]);
    expect((await db.secretaryPolicy.findMany({ where: policyWhere(camila) })).map((p) => p.client)).toEqual(["Ana"]);
    const michele = taskScopeOf({ role: "SELLER", name: "Michele", email: "michele@x.com" }, members);
    expect(await db.secretaryTask.count({ where: taskWhere(michele) })).toBe(4);
    expect(await db.secretaryPolicy.count({ where: policyWhere(michele) })).toBe(2);
  });
});
