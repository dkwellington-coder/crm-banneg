import { db } from "./db";
import { CRM_URL } from "./calendar";
import { sendEmail } from "./email";
import { canCreateInstances, serverOf } from "./support";

/**
 * Wellington, 2026-11-30: "está desconectando o WhatsApp todo dia". The disk of Banneg's own WhatsApp server (Railway)
 * filled up with files; with no space the numbers' keys could not be saved and every number connected by QR code
 * (meetings group, secretary, support) fell at once. The server now cleans itself, and this check, every 5 minutes,
 * warns the owner by e-mail BEFORE the disk is full, at most once a day.
 */
const KEY = "gateway_disk";
export const DISK_WARN_PCT = 80;
const DAY = 24 * 3_600_000;

export type GatewayDisk = { at: string; totalMB: number; freeMB: number; usedPct: number; alertedAt?: string; error?: string };

/** Warn when the disk is 80% used or more, and not warned in the last 24 hours. */
export function diskAlertDue(disk: { usedPct: number }, last: GatewayDisk | null, now: Date) {
  if (disk.usedPct < DISK_WARN_PCT) return false;
  return !last?.alertedAt || now.getTime() - new Date(last.alertedAt).getTime() >= DAY;
}

export function diskAlertText(disk: { totalMB: number; freeMB: number; usedPct: number }) {
  return [
    `O disco do servidor do WhatsApp do Banneg (Railway) está ${disk.usedPct}% cheio: sobram ${disk.freeMB} MB de ${disk.totalMB} MB.`,
    "",
    "Quando ele enche, os números conectados por QR code (grupo de reuniões, secretária Jessica e suporte) caem todos ao mesmo tempo.",
    "O servidor já apaga sozinho os arquivos que têm cópia no Google Drive. Se este aviso voltar, aumente o disco (volume) do serviço no Railway.",
    "",
    `Situação dos números: ${CRM_URL}/suporte/numeros`,
  ].join("\n");
}

export async function getGatewayDisk() {
  return ((await db.setting.findUnique({ where: { key: KEY } }))?.value as GatewayDisk | undefined) ?? null;
}

export async function checkGatewayDisk(now = new Date()) {
  if (!canCreateInstances()) return null;
  const last = await getGatewayDisk();
  const health = await fetch(`${serverOf({ server: null })}/health`, { signal: AbortSignal.timeout(10_000) })
    .then((r) => (r.ok ? (r.json() as Promise<{ disk?: { totalMB: number; freeMB: number; usedPct: number } | null }>) : null))
    .catch(() => null);
  const disk = health?.disk;
  // An older server (before this check) does not say: nothing to compare
  if (!disk) return null;
  const next: GatewayDisk = { at: now.toISOString(), ...disk, ...(last?.alertedAt && { alertedAt: last.alertedAt }) };
  if (diskAlertDue(disk, last, now)) {
    const owners = await db.user.findMany({ where: { role: "OWNER" }, select: { email: true } });
    for (const o of owners) await sendEmail(o.email, `Disco do servidor do WhatsApp ${disk.usedPct}% cheio`, diskAlertText(disk)).catch(() => {});
    next.alertedAt = now.toISOString();
  }
  await db.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: next }, update: { value: next } });
  return next;
}
