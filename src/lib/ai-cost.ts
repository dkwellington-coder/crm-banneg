/**
 * What a Claude call costs (Wellington, 2026-12-02: "me mande os custos por franqueado, vamos basear no nosso uso").
 * US$ per million tokens, from Anthropic's price list; a 5-minute cache write is 1.25x the input price.
 * A model not listed is priced as Claude Opus 5.5 (the default), so the meter never shows zero.
 */
type Price = { input: number; output: number; cacheRead: number };

const PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
};

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

export const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** "claude-opus-5-5-20261101" → the listed model it belongs to. */
export function priceOf(model: string): Price {
  const key = Object.keys(PRICES)
    .sort((a, b) => b.length - a.length)
    .find((k) => model.startsWith(k));
  return PRICES[key ?? "claude-opus-5-5"];
}

/** The usage block of a response, added to what the turn already spent. */
export function addUsage(sum: Usage, u: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | null | undefined): Usage {
  return {
    input: sum.input + (u?.input_tokens ?? 0),
    output: sum.output + (u?.output_tokens ?? 0),
    cacheRead: sum.cacheRead + (u?.cache_read_input_tokens ?? 0),
    cacheWrite: sum.cacheWrite + (u?.cache_creation_input_tokens ?? 0),
  };
}

export function costUsd(model: string, u: Usage) {
  const p = priceOf(model);
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.input * 1.25) / 1_000_000;
}

// The dollar the screens convert with (change with DOLAR_BRL in Vercel)
export const DOLLAR_BRL = Number(process.env.DOLAR_BRL) || 5.5;

export const brl = (usd: number) => (usd * DOLLAR_BRL).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
