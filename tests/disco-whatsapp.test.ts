// Wellington, 2026-11-30: "está desconectando o WhatsApp todo dia". The WhatsApp server's disk filled up and every
// number connected by QR code fell. The owner is now warned by e-mail before it fills up, at most once a day.
import { describe, expect, it } from "vitest";
import { DISK_WARN_PCT, diskAlertDue, diskAlertText } from "@/lib/gateway-disk";

const now = new Date("2026-11-30T21:00:00Z");

describe("warning before the WhatsApp server's disk fills up", () => {
  it("warns from 80% used", () => {
    expect(DISK_WARN_PCT).toBe(80);
    expect(diskAlertDue({ usedPct: 79 }, null, now)).toBe(false);
    expect(diskAlertDue({ usedPct: 80 }, null, now)).toBe(true);
  });

  it("at most once a day", () => {
    const last = { at: "", totalMB: 500, freeMB: 50, usedPct: 90, alertedAt: "2026-11-30T09:00:00Z" };
    expect(diskAlertDue({ usedPct: 95 }, last, now)).toBe(false);
    expect(diskAlertDue({ usedPct: 95 }, last, new Date("2026-12-01T09:00:00Z"))).toBe(true);
  });

  it("says how full, what falls and what to do", () => {
    const text = diskAlertText({ totalMB: 500, freeMB: 40, usedPct: 92 });
    expect(text).toContain("92% cheio");
    expect(text).toContain("sobram 40 MB de 500 MB");
    expect(text).toContain("grupo de reuniões, secretária Jessica e suporte");
    expect(text).toContain("/suporte/numeros");
  });
});
