import { describe, expect, it } from "vitest";
import { nextDelay } from "@/components/LiveRefresh";

describe("tela aberta sem F5: ritmo das perguntas ao servidor", () => {
  it("pergunta a cada 4 s enquanto alguém usa a tela", () => {
    expect(nextDelay(0)).toBe(4_000);
    expect(nextDelay(119_000)).toBe(4_000);
  });
  it("vai mais devagar quando ninguém mexe na tela", () => {
    expect(nextDelay(2 * 60_000)).toBe(15_000);
    expect(nextDelay(10 * 60_000)).toBe(30_000);
    expect(nextDelay(8 * 3600_000)).toBe(30_000);
  });
});
