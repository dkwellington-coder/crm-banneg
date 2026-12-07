import { bearerMatches } from "@/lib/auth";
import { portalConversation } from "@/lib/portal-conversation";

/**
 * The WhatsApp conversation of a portal referral, for the store that sent it to follow (read only): GET
 * /api/portal/conversa?ref=portal:<id>. Only the portal's token (PORTAL_LEADS_TOKEN, CRM_TOKEN on its side); the portal
 * asks only for its own user's referrals. 404 lead_nao_encontrado: the referral never became a lead.
 */
export async function GET(request: Request) {
  if (!bearerMatches(request.headers.get("authorization"), process.env.PORTAL_LEADS_TOKEN)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const ref = new URL(request.url).searchParams.get("ref")?.trim() ?? "";
  if (!/^portal:[^\s#]{1,110}$/.test(ref)) return Response.json({ error: "A indicação vem como portal:<id>." }, { status: 400 });
  const conversa = await portalConversation(ref);
  if (!conversa) return Response.json({ error: "lead_nao_encontrado" }, { status: 404 });
  return Response.json(conversa, { headers: { "cache-control": "no-store" } });
}
