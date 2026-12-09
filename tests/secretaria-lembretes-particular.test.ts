// Reminders go back to the private chat where they were asked; the partners' group keeps only the joint tasks
// (Wellington, 2026-12-09).
import { describe, expect, it } from "vitest";
import { DEFAULT_SECRETARY, partnerPrivate, taskChat, type SecretarySettings } from "@/lib/secretary";

const GROUP = "120363009999@g.us";
const s: SecretarySettings = {
  ...DEFAULT_SECRETARY,
  group: { id: GROUP, name: "Tarefas Banneg" },
  members: [
    { name: "Wellington", phone: "17981600088", email: "", role: "socio" },
    { name: "Michele", phone: "17991933365", email: "", role: "socio" },
    { name: "Camila", phone: "17991226666", email: "", role: "colaborador" },
  ],
};
const task = (t: Partial<{ assignee: string | null; assigneePhone: string | null; chatId: string | null; createdBy: string | null }>) => ({
  assignee: null,
  assigneePhone: null,
  chatId: null,
  createdBy: null,
  ...t,
});

describe("para onde vai o lembrete", () => {
  it("a partner's own reminder asked in private goes back to that private chat, not to the group", () => {
    const t = task({ assignee: "Michele", assigneePhone: "17991933365", createdBy: "Michele", chatId: "167632691011755@lid" });
    expect(taskChat(s, t)).toBe("167632691011755@lid");
    expect(partnerPrivate(s, t)).toBe(true);
  });

  it("a task given in private to someone else goes to that person in private", () => {
    const t = task({ assignee: "Michele", assigneePhone: "17991933365", createdBy: "Wellington", chatId: "180470398595198@lid" });
    expect(taskChat(s, t)).toBe("5517991933365@s.whatsapp.net");
  });

  it("joint tasks noted in the group stay in the group; a collaborator is always chased in private", () => {
    expect(taskChat(s, task({ assignee: "Wellington", assigneePhone: "17981600088", createdBy: "Wellington", chatId: GROUP }))).toBe(GROUP);
    expect(partnerPrivate(s, task({ assignee: "Wellington", chatId: GROUP }))).toBe(false);
    expect(taskChat(s, task({ assignee: "Camila", assigneePhone: "17991226666", createdBy: "Wellington", chatId: GROUP }))).toBe("5517991226666@s.whatsapp.net");
  });

  it("made on the CRM screen stays as before: the group for partners, private for a collaborator", () => {
    expect(taskChat(s, task({ assignee: "Michele", createdBy: "Wellington" }))).toBe(GROUP);
    expect(taskChat(s, task({ createdBy: "Wellington" }))).toBe(GROUP);
    // Asked in private by someone outside the list: back to that chat, or to the partner it was given to
    expect(taskChat(s, task({ assignee: "Wellington", createdBy: "Vinícius", chatId: "54971387138243@lid" }))).toBe("5517981600088@s.whatsapp.net");
    expect(taskChat(s, task({ createdBy: "Fulano", chatId: "54971387138243@lid" }))).toBe("54971387138243@lid");
  });
});
