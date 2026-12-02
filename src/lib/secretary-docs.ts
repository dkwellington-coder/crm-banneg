import Anthropic, { toFile } from "@anthropic-ai/sdk";
import { CRM_URL } from "./calendar";
import { NO_USAGE, addUsage, costUsd, type Usage } from "./ai-cost";
import { db } from "./db";
import { getSecretary, secretaryMedia, secretarySend, secretarySendFile } from "./secretary";
import { driveFileToSend } from "./secretary-drive";

/**
 * Documentos prontos (Wellington, 2026-12-02: "vamos por mais funcionalidades na secretária, com skills do Claude"):
 * a proposal in PDF, a quote comparison spreadsheet, a short deck for the client, a Word document. One Claude call with
 * Anthropic's document skills (pdf, xlsx, pptx, docx) in a code-execution container: the brief and the files the
 * person sent go in, the finished file comes out and goes to the WhatsApp chat.
 */

export type DocKind = "pdf" | "planilha" | "apresentacao" | "word";

const SKILL: Record<DocKind, string> = { pdf: "pdf", planilha: "xlsx", apresentacao: "pptx", word: "docx" };
const EXT: Record<DocKind, string> = { pdf: "pdf", planilha: "xlsx", apresentacao: "pptx", word: "docx" };
export const DOC_MIME: Record<DocKind, string> = {
  pdf: "application/pdf",
  planilha: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  apresentacao: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  word: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export const DOC_KINDS = Object.keys(SKILL) as DocKind[];

// Long work (a deck, a big spreadsheet) may pause; she continues it in the same container this many times, while time is left
const MAX_ROUNDS = 6;
const TIME_BUDGET_MS = 200_000;

/** The Banneg look and rules every document follows (the Marketing guide, condensed). */
export function brandBrief(kind: DocKind) {
  return `Você faz documentos para o Banneg (Banco de Negócios), franquia de seguros, consórcios e crédito desde 2008. Padrão visual e de texto obrigatório:
- Cores: azul abissal #000314 (fundos e títulos), dourado imperial #E2B124 (destaques, linhas, cabeçalho de tabela), marfim #F4EFE3 (fundos claros), branco. Nada de outras cores fortes.
- Fontes: títulos em uma serifada elegante (Lora, Georgia ou parecida), texto em sans-serif limpa (Montserrat, Arial ou parecida).
- O logo vai no topo, pequeno, à esquerda ou centralizado: banneg-logo.png (dourado) sobre fundo azul, banneg-logo-azul.png sobre fundo claro.${kind === "planilha" ? " Na planilha, pode ficar sem logo: cabeçalho azul abissal com texto branco, linha de destaque em dourado claro, valores em R$ com 2 casas, colunas largas o bastante, filtros ligados e a primeira linha congelada. Se for comparativo, a melhor opção de cada linha em negrito e uma aba 'Resumo' com a recomendação." : ""}
- "Banneg" é sempre masculino: "o Banneg", "do Banneg", "no Banneg".
- Português do Brasil, frases curtas e claras. Nunca invente valor, cobertura, taxa ou prazo: use só o que está no pedido e nos arquivos. Se faltar um dado, deixe o campo como "a confirmar".
- Nunca prometa contemplação, aprovação de crédito ou renda. Consórcio não tem juros: tem taxa de administração.
- No rodapé: "Banneg · Banco de Negócios · banneg.com.br" e a data de hoje. Valores e condições sujeitos à análise e à aceitação da seguradora ou da administradora.
Entregue UM arquivo .${EXT[kind]} pronto, com um nome curto em português. Só sai do container o que estiver na pasta $OUTPUT_DIR (cada comando bash tem a sua): no mesmo comando que gera o arquivo final, copie-o para lá, por exemplo \`python /tmp/gera.py && cp /tmp/proposta.${EXT[kind]} "$OUTPUT_DIR/" && ls "$OUTPUT_DIR"\`. Copie só o arquivo final, não rascunhos. Depois responda em uma linha o que fez.`;
}

export type DocAttachment = { name: string; mime: string; data: Buffer };
export type DocResult = { name: string; mime: string; data: Buffer; usage: Usage; model: string; calls: number; costUsd: number; note: string };

let client: Anthropic | null = null;

/** The two monograms, from the CRM's own public folder (gold for dark backgrounds, blue for light ones). */
async function logos(): Promise<DocAttachment[]> {
  const out: DocAttachment[] = [];
  for (const [file, name] of [
    ["monograma-dourado.png", "banneg-logo.png"],
    ["monograma-azul.png", "banneg-logo-azul.png"],
  ]) {
    const res = await fetch(`${CRM_URL}/brand/${file}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (res?.ok) out.push({ name, mime: "image/png", data: Buffer.from(await res.arrayBuffer()) });
  }
  return out;
}

/** The file ids the code execution produced (the newest last). */
/** Every file id the tool results carry (bash outputs, and any other result shape that names a file). */
export function outputFileIds(content: Anthropic.Beta.BetaContentBlock[]) {
  const ids: string[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "file_id" && typeof x === "string") ids.push(x);
        else walk(x);
      }
    }
  };
  for (const block of content) if (block.type.endsWith("_tool_result")) walk((block as { content?: unknown }).content);
  return [...new Set(ids)];
}

const textOf = (blocks: Anthropic.Beta.BetaContentBlock[]) =>
  blocks
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join(" ")
    .trim();

/** What the answer held, for the error when no file came back: "text×2, bash_code_execution_tool_result×5". */
function shapeOf(blocks: Anthropic.Beta.BetaContentBlock[]) {
  const n = new Map<string, number>();
  for (const b of blocks) n.set(b.type, (n.get(b.type) ?? 0) + 1);
  return [...n].map(([t, c]) => `${t}×${c}`).join(", ");
}

export async function makeDocument(opts: { kind: DocKind; title: string; brief: string; attachments: DocAttachment[]; model: string }): Promise<DocResult> {
  client ??= new Anthropic();
  const api = client;
  const uploaded: string[] = [];
  try {
    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    const brand = await logos();
    const files = [...brand, ...opts.attachments];
    for (const f of files) {
      const up = await api.files.upload({ file: await toFile(f.data, f.name, { type: f.mime }) });
      uploaded.push(up.id);
      content.push({ type: "container_upload", file_id: up.id });
      // Pictures and PDFs also go in to be seen (scanned quotes, photos of documents)
      if (!f.name.startsWith("banneg-logo") && /^image\/(jpeg|png|gif|webp)$/.test(f.mime) && f.data.length <= 5 * 1024 * 1024)
        content.push({ type: "image", source: { type: "base64", media_type: f.mime as "image/jpeg", data: f.data.toString("base64") } });
      if (f.mime === "application/pdf" && f.data.length <= 10 * 1024 * 1024)
        content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data.toString("base64") }, title: f.name });
    }
    const listed = opts.attachments.map((f) => `- ${f.name}`).join("\n");
    content.push({
      type: "text",
      text: `Documento: ${opts.title}\nTipo: ${opts.kind}\n\nArquivos enviados (estão no container):\n${listed || "(nenhum)"}\n\nPedido:\n${opts.brief}`,
    });

    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content }];
    let usage = NO_USAGE;
    let model = opts.model;
    let containerId: string | null = null;
    let last: Anthropic.Beta.BetaMessage | null = null;
    let calls = 0;
    const seen: Anthropic.Beta.BetaContentBlock[] = [];
    let note: string | undefined;
    let nudged = false;
    const started = Date.now();
    const ids: string[] = [];
    for (let round = 0; round < MAX_ROUNDS && Date.now() - started < TIME_BUDGET_MS; round++) {
      // Streamed: the SDK refuses a plain call with this many output tokens (it could pass 10 minutes)
      last = await api.beta.messages
        .stream({
          model: opts.model,
          max_tokens: 32000,
          betas: ["code-execution-2025-08-25", "skills-2025-10-02"],
          system: brandBrief(opts.kind),
          container: { ...(containerId ? { id: containerId } : {}), skills: [{ type: "anthropic", skill_id: SKILL[opts.kind], version: "latest" }] },
          tools: [{ type: "code_execution_20250825", name: "code_execution" }],
          messages,
        })
        .finalMessage();
      calls++;
      usage = addUsage(usage, last.usage);
      model = last.model || model;
      containerId = last.container?.id ?? containerId;
      ids.push(...outputFileIds(last.content));
      seen.push(...last.content);
      if (last.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: last.content });
        continue;
      }
      note ??= textOf(last.content);
      // Done but nothing came out: the file was saved outside $OUTPUT_DIR. One more turn in the same container to copy it.
      if (ids.length || nudged || !containerId || last.stop_reason !== "end_turn") break;
      nudged = true;
      messages.push({ role: "assistant", content: last.content });
      messages.push({ role: "user", content: `Nenhum arquivo saiu: só sai o que está em $OUTPUT_DIR. Copie agora o arquivo .${EXT[opts.kind]} final para lá num comando bash, por exemplo cp /caminho/arquivo.${EXT[opts.kind]} "$OUTPUT_DIR/" && ls "$OUTPUT_DIR". Não refaça o documento.` });
    }
    note ??= textOf(last?.content ?? []);
    // The file of the asked kind, the last one written
    for (const id of ids.reverse()) {
      const meta = await api.files.retrieveMetadata(id);
      if (!meta.filename.toLowerCase().endsWith(`.${EXT[opts.kind]}`)) continue;
      const res = await api.files.download(id);
      const data = Buffer.from(await res.arrayBuffer());
      await api.files.delete(id).catch(() => {});
      return { name: meta.filename, mime: DOC_MIME[opts.kind], data, usage, model, calls, costUsd: costUsd(model, usage), note };
    }
    const why = `arquivos ${ids.length}, rodadas ${calls}, parou em ${last?.stop_reason ?? "?"}, blocos: ${shapeOf(seen)}`;
    throw Object.assign(new Error(`O documento não saiu (${why})${note ? `: ${note.slice(0, 300)}` : "."}`), { usage, model, calls });
  } finally {
    for (const id of uploaded) await api.files.delete(id).catch(() => {});
  }
}

// ---------- The job: she answers "estou fazendo" and the file arrives a few minutes later ----------

export type DocJob = {
  chatId: string;
  // Where the file goes (this chat, the group, someone)
  to: string;
  kind: DocKind;
  title: string;
  brief: string;
  mediaIds: string[];
  driveIds: string[];
  driveAll: boolean;
  person: string | null;
  phone: string | null;
  role: string;
  model: string;
};

const EXT_OF: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf", "text/csv": "csv" };

/** The files the person pointed at: sent in the chat (midia_id) or in the Drive (arquivo_id). */
async function attachmentsOf(job: DocJob): Promise<DocAttachment[]> {
  const s = await getSecretary();
  const out: DocAttachment[] = [];
  for (const id of job.mediaIds.slice(0, 10)) {
    const msg = await db.secretaryMessage.findUnique({ where: { id } });
    if (!msg?.externalId) continue;
    const file = await secretaryMedia(msg.externalId, s);
    const ext = Object.entries({ ...EXT_OF, ...Object.fromEntries(Object.entries(DOC_MIME).map(([k, m]) => [m, EXT[k as DocKind]])) }).find(([m]) => m === file.mime)?.[1] ?? "bin";
    const given = msg.body.replace(/^\[[^\]]*\]\s*/, "").trim();
    const name = /\.[a-z0-9]{2,5}$/i.test(given) ? given : `${msg.kind ?? "arquivo"}-${out.length + 1}.${ext}`;
    out.push({ name: name.replace(/[\\/:*?"<>|]+/g, " ").slice(0, 80), mime: file.mime, data: file.data });
  }
  for (const id of job.driveIds.slice(0, 5)) {
    const f = await driveFileToSend(id, { all: job.driveAll });
    if (f.data) out.push({ name: f.name, mime: f.mime, data: f.data });
  }
  return out;
}

async function record(job: DocJob, model: string, calls: number, usage: Usage) {
  if (!calls) return;
  await db.secretaryUsage
    .create({
      data: {
        chatId: job.chatId,
        person: job.person,
        phone: job.phone,
        role: job.role,
        model,
        calls,
        input: usage.input,
        output: usage.output,
        cacheRead: usage.cacheRead,
        cacheWrite: usage.cacheWrite,
        costUsd: costUsd(model, usage),
      },
    })
    .catch((e: Error) => console.error("Secretária: uso do documento não registrado", e.message));
}

/** The job "secretaria.documento": makes the file and sends it; a failure is told in the chat, never retried (it costs). */
export async function runDocumentJob(job: DocJob) {
  const s = await getSecretary();
  try {
    const doc = await makeDocument({ kind: job.kind, title: job.title, brief: job.brief, attachments: await attachmentsOf(job), model: job.model });
    await record(job, doc.model, doc.calls, doc.usage);
    await secretarySendFile(job.to, { name: doc.name, mime: doc.mime, data: doc.data }, `📄 ${job.title}`, s);
    return `Documento enviado: ${doc.name} (US$ ${doc.costUsd.toFixed(2)})`;
  } catch (e) {
    const err = e as Error & { usage?: Usage; model?: string; calls?: number };
    if (err.usage) await record(job, err.model ?? job.model, err.calls ?? 1, err.usage);
    await secretarySend(job.chatId, `Não consegui terminar o documento "${job.title}" 😕 ${err.message.slice(0, 300)}\nSe quiser, me peça de novo com mais detalhes.`, s).catch(() => {});
    return `Documento falhou: ${err.message.slice(0, 300)}`;
  }
}
