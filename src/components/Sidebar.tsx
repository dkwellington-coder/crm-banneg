"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Bot, CalendarDays, ClipboardList, Columns3, FlaskConical, Headset, KeyRound, ListTodo, LayoutDashboard, LogOut, Menu, MessageCircle, Palette, Plug, Settings, Target, X, type LucideIcon } from "lucide-react";
import { logoutAction } from "@/app/actions";
import { LEAD_AREAS, type Area } from "@/lib/areas";
import { AlertBell, AlertToasts, Badge, useTeamAlerts } from "./Alerts";
import { ThemeToggle } from "./ThemeToggle";

type Item = { href: string; label: string; icon: LucideIcon; match?: string[]; area?: Area };

const ALL_ITEMS: Item[] = [
  { href: "/funil", label: "Funil", icon: Columns3, match: ["/leads", "/funis"], area: "funil" },
  { href: "/conversas", label: "Conversas", icon: MessageCircle, area: "conversas" },
  { href: "/agenda", label: "Agenda", icon: CalendarDays, area: "agenda" },
  { href: "/metas", label: "Metas", icon: Target, area: "metas" },
  { href: "/painel", label: "Painel", icon: LayoutDashboard, area: "painel" },
  { href: "/simulador", label: "Simulador", icon: FlaskConical, area: "simulador" },
  // Last, so the owner's phone bar stays as it was; for the business manager it is the only screen
  { href: "/reunioes", label: "Reuniões", icon: ClipboardList, area: "reunioes" },
  { href: "/suporte", label: "Suporte", icon: Headset, area: "suporte" },
  { href: "/artes", label: "Artes", icon: Palette, area: "artes" },
  // The owner's own (no area): his secretary in the WhatsApp group
  { href: "/secretaria", label: "Secretária", icon: Bot },
  // Her tasks as a short checklist: whoever has "Tarefas" in Acessos (a collaborator sees only theirs)
  { href: "/tarefas", label: "Tarefas", icon: ListTodo, area: "tarefas" },
];
const ALL_SETUP: Item[] = [
  { href: "/integracoes", label: "Integrar", icon: Plug, area: "integracoes" },
  { href: "/configuracoes", label: "Ajustes", icon: Settings, area: "configuracoes" },
  { href: "/acessos", label: "Acessos", icon: KeyRound },
];
// On the phone the bar at the bottom has room for four; the rest open from "Mais"
const PHONE_BAR = 4;

export function Sidebar({ areas, owner }: { areas: Area[]; owner: boolean }) {
  // Only what this person can open; Acessos (no area) is the owner's
  const allowed = (i: Item) => (i.area ? areas.includes(i.area) : owner);
  const ITEMS = ALL_ITEMS.filter(allowed);
  const SETUP = ALL_SETUP.filter(allowed);
  const path = usePathname();
  const router = useRouter();
  const [more, setMore] = useState(false);
  // Opening a page from "Mais" closes the list
  const [shownPath, setShownPath] = useState(path);
  if (path !== shownPath) {
    setShownPath(path);
    setMore(false);
  }
  // Something new arrived: the funnel and the inbox on screen refresh by themselves
  const alerts = useTeamAlerts(() => {
    if (["/funil", "/conversas", "/painel"].some((p) => path.startsWith(p))) router.refresh();
  });
  const fresh = alerts.data?.newLeads ?? 0;
  const waiting = alerts.data?.waiting ?? 0;
  const meetings = alerts.data?.meetings ?? 0;

  // "(3) BANNEG CRM" in the browser tab, so the alert shows even with another tab open
  useEffect(() => {
    const total = fresh + waiting + meetings;
    const apply = () => {
      // Mid-navigation the title can be empty for a moment. "(3) " would read back as "(3)" (the browser
      // trims it), never match, and set it again forever, freezing the tab: so never leave the name empty.
      const base = document.title.replace(/^\(\d+\+?\)\s*/, "").trim() || "BANNEG CRM";
      const want = total ? `(${total > 99 ? "99+" : total}) ${base}` : base;
      if (document.title !== want) document.title = want;
    };
    apply();
    // Navigating or refreshing the page puts the plain title back: add the count again
    const watch = new MutationObserver(apply);
    watch.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => watch.disconnect();
  }, [fresh, waiting, meetings, path]);

  const badges: Record<string, { count: number; title: string }> = {
    "/funil": {
      count: fresh + waiting + meetings,
      title: `${waiting} esperando resposta, ${meetings} com reunião marcada e ${fresh} lead(s) novo(s) sem IA`,
    },
    "/conversas": { count: waiting, title: `${waiting} esperando resposta de uma pessoa` },
  };
  const isActive = (i: Item) => path.startsWith(i.href) || !!i.match?.some((m) => path.startsWith(m));
  const item = (i: Item, phone = false) => {
    const active = isActive(i);
    const Icon = i.icon;
    const badge = badges[i.href];
    const alert = !!badge?.count && !active;
    return (
      <Link
        key={i.href}
        href={i.href}
        className={`group flex flex-col items-center gap-1 rounded-xl text-[11px] font-medium transition ${phone ? "min-w-0 flex-1 px-1 py-1.5" : "px-2 py-2.5"} ${
          active ? "bg-brand text-white" : alert ? "bg-red-600 text-white" : "text-slate-500 hover:bg-brand-soft hover:text-brand"
        }`}
      >
        <span className="relative">
          <Icon size={20} strokeWidth={active ? 2.2 : 1.8} className={active ? "text-gold dark:text-current" : undefined} />
          {badge && <Badge count={badge.count} title={badge.title} />}
        </span>
        {i.label}
      </Link>
    );
  };
  // "Sair" lives in Ajustes: whoever has no Ajustes gets it in the menu
  const signOut = !areas.includes("configuracoes") && (
    <form action={logoutAction} className="contents">
      <button className="flex w-full flex-col items-center gap-1 rounded-xl px-2 py-2.5 text-[11px] font-medium text-slate-500 transition hover:bg-brand-soft hover:text-brand">
        <LogOut size={20} strokeWidth={1.8} />
        Sair
      </button>
    </form>
  );
  // Alerts are about leads: whoever works no lead (only Reuniões) gets no bell
  const bell = areas.some((a) => LEAD_AREAS.includes(a)) && <AlertBell sound={alerts.sound} permission={alerts.permission} onClick={alerts.toggle} />;
  const rest = [...ITEMS.slice(PHONE_BAR), ...SETUP];
  const restActive = rest.some(isActive);
  return (
    <>
      <nav className="flex w-[88px] shrink-0 flex-col gap-1 border-r border-slate-200 bg-white p-2 max-md:hidden">
        <Link href="/funil" className="mb-5 mt-3 flex justify-center" title="BANNEG CRM">
          <Image src="/brand/monograma-azul.png" alt="BANNEG" width={44} height={23} priority className="dark:hidden" />
          <Image src="/brand/monograma-dourado.png" alt="BANNEG" width={44} height={23} priority className="hidden dark:block" />
        </Link>
        {ITEMS.map((i) => item(i))}
        <div className="mt-auto space-y-1">
          <ThemeToggle />
          {bell}
          {SETUP.map((i) => item(i))}
          {signOut}
        </div>
      </nav>

      {/* Phone: the main pages in a bar at the bottom, within reach of the thumb */}
      <nav className="relative shrink-0 border-t border-slate-200 bg-white px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 md:hidden">
        {more && (
          <>
            <button type="button" aria-label="Fechar" onClick={() => setMore(false)} className="fixed inset-0 z-40 cursor-default bg-black/30" />
            <div className="absolute inset-x-2 bottom-full z-50 mb-2 grid grid-cols-3 gap-1 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl">
              {rest.map((i) => item(i))}
              <ThemeToggle />
              {bell}
              {signOut}
            </div>
          </>
        )}
        <div className="flex gap-1">
          {ITEMS.slice(0, PHONE_BAR).map((i) => item(i, true))}
          <button
            type="button"
            onClick={() => setMore(!more)}
            className={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-medium transition ${
              restActive ? "bg-brand text-white" : "text-slate-500"
            }`}
          >
            {more ? <X size={20} strokeWidth={1.8} /> : <Menu size={20} strokeWidth={restActive ? 2.2 : 1.8} className={restActive ? "text-gold dark:text-current" : undefined} />}
            Mais
          </button>
        </div>
      </nav>
      <AlertToasts toasts={alerts.toasts} dismiss={alerts.dismiss} seen={alerts.seen} />
    </>
  );
}
