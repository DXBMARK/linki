// lib/tour.ts — product tour engine (driver.js). Open-core: available in both builds.
// Each page gets its own short, independent tour keyed by a "page" id. A tour is shown
// once automatically (tracked server-side via /api/tour) and can be replayed manually
// from Settings → General ("Restart tour"), which never touches the "seen" state.
"use client";

import { linkiFetch } from "@/lib/app-path";

import { driver, type DriveStep } from "driver.js";
import "driver.js/dist/driver.css";

export type TourPage =
  | "dashboard"
  | "lists"
  | "contacts"
  | "companies"
  | "workflows"
  | "inbox"
  | "email-health"
  | "activity"
  | "settings"
  | "settings-templates"
  | "settings-general";

// Steps whose `element` selector isn't in the DOM are silently skipped by driver.js —
// relied on here so a step referencing a premium-only anchor (Todos nav, InMail, MCP)
// just no-ops cleanly in the open-core build instead of needing its own guard.
const TOURS: Record<TourPage, DriveStep[]> = {
  dashboard: [
    {
      element: '[data-tour="nav-dashboard"]',
      popover: {
        title: "Welcome to Linki",
        description: "This is your outreach dashboard. Everything in Linki runs on one background process at a human pace — nothing fires the instant you click a button, so don't expect instant numbers here either.",
      },
    },
    {
      element: '[data-tour="dashboard-filters"]',
      popover: {
        title: "LinkedIn and email, side by side",
        description: "The two channels are tracked completely separately — a campaign can run both at once, and this page reports them independently rather than blended.",
      },
    },
    {
      element: '[data-tour="dashboard-funnel"]',
      popover: {
        title: "Your outreach funnel",
        description: "See exactly where leads drop off — from total targets down to replies. This is the \"is my campaign actually working\" view.",
      },
    },
    {
      element: '[data-tour="dashboard-chart"]',
      popover: {
        title: "Activity over time",
        description: "Visits, connections, messages and emails per day. Click a series label to toggle it off, or change the day range to reshape the whole page.",
      },
    },
    {
      element: '[data-tour="nav-settings"]',
      popover: {
        title: "First: open Setup",
        description: "Setup shows what is ready: this browser, your LinkedIn profile, the email finder and your mailbox. It says what to do about anything that is missing.",
      },
    },
    {
      element: '[data-tour="nav-lists"]',
      popover: {
        title: "Then: import a list",
        description: "Import a CSV file, or read a Sales Navigator list in your own browser with the Linki extension.",
      },
    },
    {
      element: '[data-tour="nav-workflows"]',
      popover: {
        title: "Then: build a campaign",
        description: "Put emails and waiting times in a sequence, pick the list and the mailbox, and launch. Nothing is sent before you launch.",
      },
    },
  ],

  lists: [
    {
      element: '[data-tour="lists-new"]',
      popover: {
        title: "Create a list",
        description: "A list holds the people you want to work with. Fill it from a CSV file or from a Sales Navigator list.",
      },
    },
    {
      element: '[data-tour="lists-new"]',
      popover: {
        title: "Reading happens in your browser",
        description: "The Linki extension reads a Sales Navigator list in a LinkedIn tab of your own browser, page by page. Keep the browser open until it is finished. If it stops, you can continue where it left off.",
      },
    },
    {
      element: '[data-tour="lists-jobs"]',
      popover: {
        title: "Import jobs",
        description: "Earlier imports, their progress and their results are kept here.",
      },
    },
    {
      element: '[data-tour="lists-new"]',
      popover: {
        title: "Then find the addresses",
        description: "An import brings the name, title, company and location. Open the list and choose Find emails to look for work addresses on the companies' websites.",
      },
    },
  ],

  contacts: [
    {
      element: '[data-tour="nav-contacts"]',
      popover: {
        title: "Every lead, in one place",
        description: "This is the single, deduplicated view of everyone you've ever imported — the same person can belong to several lists, and shows up here just once regardless.",
      },
    },
    {
      element: '[data-tour="contacts-filters"]',
      popover: {
        title: "Search and filter",
        description: "Filter by list, title, connection status, seniority, or email verification to build a targeted sub-audience without re-importing anything.",
      },
    },
    {
      element: '[data-tour="contacts-select"]',
      popover: {
        title: "Bulk-select, then add to a list",
        description: "Select multiple contacts and add them all to a list at once — an easy way to turn a filtered view (e.g. everyone who replied) into a new targeted list. Contacts already in that list are skipped.",
      },
    },
  ],

  companies: [
    {
      element: '[data-tour="nav-companies"]',
      popover: {
        title: "Companies",
        description: "One record for each organisation behind your contacts, with its website, industry and location.",
      },
    },
    {
      element: '[data-tour="companies-new"]',
      popover: {
        title: "Add a company",
        description: "Only the name is required. Add the domain as well, such as acme.com, so that the right company is recognised later.",
      },
    },
    {
      element: '[data-tour="companies-table"]',
      popover: {
        title: "Say who works there",
        description: "Open a company and choose Add contact, or open a contact and choose its company. A campaign then writes to one company from one mailbox only.",
      },
    },
    {
      element: '[data-tour="companies-new"]',
      popover: {
        title: "Notes stay with the company",
        description: "Write down what you agreed. Deleting a company never deletes its contacts.",
      },
    },
  ],

  workflows: [
    {
      element: '[data-tour="workflows-new"]',
      popover: {
        title: "Build a campaign",
        description: "A campaign puts emails and waiting times in a sequence and works through a list of contacts.",
      },
    },
    {
      element: '[data-tour="workflows-new"]',
      popover: {
        title: "A reply stops the rest",
        description: "When someone answers, the remaining steps for that person are not sent.",
      },
    },
    {
      element: '[data-tour="workflows-new"]',
      popover: {
        title: "What a campaign needs",
        description: "An email campaign needs a tested mailbox. LinkedIn steps need automatic LinkedIn actions, which are off unless your administrator turned them on.",
      },
    },
    {
      element: '[data-tour="workflows-new"]',
      popover: {
        title: "One active run at a time",
        description: "A campaign can only have one run going at once. To reach more people later, use \"Add contacts\" on the running campaign instead of starting a second run.",
      },
    },
    {
      element: '[data-tour="workflows-new"]',
      popover: {
        title: "It runs at a human pace",
        description: "Launching doesn't message everyone instantly — the runner works through the list gradually in the background, respecting daily limits and working hours per account.",
      },
    },
  ],

  inbox: [
    {
      element: '[data-tour="nav-inbox"]',
      popover: {
        title: "Every reply, one place",
        description: "Email replies to your campaigns arrive here once a mailbox is connected and tested. LinkedIn messages arrive only if your administrator turned on automatic LinkedIn actions. Otherwise check them on LinkedIn. A reply that arrives here stops the remaining steps for that person.",
      },
    },
    {
      element: '[data-tour="nav-inbox"]',
      popover: {
        title: "Not every reply means interest",
        description: "Reply counts can be misleadingly high — many are auto-responders (out-of-office, \"contact my colleague\") rather than genuine interest. Open one to see the full thread and judge for yourself.",
      },
    },
  ],

  "email-health": [
    {
      element: '[data-tour="email-health-table"]',
      popover: {
        title: "What this page is for",
        description: "It shows how many emails each mailbox sent on each of the last seven days, next to its limit for today. Look here before you start another campaign.",
      },
    },
    {
      element: '[data-tour="email-health-limit"]',
      popover: {
        title: "The limit rises by itself",
        description: "A new mailbox starts low and may send a little more each day. This protects your address from spam filters.",
      },
    },
    {
      element: '[data-tour="email-health-guard"]',
      popover: {
        title: "When a limit is reached",
        description: "Nothing is lost. The remaining emails are planned for a later working day and listed here.",
      },
    },
  ],

  activity: [
    {
      element: '[data-tour="nav-activity"]',
      popover: {
        title: "Your receipts",
        description: "Every import, sync and email search leaves one line here: what it read, what it added and where it stopped.",
      },
    },
    {
      element: '[data-tour="activity-attention"]',
      popover: {
        title: "Needs attention",
        description: "Shows only what is incomplete. Open the line for the reason, for example a row without a link or an address.",
      },
    },
    {
      element: '[data-tour="activity-receipts"]',
      popover: {
        title: "For support",
        description: "Downloads the same facts without names. Send that file when you need help.",
      },
    },
  ],

  "settings-templates": [
    {
      element: '[data-tour="templates-new"]',
      popover: {
        title: "Write once, use often",
        description: "A template is a text you save and choose in a step of a campaign, for email or LinkedIn. Choose several, and Linki varies them between people.",
      },
    },
    {
      element: '[data-tour="templates-fields"]',
      popover: {
        title: "Fields that fill themselves in",
        description: "Each one is replaced with what the contact's record says. In a template, click one to insert it.",
      },
    },
    {
      element: '[data-tour="templates-new"]',
      popover: {
        title: "Typing errors are caught",
        description: "Linki does not save a field it does not know, so nobody receives a text with brackets in it.",
      },
    },
  ],

  "settings-general": [
    {
      element: '[data-tour="general-import"]',
      popover: {
        title: "Daily import limit",
        description: "The most people Linki reads from Sales Navigator in one day, over all lists. It starts at 1,500.",
      },
    },
    {
      element: '[data-tour="general-people"]',
      popover: {
        title: "People with access",
        description: "Everyone who can sign in to this Linki. The administrator account is for maintenance and cannot be removed.",
      },
    },
    {
      element: '[data-tour="general-tour"]',
      popover: {
        title: "Product tour",
        description: "Choose any page to see its introduction again.",
      },
    },
    {
      element: '[data-tour="general-password"]',
      popover: {
        title: "Password",
        description: "Change it here. You need the present one.",
      },
    },
  ],

  settings: [
    {
      element: '[data-tour="settings-tab-linkedin"]',
      popover: {
        title: "LinkedIn accounts",
        description: "The account that your lists and numbers belong to, with its daily limits and working hours.",
      },
    },
    {
      element: '[data-tour="settings-tab-email"]',
      popover: {
        title: "Email accounts, with ramp-up",
        description: "Configure SMTP/IMAP for email steps. A new account can ramp up sending volume gradually instead of blasting at full volume from day one, which helps it avoid getting flagged as spam.",
      },
    },
    {
      element: '[data-tour="settings-tab-integrations"]',
      popover: {
        title: "Integrations",
        description: "Every service behind Linki, whether it works now, and its own button to connect or configure it.",
      },
    },
    {
      element: '[data-tour="settings-tab-general"]',
      popover: {
        title: "General",
        description: "The daily import limit, who has access, your password, and a way to see any of these introductions again.",
      },
    },
  ],
};

function markSeen(page: TourPage) {
  linkiFetch("/api/tour", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ page }),
  }).catch(() => {});
}

function buildAndRun(page: TourPage, persist: boolean) {
  const steps = TOURS[page];
  if (!steps || steps.length === 0) return;

  const d = driver({
    showProgress: true,
    overlayColor: "#000",
    overlayOpacity: 0.65,
    stagePadding: 6,
    stageRadius: 8,
    popoverOffset: 12,
    allowClose: true,
    popoverClass: "linki-tour-popover",
    nextBtnText: "Next",
    prevBtnText: "Back",
    doneBtnText: "Done",
    steps,
    // Not onDestroyed: driver.js leaves that out when the tour is closed before its opening movement has ended, and the
    // tour would come back on the next visit.
    onDestroyStarted: () => {
      if (persist) markSeen(page);
      d.destroy();
    },
  });

  d.drive();
}

export function startPageTour(page: TourPage) {
  buildAndRun(page, true);
}

export function replayPageTour(page: TourPage) {
  buildAndRun(page, false);
}

export async function getSeenTours(): Promise<Set<TourPage>> {
  try {
    const res = await linkiFetch("/api/tour");
    if (!res.ok) return new Set();
    const data = await res.json();
    return new Set((data.seen ?? []) as TourPage[]);
  } catch {
    return new Set();
  }
}

/** Each tour, its name in the picker, and the page it belongs to. */
const TOUR_PLACES: [TourPage, string, string][] = [
  ["dashboard", "Dashboard", "/"], ["lists", "Lists", "/lists"], ["contacts", "Contacts", "/contacts"], ["companies", "Companies", "/companies"],
  ["workflows", "Campaigns", "/workflows"], ["inbox", "Inbox", "/inbox"], ["email-health", "Email Health", "/email-health"], ["activity", "Activity", "/activity"],
  ["settings", "Settings", "/settings"], ["settings-templates", "Settings, Templates", "/settings?tab=templates"], ["settings-general", "Settings, General", "/settings?tab=general"],
];
export const ALL_TOUR_PAGES = TOUR_PLACES.map(([page]) => page);
export const TOUR_PAGE_LABELS = Object.fromEntries(TOUR_PLACES.map(([page, label]) => [page, label])) as Record<TourPage, string>;
export const TOUR_PAGE_PATHS = Object.fromEntries(TOUR_PLACES.map(([page, , path]) => [page, path])) as Record<TourPage, string>;

/** The tour of the open page, or null when it has none, as on the page of one list. A settings tab can have its own. */
export function pathToTourPage(pathname: string, tab?: unknown): TourPage | null {
  const own = typeof tab === "string" ? TOUR_PLACES.find(([, , path]) => path === `${pathname}?tab=${tab}`) : undefined;
  return (own ?? TOUR_PLACES.find(([, , path]) => path === pathname))?.[0] ?? null;
}
