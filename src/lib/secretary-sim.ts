/**
 * Simulações (Wellington, 2026-12-02): consórcio and financing, done by the CRM with plain math so the numbers are
 * exact and the same every time. The rates come from the person or the Consórcios guide, never invented; every result
 * is marked "ilustrativa", as the guide asks.
 */

export const SIM_NOTE = "Simulação ilustrativa. Valores, taxas e prazos variam conforme o grupo e a administradora.";
export const FIN_NOTE = "Simulação ilustrativa. Taxa, prazo e aprovação sujeitos à análise de crédito da instituição.";

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\u00a0/g, " ");
const pct = (n: number) => `${n.toLocaleString("pt-BR", { maximumFractionDigits: 4 })}%`;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** "R$ 50.000,00", "50 mil", "1,5 mi", "50000" → number. */
export function money(v: unknown): number {
  if (typeof v === "number") return v;
  let s = String(v ?? "").trim().toLowerCase().replace(/r\$\s*/, "");
  let mult = 1;
  if (/\s*(mi|milh[aãoõ]+e?s?)$/.test(s)) mult = 1_000_000;
  else if (/\s*(mil|k)$/.test(s)) mult = 1_000;
  s = s.replace(/\s*(mi|milh[aãoõ]+e?s?|mil|k)$/, "").trim();
  // Brazilian 1.234.567,89; plain 1234.5 stays a decimal point
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n * mult : NaN;
}

/** "20", "20%", "1,5" → 20, 20, 1.5 (percent). */
export function percent(v: unknown): number {
  if (typeof v === "number") return v;
  const s = String(v ?? "").replace("%", "").replace(",", ".").trim();
  return s ? Number(s) : NaN;
}

export type ConsorcioInput = {
  carta: number;
  prazo: number;
  // Over the whole term, in % of the credit
  taxaAdm: number;
  fundoReserva?: number;
  // Monthly, in % of the credit
  seguroMensal?: number;
  meiaParcela?: boolean;
};

export function simulateConsorcio(i: ConsorcioInput) {
  if (!(i.carta > 0)) throw new Error("Informe o valor da carta de crédito.");
  if (!(i.prazo >= 1 && i.prazo <= 420)) throw new Error("Informe o prazo em meses (1 a 420).");
  if (!(i.taxaAdm >= 0 && i.taxaAdm <= 100)) throw new Error("Informe a taxa de administração do grupo (em % do crédito, no prazo todo). Se não souber, veja no guia de Consórcios ou pergunte.");
  const fundo = i.fundoReserva ?? 0;
  const seguro = i.seguroMensal ?? 0;
  const base = (i.carta * (1 + i.taxaAdm / 100 + fundo / 100)) / i.prazo;
  const insurance = (i.carta * seguro) / 100;
  const parcela = round2(base + insurance);
  const total = round2(parcela * i.prazo);
  return {
    parcela,
    meia: i.meiaParcela ? round2(parcela / 2) : null,
    total,
    custo: round2(total - i.carta),
    custoPct: round2(((total - i.carta) / i.carta) * 100),
    seguroMes: round2(insurance),
  };
}

export function consorcioText(i: ConsorcioInput) {
  const r = simulateConsorcio(i);
  return [
    `*Consórcio · carta de ${brl(i.carta)} em ${i.prazo} meses*`,
    `Taxa de administração ${pct(i.taxaAdm)}${i.fundoReserva ? ` · fundo de reserva ${pct(i.fundoReserva)}` : ""}${i.seguroMensal ? ` · seguro ${pct(i.seguroMensal)} ao mês` : ""}`,
    `Parcela: *${brl(r.parcela)}*`,
    r.meia !== null ? `Meia parcela até a contemplação: *${brl(r.meia)}* (depois, conforme as regras do grupo)` : null,
    `Total no prazo: ${brl(r.total)} (custo de ${brl(r.custo)}, ${pct(r.custoPct)} do crédito, sem juros)`,
    `Crédito e parcela corrigidos pelo índice do grupo.`,
    `_${SIM_NOTE}_`,
  ]
    .filter(Boolean)
    .join("\n");
}

export type FinanciamentoInput = {
  valor: number;
  entrada?: number;
  // Monthly, in %
  taxaMensal: number;
  prazo: number;
  sistema?: "price" | "sac";
};

export function simulateFinanciamento(i: FinanciamentoInput) {
  const entrada = i.entrada ?? 0;
  const pv = i.valor - entrada;
  if (!(i.valor > 0)) throw new Error("Informe o valor do bem.");
  if (!(pv > 0)) throw new Error("A entrada é maior que o valor do bem.");
  if (!(i.prazo >= 1 && i.prazo <= 420)) throw new Error("Informe o prazo em meses (1 a 420).");
  if (!(i.taxaMensal >= 0 && i.taxaMensal <= 20)) throw new Error("Informe a taxa de juros ao mês (em %). Se tiver só a anual, converta: (1 + anual)^(1/12) − 1.");
  const r = i.taxaMensal / 100;
  if ((i.sistema ?? "price") === "sac") {
    const amort = pv / i.prazo;
    const first = amort + pv * r;
    const last = amort + amort * r;
    // Interest falls linearly: r × amort × (n + (n−1) + … + 1)
    const juros = r * amort * ((i.prazo * (i.prazo + 1)) / 2);
    return { financiado: round2(pv), primeira: round2(first), ultima: round2(last), total: round2(pv + juros), juros: round2(juros) };
  }
  const pmt = r === 0 ? pv / i.prazo : (pv * r) / (1 - Math.pow(1 + r, -i.prazo));
  const total = pmt * i.prazo;
  return { financiado: round2(pv), primeira: round2(pmt), ultima: round2(pmt), total: round2(total), juros: round2(total - pv) };
}

export function financiamentoText(i: FinanciamentoInput) {
  const r = simulateFinanciamento(i);
  const sac = i.sistema === "sac";
  const anual = (Math.pow(1 + i.taxaMensal / 100, 12) - 1) * 100;
  return [
    `*Financiamento · ${brl(i.valor)}${i.entrada ? ` com entrada de ${brl(i.entrada)}` : ""} em ${i.prazo} meses (${sac ? "SAC" : "Price"})*`,
    `Juros de ${pct(i.taxaMensal)} ao mês (${pct(round2(anual))} ao ano) · financiado ${brl(r.financiado)}`,
    sac ? `Primeira parcela: *${brl(r.primeira)}* · última: ${brl(r.ultima)} (caem todo mês)` : `Parcela fixa: *${brl(r.primeira)}*`,
    `Total pago: ${brl(r.total)}, dos quais *${brl(r.juros)} de juros*`,
    `_${FIN_NOTE}_`,
  ].join("\n");
}

/** The same purchase by consórcio and by financing, side by side. */
export function compareText(c: ConsorcioInput, f: FinanciamentoInput) {
  const a = simulateConsorcio(c);
  const b = simulateFinanciamento(f);
  const paid = b.total + (f.entrada ?? 0);
  return [
    consorcioText(c),
    "",
    financiamentoText(f),
    "",
    `*Comparando:* no consórcio o custo é ${brl(a.custo)} (taxa de administração, sem juros); no financiamento são ${brl(b.juros)} de juros. Diferença: ${brl(Math.abs(b.juros - a.custo))} ${b.juros > a.custo ? "a favor do consórcio" : "a favor do financiamento"}.`,
    `No financiamento o bem vem na hora (total pago ${brl(paid)}); no consórcio, quando for contemplado, por sorteio ou lance, sem data garantida.`,
  ].join("\n");
}
