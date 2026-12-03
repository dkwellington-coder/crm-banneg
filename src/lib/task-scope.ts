import type { Prisma, SecretaryPolicy, SecretaryTask } from "@prisma/client";
import { memberByName, roleOf, type SecretaryMember } from "./secretary";
import { policyFilter } from "./secretary-portfolio";

/**
 * Tarefas for the team (Wellington, 2026-12-03): whoever has the "Tarefas" screen in Acessos opens it. The owner and the
 * partners (sócios in Jessica's list) see everything; a collaborator sees only their own tasks and policies, as Jessica
 * already does in WhatsApp. The login is matched to her list by e-mail, then by name ("Camila" finds Camila).
 */
export type TaskViewer = { role: string; name: string; email: string };
export type TaskScope = { all: boolean; member: SecretaryMember | null; name: string };

export function taskScopeOf(user: TaskViewer, members: SecretaryMember[]): TaskScope {
  const email = user.email.trim().toLowerCase();
  const member = members.find((m) => email && m.email?.trim().toLowerCase() === email) ?? memberByName(members, user.name);
  const all = user.role === "OWNER" || roleOf(member) === "socio";
  return { all, member, name: member?.name ?? user.name };
}

/** The tasks this person may see and tick: assigned to them (by name or phone) or written by them. */
export function taskWhere(scope: TaskScope): Prisma.SecretaryTaskWhereInput {
  if (scope.all) return {};
  return {
    OR: [
      { assignee: { equals: scope.name, mode: "insensitive" } },
      ...(scope.member?.phone ? [{ assigneePhone: scope.member.phone }] : []),
      { createdBy: { equals: scope.name, mode: "insensitive" } },
    ],
  };
}

export function policyWhere(scope: TaskScope): Prisma.SecretaryPolicyWhereInput {
  return scope.all ? {} : policyFilter(scope.member ?? { name: scope.name, phone: "", email: "" }, false);
}

const same = (a: string | null | undefined, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();

export function canTouchTask(scope: TaskScope, t: Pick<SecretaryTask, "assignee" | "assigneePhone" | "createdBy">) {
  return scope.all || same(t.assignee, scope.name) || same(t.createdBy, scope.name) || (!!scope.member?.phone && t.assigneePhone === scope.member.phone);
}

export function canTouchPolicy(scope: TaskScope, p: Pick<SecretaryPolicy, "owner" | "ownerPhone" | "createdBy">) {
  return scope.all || same(p.owner, scope.name) || same(p.createdBy, scope.name) || (!!scope.member?.phone && p.ownerPhone === scope.member.phone);
}
