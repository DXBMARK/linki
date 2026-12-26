import { linkiFetch, linkiPath } from "@/lib/app-path";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/router";
import { signOut } from "next-auth/react";
import { useEffect, useRef, useState } from "react";
import type { IconType } from "react-icons";
import {
  RiArrowUpCircleLine, RiBarChartBoxLine, RiBuildingLine, RiCheckboxCircleLine, RiCompassLine, RiContactsLine,
  RiEmotionHappyLine, RiFileList3Line, RiFilmLine, RiFileTextLine, RiFlowChart, RiHistoryLine, RiInboxLine, RiLayoutGridLine, RiListCheck2,
  RiLogoutBoxLine, RiMailCheckLine, RiMenuLine, RiPhoneLine, RiPlayCircleLine, RiQuestionLine, RiUserSettingsLine,
} from "react-icons/ri";
import { pathToTourPage, replayPageTour } from "@/lib/tour";
import { useGuides, watchTime } from "@/lib/use-guides";

interface NavItem { href: string; label: string; icon: IconType; tour: string; sub?: boolean }
const LEADS: NavItem[] = [
  { href: "/", label: "Dashboard", icon: RiLayoutGridLine, tour: "nav-dashboard" },
  { href: "/lists", label: "Lists", icon: RiFileList3Line, tour: "nav-lists" },
  { href: "/contacts", label: "Contacts", icon: RiContactsLine, tour: "nav-contacts" },
  { href: "/companies", label: "Companies", icon: RiBuildingLine, tour: "nav-companies" },
];
const OUTREACH: NavItem[] = [
  { href: "/workflows", label: "Campaigns", icon: RiFlowChart, tour: "nav-workflows" },
  { href: "/inbox", label: "Inbox", icon: RiInboxLine, tour: "nav-inbox" },
  { href: "/email-health", label: "Email Health", icon: RiMailCheckLine, tour: "nav-email-health" },
  { href: "/dialer", label: "Calls", icon: RiPhoneLine, tour: "nav-dialer" },
];
// Shown under Calls while one of its pages is open.
const CALLS: NavItem[] = [
  { href: "/dialer/scripts", label: "Scripts", icon: RiFileTextLine, tour: "nav-dialer-scripts", sub: true },
  { href: "/dialer/analytics", label: "Call analytics", icon: RiBarChartBoxLine, tour: "nav-dialer-analytics", sub: true },
  { href: "/dialer/settings", label: "Call settings", icon: RiEmotionHappyLine, tour: "nav-dialer-settings", sub: true },
];
// Only exists in the commercial build (ee/).
const TODOS: NavItem = { href: "/todos", label: "Todos", icon: RiCheckboxCircleLine, tour: "nav-todos" };
const MANAGE: NavItem[] = [
  { href: "/activity", label: "Activity", icon: RiHistoryLine, tour: "nav-activity" },
  { href: "/setup", label: "Setup", icon: RiListCheck2, tour: "nav-setup" },
  { href: "/settings", label: "Settings", icon: RiUserSettingsLine, tour: "nav-settings" },
];

const ROW = "flex items-center gap-2.5 w-full h-9 px-3 rounded-lg text-sm text-left transition-colors";
const QUIET = "text-base-content/70 hover:text-base-content hover:bg-base-300/50";

/** Names are always readable on a wide screen. On a narrow one the bar shows icons, and its menu button opens it. */
export default function Sidebar() {
  const router = useRouter();
  const [update, setUpdate] = useState<{ current: string | null; latest: string | null }>({ current: null, latest: null });
  const [open, setOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasPremium, setHasPremium] = useState(false);
  const aside = useRef<HTMLElement>(null);
  const helpRef = useRef<HTMLDivElement>(null);
  const tourPage = pathToTourPage(router.pathname, router.query.tab);
  const guides = useGuides();
  const here = guides.filter(f => f.page === router.pathname || f.page === `${router.pathname}?tab=${router.query.tab}`);

  useEffect(() => {
    if (!helpOpen && !open) return;
    const outside = (event: MouseEvent) => {
      if (!helpRef.current?.contains(event.target as Node)) setHelpOpen(false);
      if (!aside.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setHelpOpen(false); setOpen(false); } };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", escape); };
  }, [helpOpen, open]);

  useEffect(() => {
    linkiFetch("/api/premium-status").then(r => r.ok ? r.json() : null).then(d => { if (d) setHasPremium(!!d.hasPremium); }).catch(() => {});
    linkiFetch("/api/system/update").then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setUpdate({ current: d.current ?? null, latest: d.updateAvailable ? d.latest : null }); }).catch(() => {});
  }, []);

  const isActive = (href: string) => href === "/" || href === "/dialer" ? router.pathname === href : router.pathname.startsWith(href);
  const label = open ? "truncate" : "truncate hidden lg:inline";
  const item = ({ href, label: name, icon: Icon, tour, sub }: NavItem) => {
    const active = isActive(href);
    return (
      <Link
        prefetch={false} key={href} href={href} data-tour={tour} title={name} aria-label={name}
        aria-current={active ? "page" : undefined} onClick={() => setOpen(false)}
        className={`${ROW} ${sub ? "lg:pl-8" : ""} ${active ? "bg-primary/10 text-primary font-medium" : QUIET}`}
      >
        <Icon size={16} className="shrink-0" />
        <span className={label}>{name}</span>
      </Link>
    );
  };
  const heading = (text: string) => <p className={`px-3 pt-4 pb-1 text-xs font-medium text-base-content/70 ${open ? "" : "hidden lg:block"}`}>{text}</p>;

  return (
    <aside ref={aside} className={`fixed inset-y-0 left-0 z-20 flex flex-col bg-base-200 border-r border-base-300 lg:w-52 ${open ? "w-52 shadow-xl" : "w-13"}`}>
      <div className="shrink-0 h-13 flex items-center gap-2.5 px-3.5 border-b border-base-300">
        <Image src={linkiPath("/logo_linki.png")} alt="" width={22} height={22} className="rounded-md" />
        <span className={`font-semibold text-sm ${label}`}>Linki</span>
      </div>

      <nav aria-label="Main" className="flex-1 min-h-0 overflow-y-auto px-1.5 py-2 flex flex-col gap-0.5">
        <button type="button" className={`${ROW} ${QUIET} lg:hidden`} aria-label="Menu" aria-expanded={open} onClick={() => setOpen(v => !v)}>
          <RiMenuLine size={16} className="shrink-0" /><span className={label}>Close menu</span>
        </button>
        {heading("Leads")}
        {LEADS.map(item)}
        {heading("Outreach")}
        {[...OUTREACH, ...(router.pathname.startsWith("/dialer") ? CALLS : []), ...(hasPremium ? [TODOS] : [])].map(item)}
      </nav>

      <div className="shrink-0 px-1.5 py-2 border-t border-base-300 flex flex-col gap-0.5">
        {MANAGE.map(item)}
        <div className="relative" ref={helpRef}>
          <button type="button" className={`${ROW} ${QUIET}`} aria-label="Help" title="Help" aria-expanded={helpOpen} onClick={() => setHelpOpen(v => !v)}>
            <RiQuestionLine size={16} className="shrink-0" /><span className={label}>Help</span>
          </button>
          {helpOpen && (
            <div className="absolute left-full bottom-0 ml-2 w-64 bg-base-200 border border-base-300 rounded-xl shadow-xl p-1.5 z-30">
              {here.map(film => (
                <Link key={film.id} prefetch={false} href={`/guides?film=${film.id}`} className={`${ROW} ${QUIET} h-auto! min-h-9 py-1.5`} onClick={() => setHelpOpen(false)}>
                  <RiPlayCircleLine size={16} className="shrink-0" /><span>Watch: {film.title}, {watchTime(film.seconds)}</span>
                </Link>
              ))}
              {tourPage && (
                <button type="button" data-pilot-off="" className={`${ROW} ${QUIET}`} onClick={() => { replayPageTour(tourPage); setHelpOpen(false); }}>
                  <RiCompassLine size={16} className="shrink-0" /> Replay this page&apos;s tour
                </button>
              )}
              <Link prefetch={false} href="/guides" className={`${ROW} ${QUIET}`} onClick={() => setHelpOpen(false)}>
                <RiFilmLine size={16} className="shrink-0" /> All video guides
              </Link>
            </div>
          )}
        </div>
        <button type="button" className={`${ROW} text-base-content/70 hover:text-error hover:bg-error/5`} aria-label="Sign out" title="Sign out" onClick={() => signOut({ callbackUrl: linkiPath("/login") })}>
          <RiLogoutBoxLine size={16} className="shrink-0" /><span className={label}>Sign out</span>
        </button>
        <div className={`px-3 pt-2 text-xs text-base-content/70 ${open ? "" : "hidden lg:block"}`}>
          {update.latest && <p className="flex items-center gap-1 text-warning"><RiArrowUpCircleLine size={14} /> v{update.latest} is out</p>}
          {update.current && <p>v{update.current}</p>}
          <a href="https://opsily.com?utm_source=linki&utm_medium=app&utm_campaign=sidebar" target="_blank" rel="noopener noreferrer" className="hover:text-base-content">Built by opsily.com</a>
        </div>
      </div>
    </aside>
  );
}
