// Medidor de uso (Wellington, 2026-12-02: "me mande os custos por franqueado, vamos basear no nosso uso").
import { describe, expect, it } from "vitest";
import { NO_USAGE, addUsage, costUsd, priceOf } from "@/lib/ai-cost";
import { summarizeUsage } from "@/lib/secretary-usage";

describe("what a request costs", () => {
  it("prices by the model that answered, cache reads cheap and cache writes at 1.25x", () => {
    expect(priceOf("claude-opus-5-5-20261101")).toEqual(priceOf("claude-opus-5-5"));
    expect(priceOf("claude-opus-5")).not.toEqual(priceOf("claude-opus-5-5"));
    // Unknown: priced as the default, never zero
    expect(priceOf("outro-modelo").input).toBe(4);
    const u = addUsage(addUsage(NO_USAGE, { input_tokens: 2000, output_tokens: 500, cache_creation_input_tokens: 15000 }), {
      input_tokens: 1000,
      output_tokens: 300,
      cache_read_input_tokens: 15000,
    });
    expect(u).toEqual({ input: 3000, output: 800, cacheRead: 15000, cacheWrite: 15000 });
    // 3000x4 + 800x20 + 15000x0.2 + 15000x5 = 12000 + 16000 + 3000 + 75000 = 106000 / 1M
    expect(costUsd("claude-opus-5-5", u)).toBeCloseTo(0.106, 6);
    expect(costUsd("claude-sonnet-5-5", u)).toBeCloseTo(0.053, 6);
  });

  it("sums the month by person, people from outside together, and projects the month", () => {
    const rows = [
      { person: "Wellington", phone: "17981600088", role: "socio", costUsd: 0.1 },
      { person: "Wellington", phone: "17981600088", role: "socio", costUsd: 0.2 },
      { person: "Camila", phone: "17991226666", role: "colaborador", costUsd: 0.05 },
      { person: "Lead", phone: "11999990000", role: "fora", costUsd: 0.05 },
    ];
    const s = summarizeUsage(rows, new Date("2026-12-10T15:00:00Z"));
    expect(s.requests).toBe(4);
    expect(s.total).toBeCloseTo(0.4);
    expect(s.people[0]).toMatchObject({ person: "Wellington", requests: 2 });
    expect(s.people.find((p) => p.role === "fora")).toMatchObject({ person: "Outros (fora da equipe)", requests: 1 });
    // 0.4 in 10 days → 31 days
    expect(s.projected).toBeCloseTo(1.24);
  });
});
