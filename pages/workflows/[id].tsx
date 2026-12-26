import { counted, dayLabel, waitLabel, untilLabel } from "@/lib/day-label";
import { lacksAddress, prospectStatus, prospectStep } from "@/lib/prospect-labels";
import Busy from "@/components/ui/Busy";
import { useServerMode } from "@/lib/use-linkedin-automation";
import { linkiFetch, managementOnlyUi } from "@/lib/app-path";
import Head from "next/head";
import { useState, useRef, useEffect, useCallback } from "react";
import { GetServerSideProps } from "next";
import { useRouter } from "next/router";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { toast } from "sonner";
import { contactForTemplate, renderTemplate, TEMPLATE_VARIABLES, templateData, variableProblem, type TemplateContact } from "@/lib/template";
import { OrModel } from "@/components/ui/ModelPicker";
import FilterBar, { ActiveFilter, filtersToParams, FILTER_FIELDS } from "@/components/ui/FilterBar";
import {
  RiArrowLeftLine,
  RiAddLine,
  RiDeleteBinLine,
  RiPlayLine,
  RiPauseLine,
  RiStopLine,
  RiEyeLine,
  RiLinkedinBoxLine,
  RiMessage2Line,
  RiSendPlaneLine,
  RiTimeLine,
  RiArrowRightLine,
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiMailSendLine,
  RiMailLine,
  RiEditLine,
  RiRobot2Line,
  RiSearchLine,
  RiLoader4Line,
  RiUser3Line,
  RiArrowDownSLine,
  RiRefreshLine,
  RiErrorWarningLine,
} from "react-icons/ri";

// ─── Types ────────────────────────────────────────────────────────────────────

type StepType = "visit" | "connect" | "message" | "sales_inmail" | "delay" | "email";
type Track = "linkedin" | "email";

interface Step {
  id: string;
  step_order: number;
  track: Track;
  step_type: StepType;
  template_id: string | null;
  template_name: string | null;
  template_ids: string[];
  template_names: string[];
  delay_seconds: number;
  connect_note: string | null;
  message_body: string | null;
  email_subject: string | null;
  email_body: string | null;
}

/** Who a campaign that has not started is for, and which mailbox sends it. */
interface Draft { list_id: string | null; target_ids: string[] | null; account_id: string | null; email_account_ids: string[] }

interface WorkflowData {
  id: string;
  draft_json: string | null;
  name: string;
  description: string | null;
  prompt: string | null;
  steps: Step[];
  active_run: {
    id: string;
    status: string;
    list_id?: string;
    list_name: string;
    account_name: string;
  } | null;
}

interface Stats {
  total_prospects: number;
  active_prospects: number;
  completed_prospects: number;
  failed_prospects: number;
  replied_prospects: number;
  connections_sent: number;
  connections_accepted: number;
  acceptance_rate: number;
  messages_sent: number;
  inmails_sent: number;
  emails_sent: number;
  active_run: {
    id: string;
    status: string;
    list_id?: string;
    list_name: string;
    account_name: string;
  } | null;
}

interface Prospect {
  id: string;
  run_id: string;
  target_id: string;
  full_name: string | null;
  title: string | null;
  company: string | null;
  linkedin_url: string;
  state: string;
  current_step: number;
  step_type: string | null;
  step_track: string | null;
  li_step_type: string | null;
  em_step_type: string | null;
  next_step_at: string | null;
  has_email: number;
  error_message: string | null;
  degree: number | null;
  connection_requested_at: string | null;
  connected_at: string | null;
  message_sent_at: string | null;
}

interface List {
  id: string;
  name: string;
  target_count?: number;
}

interface Account {
  id: string;
  name: string;
  is_authenticated: number;
  daily_connection_limit: number;
  daily_message_limit: number;
  daily_inmail_limit: number;
  connections_today: number;
  messages_today: number;
  inmails_today: number;
}

interface Template {
  id: string;
  name: string;
  body: string;
}

interface EmailAccount {
  id: string;
  name: string;
  from_email: string;
  is_verified: number;
  signature?: string | null;
  active_run_count: number;
  reads_replies: number;
  daily_email_limit: number;
  ramp_up_enabled: number | null;
  active_hours_start: number;
  active_hours_end: number;
  timezone: string | null;
  working_days: string | null;
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** When and how much a mailbox sends, in one line. */
function timetable(e: EmailAccount): string {
  const days = (e.working_days || "1,2,3,4,5").split(",").map(Number).sort((a, b) => a - b), clock = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
  const run = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  return `${run ? `${DAYS[days[0] - 1]} to ${DAYS[days[days.length - 1] - 1]}` : days.map(d => DAYS[d - 1]).join(", ")}, ${clock(e.active_hours_start)} to ${clock(e.active_hours_end)} (${(e.timezone || "UTC").replace(/_/g, " ")}). Up to ${e.daily_email_limit} a day${e.ramp_up_enabled ? ", starting with 2 and rising by 2 each day" : ""}.`;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const STEP_ICONS: Record<string, React.ReactNode> = {
  visit: <RiEyeLine size={15} />,
  connect: <RiLinkedinBoxLine size={15} />,
  message: <RiMessage2Line size={15} />,
  sales_inmail: <RiSendPlaneLine size={15} />,
  delay: <RiTimeLine size={15} />,
  email: <RiMailLine size={15} />,
};

// Static base labels — email steps use getEmailStepLabel() for dynamic numbering
const STEP_LABELS: Record<string, string> = {
  visit: "Visit Profile",
  connect: "LinkedIn Connect",
  message: "LinkedIn Message",
  sales_inmail: "Sales Nav InMail",
  email: "Cold Email",
};

// Returns dynamic label for an email step based on its position among all email steps
function getEmailStepLabel(wizardSteps: Array<{ type: string }>, idx: number): string {
  const emailIndices = wizardSteps.map((s, i) => s.type === "email" ? i : -1).filter(i => i !== -1);
  const emailPos = emailIndices.indexOf(idx);
  return emailPos === 0 ? "Cold Email" : `Follow-up ${emailPos}`;
}

// Returns dynamic label for a message step based on its position among all message steps
function getMessageStepLabel(wizardSteps: Array<{ type: string }>, idx: number): string {
  const msgIndices = wizardSteps.map((s, i) => s.type === "message" ? i : -1).filter(i => i !== -1);
  const msgPos = msgIndices.indexOf(idx);
  if (msgPos === 0) return "LinkedIn Message";
  const ordinals = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"];
  return `LinkedIn Follow-up ${ordinals[msgPos] ?? `#${msgPos + 1}`}`;
}

const AI_LANGUAGES = [
  "English", "Agent decides", "German", "French", "Spanish", "Italian",
  "Portuguese", "Dutch", "Polish", "Swedish", "Danish", "Norwegian",
  "Finnish", "Arabic", "Japanese", "Chinese", "Korean",
];

const STEP_COLORS: Record<string, string> = {
  visit: "bg-info/10 text-info border-info/20",
  connect: "bg-primary/10 text-primary border-primary/20",
  message: "bg-success/10 text-success border-success/20",
  sales_inmail: "bg-primary/10 text-primary border-primary/20",
  email: "bg-warning/10 text-warning border-warning/20",
};


const VARIABLES = TEMPLATE_VARIABLES.map(v => `{{${v}}}`);

const STATE_PILL: Record<string, string> = {
  pending: "bg-base-300 text-base-content/70",
  in_progress: "bg-info/15 text-info",
  completed: "bg-success/15 text-success",
  failed: "bg-error/15 text-error",
  skipped: "bg-base-300/60 text-base-content/70",
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatNextAction(next_step_at: string | null, state: string): string {
  if (state === "completed" || state === "failed" || state === "skipped") return "—";
  if (!next_step_at) return "Soon";
  return untilLabel(new Date(next_step_at));
}

// ─── Server-side ──────────────────────────────────────────────────────────────

export const getServerSideProps: GetServerSideProps = async ({ params, query }) => {
  const db = getDb();
  const id = params?.id as string;
  const workflow = db.prepare("SELECT * FROM workflows WHERE id = ?").get(id);
  if (!workflow) return { notFound: true };

  const rawSteps = db
    .prepare(
      `SELECT ws.*, t.name as template_name
       FROM workflow_steps ws
       LEFT JOIN templates t ON t.id = ws.template_id
       WHERE ws.workflow_id = ? ORDER BY ws.track, ws.step_order`
    )
    .all(id);

  const getStepTemplates = db.prepare(
    `SELECT wst.template_id, t.name FROM workflow_step_templates wst JOIN templates t ON t.id = wst.template_id WHERE wst.step_id = ?`
  );
  const steps = (rawSteps as Array<Record<string, unknown>>).map((s) => {
    const rows = getStepTemplates.all(s.id) as Array<{ template_id: string; name: string }>;
    return { ...s, template_ids: rows.map((r) => r.template_id), template_names: rows.map((r) => r.name) };
  });

  const activeRun = db
    .prepare(
      `SELECT r.id, r.status, r.list_id, l.name as list_name, a.name as account_name
       FROM runs r
       LEFT JOIN lists l ON l.id = r.list_id
       LEFT JOIN accounts a ON a.id = r.account_id
       WHERE r.workflow_id = ? AND r.status IN ('running','paused')
       LIMIT 1`
    )
    .get(id) as { id: string; status: string; list_id: string; list_name: string; account_name: string } | undefined;

  const lists = db
    .prepare(
      `SELECT l.id, l.name, COUNT(lt.target_id) as target_count
       FROM lists l LEFT JOIN list_targets lt ON lt.list_id = l.id
       GROUP BY l.id ORDER BY l.name`
    )
    .all();
  const accounts = db
    .prepare(
      `SELECT a.id, a.name, a.is_authenticated, a.daily_connection_limit, a.daily_message_limit, a.daily_inmail_limit,
         (SELECT COUNT(*) FROM logs l JOIN runs r ON r.id = l.run_id
          WHERE r.account_id = a.id AND l.message LIKE 'Connection request sent%' AND date(l.created_at) = date('now')) as connections_today,
         (SELECT COUNT(*) FROM logs l JOIN runs r ON r.id = l.run_id
          WHERE r.account_id = a.id AND l.message LIKE 'Message sent%' AND date(l.created_at) = date('now')) as messages_today,
         (SELECT COUNT(*) FROM logs l JOIN runs r ON r.id = l.run_id
          WHERE r.account_id = a.id AND l.message LIKE 'InMail sent%' AND date(l.created_at) = date('now')) as inmails_today
       FROM accounts a ORDER BY a.name`
    )
    .all();

  const templates = db.prepare("SELECT id, name, body FROM templates ORDER BY name").all();
  const emailAccounts = db.prepare(`
    SELECT ea.id, ea.name, ea.from_email, ea.is_verified, ea.signature,
           trim(COALESCE(ea.imap_host, '')) != '' AS reads_replies, ea.daily_email_limit, ea.ramp_up_enabled,
           ea.active_hours_start, ea.active_hours_end, ea.timezone, ea.working_days,
           (SELECT COUNT(DISTINCT rp.run_id) FROM run_profiles rp
            JOIN runs r ON rp.run_id = r.id
            WHERE rp.email_account_id = ea.id
            AND r.status IN ('running', 'paused')) AS active_run_count
    FROM email_accounts ea ORDER BY ea.name
  `).all();

  // Email accounts currently assigned to the active run's profiles (locked during edit)
  const activeRunEmailAccountIds: string[] = activeRun
    ? (db.prepare(
        `SELECT DISTINCT email_account_id FROM run_profiles WHERE run_id = ? AND email_account_id IS NOT NULL`
      ).all(activeRun.id) as Array<{ email_account_id: string }>).map((r) => r.email_account_id)
    : [];

  return {
    props: {
      workflow: { ...(workflow as object), steps, active_run: activeRun ?? null },
      lists,
      accounts,
      templates,
      emailAccounts,
      activeRunEmailAccountIds,
      // auto-open wizard if ?setup=1 (redirected from create)
      autoSetup: query.setup === "1",
      internalOperator: process.env.LINKI_DEPLOYMENT_PROFILE === "internal-operator",
    },
  };
};

// ─── Wizard ───────────────────────────────────────────────────────────────────

type WizardPage = "prospects" | "prompt" | "linkedin-steps" | "email-steps" | "account" | "summary";

interface WizardStep {
  track: Track;
  type: "visit" | "connect" | "message" | "sales_inmail" | "email";
  delayDaysBefore: number; // delay before this step (0 for first step within its track)
  connectNote: string;
  messageBody: string;
  templateId: string | null;       // legacy single-template (kept for backwards compat)
  templateIds: string[];            // multi-template pool for A/B
  emailSubject: string;
  emailBody: string;
  emailSignature: string | null; // null = use email account default
  // AI mode
  aiEnabled: boolean;
  aiModel: string;
  aiPrompt: string;
  aiMaxWordsEnabled: boolean;
  aiMaxWords: number;
  aiLanguage: string;
}

function buildWizardSteps(steps: Step[]): WizardStep[] {
  const result: WizardStep[] = [];
  // Track pending delays per track independently
  const pendingDelay: Record<string, number> = { linkedin: 0, email: 0 };
  for (const s of steps) {
    const track: Track = s.track ?? (s.step_type === "email" ? "email" : "linkedin");
    if (s.step_type === "delay") {
      pendingDelay[track] = Math.round(s.delay_seconds / 86400);
    } else {
      const raw = s as unknown as Record<string, unknown>;
      result.push({
        track,
        type: s.step_type as "visit" | "connect" | "message" | "sales_inmail" | "email",
        delayDaysBefore: pendingDelay[track] ?? 0,
        connectNote: s.connect_note ?? "",
        messageBody: s.message_body ?? "",
        templateId: s.template_id ?? null,
        templateIds: s.template_ids ?? [],
        emailSubject: s.email_subject ?? "",
        emailBody: s.email_body ?? "",
        emailSignature: raw.email_signature != null ? (raw.email_signature as string) : null,
        aiEnabled: !!raw.ai_enabled,
        aiModel: (raw.ai_model as string) ?? "",
        aiPrompt: (raw.ai_prompt as string) ?? "",
        aiMaxWordsEnabled: !!(raw.ai_max_words),
        aiMaxWords: (raw.ai_max_words as number) ?? 100,
        aiLanguage: (raw.ai_language as string) ?? "English",
      });
      pendingDelay[track] = 0;
    }
  }
  return result;
}

interface ListTarget {
  id: string;
  full_name: string | null;
  title: string | null;
  company: string | null;
  linkedin_url: string;
  email?: string | null;
}

const SAMPLE_CONTACT: TemplateContact = { salutation: "Ms", first_name: "Alex", last_name: "Johnson", full_name: "Alex Johnson", company: "Acme Ltd", title: "Head of Growth", location: "London" };

/** The saved texts a step may use. With several, each person gets one of them by chance. */
function TemplatePool({ templates, chosen, onChange }: { templates: Template[]; chosen: string[]; onChange: (ids: string[]) => void }) {
  if (!templates.length) return null;
  const left = templates.filter((t) => !chosen.includes(t.id));
  return (
    <div>
      <p className="text-sm text-base-content/70 mb-1.5">Templates</p>
      {chosen.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 mb-2">
          {chosen.map((id) => {
            const name = templates.find((t) => t.id === id)?.name ?? "Deleted template";
            return (
              <li key={id} className="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.5 rounded-md text-xs font-medium bg-success/10 text-success border border-success/20">
                {name}<button aria-label={`Remove ${name}`} type="button" onClick={() => onChange(chosen.filter((other) => other !== id))} className="ml-0.5 px-1 hover:text-error transition-colors">×</button>
              </li>
            );
          })}
        </ul>
      )}
      {left.length > 0 && (
        <select aria-label="Add a template" className="select select-bordered select-sm bg-base-300/50 text-sm" value="" onChange={(e) => { if (e.target.value) onChange([...chosen, e.target.value]); }}>
          <option value="">{chosen.length ? "+ Add another template" : "+ Use a template"}</option>
          {left.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      )}
      <p className="text-xs text-base-content/70 mt-1.5">{chosen.length > 1 ? "Each person gets one of these by chance." : chosen.length ? "This text is sent. Add another one to vary it between people." : "Use saved texts here, or write one below."}</p>
    </div>
  );
}

// ─── ModelPicker (wizard-local, controlled open state for single-dropdown behavior) ──

interface ModelPickerProps {
  models: OrModel[];
  value: string;
  open: boolean;
  search: string;
  collapsedProviders: Set<string>;
  onOpen: () => void;
  onClose: () => void;
  onSelect: (id: string) => void;
  onSearch: (q: string) => void;
  onToggleProvider: (provider: string) => void;
}

const PROVIDER_DISPLAY: Record<string, string> = {
  google: "Google",
  anthropic: "Anthropic",
  openai: "OpenAI",
  mistral: "Mistral",
  qwen: "Qwen (Alibaba)",
  alibaba: "Alibaba",
};

function ModelPicker({ models, value, open, search, collapsedProviders, onOpen, onClose, onSelect, onSearch, onToggleProvider }: ModelPickerProps) {
  const isSearching = search.trim().length > 0;

  const filtered = models.filter(m =>
    !isSearching || m.name.toLowerCase().includes(search.toLowerCase()) || m.id.toLowerCase().includes(search.toLowerCase())
  );

  const byProvider: Record<string, OrModel[]> = {};
  for (const m of filtered) {
    (byProvider[m.provider] ??= []).push(m);
  }

  const providerOrder = [
    "google", "anthropic", "openai", "mistral", "qwen", "alibaba",
    ...Object.keys(byProvider).filter(p => !["google","anthropic","openai","mistral","qwen","alibaba"].includes(p)).sort(),
  ].filter(p => byProvider[p]);

  const selectedModel = models.find(m => m.id === value);

  return (
    <div className="relative">
      <label className="text-xs text-base-content/70 mb-1 block">Model</label>
      <button
        type="button"
        onClick={onOpen}
        className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-base-300/50 border border-base-300/50 text-sm text-left hover:border-base-300 transition-colors"
      >
        <span className={value ? "text-base-content" : "text-base-content/70"}>
          {selectedModel ? (
            <span className="flex items-center gap-2">
              <span className="text-base-content/70 text-xs">{PROVIDER_DISPLAY[selectedModel.provider] ?? selectedModel.provider}</span>
              <span>{selectedModel.name}</span>
            </span>
          ) : "Select a model…"}
        </span>
        <RiSearchLine size={13} className="text-base-content/70 shrink-0" />
      </button>

      {open && (
        <>
          {/* Backdrop */}
          <div className="fixed inset-0 z-40" onClick={onClose} />
          <div className="absolute z-50 top-full mt-1 left-0 right-0 bg-base-300 border border-base-300/80 rounded-xl shadow-xl overflow-hidden">
            {/* Search */}
            <div className="p-2 border-b border-base-300/50">
              <input
                autoFocus
                type="text"
                placeholder="Search models…"
                value={search}
                onChange={(e) => onSearch(e.target.value)}
                className="w-full bg-base-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none placeholder:text-base-content/70"
              />
            </div>

            <div className="max-h-72 overflow-y-auto">
              {models.length === 0 ? (
                <p className="px-3 py-4 text-sm text-base-content/70 text-center">No OpenRouter key configured</p>
              ) : filtered.length === 0 ? (
                <p className="px-3 py-4 text-sm text-base-content/70 text-center">No models match</p>
              ) : (
                providerOrder.map(provider => {
                  const providerModels = byProvider[provider];
                  const isCollapsed = !isSearching && collapsedProviders.has(provider);
                  const displayName = PROVIDER_DISPLAY[provider] ?? provider.charAt(0).toUpperCase() + provider.slice(1);
                  return (
                    <div key={provider}>
                      {/* Provider header — clickable to collapse (only when not searching) */}
                      <button
                        type="button"
                        onClick={() => !isSearching && onToggleProvider(provider)}
                        className={`w-full flex items-center justify-between px-3 py-1.5 sticky top-0 bg-base-300/90 backdrop-blur-sm border-b border-base-300/30 ${isSearching ? "cursor-default" : "hover:bg-base-300 cursor-pointer"}`}
                      >
                        <span className="text-[11px] uppercase tracking-wider text-base-content/70 font-semibold">{displayName}</span>
                        {!isSearching && (
                          <span className="text-base-content/70">
                            {isCollapsed ? <RiArrowRightSLine size={13} /> : <RiArrowDownSLine size={13} />}
                          </span>
                        )}
                        {isSearching && (
                          <span className="text-[11px] text-base-content/70">{providerModels.length}</span>
                        )}
                      </button>

                      {/* Models — hidden when collapsed */}
                      {!isCollapsed && providerModels.map(m => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onSelect(m.id)}
                          className={`w-full text-left px-3 py-2 text-sm transition-colors hover:bg-base-200 ${value === m.id ? "text-primary font-medium" : "text-base-content/80"}`}
                        >
                          {m.name}
                        </button>
                      ))}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Wizard ───────────────────────────────────────────────────────────────────

// mode: "launch" = full new run wizard, "edit" = edit steps+account (no prospects), "steps" = steps only,
// "add-contacts" = prospect-selection only, enroll into existing active run
type WizardMode = "launch" | "edit" | "steps" | "add-contacts";

function Wizard({
  workflowId,
  workflowName: initialWorkflowName,
  initialPrompt,
  initialSteps,
  draft = null,
  lists,
  accounts,
  emailAccounts,
  templates,
  editOnly = false,
  mode = "launch",
  activeRunId,
  activeRunListId,
  activeRunEmailAccountIds = [],
  onClose,
  onLaunched,
  onRenamed,
}: {
  workflowId: string;
  workflowName: string;
  initialPrompt: string;
  initialSteps: Step[];
  draft?: Draft | null;
  lists: List[];
  accounts: Account[];
  emailAccounts: EmailAccount[];
  templates: Template[];
  editOnly?: boolean;
  mode?: WizardMode;
  activeRunId?: string | null;
  activeRunListId?: string | null;
  activeRunEmailAccountIds?: string[];
  onClose: () => void;
  onLaunched: () => void;
  onRenamed: (name: string) => void;
}) {
  const isEditMode = mode === "edit" || editOnly;
  const isStepsOnly = mode === "steps" || (editOnly && mode === "launch");
  const isAddContacts = mode === "add-contacts";
  const allowed = useServerMode(), previewOnly = !!allowed && (allowed.pilot || !allowed.sending), serverLinkedIn = allowed?.server === true;
  const [page, setPage] = useState<WizardPage>(isEditMode ? "linkedin-steps" : "prospects");
  const [campaignPrompt, setCampaignPrompt] = useState(initialPrompt);
  const [listId, setListId] = useState("");
  const [accountId, setAccountId] = useState(() => accounts.find(a => a.id === draft?.account_id)?.id ?? "");
  const [emailAccountIds, setEmailAccountIds] = useState<Set<string>>(() => new Set(activeRunEmailAccountIds.length ? activeRunEmailAccountIds : emailAccounts.filter(e => e.is_verified && draft?.email_account_ids.includes(e.id)).map(e => e.id)));
  const [conflicts, setConflicts] = useState<{ total: number; blocked: number } | null>(null);
  const [conflictsLoading, setConflictsLoading] = useState(false);
  const [wizardSteps, setWizardSteps] = useState<WizardStep[]>(() => buildWizardSteps(initialSteps));
  const [configIdx, setConfigIdx] = useState<number | null>(null); // which step is being configured
  const [launching, setLaunching] = useState(false);
  const [saving, setSaving] = useState(false);

  // Email preview modal
  const [emailPreviewIdx, setEmailPreviewIdx] = useState<number | null>(null);
  const [emailPreviewTarget, setEmailPreviewTarget] = useState<(TemplateContact & { id: string; email: string | null }) | null>(null);
  async function pickEmailPreviewTarget(id: string) {
    if (!id) { setEmailPreviewTarget(null); return; }
    const r = await linkiFetch(`/api/targets/${id}`);
    if (r.ok) setEmailPreviewTarget(contactForTemplate(await r.json() as TemplateContact & { id: string; email: string | null; company_name: string | null }));
    else toast.error("Could not load that contact");
  }

  // Test email modal
  const [testEmailIdx, setTestEmailIdx] = useState<number | null>(null);
  const [testEmailTo, setTestEmailTo] = useState("");
  const [testEmailAccountId, setTestEmailAccountId] = useState("");
  const [testEmailSending, setTestEmailSending] = useState(false);

  const [listTargets, setListTargets] = useState<ListTarget[]>([]);
  const [selectedTargetIds, setSelectedTargetIds] = useState<Set<string>>(new Set());
  const [prospectMode, setProspectMode] = useState<"all" | "manual">("all");
  const [listSearch, setListSearch] = useState("");

  // Workflow name editing
  const [workflowName, setWorkflowName] = useState(initialWorkflowName);
  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue] = useState(initialWorkflowName);
  const [nameSaving, setNameSaving] = useState(false);

  // AI / OpenRouter models
  const [orModels, setOrModels] = useState<OrModel[]>([]);
  const [orModelSearch, setOrModelSearch] = useState("");
  const [orModelOpen, setOrModelOpen] = useState<number | null>(null); // step idx with open picker
  const [collapsedProviders, setCollapsedProviders] = useState<Set<string>>(new Set()); // collapsed when not searching

  // AI preview modal
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [previewListId, setPreviewListId] = useState("");
  const [previewTargetId, setPreviewTargetId] = useState("");
  const [previewListTargets, setPreviewListTargets] = useState<ListTarget[]>([]);
  const [previewResult, setPreviewResult] = useState<{ subject?: string; body: string; input_tokens: number; output_tokens: number; cost_usd: number | null } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  // Stores last preview cost per wizard step index (for summary cost estimation)
  const [stepPreviewCosts, setStepPreviewCosts] = useState<Record<number, { input_tokens: number; output_tokens: number; cost_usd: number }>>({});

  // Open-core: is the AI writer (a premium/ee feature) available in this build?
  const [hasPremium, setHasPremium] = useState(false);
  useEffect(() => {
    linkiFetch("/api/premium-status")
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { if (d) setHasPremium(!!d.hasPremium); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!hasPremium || managementOnlyUi()) return; // no provider requests in the private operator workspace
    linkiFetch("/api/openrouter/models")
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { if (d?.models) setOrModels(d.models); })
      .catch(() => {});
  }, [hasPremium]);

  // In add-contacts mode, auto-select the active run's list so the user only picks contacts.
  useEffect(() => {
    if (isAddContacts && activeRunListId && !listId) {
      selectList(activeRunListId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAddContacts, activeRunListId]);

  async function loadPreviewTargets(lId: string) {
    setPreviewListTargets([]);
    setPreviewTargetId("");
    if (!lId) return;
    const r = await linkiFetch(`/api/lists/${lId}`);
    if (r.ok) {
      const d = await r.json();
      setPreviewListTargets(d.targets ?? []);
    }
  }

  async function runPreview() {
    if (previewIdx === null || !previewTargetId) return;
    const ws = wizardSteps[previewIdx];
    setPreviewLoading(true);
    setPreviewResult(null);
    try {
      const r = await linkiFetch("/api/agent/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step_type: ws.type,
          ai_model: ws.aiModel,
          ai_prompt: ws.aiPrompt,
          ai_max_words: ws.aiMaxWordsEnabled ? ws.aiMaxWords : null,
          ai_language: ws.aiLanguage ?? null,
          target_id: previewTargetId,
          campaign_prompt: campaignPrompt || null,
        }),
      });
      const d = await r.json();
      if (!r.ok) { toast.error(d.error ?? "Preview failed"); return; }
      setPreviewResult(d);
      if (d.cost_usd != null && previewIdx !== null) {
        setStepPreviewCosts((prev) => ({
          ...prev,
          [previewIdx]: { input_tokens: d.input_tokens ?? 0, output_tokens: d.output_tokens ?? 0, cost_usd: d.cost_usd },
        }));
      }
    } catch {
      toast.error("Preview failed");
    } finally {
      setPreviewLoading(false);
    }
  }

  const selectedList = lists.find((l) => l.id === listId);
  const selectedAccount = accounts.find((a) => a.id === accountId);
  const selectedEmailAccounts = emailAccounts.filter((e) => emailAccountIds.has(e.id));
  // In add-contacts mode every contact in the list is "active" already (this run) — dedup happens server-side.
  const allBlocked = !isAddContacts && conflicts !== null && conflicts.blocked > 0 && conflicts.blocked >= conflicts.total;
  const hasEmailStep = wizardSteps.some((s) => s.type === "email");
  const hasLinkedInStep = wizardSteps.some((s) => s.type === "visit" || s.type === "connect" || s.type === "message" || s.type === "sales_inmail");
  // An email campaign needs a mailbox. Only LinkedIn steps need a LinkedIn account. Without sending it is only a preview.
  const accountsReady = previewOnly ? !hasLinkedInStep || !!accountId : hasLinkedInStep ? !!accountId && serverLinkedIn : emailAccountIds.size > 0;

  // What would be lost by closing. It is compared with what was there when the editor opened.
  const content = JSON.stringify([wizardSteps, campaignPrompt, listId, prospectMode === "manual" ? [...selectedTargetIds].sort() : null, accountId, [...emailAccountIds].sort()]);
  const [opened, setOpened] = useState<string | null>(() => (draft?.list_id && lists.some(l => l.id === draft.list_id) ? null : content));
  const [askClose, setAskClose] = useState(false);
  const canSaveDraft = !isStepsOnly && !isEditMode && !isAddContacts;
  function close() {
    if (!isAddContacts && opened !== null && content !== opened) setAskClose(true); else onClose();
  }
  // A saved draft opens with the people it was saved for.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || isAddContacts || !draft?.list_id || !lists.some(l => l.id === draft.list_id)) return;
    restored.current = true;
    void selectList(draft.list_id, draft.target_ids).then(() => setRestoredList(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [restoredList, setRestoredList] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- what the draft held is what the editor opened with
  useEffect(() => { if (restoredList && opened === null) setOpened(content); }, [restoredList, opened, content]);

  async function selectList(id: string, only: string[] | null = null) {
    setListId(id);
    setConflicts(null);
    setListTargets([]);
    setSelectedTargetIds(new Set());
    setProspectMode("all");
    if (!id) return;
    setConflictsLoading(true);
    const [conflictsRes, targetsRes] = await Promise.all([
      linkiFetch(`/api/lists/${id}/conflicts`),
      linkiFetch(`/api/lists/${id}`),
    ]);
    if (conflictsRes.ok) setConflicts(await conflictsRes.json());
    if (targetsRes.ok) {
      const data = await targetsRes.json();
      const ts: ListTarget[] = data.targets ?? [];
      setListTargets(ts);
      const kept = only && ts.filter((t) => only.includes(t.id));
      setSelectedTargetIds(new Set((kept?.length ? kept : ts).map((t) => t.id)));
      if (kept?.length) setProspectMode("manual");
    }
    setConflictsLoading(false);
  }

  async function saveWorkflowName() {
    const trimmed = nameValue.trim();
    if (!trimmed || trimmed === workflowName) { setEditingName(false); return; }
    setNameSaving(true);
    const res = await linkiFetch(`/api/workflows/${workflowId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: trimmed }),
    });
    if (res.ok) {
      setWorkflowName(trimmed);
      onRenamed(trimmed);
      toast.success("Renamed");
    }
    setNameSaving(false);
    setEditingName(false);
  }

  function toggleTarget(id: string) {
    setSelectedTargetIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleAllTargets() {
    if (selectedTargetIds.size === listTargets.length) {
      setSelectedTargetIds(new Set());
    } else {
      setSelectedTargetIds(new Set(listTargets.map((t) => t.id)));
    }
  }

  const hasConnect = wizardSteps.some((s) => s.type === "connect");

  async function addWizardStep(type: "visit" | "connect" | "message" | "sales_inmail" | "email") {
    const track: Track = type === "email" ? "email" : "linkedin";
    setWizardSteps((prev) => {
      const trackSteps = prev.filter((s) => s.track === track);
      const isFirstInTrack = trackSteps.length === 0;
      const newStep: WizardStep = { track, type, delayDaysBefore: isFirstInTrack ? 0 : 1, connectNote: "", messageBody: "", templateId: null, templateIds: [], emailSubject: "", emailBody: "", emailSignature: null, aiEnabled: false, aiModel: "", aiPrompt: "", aiMaxWordsEnabled: false, aiMaxWords: 100, aiLanguage: "English" };

      if (type === "connect") {
        // Insert before the first linkedin message step
        const firstMsgIdx = prev.findIndex((s) => s.type === "message");
        if (firstMsgIdx !== -1) {
          const inserted = [...prev];
          inserted.splice(firstMsgIdx, 0, newStep);
          return inserted;
        }
      }

      return [...prev, newStep];
    });
  }

  function removeWizardStep(idx: number) {
    setWizardSteps((prev) => prev.filter((_, i) => i !== idx));
    if (configIdx === idx) setConfigIdx(null);
  }

  function updateStep(idx: number, patch: Partial<WizardStep>) {
    setWizardSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  }

  /** Every request of a save has to succeed. The editor stays open with everything in it when one does not. */
  async function send(path: `/api/${string}`, method: string, body?: unknown) {
    const res = await linkiFetch(path, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(answer.error ?? "not saved");
  }
  async function saveAll(withDraft: boolean): Promise<boolean> {
    try {
      await saveStepsToDB();
      if (withDraft) await send(`/api/workflows/${workflowId}`, "PUT", { draft: { list_id: listId, target_ids: prospectMode === "manual" ? [...selectedTargetIds] : null, account_id: accountId, email_account_ids: [...emailAccountIds] } });
      return true;
    } catch {
      toast.error("The campaign could not be saved. Your changes are still here. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }
  async function saveDraft() {
    if (!(await saveAll(true))) return;
    toast.success("Draft saved. Nothing is sent until you launch it.");
    onClose();
  }

  // Save steps to DB (replaces all existing steps for this workflow)
  async function saveStepsToDB() {
    setSaving(true);
    // Save campaign prompt alongside steps
    await send(`/api/workflows/${workflowId}`, "PUT", { prompt: campaignPrompt });
    // Delete all existing steps
    const existing = await linkiFetch(`/api/workflows/${workflowId}/steps`);
    if (!existing.ok) throw new Error("not saved");
    const existingSteps: Step[] = await existing.json();
    await Promise.all(
      existingSteps.map((s) =>
        send(`/api/workflows/${workflowId}/steps/${s.id}`, "DELETE")
      )
    );
    // Save per-track: each track's steps saved in order with correct delays
    // We interleave all steps together (API auto-assigns track from step_type / track field)
    // Process linkedin steps then email steps (order within each track matters, cross-track order is irrelevant)
    const byTrack: Record<Track, WizardStep[]> = { linkedin: [], email: [] };
    for (const ws of wizardSteps) {
      byTrack[ws.track].push(ws);
    }
    let emailPosition = 1;
    let messagePosition = 1;
    // Save all steps flat — the track field tells the API which track each step belongs to
    // We must save them interleaved so positions increment correctly per type
    const allOrdered = [...byTrack.linkedin, ...byTrack.email];
    // Re-calculate positions independently
    emailPosition = 1; messagePosition = 1;
    for (const ws of allOrdered) {
      if (ws.delayDaysBefore > 0) {
        await send(`/api/workflows/${workflowId}/steps`, "POST", { step_type: "delay", track: ws.track, delay_seconds: ws.delayDaysBefore * 86400 });
      }
      const isEmail = ws.type === "email";
      const isInMail = ws.type === "sales_inmail";
      // sales_inmail behaves like message (body + optional AI + templates) plus a subject.
      const isMessage = ws.type === "message" || isInMail;
      const hasAI = isMessage || isEmail;
      await send(`/api/workflows/${workflowId}/steps`, "POST", {
          step_type: ws.type,
          track: ws.track,
          connect_note: ws.type === "connect" ? (ws.connectNote || null) : null,
          message_body: isMessage ? (ws.messageBody || null) : null,
          template_id: isMessage && ws.templateIds.length === 0 ? (ws.templateId ?? null) : null,
          template_ids: isMessage || isEmail ? ws.templateIds : [],
          // InMail subject reuses the email_subject column (an InMail step never sends email).
          email_subject: isEmail ? (ws.emailSubject || null) : isInMail ? (ws.emailSubject || null) : null,
          email_body: isEmail ? (ws.emailBody || null) : null,
          email_signature: isEmail ? (ws.emailSignature) : null,
          email_position: isEmail ? emailPosition : null,
          message_position: isMessage ? messagePosition : null,
          ai_enabled: hasAI ? (ws.aiEnabled ? 1 : 0) : 0,
          ai_model: hasAI ? (ws.aiModel || null) : null,
          ai_prompt: hasAI ? (ws.aiPrompt || null) : null,
          ai_max_words: hasAI && ws.aiEnabled && ws.aiMaxWordsEnabled ? ws.aiMaxWords : null,
          ai_language: hasAI ? (ws.aiLanguage || "English") : null,
      });
      if (isEmail) emailPosition++;
      if (isMessage) messagePosition++;
    }
    setSaving(false);
  }

  async function enrollContacts() {
    if (managementOnlyUi()) { toast.info("External campaign execution is disabled."); return; }
    if (!activeRunId) { toast.error("No active run"); return; }
    if (selectedTargetIds.size === 0) { toast.error("Select at least one prospect"); return; }
    setLaunching(true);
    const res = await linkiFetch(`/api/runs/${activeRunId}/enroll`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_ids: Array.from(selectedTargetIds) }),
    });
    setLaunching(false);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.message ?? err.error ?? "Failed to enroll");
      return;
    }
    const data = await res.json();
    if (data.enrolled === 0) {
      toast.message("Nothing to enroll", {
        description: `All selected contacts are already enrolled or active elsewhere.`,
      });
    } else {
      const skipped = (data.skipped_already_enrolled ?? 0) + (data.skipped_active_elsewhere ?? 0);
      toast.success(
        skipped > 0
          ? `Enrolled ${data.enrolled} — ${skipped} skipped`
          : `Enrolled ${data.enrolled} contact${data.enrolled !== 1 ? "s" : ""}`
      );
    }
    onLaunched();
  }

  async function launch() {
    if (managementOnlyUi()) { toast.info("External campaign execution is disabled. Use the campaign editor to save a draft."); return; }
    if (wizardSteps.length === 0) { toast.error("Add at least one step"); return; }
    if (selectedTargetIds.size === 0) { toast.error("Select at least one prospect"); return; }
    if (!(await saveAll(true))) return;
    setLaunching(true);
    const body: Record<string, unknown> = {
      workflow_id: workflowId,
      list_id: listId,
      account_id: accountId,
      email_account_ids: Array.from(emailAccountIds),
    };
    if (prospectMode === "manual") body.target_ids = Array.from(selectedTargetIds);
    const runRes = await linkiFetch("/api/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!runRes.ok) {
      setLaunching(false);
      const err = await runRes.json();
      toast.error(err.message ?? "Failed to start");
      return;
    }
    const { id: runId } = await runRes.json();
    const started = await linkiFetch(`/api/runs/${runId}/start`, { method: "POST" });
    setLaunching(false);
    if (!started.ok) { const err = await started.json().catch(() => ({})); toast.error(err.message ?? err.error ?? "The campaign could not be started"); return; }
    await linkiFetch(`/api/workflows/${workflowId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draft: null }) }).catch(() => {});
    toast.success("Campaign launched!");
    onLaunched();
  }

  async function saveAndClose() {
    if (!(await saveAll(false))) return;
    toast.success("Steps saved");
    onClose();
  }

  // Which of several templates the preview and the test email show.
  const [previewTemplate, setPreviewTemplate] = useState(0);
  const emailText = (ws: WizardStep) => ws.templateIds.length ? templates.find((t) => t.id === ws.templateIds[previewTemplate % ws.templateIds.length])?.body ?? "" : ws.emailBody;

  async function sendTestEmail() {
    if (managementOnlyUi()) { toast.info("Test email sending is disabled."); return; }
    const ws = testEmailIdx !== null ? wizardSteps[testEmailIdx] : null;
    if (!ws || !testEmailAccountId || !testEmailTo) return;
    setTestEmailSending(true);
    const res = await linkiFetch(`/api/email-accounts/${testEmailAccountId}/send-test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: testEmailTo,
        subject: renderTemplate(ws.emailSubject, SAMPLE_CONTACT),
        body: renderTemplate(emailText(ws), SAMPLE_CONTACT),
      }),
    });
    setTestEmailSending(false);
    if (!res.ok) {
      const err = await res.json();
      toast.error(`Failed to send: ${err.error}`);
    } else {
      toast.success(`Test email sent to ${testEmailTo}`);
      setTestEmailIdx(null); setConfigIdx(testEmailIdx);
      setTestEmailTo("");
    }
  }

  const basePages: WizardPage[] = isStepsOnly
    ? ["prompt", "linkedin-steps", "email-steps"]
    : isEditMode
    ? ["prompt", "linkedin-steps", "email-steps", "account"]
    : isAddContacts
    ? ["prospects"]
    : ["prospects", "prompt", "linkedin-steps", "email-steps", "account", "summary"];
  // Open-core: "Campaign Context" is AI-only (feeds the AI writer). Hide it entirely
  // in the free build — no page, no nav entry, no upgrade stub.
  const pages = hasPremium ? basePages : basePages.filter((p) => p !== "prompt");
  const pageIdx = pages.indexOf(page);

  const prospectsReady = !!listId && !allBlocked && selectedTargetIds.size > 0;
  const stepsReady = wizardSteps.length > 0;

  function canGoTo(p: WizardPage) {
    if (p === "prompt" && !hasPremium) return false; // AI-only page, hidden in free build
    if (isStepsOnly) return p === "prompt" || p === "linkedin-steps" || p === "email-steps";
    if (isEditMode) {
      if (p === "prompt" || p === "linkedin-steps" || p === "email-steps") return true;
      if (p === "account") return stepsReady;
      return false;
    }
    if (p === "prospects") return true;
    if (p === "prompt") return prospectsReady;
    if (p === "linkedin-steps") return prospectsReady;
    if (p === "email-steps") return prospectsReady;
    if (p === "account") return prospectsReady && stepsReady;
    if (p === "summary") return prospectsReady && stepsReady && accountsReady;
    return false;
  }

  const PAGE_LABELS: Record<WizardPage, string> = {
    prospects: "Choose Prospects",
    prompt: "Campaign Context",
    "linkedin-steps": "LinkedIn Steps",
    "email-steps": "Email Steps",
    account: hasLinkedInStep ? "Choose Account" : "Choose Mailbox",
    summary: "Summary",
  };

  const PAGE_ICONS: Record<WizardPage, React.ReactNode> = {
    prospects: <RiAddLine size={14} />,
    prompt: <RiRobot2Line size={14} />,
    "linkedin-steps": <RiLinkedinBoxLine size={14} />,
    "email-steps": <RiMailLine size={14} />,
    account: <RiUser3Line size={14} />,
    summary: "✓",
  };

  return (
    <div className="fixed inset-0 z-50 bg-base-100 flex flex-col">
      {/* Top bar */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-base-300/50 shrink-0">
        <div className="flex items-center gap-3">
          {editingName ? (
            <input
              autoFocus
              className="input input-xs input-bordered bg-base-300/50 font-semibold text-sm w-52"
              value={nameValue}
              onChange={(e) => setNameValue(e.target.value)}
              onBlur={saveWorkflowName}
              onKeyDown={(e) => { if (e.key === "Enter") saveWorkflowName(); if (e.key === "Escape") { setEditingName(false); setNameValue(workflowName); } }}
              disabled={nameSaving}
            />
          ) : (
            <button
              className="font-semibold text-sm hover:text-primary transition-colors cursor-pointer"
              onClick={() => { setNameValue(workflowName); setEditingName(true); }}
              title="Click to rename"
            >
              {workflowName}
            </button>
          )}
          <span className="text-base-content/70">·</span>
          <span className="text-sm text-base-content/70">{PAGE_LABELS[page]}</span>
        </div>
        <button aria-label="Close"
          className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-base-content/70 hover:text-base-content hover:bg-base-300/50 transition-colors"
          onClick={close}
          disabled={launching || saving}
        >
          ✕
        </button>
      </div>

      <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
        {/* Left nav; a row of steps on a small screen */}
        <div className="md:w-56 shrink-0 border-b md:border-b-0 md:border-r border-base-300/50 p-2 md:p-4 flex md:flex-col gap-1 overflow-auto">
          {pages.map((p) => {
            const active = page === p;
            const canNav = canGoTo(p);
            return (
              <button
                key={p}
                onClick={() => setPage(p)}
                disabled={!canNav}
                aria-current={active ? "step" : undefined}
                className={`shrink-0 md:w-full text-left flex items-center gap-3 px-3 py-2 md:py-3 rounded-lg transition-colors ${
                  active
                    ? "bg-primary/10 border border-primary/30"
                    : canNav
                    ? "hover:bg-base-200"
                    : "opacity-60 cursor-not-allowed"
                }`}
              >
                <span
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold ${
                    active ? "bg-primary text-primary-content" : "bg-base-300 text-base-content/70"
                  }`}
                >
                  {PAGE_ICONS[p]}
                </span>
                <div className="min-w-0">
                  <p className={`text-xs font-semibold ${active ? "text-primary" : "text-base-content"}`}>
                    {PAGE_LABELS[p]}
                  </p>
                  {p === "prospects" && selectedList && (
                    <p className="text-xs text-base-content/70 truncate">{selectedList.name}</p>
                  )}
                  {p === "linkedin-steps" && wizardSteps.filter(s => s.track === "linkedin").length > 0 && (
                    <p className="text-xs text-base-content/70">{wizardSteps.filter(s => s.track === "linkedin").length} step{wizardSteps.filter(s => s.track === "linkedin").length !== 1 ? "s" : ""}</p>
                  )}
                  {p === "email-steps" && wizardSteps.filter(s => s.track === "email").length > 0 && (
                    <p className="text-xs text-base-content/70">{wizardSteps.filter(s => s.track === "email").length} step{wizardSteps.filter(s => s.track === "email").length !== 1 ? "s" : ""}</p>
                  )}
                  {p === "prompt" && campaignPrompt.trim() && (
                    <p className="text-xs text-base-content/70 truncate">{campaignPrompt.trim().slice(0, 24)}{campaignPrompt.trim().length > 24 ? "…" : ""}</p>
                  )}
                  {p === "account" && hasLinkedInStep && selectedAccount && (
                    <p className="text-xs text-base-content/70 truncate">{selectedAccount.name}</p>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto pt-5 px-4 md:pt-10 md:px-10 pb-6">
            <div className={`w-full mx-auto ${page === "prospects" ? "max-w-5xl" : "max-w-2xl"}`}>

              {/* ── Page: Prospects ── */}
              {page === "prospects" && (() => {
                const filteredLists = lists.filter((l) =>
                  listSearch.trim() === ""
                    ? true
                    : l.name.toLowerCase().includes(listSearch.toLowerCase())
                );
                return (
                  <div className="flex flex-col" style={{ minHeight: "calc(100vh - 260px)" }}>
                    <h2 className="text-xl font-semibold mb-1">{isAddContacts ? "Add contacts to campaign" : "Choose your prospects"}</h2>
                    <p className="text-base-content/70 text-sm mb-4">
                      {isAddContacts
                        ? "Pick contacts from any list to enroll into the running campaign. Already-enrolled contacts are skipped."
                        : "Pick a list, then choose all contacts or a manual subset."}
                    </p>

                    <div className="flex flex-col md:flex-row gap-6 flex-1 min-h-0">
                      {/* ── Left: Lists picker ── */}
                      <div className="w-full md:w-72 shrink-0 flex flex-col min-h-0">
                        <div className="flex items-center justify-between mb-2">
                          <p className="text-xs text-base-content/70 uppercase tracking-wide">Lists</p>
                          <span className="text-xs text-base-content/70">{lists.length}</span>
                        </div>
                        <div className="relative mb-2">
                          <RiSearchLine size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-base-content/70" />
                          <input
                            type="text"
                            value={listSearch}
                            onChange={(e) => setListSearch(e.target.value)}
                            placeholder="Search lists…"
                            className="w-full pl-7 pr-2 py-1.5 text-xs rounded-lg bg-base-200 border border-base-300/50 focus:border-primary/40 focus:outline-none placeholder:text-base-content/70"
                          />
                        </div>
                        <div className="flex-1 overflow-y-auto rounded-lg border border-base-300/30 bg-base-200/30">
                          {lists.length === 0 ? (
                            <p className="text-xs text-base-content/70 p-4">
                              No lists yet.{" "}
                              <Link href="/lists" className="text-primary underline">Create one</Link>
                            </p>
                          ) : filteredLists.length === 0 ? (
                            <p className="text-xs text-base-content/70 p-4">No lists match.</p>
                          ) : (
                            filteredLists.map((l) => {
                              const active = listId === String(l.id);
                              return (
                                <button
                                  key={l.id}
                                  onClick={() => selectList(String(l.id))}
                                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-sm border-b border-base-300/20 last:border-0 transition-colors ${
                                    active
                                      ? "bg-primary/10 text-primary"
                                      : "hover:bg-base-200/60 text-base-content/80"
                                  }`}
                                >
                                  <span className="truncate">{l.name}</span>
                                  <span className={`text-xs shrink-0 ${active ? "text-primary" : "text-base-content/70"}`}>
                                    {l.target_count ?? 0}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>

                      {/* ── Right: Mode toggle + content ── */}
                      <div className="flex-1 min-w-0 flex flex-col min-h-0">
                        {!listId ? (
                          <div className="flex-1 flex items-center justify-center">
                            <p className="text-sm text-base-content/70">Select a list to choose contacts.</p>
                          </div>
                        ) : (
                          <>
                            {/* Mode toggle — always at top of right column */}
                            <div className="flex gap-2 mb-3">
                              <button
                                onClick={() => { setProspectMode("all"); setSelectedTargetIds(new Set(listTargets.map((t) => t.id))); }}
                                className={`flex-1 px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors ${prospectMode === "all" ? "bg-primary/10 border-primary/40 text-primary" : "bg-base-200 border-base-300/50 hover:border-base-300 text-base-content/70"}`}
                              >
                                All contacts in list
                                <span className="ml-1 text-xs">({listTargets.length})</span>
                              </button>
                              <button
                                onClick={() => setProspectMode("manual")}
                                className={`flex-1 px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors ${prospectMode === "manual" ? "bg-primary/10 border-primary/40 text-primary" : "bg-base-200 border-base-300/50 hover:border-base-300 text-base-content/70"}`}
                              >
                                Manual selection
                                {prospectMode === "manual" && (
                                  <span className="ml-1 text-xs">({selectedTargetIds.size} selected)</span>
                                )}
                              </button>
                            </div>

                            {/* Status / banner */}
                            {conflictsLoading && <p className="text-xs text-base-content/70 mb-2">Checking for conflicts...</p>}
                            {isAddContacts && (
                              <div className="px-3 py-2 rounded-lg text-xs mb-3 bg-base-200/50 border border-base-300/40 text-base-content/70">
                                Already-enrolled contacts are skipped automatically.
                              </div>
                            )}
                            {!isAddContacts && !conflictsLoading && conflicts && conflicts.blocked > 0 && (
                              <div className={`px-3 py-2 rounded-lg text-xs mb-3 ${allBlocked ? "bg-error/10 text-error" : "bg-warning/10 text-warning"}`}>
                                {allBlocked
                                  ? `All ${conflicts.total} prospects are already active in another campaign. Choose a different list.`
                                  : `${conflicts.blocked} of ${conflicts.total} prospects are already active elsewhere and will be excluded.`}
                              </div>
                            )}
                            {!isAddContacts && !conflictsLoading && conflicts && conflicts.blocked === 0 && listId && (
                              <p className="text-xs text-success mb-3">All {conflicts.total} prospects are available.</p>
                            )}

                            {/* Content */}
                            {prospectMode === "all" ? (
                              <div className="flex-1 flex items-center justify-center rounded-xl border border-base-300/30 bg-base-200/20">
                                <div className="text-center">
                                  <p className="text-3xl font-semibold text-base-content/80">
                                    {selectedTargetIds.size}
                                  </p>
                                  <p className="text-xs text-base-content/70 mt-1">
                                    contact{selectedTargetIds.size !== 1 ? "s" : ""} will be enrolled
                                  </p>
                                </div>
                              </div>
                            ) : (
                              <div className="flex-1 min-h-0 border border-base-300/50 rounded-xl overflow-hidden flex flex-col">
                                <div className="px-4 py-2.5 bg-base-200 border-b border-base-300/50 flex items-center gap-3 shrink-0">
                                  <input
                                    type="checkbox"
                                    className="w-3.5 h-3.5 rounded border border-base-300 bg-base-300/50 accent-primary cursor-pointer"
                                    checked={selectedTargetIds.size === listTargets.length && listTargets.length > 0}
                                    onChange={toggleAllTargets}
                                  />
                                  <span className="text-xs text-base-content/70">
                                    {selectedTargetIds.size === listTargets.length
                                      ? `All ${listTargets.length} selected`
                                      : `${selectedTargetIds.size} of ${listTargets.length} selected`}
                                  </span>
                                </div>
                                <div className="flex-1 overflow-y-auto">
                                  {listTargets.map((t) => (
                                    <label
                                      key={t.id}
                                      className="flex items-center gap-3 px-4 py-2.5 hover:bg-base-200/60 cursor-pointer border-b border-base-300/30 last:border-0"
                                    >
                                      <input
                                        type="checkbox"
                                        className="w-3.5 h-3.5 rounded border border-base-300 bg-base-300/50 accent-primary cursor-pointer shrink-0"
                                        checked={selectedTargetIds.has(t.id)}
                                        onChange={() => toggleTarget(t.id)}
                                      />
                                      <div className="min-w-0 flex-1">
                                        <p className="text-sm font-medium truncate">{t.full_name ?? "—"}</p>
                                        {(t.title || t.company) && (
                                          <p className="text-xs text-base-content/70 truncate">{[t.title, t.company].filter(Boolean).join(" · ")}</p>
                                        )}
                                      </div>
                                    </label>
                                  ))}
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* ── Page: Campaign Prompt ── */}
              {page === "prompt" && (
                <div>
                  <h2 className="text-xl font-semibold mb-1">Campaign context</h2>
                  <p className="text-base-content/70 text-sm mb-6">
                    What&apos;s unique about this campaign? The AI reads this for every message it writes — use it to set the angle, persona, USP, or tone. Optional but recommended when using AI-generated steps.
                  </p>
                  <textarea
                    value={campaignPrompt}
                    onChange={(e) => setCampaignPrompt(e.target.value)}
                    rows={10}
                    placeholder={"This campaign targets CTOs at Series B startups in fintech. Lead with the compliance angle — our product helps them pass SOC2 without hiring a dedicated security team. Keep the tone direct and peer-to-peer, not vendor-y."}
                    className="w-full bg-base-300/40 border border-base-300/50 rounded-xl px-4 py-3 text-sm text-base-content placeholder:text-base-content/70 focus:outline-none focus:border-primary/40 resize-y leading-relaxed"
                  />
                  <p className="text-xs text-base-content/70 mt-2">{campaignPrompt.length} chars</p>
                </div>
              )}

              {/* ── Pages: LinkedIn Steps / Email Steps ── */}
              {(page === "linkedin-steps" || page === "email-steps") && (() => {
                const track: Track = page === "linkedin-steps" ? "linkedin" : "email";
                const trackSteps = wizardSteps.map((ws, idx) => ({ ws, idx })).filter(({ ws }) => ws.track === track);

                function StepCard({ ws, idx, isFirst }: { ws: WizardStep; idx: number; isFirst: boolean }) {
                  return (
                    <div>
                      {!isFirst && (
                        <div className="flex items-center gap-2 py-1 pl-3">
                          <div className="flex flex-col items-center gap-0.5">
                            <div className="w-px h-2 bg-base-300/60" />
                            <RiTimeLine size={11} className="text-base-content/70" />
                            <div className="w-px h-2 bg-base-300/60" />
                          </div>
                          <span className="text-xs text-base-content/70">
                            {ws.delayDaysBefore > 0 ? waitLabel(ws.delayDaysBefore) : "Immediately"}
                          </span>
                        </div>
                      )}
                      <div
                        className="flex items-center gap-2 border rounded-xl px-3 py-2.5 cursor-pointer transition-colors bg-base-200 border-base-300/50 hover:border-primary/30 hover:bg-base-200/80 group"
                        onClick={() => setConfigIdx(idx)}
                      >
                        <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${STEP_COLORS[ws.type]}`}>
                          {STEP_ICONS[ws.type]}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium truncate">
                            {ws.type === "email" ? getEmailStepLabel(wizardSteps, idx) : ws.type === "message" ? getMessageStepLabel(wizardSteps, idx) : STEP_LABELS[ws.type]}
                          </p>
                          {ws.type === "connect" && ws.connectNote && (
                            <p className="text-[11px] text-base-content/70 truncate">Note: {ws.connectNote}</p>
                          )}
                          {ws.type !== "visit" && ws.type !== "connect" && ws.templateIds.length > 0 && (
                            <p className="text-[11px] text-base-content/70">{ws.templateIds.length} template{ws.templateIds.length > 1 ? "s" : ""}</p>
                          )}
                          {ws.type === "sales_inmail" && hasPremium && ws.aiEnabled && (
                            <p className="text-[11px] text-base-content/70 italic">AI writes subject + body</p>
                          )}
                          {ws.type === "sales_inmail" && !(hasPremium && ws.aiEnabled) && (
                            <p className={`text-[11px] truncate ${ws.emailSubject ? "text-base-content/70" : "text-error italic"}`}>{ws.emailSubject || "No subject — required"}</p>
                          )}
                          {ws.type === "email" && ws.emailSubject && (
                            <p className="text-[11px] text-base-content/70 truncate">{ws.emailSubject}</p>
                          )}
                          {ws.type === "email" && !ws.emailSubject && (
                            <p className="text-[11px] text-base-content/70 italic">No subject</p>
                          )}
                          {ws.aiEnabled && (
                            <p className="text-[11px] text-primary flex items-center gap-0.5 mt-0.5"><RiRobot2Line size={9} /> AI</p>
                          )}
                        </div>
                        <RiEditLine size={12} className="text-base-content/70 group-hover:text-base-content transition-colors shrink-0 mr-0.5" />
                        <button aria-label="Delete"
                          className="inline-flex items-center p-1 rounded-md bg-error/10 text-error border border-error/20 hover:bg-error/20 transition-colors shrink-0"
                          onClick={(e) => { e.stopPropagation(); removeWizardStep(idx); }}
                        >
                          <RiDeleteBinLine size={11} />
                        </button>
                      </div>
                    </div>
                  );
                }

                const otherTrack: Track = track === "linkedin" ? "email" : "linkedin";
                const otherCount = wizardSteps.filter((s) => s.track === otherTrack).length;

                return (
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      {track === "linkedin" ? (
                        <RiLinkedinBoxLine size={20} className="text-primary" />
                      ) : (
                        <RiMailLine size={20} className="text-warning" />
                      )}
                      <h2 className="text-xl font-semibold">{track === "linkedin" ? "LinkedIn steps" : "Email steps"}</h2>
                    </div>
                    <p className="text-base-content/70 text-sm mb-6">
                      {track === "linkedin"
                        ? "Profile visit, connection request, and follow-up message steps. Run in sequence."
                        : "Cold email and follow-ups. Run in sequence, independently of the LinkedIn track."}
                      {otherCount > 0 && (
                        <span className="text-base-content/70"> · Both tracks execute in parallel.</span>
                      )}
                    </p>

                    {track === "linkedin" && allowed && !previewOnly && !serverLinkedIn && <p role="note" className="mb-6 border border-warning/40 bg-warning/10 rounded-xl px-5 py-4 text-sm">Automatic LinkedIn actions are turned off on this server, so a campaign with LinkedIn steps cannot start. Leave this page empty and choose Next to build an email campaign.</p>}
                    <div className="space-y-0 mb-5">
                      {trackSteps.length === 0 ? (
                        <div className="text-center py-10 border border-dashed border-base-300/60 rounded-xl text-base-content/70 text-sm">
                          {track === "linkedin" ? "No LinkedIn steps yet. Add your first step below." : "No email steps yet. Add your first step below."}
                        </div>
                      ) : (
                        trackSteps.map(({ ws, idx }, pos) => <StepCard key={idx} ws={ws} idx={idx} isFirst={pos === 0} />)
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-base-content/70 mr-1">Add step:</span>
                      {track === "linkedin"
                        ? (["visit", "connect", "message", "sales_inmail"] as const)
                            // Sales Nav InMail is a premium feature — hide from the picker in the public build.
                            .filter((type) => type !== "sales_inmail" || hasPremium)
                            .map((type) => {
                            const disabled = type === "connect" && hasConnect;
                            return (
                              <button key={type} onClick={() => !disabled && addWizardStep(type)} title={disabled ? "Connection step can only be added once" : undefined}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border transition-colors text-xs ${disabled ? "border-base-300/20 bg-base-200/40 text-base-content/70 cursor-not-allowed" : "border-primary/20 bg-primary/5 hover:bg-primary/10 text-primary hover:text-primary"}`}>
                                <RiAddLine size={11} /> {STEP_LABELS[type]}
                              </button>
                            );
                          })
                        : (
                            <button onClick={() => addWizardStep("email")}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border transition-colors text-xs border-warning/20 bg-warning/5 hover:bg-warning/10 text-warning hover:text-warning">
                              <RiAddLine size={11} /> {trackSteps.length === 0 ? "Cold Email" : `Follow-up ${trackSteps.length}`}
                            </button>
                          )}
                    </div>
                  </div>
                );
              })()}

              {/* ── Page: Account ── */}
              {page === "account" && (
                <div>
                  <h2 className="text-xl font-semibold mb-1">{hasLinkedInStep ? "Choose your accounts" : "Choose your mailbox"}</h2>
                  <p className="text-base-content/70 text-sm mb-6">
                    {hasLinkedInStep ? `Select the account${hasEmailStep ? "s" : ""} that will execute this campaign.` : "This campaign only sends email. It does not use LinkedIn."}
                  </p>

                  {hasLinkedInStep && allowed && !previewOnly && !serverLinkedIn && <p role="alert" className="mb-6 border border-warning/40 bg-warning/10 rounded-xl px-5 py-4 text-sm">Automatic LinkedIn actions are turned off on this server. Go back and remove the LinkedIn steps to run this as an email campaign.</p>}
                  {hasLinkedInStep && <div className="mb-8">
                      <div className="mb-3">
                        <h3 className="text-base font-semibold">LinkedIn account</h3>
                      </div>
                      <div className="flex flex-col gap-2">
                        {accounts.filter((a) => a.is_authenticated || previewOnly).length === 0 ? (
                          <p className="text-sm text-warning">
                            No authenticated accounts.{" "}
                            <Link href="/settings?tab=linkedin" className="underline">Authenticate one first.</Link>
                          </p>
                        ) : accounts.filter((a) => a.is_authenticated || previewOnly).map((a) => {
                          const connLeft = a.daily_connection_limit - a.connections_today;
                          const msgLeft = a.daily_message_limit - a.messages_today;
                          const inmailLeft = a.daily_inmail_limit - a.inmails_today;
                          return (
                            <button
                              key={a.id}
                              onClick={() => setAccountId(String(a.id))}
                              className={`flex items-center gap-4 px-4 py-3 rounded-xl border transition-colors text-left ${
                                accountId === String(a.id)
                                  ? "bg-primary/10 border-primary/40"
                                  : "bg-base-200 border-base-300/50 hover:border-base-300"
                              }`}
                            >
                              <span className={`w-10 h-10 rounded-lg flex items-center justify-center text-sm font-bold shrink-0 ${accountId === String(a.id) ? "bg-primary text-primary-content" : "bg-base-300 text-base-content/70"}`}>
                                {a.name.charAt(0).toUpperCase()}
                              </span>
                              <div className="flex-1 min-w-0">
                                <p className={`font-medium text-sm ${accountId === String(a.id) ? "text-primary" : ""}`}>{a.name}</p>
                                <p className="text-xs text-base-content/70">{connLeft} connections left today · {msgLeft} messages left today · {inmailLeft} InMails left today</p>
                              </div>
                              {accountId === String(a.id) && <span className="ml-auto text-primary text-xs font-semibold shrink-0">Selected</span>}
                            </button>
                          );
                        })}
                      </div>
                  </div>}

                  {hasEmailStep && (
                    <div>
                      <div className="mb-3">
                        <h3 className="text-base font-semibold">Email accounts</h3>
                        <p className="text-xs text-base-content/70 mt-0.5">Select one or more. Contacts are distributed by company — all contacts at the same company get one sender.</p>
                      </div>
                      <div className="flex flex-col gap-2">
                        {emailAccounts.filter((e) => e.is_verified).length === 0 ? (
                          <p className="text-sm text-warning">
                            No verified email accounts.{" "}
                            <Link href="/settings?tab=email" className="underline">Add one in Settings.</Link>
                          </p>
                        ) : emailAccounts.filter((e) => e.is_verified).map((e) => {
                          const selected = emailAccountIds.has(e.id);
                          const inUse = e.active_run_count > 0;
                          const locked = activeRunEmailAccountIds.includes(e.id);
                          return (
                            <button
                              key={e.id}
                              onClick={() => {
                                if (locked) return;
                                setEmailAccountIds(prev => {
                                  const next = new Set(prev);
                                  if (next.has(e.id)) next.delete(e.id); else next.add(e.id);
                                  return next;
                                });
                              }}
                              className={`flex items-center gap-4 px-4 py-3 rounded-xl border transition-colors text-left ${
                                locked
                                  ? "bg-warning/10 border-warning/30 cursor-not-allowed"
                                  : selected
                                  ? "bg-warning/10 border-warning/30"
                                  : "bg-base-200 border-base-300/50 hover:border-base-300"
                              }`}
                            >
                              <span className={`w-10 h-10 rounded-lg flex items-center justify-center text-sm font-bold shrink-0 ${selected || locked ? "bg-warning/10 text-warning" : "bg-base-300 text-base-content/70"}`}>
                                {e.name.charAt(0).toUpperCase()}
                              </span>
                              <div className="flex-1 min-w-0">
                                <p className={`font-medium text-sm ${selected || locked ? "text-warning" : ""}`}>{e.name}</p>
                                <p className="text-xs text-base-content/70">{e.from_email}</p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {locked ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-warning/10 text-warning border border-warning/30">
                                    <span className="w-1.5 h-1.5 rounded-full bg-warning" /> In use · locked
                                  </span>
                                ) : inUse ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-warning/15 text-warning">
                                    <span className="w-1.5 h-1.5 rounded-full bg-warning animate-pulse" /> In use
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-base-300/50 text-base-content/70">
                                    Free
                                  </span>
                                )}
                                {selected && !locked && <span className="text-warning text-xs font-semibold">Selected</span>}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ── Page: Summary ── */}
              {page === "summary" && (() => {
                const contactCount = selectedTargetIds.size;
                // Collect AI steps with their preview costs
                const aiSteps = wizardSteps.map((ws, i) => ({ ws, i })).filter(({ ws }) => ws.aiEnabled && (ws.type === "email" || ws.type === "message" || ws.type === "sales_inmail"));
                const hasCostData = aiSteps.some(({ i }) => stepPreviewCosts[i] != null);
                const totalAiCost = aiSteps.reduce((sum, { i }) => sum + (stepPreviewCosts[i]?.cost_usd ?? 0), 0) * contactCount;
                const totalTokens = aiSteps.reduce((sum, { i }) => {
                  const c = stepPreviewCosts[i];
                  return sum + (c ? c.input_tokens + c.output_tokens : 0);
                }, 0) * contactCount;

                return (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-xl font-semibold mb-0.5">{previewOnly ? "Campaign preview" : "Ready to launch"}</h2>
                      <p className="text-base-content/70 text-sm">{previewOnly ? "Nothing is sent. This shows what the campaign would do." : "Review your campaign before starting."}</p>
                    </div>
                    {previewOnly && (
                      <section aria-label="Needed before this campaign can start" className="border border-warning/40 bg-warning/10 rounded-xl px-5 py-4 text-sm">
                        <h3 className="font-medium mb-2">Needed before it can start</h3>
                        <ul className="space-y-1">
                          {([
                            ["Outreach allowed on this server", false],
                            ["At least one contact selected", contactCount > 0],
                            ...(hasLinkedInStep ? [["LinkedIn authorisation for automated actions", false]] : []),
                            ...(hasEmailStep ? [["A verified email account to send from", selectedEmailAccounts.length > 0]] : []),
                          ] as Array<[string, boolean]>).map(([need, met]) => (
                            <li key={need} className="flex gap-2"><span className="w-14 shrink-0 font-medium">{met ? "Ready" : "Missing"}</span>{need}</li>
                          ))}
                        </ul>
                      </section>
                    )}

                    {/* Campaign overview card */}
                    <div className="bg-base-200 border border-base-300/50 rounded-xl overflow-hidden">
                      {/* Header strip */}
                      <div className="bg-primary/10 border-b border-base-300/50 px-5 py-3 flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-primary/15 flex items-center justify-center shrink-0">
                          <RiRobot2Line size={15} className="text-primary" />
                        </div>
                        <div>
                          <p className="font-semibold text-sm">{workflowName}</p>
                          <p className="text-xs text-base-content/70">{wizardSteps.length} step{wizardSteps.length !== 1 ? "s" : ""} · {contactCount} contact{contactCount !== 1 ? "s" : ""}</p>
                        </div>
                      </div>

                      {/* Details grid */}
                      <div className="divide-y divide-base-300/40">
                        <div className="grid grid-cols-2 px-5 py-3 text-sm">
                          <span className="text-base-content/70">List</span>
                          <div className="text-right">
                            <span className="font-medium">{selectedList?.name}</span>
                            <p className="text-xs text-base-content/70 mt-0.5">
                              {selectedTargetIds.size === listTargets.length
                                ? `${contactCount} contacts`
                                : `${contactCount} of ${listTargets.length} selected`}
                            </p>
                          </div>
                        </div>
                        {hasLinkedInStep && selectedAccount && (
                          <div className="grid grid-cols-2 px-5 py-3 text-sm">
                            <span className="text-base-content/70">LinkedIn</span>
                            <span className="font-medium text-right">{selectedAccount.name}</span>
                          </div>
                        )}
                        {hasEmailStep && (
                          <div className="grid grid-cols-2 px-5 py-3 text-sm">
                            <span className="text-base-content/70">Email from</span>
                            {selectedEmailAccounts.length > 0 ? (
                              <div className="text-right space-y-1">
                                {selectedEmailAccounts.map(e => (
                                  <div key={e.id}>
                                    <span className="font-medium">{e.name}</span>
                                    <p className="text-xs text-base-content/70">{e.from_email}</p>
                                    <p className="text-xs text-base-content/70 mt-1">{timetable(e)}</p>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <span className="text-warning text-xs text-right">Not selected — email steps skipped</span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Step sequence */}
                    {(() => {
                      const summaryLiSteps = wizardSteps.map((ws, i) => ({ ws, i })).filter(({ ws }) => ws.track === "linkedin");
                      const summaryEmSteps = wizardSteps.map((ws, i) => ({ ws, i })).filter(({ ws }) => ws.track === "email");
                      const isDualSummary = summaryLiSteps.length > 0 && summaryEmSteps.length > 0;

                      function SummaryTrack({ steps, trackLabel, trackColor }: { steps: { ws: WizardStep; i: number }[]; trackLabel: string; trackColor: string }) {
                        return (
                          <div>
                            <div className={`px-4 py-2 border-b border-base-300/30 text-xs font-semibold ${trackColor}`}>{trackLabel}</div>
                            <div className="divide-y divide-base-300/20">
                              {steps.map(({ ws, i }) => {
                                const label = ws.type === "email" ? getEmailStepLabel(wizardSteps, i) : ws.type === "message" ? getMessageStepLabel(wizardSteps, i) : STEP_LABELS[ws.type];
                                const cost = stepPreviewCosts[i];
                                const colorClass = STEP_COLORS[ws.type] ?? "bg-base-300/30 text-base-content/70 border-base-300/30";
                                return (
                                  <div key={i}>
                                    {ws.delayDaysBefore > 0 && (
                                      <div className="flex items-center gap-1.5 text-xs text-base-content/70 px-5 py-1.5 bg-base-300/20">
                                        <RiTimeLine size={10} /> {waitLabel(ws.delayDaysBefore)}
                                      </div>
                                    )}
                                    <div className="px-5 py-2.5 flex items-center gap-3">
                                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs border font-medium ${colorClass}`}>
                                        {STEP_ICONS[ws.type]} {label}
                                      </span>
                                      <div className="flex-1" />
                                      {ws.aiEnabled && (
                                        <span className="inline-flex items-center gap-1.5 text-xs">
                                          <RiRobot2Line size={11} className="text-primary" />
                                          {cost ? <span className="text-base-content/70">${cost.cost_usd.toFixed(5)}</span> : <span className="text-base-content/70 italic">preview to estimate</span>}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div className="bg-base-200 border border-base-300/50 rounded-xl overflow-hidden">
                          <div className="px-5 py-3 border-b border-base-300/40 flex items-center justify-between">
                            <p className="text-xs font-medium text-base-content/70 uppercase tracking-widest">Sequence</p>
                            {isDualSummary && (
                              <span className="inline-flex items-center gap-1 text-xs text-primary bg-primary/8 px-2 py-0.5 rounded-full border border-primary/15">
                                <RiArrowRightLine size={10} /> Parallel tracks
                              </span>
                            )}
                          </div>
                          {isDualSummary ? (
                            <div className="grid grid-cols-2 divide-x divide-base-300/30">
                              <SummaryTrack steps={summaryLiSteps} trackLabel="LinkedIn" trackColor="text-primary" />
                              <SummaryTrack steps={summaryEmSteps} trackLabel="Email" trackColor="text-warning" />
                            </div>
                          ) : (
                            <div className="divide-y divide-base-300/30">
                              {wizardSteps.map((ws, i) => {
                                const label = ws.type === "email" ? getEmailStepLabel(wizardSteps, i) : ws.type === "message" ? getMessageStepLabel(wizardSteps, i) : STEP_LABELS[ws.type];
                                const cost = stepPreviewCosts[i];
                                const colorClass = STEP_COLORS[ws.type] ?? "bg-base-300/30 text-base-content/70 border-base-300/30";
                                return (
                                  <div key={i}>
                                    {ws.delayDaysBefore > 0 && (
                                      <div className="flex items-center gap-1.5 text-xs text-base-content/70 px-5 py-2 bg-base-300/20">
                                        <RiTimeLine size={10} /> {waitLabel(ws.delayDaysBefore)}
                                      </div>
                                    )}
                                    <div className="px-5 py-3 flex items-center gap-3">
                                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs border font-medium ${colorClass}`}>
                                        {STEP_ICONS[ws.type]} {label}
                                      </span>
                                      <div className="flex-1" />
                                      {ws.aiEnabled && (
                                        <span className="inline-flex items-center gap-1.5 text-xs">
                                          <RiRobot2Line size={11} className="text-primary" />
                                          {cost ? <span className="text-base-content/70">${cost.cost_usd.toFixed(5)} · {(cost.input_tokens + cost.output_tokens).toLocaleString()} tok</span> : <span className="text-base-content/70 italic">preview to estimate</span>}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* AI Cost estimate */}
                    {aiSteps.length > 0 && (
                      <div className={`rounded-xl border overflow-hidden ${hasCostData ? "border-primary/20 bg-primary/5" : "border-base-300/50 bg-base-200"}`}>
                        <div className="px-5 py-3 border-b border-base-300/30 flex items-center gap-2">
                          <RiRobot2Line size={13} className={hasCostData ? "text-primary" : "text-base-content/70"} />
                          <p className="text-xs font-medium text-base-content/70 uppercase tracking-widest">AI Cost Estimate</p>
                        </div>
                        {!hasCostData ? (
                          <div className="px-5 py-4 text-xs text-base-content/70">
                            Run an AI preview on your steps to get a cost estimate for this campaign.
                          </div>
                        ) : (
                          <div className="divide-y divide-base-300/30">
                            {aiSteps.map(({ ws, i }) => {
                              const cost = stepPreviewCosts[i];
                              const label = ws.type === "email" ? getEmailStepLabel(wizardSteps, i) : getMessageStepLabel(wizardSteps, i);
                              if (!cost) return (
                                <div key={i} className="grid grid-cols-[1fr_auto] px-5 py-2.5 text-xs items-center gap-4">
                                  <span className="text-base-content/70">{label}</span>
                                  <span className="text-base-content/70 italic">no preview</span>
                                </div>
                              );
                              const stepTotal = cost.cost_usd * contactCount;
                              return (
                                <div key={i} className="grid grid-cols-[1fr_auto_auto] px-5 py-2.5 text-xs items-center gap-4">
                                  <span className="text-base-content/70 font-medium">{label}</span>
                                  <span className="text-base-content/70">${cost.cost_usd.toFixed(5)} × {contactCount}</span>
                                  <span className="font-semibold text-base-content tabular-nums">${stepTotal.toFixed(4)}</span>
                                </div>
                              );
                            })}
                            {aiSteps.filter(({ i }) => stepPreviewCosts[i]).length > 0 && (
                              <div className="grid grid-cols-[1fr_auto] px-5 py-3 text-sm items-center bg-primary/5">
                                <div>
                                  <span className="font-semibold text-base-content">Total estimated cost</span>
                                  <p className="text-xs text-base-content/70 mt-0.5">{totalTokens.toLocaleString()} tokens across {contactCount} contacts</p>
                                </div>
                                <span className="text-lg font-bold text-primary tabular-nums">${totalAiCost.toFixed(4)}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Warnings */}
                    {conflicts && conflicts.blocked > 0 && (
                      <p className="text-xs text-warning flex items-center gap-1.5">
                        <span className="w-1 h-1 rounded-full bg-warning inline-block" />
                        {conflicts.blocked} prospect{conflicts.blocked !== 1 ? "s" : ""} active elsewhere will be excluded.
                      </p>
                    )}
                    {hasEmailStep && (() => {
                      const without = listTargets.filter(t => selectedTargetIds.has(t.id) && !t.email).length;
                      return without > 0 && <p className="text-xs text-warning">{without} of {contactCount} contact{contactCount !== 1 ? "s have" : " has"} no email address in Linki and will be skipped. Use Find emails on the list, or add the address to the contact.</p>;
                    })()}
                    {hasEmailStep && wizardSteps.filter(s => s.type === "email").length > 1 && selectedEmailAccounts.length > 0 && (selectedEmailAccounts.every(e => e.reads_replies)
                      ? <p className="text-xs text-base-content/70">Linki reads the inbox before each follow-up. Anyone who has replied gets no more emails from this campaign.</p>
                      : <p className="text-xs text-warning">Linki cannot read replies in this mailbox, so follow-ups also go to people who have replied. Add its incoming mail settings under Settings, Email.</p>)}
                    {!previewOnly && <p className="text-xs text-base-content/70">After you click Launch, each email leaves at its own time within the hours of the mailbox.</p>}
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Bottom nav */}
          <div className="border-t border-base-300/50 px-10 py-4 flex justify-between items-center shrink-0">
            <div className="flex items-center gap-2">
              <button
                className="inline-flex items-center px-3 py-1.5 rounded-lg text-sm text-base-content/70 hover:text-base-content hover:bg-base-300/50 transition-colors disabled:opacity-40"
                onClick={pageIdx === 0 ? close : () => setPage(pages[pageIdx - 1])}
                disabled={launching || saving}
              >
                {pageIdx === 0 ? "Cancel" : "← Back"}
              </button>
              {canSaveDraft && (!!listId || wizardSteps.length > 0) && (
                <button
                  className="inline-flex items-center px-3 py-1.5 rounded-lg text-sm text-base-content/70 hover:text-base-content hover:bg-base-300/50 transition-colors disabled:opacity-40"
                  onClick={saveDraft}
                  disabled={saving || launching}
                >
                  <Busy when={saving}>Save draft</Busy>
                </button>
              )}
            </div>

            {isStepsOnly ? (
              <button
                className="inline-flex items-center px-6 py-1.5 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors disabled:opacity-40"
                onClick={saveAndClose}
                disabled={saving || wizardSteps.length === 0}
              >
                <Busy when={saving}>Save</Busy>
              </button>
            ) : isAddContacts ? (
              <button
                className="inline-flex items-center gap-1.5 px-6 py-1.5 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors disabled:opacity-40"
                data-linki-external="" onClick={enrollContacts}
                disabled={launching || !prospectsReady || selectedTargetIds.size === 0}
              >
                {launching
                  ? <><span className="loading loading-spinner loading-xs" /> Enrolling…</>
                  : `Enroll ${selectedTargetIds.size} contact${selectedTargetIds.size !== 1 ? "s" : ""}`}
              </button>
            ) : isEditMode && page === "account" ? (
              <button
                className="inline-flex items-center px-6 py-1.5 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors disabled:opacity-40"
                onClick={saveAndClose}
                disabled={saving || wizardSteps.length === 0}
              >
                <Busy when={saving}>Save changes</Busy>
              </button>
            ) : page !== "summary" ? (
              <button
                className="inline-flex items-center px-6 py-1.5 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors disabled:opacity-40"
                disabled={
                  (page === "prospects" && (!prospectsReady || conflictsLoading)) ||
                  (page === "email-steps" && wizardSteps.length === 0) ||
                  (page === "account" && !accountsReady)
                }
                onClick={() => setPage(pages[pageIdx + 1])}
              >
                Next →
              </button>
            ) : (
              <button
                className="inline-flex items-center gap-1.5 px-8 py-1.5 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors disabled:opacity-40"
                data-linki-external="" onClick={launch}
                disabled={launching || previewOnly}
              >
                {launching
                  ? <><span className="loading loading-spinner loading-xs" /> Launching...</>
                  : previewOnly ? "Preview only" : "Launch Campaign"}
              </button>
            )}
          </div>
        </div>
      </div>

      {askClose && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4" onClick={() => setAskClose(false)}>
          <div role="alertdialog" aria-labelledby="unsaved-title" className="bg-base-200 border border-base-300/50 rounded-xl p-6 max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <h3 id="unsaved-title" className="font-semibold text-base mb-2">Keep your changes?</h3>
            <p className="text-sm text-base-content/70 mb-5">You have changes that are not saved.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button className="btn btn-sm btn-ghost" onClick={onClose}>Close without saving</button>
              <button className="btn btn-sm" onClick={() => setAskClose(false)}>Go on editing</button>
              <button className="btn btn-sm btn-primary" disabled={saving} onClick={() => { setAskClose(false); void (canSaveDraft ? saveDraft() : saveAndClose()); }}>{canSaveDraft ? "Save draft" : "Save"}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Step Config Modal ── */}
      {configIdx !== null && (() => {
        const ws = wizardSteps[configIdx];
        const idx = configIdx;
        const stepLabel = ws.type === "email" ? getEmailStepLabel(wizardSteps, idx) : ws.type === "message" ? getMessageStepLabel(wizardSteps, idx) : STEP_LABELS[ws.type];
        return (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={() => setConfigIdx(null)}>
            <div
              className="bg-base-200 border border-base-300/50 rounded-2xl shadow-2xl w-full max-w-xl flex flex-col overflow-hidden"
              style={{ maxHeight: "85vh" }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal header */}
              <div className="flex items-center gap-3 px-5 py-4 border-b border-base-300/50 shrink-0">
                <span className={`w-8 h-8 rounded-lg flex items-center justify-center border ${STEP_COLORS[ws.type]}`}>
                  {STEP_ICONS[ws.type]}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-sm">{stepLabel}</p>
                  <p className="text-xs text-base-content/70 capitalize">{ws.track} track</p>
                </div>
                <button aria-label="Close"
                  type="button"
                  onClick={() => setConfigIdx(null)}
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-base-content/70 hover:text-base-content hover:bg-base-300/50 transition-colors text-base"
                >✕</button>
              </div>

              {/* Modal body */}
              <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">

                {/* Delay field */}
                <div className="flex items-center gap-3 pb-4 border-b border-base-300/30">
                  <RiTimeLine size={14} className="text-base-content/70 shrink-0" />
                  <span className="text-sm text-base-content/70">Wait before this step</span>
                  <div className="flex items-center gap-2 ml-auto">
                    <input
                      type="number"
                      min={0}
                      className="input input-xs input-bordered w-16 bg-base-300/50 text-xs text-center"
                      value={ws.delayDaysBefore}
                      onChange={(e) => updateStep(idx, { delayDaysBefore: Number(e.target.value) })}
                    />
                    <span className="text-xs text-base-content/70">days</span>
                  </div>
                </div>

                {ws.type === "visit" && (
                  <p className="text-sm text-base-content/70">
                    Visits the profile. They&apos;ll see you in &quot;Who viewed my profile&quot;. No further configuration needed.
                  </p>
                )}

                {ws.type === "connect" && (
                  <div className="space-y-4">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        id={`note-modal-${idx}`}
                        className="w-4 h-4 rounded border border-base-300 bg-base-300/50 accent-primary cursor-pointer"
                        checked={!!ws.connectNote}
                        onChange={(e) => updateStep(idx, { connectNote: e.target.checked ? " " : "" })}
                      />
                      <label htmlFor={`note-modal-${idx}`} className="text-sm cursor-pointer">
                        Include a connection note
                      </label>
                    </div>
                    {!!ws.connectNote && (
                      <div>
                        <div className="flex flex-wrap gap-1.5 mb-2">
                          {VARIABLES.map(v => (
                            <button key={v} type="button" onClick={() => updateStep(idx, { connectNote: ws.connectNote + v })} className="px-2 py-0.5 rounded bg-base-300/60 text-xs text-base-content/70 hover:text-base-content hover:bg-base-300 transition-colors font-mono">{v}</button>
                          ))}
                        </div>
                        <textarea
                          className="textarea textarea-bordered w-full bg-base-300/50 text-sm h-28 resize-none"
                          placeholder="Hi {{first_name}}, I'd love to connect..."
                          value={ws.connectNote.trimStart()}
                          onChange={(e) => updateStep(idx, { connectNote: e.target.value })}
                          maxLength={300}
                          autoFocus
                        />
                        <p className="text-xs text-base-content/70 mt-1">{ws.connectNote.length}/300 chars</p>
                      </div>
                    )}
                  </div>
                )}

                {(ws.type === "message" || ws.type === "sales_inmail") && (
                  <div className="space-y-4">
                    {ws.type === "sales_inmail" && !(hasPremium && ws.aiEnabled) && (
                      <div>
                        <label className="text-xs text-base-content/70 mb-1.5 block">Subject <span className="text-error">(required for InMail)</span></label>
                        <input type="text" placeholder="e.g. Quick question about {{company}}" value={ws.emailSubject} onChange={(e) => updateStep(idx, { emailSubject: e.target.value })} className="w-full bg-base-300/50 border border-base-300/50 rounded-xl px-3 py-2.5 text-sm text-base-content placeholder:text-base-content/70 focus:outline-none focus:border-primary/40" />
                      </div>
                    )}
                    {ws.type === "sales_inmail" && hasPremium && ws.aiEnabled && (
                      <p className="text-xs text-base-content/70 -mt-1">The AI writer generates both the subject and body for each InMail.</p>
                    )}
                    {hasPremium ? (
                    <div className="flex items-center gap-3 p-3 rounded-xl bg-base-300/40 border border-base-300/50">
                      <RiRobot2Line size={15} className="text-base-content/70 shrink-0" />
                      <div className="flex-1">
                        <p className="text-sm text-base-content/70">AI writes this {ws.type === "sales_inmail" ? "InMail" : "message"}</p>
                        <p className="text-xs text-base-content/70 mt-0.5">Uses lead context to personalise each {ws.type === "sales_inmail" ? "InMail" : "message"}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => updateStep(idx, { aiEnabled: !ws.aiEnabled })}
                        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${ws.aiEnabled ? "bg-primary" : "bg-base-300"}`}
                      >
                        <span className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${ws.aiEnabled ? "translate-x-5" : "translate-x-0"}`} />
                      </button>
                    </div>
                    ) : (
                      <a data-pilot-off="" href="https://opsily.com?utm_source=linki&utm_medium=app&utm_campaign=ai-writer" target="_blank" rel="noopener noreferrer"
                        className="flex items-center gap-3 p-3 rounded-xl bg-primary/5 border border-primary/20 hover:bg-primary/10 transition-colors">
                        <RiRobot2Line size={15} className="text-primary shrink-0" />
                        <div className="flex-1">
                          <p className="text-sm text-base-content/80">AI message writer <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-primary/15 text-primary align-middle">Premium</span></p>
                          <p className="text-xs text-base-content/70 mt-0.5">Auto-personalise every message from lead context. Upgrade to enable.</p>
                        </div>
                        <span className="text-xs font-medium text-primary shrink-0">Upgrade →</span>
                      </a>
                    )}
                    {hasPremium && ws.aiEnabled ? (
                      <div className="space-y-4">
                        <ModelPicker models={orModels} value={ws.aiModel} open={orModelOpen === idx} search={orModelSearch} collapsedProviders={collapsedProviders}
                          onOpen={() => { setOrModelOpen(orModelOpen === idx ? null : idx); setOrModelSearch(""); }}
                          onClose={() => { setOrModelOpen(null); setOrModelSearch(""); }}
                          onSelect={(id) => { updateStep(idx, { aiModel: id }); setOrModelOpen(null); setOrModelSearch(""); }}
                          onSearch={setOrModelSearch}
                          onToggleProvider={(p) => setCollapsedProviders(prev => { const n = new Set(prev); n.has(p) ? n.delete(p) : n.add(p); return n; })}
                        />
                        <div>
                          <label className="text-xs text-base-content/70 mb-1.5 block">Step instruction</label>
                          <textarea rows={3} placeholder="e.g. Reference their recent role change." value={ws.aiPrompt} onChange={(e) => updateStep(idx, { aiPrompt: e.target.value })} className="w-full bg-base-300/50 border border-base-300/50 rounded-xl px-3 py-2.5 text-sm text-base-content placeholder:text-base-content/70 focus:outline-none focus:border-primary/40 resize-none" />
                        </div>
                        <div className="flex items-center gap-3">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" className="checkbox checkbox-xs" checked={ws.aiMaxWordsEnabled} onChange={(e) => updateStep(idx, { aiMaxWordsEnabled: e.target.checked })} />
                            <span className="text-xs text-base-content/70">Max words</span>
                          </label>
                          {ws.aiMaxWordsEnabled && <input type="number" min={10} max={500} value={ws.aiMaxWords} onChange={(e) => updateStep(idx, { aiMaxWords: Number(e.target.value) })} className="w-20 bg-base-300/50 border border-base-300/50 rounded-lg px-2 py-1.5 text-sm text-base-content focus:outline-none focus:border-primary/40" />}
                          <select value={ws.aiLanguage} onChange={(e) => updateStep(idx, { aiLanguage: e.target.value })} className="flex-1 bg-base-300/50 border border-base-300/50 rounded-lg px-3 py-1.5 text-sm text-base-content focus:outline-none focus:border-primary/40">
                            {AI_LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                          </select>
                        </div>
                        <button type="button" onClick={() => { setPreviewIdx(idx); setPreviewResult(null); setPreviewListId(""); setPreviewListTargets([]); setPreviewTargetId(""); setConfigIdx(null); }} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-primary/10 text-primary border border-primary/20 hover:bg-primary/20 transition-colors">
                          <RiRobot2Line size={13} /> Preview AI output
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <TemplatePool templates={templates} chosen={ws.templateIds} onChange={(templateIds) => updateStep(idx, { templateIds })} />
                        {ws.templateIds.length === 0 && <div>
                          <div className="flex flex-wrap gap-1.5 mb-2">
                            {VARIABLES.map(v => (
                              <button key={v} type="button" onClick={() => updateStep(idx, { messageBody: ws.messageBody + v })} className="px-2 py-0.5 rounded bg-base-300/60 text-xs text-base-content/70 hover:text-base-content hover:bg-base-300 transition-colors font-mono">{v}</button>
                            ))}
                          </div>
                          <textarea className={`textarea textarea-bordered w-full bg-base-300/50 text-sm h-32 resize-none font-mono`} placeholder="Hi {{first_name}}, I noticed..." value={ws.messageBody} onChange={(e) => updateStep(idx, { messageBody: e.target.value })} />
                          <p className="text-xs text-base-content/70 mt-1">{ws.messageBody.length} chars</p>
                          <p role="status" className="text-xs text-error">{variableProblem(ws.messageBody)}</p>
                        </div>}
                      </div>
                    )}
                  </div>
                )}

                {ws.type === "email" && (
                  <div className="space-y-4">
                    {hasPremium ? (
                    <div className="flex items-center gap-3 p-3 rounded-xl bg-base-300/40 border border-base-300/50">
                      <RiRobot2Line size={15} className="text-base-content/70 shrink-0" />
                      <div className="flex-1">
                        <p className="text-sm text-base-content/70">AI writes this email</p>
                        <p className="text-xs text-base-content/70 mt-0.5">Subject + body generated per lead</p>
                      </div>
                      <button type="button" onClick={() => updateStep(idx, { aiEnabled: !ws.aiEnabled })} className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${ws.aiEnabled ? "bg-primary" : "bg-base-300"}`}>
                        <span className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${ws.aiEnabled ? "translate-x-5" : "translate-x-0"}`} />
                      </button>
                    </div>
                    ) : (
                      <a data-pilot-off="" href="https://opsily.com?utm_source=linki&utm_medium=app&utm_campaign=ai-writer" target="_blank" rel="noopener noreferrer"
                        className="flex items-center gap-3 p-3 rounded-xl bg-primary/5 border border-primary/20 hover:bg-primary/10 transition-colors">
                        <RiRobot2Line size={15} className="text-primary shrink-0" />
                        <div className="flex-1">
                          <p className="text-sm text-base-content/80">AI email writer <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-primary/15 text-primary align-middle">Premium</span></p>
                          <p className="text-xs text-base-content/70 mt-0.5">Auto-generate subject + body from lead context. Upgrade to enable.</p>
                        </div>
                        <span className="text-xs font-medium text-primary shrink-0">Upgrade →</span>
                      </a>
                    )}
                    {hasPremium && ws.aiEnabled ? (
                      <div className="space-y-4">
                        <ModelPicker models={orModels} value={ws.aiModel} open={orModelOpen === idx} search={orModelSearch} collapsedProviders={collapsedProviders}
                          onOpen={() => { setOrModelOpen(orModelOpen === idx ? null : idx); setOrModelSearch(""); }}
                          onClose={() => { setOrModelOpen(null); setOrModelSearch(""); }}
                          onSelect={(id) => { updateStep(idx, { aiModel: id }); setOrModelOpen(null); setOrModelSearch(""); }}
                          onSearch={setOrModelSearch}
                          onToggleProvider={(p) => setCollapsedProviders(prev => { const n = new Set(prev); n.has(p) ? n.delete(p) : n.add(p); return n; })}
                        />
                        <div>
                          <label className="text-xs text-base-content/70 mb-1.5 block">Step instruction</label>
                          <textarea rows={3} placeholder="e.g. Focus on their company's growth." value={ws.aiPrompt} onChange={(e) => updateStep(idx, { aiPrompt: e.target.value })} className="w-full bg-base-300/50 border border-base-300/50 rounded-xl px-3 py-2.5 text-sm text-base-content placeholder:text-base-content/70 focus:outline-none focus:border-primary/40 resize-none" />
                        </div>
                        <div className="flex items-center gap-3">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" className="checkbox checkbox-xs" checked={ws.aiMaxWordsEnabled} onChange={(e) => updateStep(idx, { aiMaxWordsEnabled: e.target.checked })} />
                            <span className="text-xs text-base-content/70">Max words</span>
                          </label>
                          {ws.aiMaxWordsEnabled && <input type="number" min={10} max={1000} value={ws.aiMaxWords} onChange={(e) => updateStep(idx, { aiMaxWords: Number(e.target.value) })} className="w-20 bg-base-300/50 border border-base-300/50 rounded-lg px-2 py-1.5 text-sm text-base-content focus:outline-none focus:border-primary/40" />}
                          <select value={ws.aiLanguage} onChange={(e) => updateStep(idx, { aiLanguage: e.target.value })} className="flex-1 bg-base-300/50 border border-base-300/50 rounded-lg px-3 py-1.5 text-sm text-base-content focus:outline-none focus:border-primary/40">
                            {AI_LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                          </select>
                        </div>
                        <button type="button" onClick={() => { setPreviewIdx(idx); setPreviewResult(null); setPreviewListId(""); setPreviewListTargets([]); setPreviewTargetId(""); setConfigIdx(null); }} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-primary/10 text-primary border border-primary/20 hover:bg-primary/20 transition-colors">
                          <RiRobot2Line size={13} /> Preview AI output
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div>
                          <label className="text-sm text-base-content/70 block mb-1.5">Subject</label>
                          <div className="flex flex-wrap gap-1.5 mb-2">
                            {VARIABLES.map(v => (
                              <button key={v} type="button" onClick={() => updateStep(idx, { emailSubject: ws.emailSubject + v })} className="px-2 py-0.5 rounded bg-base-300/60 text-xs text-base-content/70 hover:text-base-content hover:bg-base-300 transition-colors font-mono">{v}</button>
                            ))}
                          </div>
                          <input className="input input-bordered w-full bg-base-300/50 font-mono text-sm" placeholder="Hi {{first_name}}, quick question" value={ws.emailSubject} onChange={(e) => updateStep(idx, { emailSubject: e.target.value })} />
                        </div>
                        <TemplatePool templates={templates} chosen={ws.templateIds} onChange={(templateIds) => updateStep(idx, { templateIds })} />
                        {ws.templateIds.length === 0 && <div>
                          <label className="text-sm text-base-content/70 block mb-1.5">Body</label>
                          <div className="flex flex-wrap gap-1.5 mb-2">
                            {VARIABLES.map(v => (
                              <button key={v} type="button" onClick={() => updateStep(idx, { emailBody: ws.emailBody + v })} className="px-2 py-0.5 rounded bg-base-300/60 text-xs text-base-content/70 hover:text-base-content hover:bg-base-300 transition-colors font-mono">{v}</button>
                            ))}
                          </div>
                          <textarea className="textarea textarea-bordered w-full bg-base-300/50 text-sm resize-none font-mono" rows={7} placeholder={"Hi {{first_name}},\n\nI came across your profile..."} value={ws.emailBody} onChange={(e) => updateStep(idx, { emailBody: e.target.value })} />
                          <p className="text-xs text-base-content/70 mt-1">{ws.emailBody.length} chars</p>
                        </div>}
                        <p role="status" className="text-xs text-error">{variableProblem(ws.emailSubject, ws.templateIds.length ? "" : ws.emailBody)}</p>
                      </div>
                    )}

                    {/* Signature — always visible for email steps regardless of AI mode */}
                    <div className="border-t border-base-300/30 pt-4">
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-sm text-base-content/70">Signature</label>
                        <button
                          type="button"
                          onClick={() => updateStep(idx, { emailSignature: ws.emailSignature === null ? "" : null })}
                          className="text-xs text-base-content/70 hover:text-base-content transition-colors"
                        >
                          {ws.emailSignature === null ? "Override account default" : "Use account default"}
                        </button>
                      </div>
                      {ws.emailSignature === null ? (
                        <p className="text-xs text-base-content/70 italic px-1">Using email account signature (if set)</p>
                      ) : (
                        <textarea
                          className="textarea textarea-bordered w-full bg-base-300/50 text-sm resize-none font-mono h-20"
                          placeholder={"John Smith\nHead of Sales · Acme Corp\njohn@acme.com"}
                          value={ws.emailSignature}
                          onChange={(e) => updateStep(idx, { emailSignature: e.target.value })}
                        />
                      )}
                    </div>

                    {/* Preview / Send-test — only meaningful for manual (non-AI) mode */}
                    {!ws.aiEnabled && (
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={() => { setEmailPreviewIdx(idx); setConfigIdx(null); }} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-base-300/60 text-base-content/70 hover:bg-base-300 transition-colors border border-base-300/50">
                          <RiEyeLine size={14} /> Preview
                        </button>
                        <button type="button" data-linki-external="" onClick={() => { setTestEmailIdx(idx); setTestEmailAccountId(emailAccounts.find((e) => e.is_verified)?.id ?? ""); setConfigIdx(null); }} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-warning/10 text-warning border border-warning/20 hover:bg-warning/20 transition-colors">
                          <RiMailSendLine size={14} /> Send test
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Modal footer */}
              <div className="flex items-center justify-between px-5 py-3.5 border-t border-base-300/50 shrink-0">
                <button
                  type="button"
                  onClick={() => { removeWizardStep(idx); setConfigIdx(null); }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm bg-error/10 text-error border border-error/20 hover:bg-error/20 transition-colors"
                >
                  <RiDeleteBinLine size={13} /> Remove step
                </button>
                <button
                  type="button"
                  onClick={() => setConfigIdx(null)}
                  className="inline-flex items-center px-5 py-1.5 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Email Preview Modal ── */}
      {emailPreviewIdx !== null && (() => {
        const ws = wizardSteps[emailPreviewIdx];
        const text = emailText(ws);
        const previewContact: TemplateContact = emailPreviewTarget ?? SAMPLE_CONTACT;
        const previewData = templateData(previewContact);
        const previewSubject = renderTemplate(ws.emailSubject, previewContact);
        const previewBody = renderTemplate(text, previewContact);
        const usedVars = Array.from(new Set(Array.from(`${ws.emailSubject} ${text}`.matchAll(/\{\{\s*(\w+)\s*\}\}/g)).map((m) => (m[1].toLowerCase() === "anrede" ? "salutation" : m[1].toLowerCase()))));
        const toLine = emailPreviewTarget ? `${emailPreviewTarget.full_name ?? ""} <${emailPreviewTarget.email ?? "no email"}>` : "Alex Johnson <alex@acmecorp.com>";
        const senderAccount = emailAccounts.find((e) => e.is_verified);
        const fromName = senderAccount?.name ?? "You";
        const fromEmail = senderAccount?.from_email ?? "you@example.com";
        return (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
              {/* Email client chrome */}
              <div className="bg-[#f5f5f5] border-b border-gray-200 px-6 py-4 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-red-400" />
                  <div className="w-3 h-3 rounded-full bg-yellow-400" />
                  <div className="w-3 h-3 rounded-full bg-green-400" />
                </div>
                <p className="text-xs text-gray-500 font-medium">Email Preview — {emailPreviewTarget ? "real contact data" : "sample data"}</p>
                <button aria-label="Close"
                  onClick={() => { setEmailPreviewIdx(null); setConfigIdx(emailPreviewIdx); }} // back to the email it shows
                  className="text-gray-600 hover:text-gray-600 transition-colors w-6 h-6 flex items-center justify-center rounded"
                >✕</button>
              </div>
              {/* Test against a real contact */}
              <div className="bg-blue-50/60 border-b border-gray-100 px-6 py-2.5 shrink-0 flex items-center gap-2 text-xs">
                <span className="text-gray-500 shrink-0">Preview with</span>
                <select
                  className="border border-gray-200 rounded-md px-2 py-1 bg-white text-gray-700 max-w-40"
                  value={previewListId}
                  onChange={(e) => { setPreviewListId(e.target.value); setEmailPreviewTarget(null); loadPreviewTargets(e.target.value); }}
                >
                  <option value="">Choose a list…</option>
                  {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
                <select
                  className="border border-gray-200 rounded-md px-2 py-1 bg-white text-gray-700 flex-1 min-w-0"
                  value={emailPreviewTarget?.id ?? ""}
                  disabled={previewListTargets.length === 0}
                  onChange={(e) => pickEmailPreviewTarget(e.target.value)}
                >
                  <option value="">{previewListTargets.length ? "Sample contact (Alex Johnson)" : "Pick a list first"}</option>
                  {previewListTargets.map((t) => (
                    <option key={t.id} value={t.id}>{t.full_name ?? t.linkedin_url}{t.company ? ` @ ${t.company}` : ""}</option>
                  ))}
                </select>
              </div>
              {ws.templateIds.length > 1 && (
                <div className="border-b border-gray-100 px-6 py-2 shrink-0 flex flex-wrap items-center gap-2 text-xs text-gray-600">
                  <span>Each person gets one of {ws.templateIds.length} templates by chance. Shown:</span>
                  <select aria-label="Template shown" className="border border-gray-200 rounded-md px-2 py-1 bg-white text-gray-700" value={previewTemplate % ws.templateIds.length} onChange={(e) => setPreviewTemplate(Number(e.target.value))}>
                    {ws.templateIds.map((tid, i) => <option key={tid} value={i}>{templates.find((t) => t.id === tid)?.name ?? "Deleted template"}</option>)}
                  </select>
                </div>
              )}
              {/* Email header */}
              <div className="bg-white border-b border-gray-100 px-6 py-4 shrink-0">
                <h2 className="text-lg font-semibold text-gray-900 mb-3">{previewSubject || <span className="text-gray-600 italic">(no subject)</span>}</h2>
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-full bg-blue-100 flex items-center justify-center text-sm font-semibold text-blue-600 shrink-0">
                    {fromName.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-gray-900">{fromName}</span>
                      <span className="text-xs text-gray-600">&lt;{fromEmail}&gt;</span>
                    </div>
                    <div className="text-xs text-gray-600 mt-0.5">
                      To: <span className="text-gray-600">{toLine}</span>
                    </div>
                  </div>
                  <span className="text-xs text-gray-600 shrink-0">Just now</span>
                </div>
              </div>
              {/* Email body */}
              <div className="flex-1 overflow-y-auto bg-white px-8 py-6">
                <div className="text-sm text-gray-800 leading-relaxed whitespace-pre-wrap font-[Georgia,serif] max-w-none">
                  {previewBody || <span className="text-gray-600 italic">No body yet...</span>}
                </div>
                {(() => {
                  const sig = ws.emailSignature !== null
                    ? ws.emailSignature.trim()
                    : senderAccount?.signature?.trim() ?? "";
                  return sig ? (
                    <div className="mt-8 pt-6 border-t border-gray-100 text-xs text-gray-600 whitespace-pre-wrap font-mono">
                      --{"\n"}
                      {sig}
                    </div>
                  ) : null;
                })()}
              </div>
              {/* Data actually passed into the template */}
              <div className="shrink-0 border-t border-gray-200 bg-gray-50 px-6 py-3 max-h-40 overflow-y-auto">
                <p className="text-[11px] uppercase tracking-wide text-gray-600 mb-1.5">Data passed to this email</p>
                <div className="grid grid-cols-2 gap-x-6 gap-y-1">
                  {Object.entries(previewData).map(([k, v]) => {
                    const used = usedVars.includes(k);
                    return (
                      <div key={k} className="flex items-baseline gap-2 text-xs min-w-0">
                        <span className={`font-mono shrink-0 ${used ? "text-blue-600" : "text-gray-600"}`}>{`{{${k}}}`}</span>
                        <span className={`truncate ${v ? "text-gray-700" : used ? "text-red-700 font-medium" : "text-gray-600 italic"}`}>{v || (used ? "EMPTY — used but missing!" : "empty")}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── AI Preview Modal ── */}
      {previewIdx !== null && (() => {
        const ws = wizardSteps[previewIdx];
        return (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm">
            <div className="bg-base-200 border border-base-300/50 rounded-2xl shadow-2xl w-full max-w-lg p-6 flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <RiRobot2Line size={16} className="text-primary" />
                  <h3 className="font-semibold text-base">Preview AI output</h3>
                </div>
                <button aria-label="Close"
                  type="button"
                  onClick={() => setPreviewIdx(null)}
                  className="text-base-content/70 hover:text-base-content transition-colors text-lg leading-none"
                >×</button>
              </div>

              <p className="text-xs text-base-content/70">
                Select a list and a lead to generate a preview using the current model and step instruction.
              </p>

              {/* List selector */}
              <div>
                <label className="text-xs text-base-content/70 block mb-1">List</label>
                <select
                  className="select select-sm w-full"
                  value={previewListId}
                  onChange={(e) => { setPreviewListId(e.target.value); loadPreviewTargets(e.target.value); }}
                >
                  <option value="">Choose a list…</option>
                  {lists.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </div>

              {/* Lead selector */}
              {previewListTargets.length > 0 && (
                <div>
                  <label className="text-xs text-base-content/70 block mb-1">Lead</label>
                  <select
                    className="select select-sm w-full"
                    value={previewTargetId}
                    onChange={(e) => setPreviewTargetId(e.target.value)}
                  >
                    <option value="">Choose a lead…</option>
                    {previewListTargets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name ?? t.linkedin_url}{t.title ? ` — ${t.title}` : ""}{t.company ? ` @ ${t.company}` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Generate button */}
              <button
                type="button"
                onClick={runPreview}
                disabled={previewLoading || !previewTargetId || !ws.aiModel}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-primary text-white disabled:opacity-40 hover:bg-primary/90 transition-colors"
              >
                {previewLoading
                  ? <><RiLoader4Line size={14} className="animate-spin" /> Generating…</>
                  : <><RiRobot2Line size={14} /> Generate</>}
              </button>

              {!ws.aiModel && (
                <p className="text-xs text-warning">No model selected for this step.</p>
              )}

              {/* Result */}
              {previewResult && (
                <div className="space-y-3">
                  {previewResult.subject && (
                    <div>
                      <p className="text-xs text-base-content/70 mb-1">Subject</p>
                      <div className="bg-base-300/50 rounded-lg px-3 py-2 text-sm font-medium">{previewResult.subject}</div>
                    </div>
                  )}
                  <div>
                    <p className="text-xs text-base-content/70 mb-1">
                      Body
                      <span className="ml-2 text-base-content/70">{previewResult.body.trim().split(/\s+/).filter(Boolean).length} words</span>
                    </p>
                    <div className="bg-base-300/50 rounded-lg px-3 py-2 text-sm whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto">{previewResult.body}</div>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-base-content/70 pt-1">
                    {(previewResult.input_tokens || previewResult.output_tokens) ? (
                      <span>{(previewResult.input_tokens ?? 0) + (previewResult.output_tokens ?? 0)} tokens ({previewResult.input_tokens ?? 0} in / {previewResult.output_tokens ?? 0} out)</span>
                    ) : null}
                    {previewResult.cost_usd != null && previewResult.cost_usd > 0 && (
                      <span>${previewResult.cost_usd.toFixed(5)}</span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── Test Email Modal ── */}
      {testEmailIdx !== null && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-base-200 border border-base-300/50 rounded-2xl shadow-2xl w-full max-w-sm p-6">
            <h3 className="font-semibold text-base mb-1">Send test email</h3>
            <p className="text-xs text-base-content/70 mb-5">
              Variables are filled with sample data (Alex Johnson, Acme Corp). Your email account&apos;s signature will be appended.
            </p>
            <div className="flex flex-col gap-3">
              <div>
                <label className="text-xs text-base-content/70 block mb-1">Send from</label>
                {emailAccounts.filter((e) => e.is_verified).length === 0 ? (
                  <p className="text-xs text-warning">No verified email accounts. <Link href="/settings?tab=email" className="underline">Add one first.</Link></p>
                ) : (
                  <select
                    className="select select-bordered select-sm w-full bg-base-300/50 text-sm"
                    value={testEmailAccountId}
                    onChange={(e) => setTestEmailAccountId(e.target.value)}
                  >
                    <option value="">Choose account...</option>
                    {emailAccounts.filter((e) => e.is_verified).map((e) => (
                      <option key={e.id} value={e.id}>{e.name} ({e.from_email})</option>
                    ))}
                  </select>
                )}
              </div>
              <div>
                <label className="text-xs text-base-content/70 block mb-1">Send to</label>
                <input
                  type="email"
                  className="input input-bordered input-sm w-full bg-base-300/50"
                  placeholder="your@email.com"
                  value={testEmailTo}
                  onChange={(e) => setTestEmailTo(e.target.value)}
                  autoFocus
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 mt-5">
              <button
                type="button"
                onClick={() => { setTestEmailIdx(null); setTestEmailTo(""); setConfigIdx(testEmailIdx); }}
                className="inline-flex items-center px-3 py-1.5 rounded-lg text-sm text-base-content/70 hover:text-base-content hover:bg-base-300/50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                data-linki-external="" data-pilot-off="sending" onClick={sendTestEmail}
                disabled={testEmailSending || !testEmailAccountId || !testEmailTo}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-medium bg-warning text-warning-content hover:bg-warning/90 transition-colors disabled:opacity-40"
              >
                {testEmailSending ? <span className="loading loading-spinner loading-xs" /> : <RiMailSendLine size={14} />}
                Send test
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

// ─── Analytics Panel ──────────────────────────────────────────────────────────

interface AnalyticsData {
  funnel: {
    total: number; connections_sent: number; connected: number;
    messages_sent: number; inmails_sent: number; li_replies: number;
    emails_sent: number; email_replies: number; completed: number;
  };
  activity: { day: string; visits: number; connections: number; messages: number; inmails: number; emails: number }[];
  aiDaily: { day: string; cost_usd: number; input_tokens: number; output_tokens: number }[];
  aiByStep: { step_order: number; step_type: string; call_count: number; input_tokens: number; output_tokens: number; cost_usd: number; models: string }[];
}

const ANALYTICS_SERIES = [
  { key: "connections" as const, color: "#166534", label: "Connects" },
  { key: "messages" as const,    color: "#92400e", label: "Messages" },
  { key: "inmails" as const,     color: "#a21caf", label: "InMails" },
  { key: "emails" as const,      color: "#be185d", label: "Emails" },
];

const DAY_OPTS = [7, 14, 30, 90];

const STEP_TYPE_LABEL: Record<string, string> = {
  visit: "Visit", connect: "Connect", message: "LI Message", sales_inmail: "InMail", email: "Email",
};

function FunnelBar({ label, value, color, total }: { label: string; value: number; color: string; total: number }) {
  const pct = Math.max(2, (value / (total || 1)) * 100);
  const rate = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className="flex items-center gap-3 py-2">
      <span className="text-xs text-base-content/70 w-28 shrink-0">{label}</span>
      <div className="flex-1 h-1.5 bg-base-300/30 rounded-full overflow-hidden">
        <div className="h-full rounded-full transition-all duration-700" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="text-sm font-semibold tabular-nums w-12 text-right" style={{ color }}>{value.toLocaleString()}</span>
      <span className="text-xs text-base-content/70 w-8 text-right">{rate}%</span>
    </div>
  );
}

function AnalyticsPanel({ workflowId, days: initialDays }: { workflowId: string; days: number }) {
  const [result, setResult] = useState<{ key: string; data: AnalyticsData | null } | null>(null);
  const [days, setDays] = useState(initialDays);
  const requestKey = JSON.stringify([workflowId, days]);
  const loading = result?.key !== requestKey;
  const data = result?.key === requestKey ? result.data : null;

  useEffect(() => {
    const controller = new AbortController();
    linkiFetch(`/api/workflows/${workflowId}/analytics?days=${days}`, { signal: controller.signal })
      .then(r => {
        if (!r.ok) throw new Error("Failed to load analytics");
        return r.json() as Promise<AnalyticsData>;
      })
      .then(d => { if (!controller.signal.aborted) setResult({ key: requestKey, data: d }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ key: requestKey, data: null }); });
    return () => controller.abort();
  }, [workflowId, days, requestKey]);

  if (!loading && !data) {
    return <p role="alert" className="text-sm text-base-content/70 py-16 text-center">Unable to load analytics.</p>;
  }

  if (loading || !data) {
    return (
      <div className="flex items-center gap-2 text-base-content/70 text-sm py-16 justify-center">
        <span className="loading loading-spinner loading-xs" /> Loading analytics…
      </div>
    );
  }

  const { funnel, activity, aiDaily, aiByStep } = data;
  const maxActivity = Math.max(...activity.flatMap(d => ANALYTICS_SERIES.map(s => d[s.key])), 1);
  const maxAiCost = Math.max(...aiDaily.map(d => d.cost_usd ?? 0), 0.000001);
  const totalAiCost = aiDaily.reduce((s, d) => s + (d.cost_usd ?? 0), 0);
  const totalAiTokens = aiDaily.reduce((s, d) => s + (d.input_tokens ?? 0) + (d.output_tokens ?? 0), 0);
  const hasAiData = totalAiCost > 0;
  const labelEvery = days <= 7 ? 1 : days <= 14 ? 2 : days <= 30 ? 5 : 15;

  return (
    <div className="space-y-5 pb-8">
      {/* Day picker */}
      <div className="flex items-center justify-between pl-11">
        <p className="text-sm text-base-content/70">Campaign performance over time</p>
        <div className="flex items-center gap-0.5 bg-base-300/50 rounded-lg p-0.5">
          {DAY_OPTS.map(d => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all ${days === d ? "bg-base-100 text-base-content shadow-sm" : "text-base-content/70 hover:text-base-content"}`}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {/* Rate cards row */}
      <div className="grid grid-cols-4 gap-2">
        {[
          { label: "Acceptance rate", value: funnel.connections_sent > 0 ? Math.round((funnel.connected / funnel.connections_sent) * 100) : 0, color: "#166534" },
          { label: "LI reply rate",   value: (funnel.messages_sent + funnel.inmails_sent) > 0 ? Math.round((funnel.li_replies / (funnel.messages_sent + funnel.inmails_sent)) * 100) : 0, color: "#7e22ce" },
          { label: "Email reply rate",value: funnel.emails_sent > 0     ? Math.round((funnel.email_replies / funnel.emails_sent) * 100)   : 0, color: "#be185d" },
          { label: "Completion rate", value: funnel.total > 0           ? Math.round((funnel.completed / funnel.total) * 100)             : 0, color: "#1d4ed8" },
        ].map(card => (
          <div key={card.label} className="bg-base-200 border border-base-300/50 rounded-xl p-3">
            <div className="text-xl font-bold tabular-nums" style={{ color: card.color }}>{card.value}%</div>
            <div className="text-[11px] text-base-content/70 mt-1 leading-tight">{card.label}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-4" style={{ gridTemplateColumns: "1fr 280px" }}>
        {/* Left: activity chart + AI cost */}
        <div className="space-y-4">
          {/* Activity chart */}
          <div className="bg-base-200 border border-base-300/50 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <span className="text-sm font-medium text-base-content">Daily activity</span>
              <div className="flex items-center gap-3">
                {ANALYTICS_SERIES.map(s => (
                  <span key={s.key} className="flex items-center gap-1.5 text-xs" style={{ color: s.color }}>
                    <span className="w-2 h-2 rounded-sm inline-block" style={{ background: s.color }} />
                    {s.label}
                  </span>
                ))}
              </div>
            </div>
            <div className="relative" style={{ height: 120 }}>
              {[0.25, 0.5, 0.75, 1].map(g => (
                <div key={g} className="absolute left-0 right-0 border-t border-base-300/20" style={{ bottom: `${g * 100}%` }} />
              ))}
              <div className="absolute inset-0 flex items-end gap-0.5">
                {activity.map((d, i) => {
                  const showLabel = i % labelEvery === 0;
                  return (
                    <div key={d.day} className="flex flex-col items-center flex-1 group relative h-full justify-end">
                      <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 bg-base-300 border border-base-300 rounded-lg px-2.5 py-2 text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 pointer-events-none z-10 shadow-xl">
                        <div className="text-base-content/70 mb-1 font-medium">{dayLabel(d.day)}</div>
                        {ANALYTICS_SERIES.map(s => (
                          <div key={s.key} className="flex items-center gap-2">
                            <span className="w-1.5 h-1.5 rounded-full" style={{ background: s.color }} />
                            <span style={{ color: s.color }}>{counted(Number(d[s.key]), s.label.toLowerCase())}</span>
                          </div>
                        ))}
                      </div>
                      <div className="flex items-end gap-px w-full">
                        {ANALYTICS_SERIES.map(s => (
                          <div
                            key={s.key}
                            className="flex-1 rounded-t-sm transition-all"
                            style={{
                              height: `${Math.max(2, (d[s.key] / maxActivity) * 100)}px`,
                              background: s.color,
                              opacity: d[s.key] === 0 ? 0.08 : 0.75,
                            }}
                          />
                        ))}
                      </div>
                      {showLabel && (
                        <span className="text-[11px] text-base-content/70 mt-1 leading-none shrink-0">{dayLabel(d.day)}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* AI cost card */}
          <div className="bg-base-200 border border-base-300/50 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <RiRobot2Line size={13} className="text-base-content/70" />
                <span className="text-sm font-medium text-base-content">AI cost</span>
              </div>
              {hasAiData && (
                <div className="flex items-center gap-4 text-xs">
                  <span className="text-base-content/70 tabular-nums">{totalAiTokens.toLocaleString()} tokens</span>
                  <span className="font-semibold tabular-nums" style={{ color: "#6d28d9" }}>${totalAiCost.toFixed(4)}</span>
                </div>
              )}
            </div>

            {!hasAiData ? (
              <p className="text-xs text-base-content/70 py-2">No AI usage for this campaign.</p>
            ) : (
              <>
                {/* Daily bar chart */}
                <div className="flex items-end gap-0.5 mb-5" style={{ height: 56 }}>
                  {aiDaily.map((d, i) => {
                    const showLabel = i % labelEvery === 0;
                    const height = Math.max(2, ((d.cost_usd ?? 0) / maxAiCost) * 48);
                    return (
                      <div key={d.day} className="flex flex-col items-center flex-1 group relative justify-end" style={{ height: "100%" }}>
                        <div className="absolute bottom-full mb-1.5 left-1/2 -translate-x-1/2 bg-base-300 border border-base-300 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 pointer-events-none z-10 shadow-xl">
                          <div className="text-base-content/70 mb-1">{dayLabel(d.day)}</div>
                          <div style={{ color: "#6d28d9" }}>${(d.cost_usd ?? 0).toFixed(5)}</div>
                          <div className="text-base-content/70">{((d.input_tokens ?? 0) + (d.output_tokens ?? 0)).toLocaleString()} tok</div>
                        </div>
                        <div className="w-full rounded-t-sm" style={{ height, background: "#6d28d9", opacity: (d.cost_usd ?? 0) === 0 ? 0.08 : 0.65 }} />
                        {showLabel && (
                          <span className="text-[11px] text-base-content/70 mt-1 leading-none">{dayLabel(d.day)}</span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Per-step breakdown */}
                {aiByStep.length > 0 && (
                  <div className="border-t border-base-300/30 pt-4">
                    <p className="text-xs text-base-content/70 uppercase tracking-widest mb-3">By step</p>
                    <div className="space-y-2">
                      {aiByStep.map(step => {
                        const stepPct = totalAiCost > 0 ? (step.cost_usd / totalAiCost) * 100 : 0;
                        const stepLabel = `Step ${step.step_order} — ${STEP_TYPE_LABEL[step.step_type] ?? step.step_type}`;
                        const model = step.models?.split(",")[0] ?? "";
                        const shortModel = model.includes("/") ? model.split("/").pop() ?? model : model;
                        return (
                          <div key={step.step_order} className="group">
                            <div className="flex items-center justify-between mb-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-xs font-medium text-base-content/70 truncate">{stepLabel}</span>
                                {shortModel && (
                                  <span className="text-[11px] text-base-content/70 truncate hidden group-hover:inline">{shortModel}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-3 shrink-0 ml-3">
                                <span className="text-[11px] text-base-content/70 tabular-nums">{step.call_count} calls</span>
                                <span className="text-[11px] text-base-content/70 tabular-nums">{(step.input_tokens + step.output_tokens).toLocaleString()} tok</span>
                                <span className="text-xs font-semibold tabular-nums" style={{ color: "#6d28d9" }}>${step.cost_usd.toFixed(4)}</span>
                              </div>
                            </div>
                            <div className="h-1 bg-base-300/30 rounded-full overflow-hidden">
                              <div className="h-full rounded-full" style={{ width: `${stepPct}%`, background: "#6d28d9", opacity: 0.6 }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Right: funnel + rate cards */}
        <div className="space-y-3">
          <div className="bg-base-200 border border-base-300/50 rounded-xl p-4">
            <div className="mb-4">
              <span className="text-xs font-medium text-base-content/70 uppercase tracking-widest">Funnel</span>
            </div>
            <div className="space-y-0.5">
              <FunnelBar total={funnel.total} label="Prospects" value={funnel.total} color="#475569" />
              <FunnelBar total={funnel.total} label="Connections sent" value={funnel.connections_sent} color="#166534" />
              <FunnelBar total={funnel.total} label="Connected" value={funnel.connected} color="#166534" />
              <FunnelBar total={funnel.total} label="LI Messages" value={funnel.messages_sent} color="#92400e" />
              <FunnelBar total={funnel.total} label="InMails sent" value={funnel.inmails_sent} color="#a21caf" />
              <FunnelBar total={funnel.total} label="LI Replies" value={funnel.li_replies} color="#7e22ce" />
              <FunnelBar total={funnel.total} label="Emails sent" value={funnel.emails_sent} color="#be185d" />
              <FunnelBar total={funnel.total} label="Email replies" value={funnel.email_replies} color="#166534" />
              <div className="pt-2 border-t border-base-300/30 mt-2">
                <FunnelBar total={funnel.total} label="Completed" value={funnel.completed} color="#1d4ed8" />
              </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

/** What a saved draft holds, on the campaign's own page. */
function DraftSummary({ draft, lists, emailAccounts, emails }: { draft: Draft; lists: List[]; emailAccounts: EmailAccount[]; emails: number }) {
  const list = lists.find(l => l.id === draft.list_id), from = emailAccounts.filter(e => draft.email_account_ids.includes(e.id));
  return (
    <div className="max-w-md mx-auto text-left">
      <p className="text-base font-semibold text-base-content mb-1">Saved as a draft</p>
      <p className="mb-4">Nothing is sent until you open the draft and launch it.</p>
      <dl className="grid grid-cols-[7rem_1fr] gap-y-2 text-base-content">
        <dt className="text-base-content/70">List</dt><dd>{list ? `${list.name}, ${draft.target_ids ? `${draft.target_ids.length} chosen` : `all ${list.target_count}`}` : "Not chosen yet"}</dd>
        <dt className="text-base-content/70">Mailbox</dt><dd>{from.length ? from.map(e => e.from_email).join(", ") : "Not chosen yet"}</dd>
        <dt className="text-base-content/70">Emails</dt><dd>{emails}</dd>
      </dl>
    </div>
  );
}

export default function WorkflowDetailPage({
  workflow: initial,
  lists,
  accounts,
  emailAccounts,
  templates,
  activeRunEmailAccountIds,
  autoSetup,
  internalOperator,
}: {
  workflow: WorkflowData;
  lists: List[];
  accounts: Account[];
  emailAccounts: EmailAccount[];
  templates: Template[];
  activeRunEmailAccountIds: string[];
  autoSetup: boolean;
  internalOperator: boolean;
}) {
  const [workflowName, setWorkflowName] = useState(initial.name);
  const [steps, setSteps] = useState<Step[]>(initial.steps);
  const [stats, setStats] = useState<Stats | null>(null);
  const [prospects, setProspects] = useState<Prospect[]>([]);
  const [prospectsTotal, setProspectsTotal] = useState(0);
  const [prospectsPage, setProspectsPage] = useState(0);
  const PROSPECTS_PAGE_SIZE = 25;
  // selectedStep: { track, step_order } for a specific step, or a string sentinel for outcome filters
  const [selectedStep, setSelectedStep] = useState<{ track: string; step_order: number } | "completed" | "failed" | "replied" | null>(null);
  const [showWizard, setShowWizard] = useState(autoSetup || initial.steps.length === 0);
  const [wizardMode, setWizardMode] = useState<WizardMode>(internalOperator ? "edit" : "launch");
  const [showStop, setShowStop] = useState(false);
  const [activeTab, setActiveTab] = useState<"prospects" | "analytics">("prospects");
  const [days] = useState(30);
  const [errorModal, setErrorModal] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [prospectFilters, setProspectFilters] = useState<ActiveFilter[]>([]);
  const router = useRouter();

  // Strip ?setup=1 from URL so refreshing doesn't re-open the wizard
  useEffect(() => {
    if (autoSetup) router.replace(`/workflows/${initial.id}`, undefined, { shallow: true });
  }, []);

  const activeRun = stats?.active_run ?? initial.active_run;
  const isRunning = activeRun?.status === "running";
  const isPaused = activeRun?.status === "paused";
  const isActive = isRunning || isPaused;

  const actionSteps = steps.filter((s) => s.step_type !== "delay");

  const [draftJson, setDraftJson] = useState(initial.draft_json);
  const draft: Draft | null = draftJson ? JSON.parse(draftJson) : null;
  const refreshDraft = useCallback(async () => {
    const res = await linkiFetch(`/api/workflows/${initial.id}`);
    if (res.ok) setDraftJson((await res.json()).draft_json ?? null);
  }, [initial.id]);

  const [statsReload, setStatsReload] = useState(0);
  const [prospectsReload, setProspectsReload] = useState(0);
  const refreshStats = useCallback(() => setStatsReload((v) => v + 1), []);
  const refreshProspects = useCallback(() => setProspectsReload((v) => v + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    linkiFetch(`/api/workflows/${initial.id}/stats`, { signal: controller.signal })
      .then((res) => res.ok ? res.json() as Promise<Stats> : null)
      .then((data) => { if (data && !controller.signal.aborted) setStats(data); })
      .catch(() => {});
    return () => controller.abort();
  }, [initial.id, statsReload]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (selectedStep !== null && selectedStep !== "completed" && selectedStep !== "failed" && selectedStep !== "replied") {
      params.set("step", String(selectedStep.step_order));
      params.set("track", selectedStep.track);
    }
    if (selectedStep === "completed") params.set("state", "completed");
    if (selectedStep === "failed") params.set("state", "failed,skipped");
    if (selectedStep === "replied") params.set("state", "replied");
    params.set("page", String(prospectsPage));
    if (search.trim()) params.set("search", search.trim());
    filtersToParams(prospectFilters).forEach((v, k) => params.set(k, v));
    linkiFetch(`/api/workflows/${initial.id}/prospects?${params}`, { signal: controller.signal })
      .then((res) => res.ok ? res.json() as Promise<{ prospects: Prospect[]; total: number }> : null)
      .then((data) => {
        if (!data || controller.signal.aborted) return;
        setProspects(data.prospects);
        setProspectsTotal(data.total);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [initial.id, selectedStep, prospectsPage, search, prospectFilters, prospectsReload]);

  const refreshSteps = useCallback(async () => {
    const res = await linkiFetch(`/api/workflows/${initial.id}/steps`);
    if (res.ok) setSteps(await res.json());
  }, [initial.id]);

  function selectProspectStep(next: typeof selectedStep) {
    setSelectedStep(next);
    setProspectsPage(0);
  }

  useEffect(() => {
    if (!isActive) return;
    const interval = setInterval(() => {
      refreshStats();
      refreshProspects();
    }, 5000);
    return () => clearInterval(interval);
  }, [isActive, refreshStats, refreshProspects]);

  async function pauseRun() {
    if (!activeRun) return;
    const res = await linkiFetch(`/api/runs/${activeRun.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "paused" }),
    }).catch(() => null);
    if (!res?.ok) { toast.error("The campaign could not be paused. Try again."); return; }
    toast.success("Paused");
    refreshStats();
  }

  async function resumeRun() {
    if (!activeRun) return;
    const res = await linkiFetch(`/api/runs/${activeRun.id}/start`, { method: "POST" }).catch(() => null);
    if (!res?.ok) { const err = await res?.json().catch(() => null); toast.error(err?.message ?? err?.error ?? "The campaign could not be resumed. Try again."); return; }
    toast.success("Resumed");
    refreshStats();
  }

  async function stopRun() {
    if (!activeRun) return;
    const res = await linkiFetch(`/api/runs/${activeRun.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    }).catch(() => null);
    if (!res?.ok) { toast.error("The campaign could not be stopped. Try again."); return; }
    toast.success("Campaign stopped");
    setShowStop(false);
    refreshStats();
    refreshProspects();
  }

  async function unenrollProspect(runId: string, targetId: string) {
    const res = await linkiFetch(`/api/runs/${runId}/unenroll`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_id: targetId }),
    });
    if (res.ok) {
      toast.success("Unenrolled");
      setProspects((prev) => prev.filter((p) => p.target_id !== targetId));
      setProspectsTotal((prev) => prev - 1);
      refreshStats();
    } else {
      const err = await res.json();
      toast.error(err.error ?? "Failed to unenroll");
    }
  }

  async function retryProspect(runId: string, targetId: string) {
    const res = await linkiFetch(`/api/runs/${runId}/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_ids: [targetId] }),
    });
    if (res.ok) {
      toast.success("Retrying");
      setProspects((prev) =>
        prev.map((p) => p.target_id === targetId ? { ...p, state: "in_progress", error_message: null } : p)
      );
      refreshStats();
    } else {
      const err = await res.json();
      toast.error(err.error ?? "Failed to retry");
    }
  }

  async function removeProspect(runId: string, targetId: string) {
    const res = await linkiFetch(`/api/runs/${runId}/remove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_ids: [targetId] }),
    });
    if (res.ok) {
      toast.success("Removed from campaign");
      setProspects((prev) => prev.filter((p) => p.target_id !== targetId));
      setProspectsTotal((prev) => prev - 1);
      refreshStats();
    } else {
      const err = await res.json();
      toast.error(err.error ?? "Failed to remove");
    }
  }

  // Group target_ids by run_id, then fire one request per run
  async function bulkAction(action: "retry" | "remove" | "unenroll", targetIds: string[]) {
    const grouped: Record<string, string[]> = {};
    for (const tid of targetIds) {
      const p = prospects.find((x) => x.target_id === tid);
      if (!p) continue;
      if (!grouped[p.run_id]) grouped[p.run_id] = [];
      grouped[p.run_id].push(tid);
    }
    let results: Response[];
    if (action === "unenroll") {
      // unenroll API takes one target_id at a time
      results = await Promise.all(
        Object.entries(grouped).flatMap(([runId, ids]) =>
          ids.map((tid) =>
            linkiFetch(`/api/runs/${runId}/unenroll`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ target_id: tid }),
            })
          )
        )
      );
    } else {
      results = await Promise.all(
        Object.entries(grouped).map(([runId, ids]) =>
          linkiFetch(`/api/runs/${runId}/${action}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ target_ids: ids }),
          })
        )
      );
    }
    if (!results.every((r) => r.ok)) { toast.error("Some actions failed"); return; }
    if (action === "retry") {
      toast.success(`Retried ${targetIds.length} prospect${targetIds.length !== 1 ? "s" : ""}`);
      setProspects((prev) => prev.map((p) => targetIds.includes(p.target_id) ? { ...p, state: "in_progress", error_message: null } : p));
    } else {
      toast.success(`${action === "remove" ? "Removed" : "Unenrolled"} ${targetIds.length} prospect${targetIds.length !== 1 ? "s" : ""}`);
      setProspects((prev) => prev.filter((p) => !targetIds.includes(p.target_id)));
      setProspectsTotal((prev) => prev - targetIds.length);
    }
    setSelected(new Set());
    refreshStats();
  }

  const displayStats = stats ?? {
    total_prospects: 0,
    active_prospects: 0,
    completed_prospects: 0,
    failed_prospects: 0,
    replied_prospects: 0,
    connections_sent: 0,
    connections_accepted: 0,
    acceptance_rate: 0,
    messages_sent: 0,
    inmails_sent: 0,
    emails_sent: 0,
    active_run: initial.active_run,
  };

  const isDraft = !isActive && draft !== null;

  return (
    <>
    <Head>
      <title>{workflowName} — Campaigns — Linki</title>
      <meta name="robots" content="noindex, nofollow" />
    </Head>
    <div>
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <Link aria-label="Back" href="/workflows" className="w-8 h-8 rounded-lg flex items-center justify-center text-base-content/70 hover:bg-base-200 hover:text-base-content transition-colors shrink-0">
          <RiArrowLeftLine size={16} />
        </Link>
        <div className="flex-1 min-w-48">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-semibold">{workflowName}</h1>
            {isRunning && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium bg-primary/15 text-primary">
                <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse inline-block" />
                Running
              </span>
            )}
            {isPaused && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-warning/15 text-warning">
                Paused
              </span>
            )}
            {!isActive && displayStats.total_prospects > 0 && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-base-300 text-base-content/70">
                Idle
              </span>
            )}
            {isDraft && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-base-300 text-base-content/70">
                Draft
              </span>
            )}
            {/* Inline stats — shown only when there's data */}
            {displayStats.total_prospects > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 ml-1">
                <span className="text-base-content/70 text-xs">·</span>
                <span className="text-xs text-base-content/70">
                  <span className="font-semibold text-base-content/80">{displayStats.total_prospects}</span> prospects
                </span>
                {displayStats.completed_prospects > 0 && (
                  <span className="text-xs text-base-content/70">
                    <span className="font-semibold text-success">{displayStats.completed_prospects}</span> done
                  </span>
                )}
                {displayStats.connections_sent > 0 && (
                  <span className="text-xs text-base-content/70">
                    <span className="font-semibold text-primary">{displayStats.connections_sent}</span> reqs sent
                  </span>
                )}
                {displayStats.connections_accepted > 0 && (
                  <span className="text-xs text-base-content/70">
                    <span className="font-semibold text-success">{displayStats.connections_accepted}</span> connected
                  </span>
                )}
                {displayStats.messages_sent > 0 && (
                  <span className="text-xs text-base-content/70">
                    <span className="font-semibold text-info">{displayStats.messages_sent}</span> messaged
                  </span>
                )}
                {displayStats.inmails_sent > 0 && (
                  <span className="text-xs text-base-content/70">
                    <span className="font-semibold text-info">{displayStats.inmails_sent}</span> inmailed
                  </span>
                )}
                {displayStats.connections_sent > 0 && displayStats.acceptance_rate > 0 && (
                  <span className="text-xs text-base-content/70">{displayStats.acceptance_rate}% accepted</span>
                )}
              </div>
            )}
          </div>
          {activeRun && (
            <p className="text-xs text-base-content/70 mt-0.5 pl-0">
              {[activeRun.list_name, activeRun.account_name].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isRunning && (
            <>
              <button
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-warning/15 text-warning border border-warning/25 hover:bg-warning/25 transition-colors"
                onClick={pauseRun}
              >
                <RiPauseLine size={14} /> Pause
              </button>
              <button
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-error/10 text-error border border-error/20 hover:bg-error/20 transition-colors"
                onClick={() => setShowStop(true)}
              >
                <RiStopLine size={14} /> Stop
              </button>
              <button
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-base-200 text-base-content/70 border border-base-300/60 hover:border-base-300 hover:text-base-content transition-colors"
                data-linki-external="" data-pilot-off="sending" onClick={() => { setWizardMode("add-contacts"); setShowWizard(true); }}
              >
                <RiAddLine size={14} /> Add contacts
              </button>
            </>
          )}
          {isPaused && (
            <>
              <button
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-primary/15 text-primary border border-primary/25 hover:bg-primary/25 transition-colors"
                data-pilot-off="sending" onClick={resumeRun}
              >
                <RiPlayLine size={14} /> Resume
              </button>
              <button
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-error/10 text-error border border-error/20 hover:bg-error/20 transition-colors"
                onClick={() => setShowStop(true)}
              >
                <RiStopLine size={14} /> Stop
              </button>
              <button
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-base-200 text-base-content/70 border border-base-300/60 hover:border-base-300 hover:text-base-content transition-colors"
                data-linki-external="" data-pilot-off="sending" onClick={() => { setWizardMode("add-contacts"); setShowWizard(true); }}
              >
                <RiAddLine size={14} /> Add contacts
              </button>
            </>
          )}
          {steps.length > 0 && !isDraft && (
            <button
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-base-200 text-base-content/70 border border-base-300/60 hover:border-base-300 hover:text-base-content transition-colors"
              onClick={() => { setWizardMode("edit"); setShowWizard(true); }}
            >
              <RiEditLine size={14} /> Edit
            </button>
          )}
          {!isActive && (
            <button
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors"
              onClick={() => { setWizardMode(managementOnlyUi() ? "edit" : "launch"); setShowWizard(true); }}
            >
              {isDraft ? <><RiEditLine size={14} /> Open draft</> : <><RiAddLine size={14} /> Add Prospects</>}
            </button>
          )}
        </div>
      </div>

      {/* Tab switcher */}
      <div className="flex items-center gap-1 border-b border-base-300/30 mb-0 -mb-px pl-11">
        {(["prospects", "analytics"] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors capitalize ${
              activeTab === tab
                ? "border-primary text-primary"
                : "border-transparent text-base-content/70 hover:text-base-content"
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Main layout */}
      {activeTab === "prospects" && <div className="flex flex-col gap-4 md:flex-row md:gap-8 md:h-[calc(100vh-188px)]">
        {/* Sidebar */}
        <div className="w-full md:w-52 shrink-0 md:overflow-y-auto">
          {/* All prospects */}
          <button
            onClick={() => selectProspectStep(null)}
            className={`w-full text-left px-3 py-2.5 rounded-lg text-sm transition-colors mb-4 flex items-center justify-between ${selectedStep === null ? "bg-primary/10 border border-primary/30 text-primary" : "hover:bg-base-200 text-base-content/70 border border-transparent"}`}
          >
            <span className="font-medium">All prospects</span>
            {displayStats.total_prospects > 0 && (
              <span className={`text-xs px-1.5 py-0.5 rounded-md ${selectedStep === null ? "bg-primary/10 text-primary" : "bg-base-300 text-base-content/70"}`}>
                {displayStats.total_prospects}
              </span>
            )}
          </button>

          {actionSteps.length > 0 && (
            <div>
              <p className="text-xs text-base-content/70 uppercase tracking-widest px-1 mb-3">Pipeline</p>

              {/* Render each track independently, delays shown inline before their step */}
              {(["linkedin", "email"] as Track[]).map((track) => {
                const trackSteps = steps.filter((s) => (s.track ?? (s.step_type === "email" ? "email" : "linkedin")) === track);
                if (trackSteps.length === 0) return null;
                const trackActionSteps = trackSteps.filter((s) => s.step_type !== "delay");
                if (trackActionSteps.length === 0) return null;

                const isStepSelected = (s: Step) =>
                  typeof selectedStep === "object" && selectedStep !== null &&
                  selectedStep.track === track && selectedStep.step_order === s.step_order;

                const rendered: React.ReactNode[] = [];
                let prevDelay: Step | null = null;
                for (let i = 0; i < trackSteps.length; i++) {
                  const s = trackSteps[i];
                  if (s.step_type === "delay") { prevDelay = s; continue; }
                  const sel = isStepSelected(s);
                  const delayStep = prevDelay;
                  const delayDays = delayStep ? Math.round(delayStep.delay_seconds / 86400) : 0;
                  prevDelay = null;

                  rendered.push(
                    <div key={s.id} className="flex flex-col items-stretch">
                      {delayDays > 0 ? (
                        <>
                          <div className="flex justify-center"><div className="w-px h-3 bg-base-content/20" /></div>
                          <button
                            onClick={() => {
                              const delayKey = { track, step_order: delayStep!.step_order };
                              const isSel = typeof selectedStep === "object" && selectedStep !== null && selectedStep.track === track && selectedStep.step_order === delayStep!.step_order;
                              selectProspectStep(isSel ? null : delayKey);
                            }}
                            className={`w-full flex items-center gap-2 py-1 px-3 rounded-lg transition-colors ${typeof selectedStep === "object" && selectedStep !== null && selectedStep.track === track && selectedStep.step_order === delayStep?.step_order ? "bg-base-300/60 text-base-content/70" : "text-base-content/70 hover:text-base-content hover:bg-base-200/60"}`}
                          >
                            <RiTimeLine size={11} className="shrink-0" />
                            <span className="text-xs">{waitLabel(delayDays)}</span>
                          </button>
                          <div className="flex justify-center"><div className="w-px h-3 bg-base-content/20" /></div>
                        </>
                      ) : rendered.length > 0 ? (
                        <div className="flex justify-center"><div className="w-px h-4 bg-base-content/20" /></div>
                      ) : null}
                      <button
                        onClick={() => selectProspectStep(sel ? null : { track, step_order: s.step_order })}
                        className={`w-full text-left px-3 py-3 rounded-xl transition-all flex items-center gap-3 border ${sel ? "bg-primary/10 border-primary/30" : "bg-base-200 border-base-300/40 hover:border-base-300/80"}`}
                      >
                        <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs border ${sel ? "bg-primary/20 border-primary/40 text-primary" : `${STEP_COLORS[s.step_type]}`}`}>
                          {STEP_ICONS[s.step_type]}
                        </span>
                        <p className={`text-xs font-medium leading-tight ${sel ? "text-primary" : "text-base-content"}`}>
                          {s.step_type === "email" ? getEmailStepLabel(trackSteps.map(t => ({ type: t.step_type })), i) : STEP_LABELS[s.step_type] ?? s.step_type}
                        </p>
                      </button>
                    </div>
                  );
                }

                return (
                  <div key={track} className="mb-4">
                    {trackSteps.some(s => s.track) && (
                      <p className="text-xs text-base-content/70 uppercase tracking-widest px-1 mb-2">{track}</p>
                    )}
                    <div className="flex flex-col">{rendered}</div>
                  </div>
                );
              })}

              {/* Outcome filters */}
              {displayStats.total_prospects > 0 && (
                <div className="mt-4 pt-4 border-t border-base-300/30 flex flex-col gap-1.5">
                  <button
                    onClick={() => selectProspectStep(selectedStep === "completed" ? null : "completed")}
                    className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-all flex items-center gap-2.5 border ${selectedStep === "completed" ? "text-success bg-success/10 border-success/20" : "text-base-content/70 hover:text-success bg-base-200 border-base-300/40 hover:border-success/20"}`}
                  >
                    <span className="w-2 h-2 rounded-full bg-success shrink-0" />
                    <span className="font-medium">{displayStats.completed_prospects} completed</span>
                  </button>
                  {displayStats.replied_prospects > 0 && (
                    <button
                      onClick={() => selectProspectStep(selectedStep === "replied" ? null : "replied")}
                      className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-all flex items-center gap-2.5 border ${selectedStep === "replied" ? "text-success bg-success/10 border-success/20" : "text-base-content/70 hover:text-success bg-base-200 border-base-300/40 hover:border-success/20"}`}
                    >
                      <span className="w-2 h-2 rounded-full bg-success shrink-0" />
                      <span className="font-medium">{displayStats.replied_prospects} replied</span>
                    </button>
                  )}
                  {displayStats.failed_prospects > 0 && (
                    <button
                      onClick={() => selectProspectStep(selectedStep === "failed" ? null : "failed")}
                      className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-all flex items-center gap-2.5 border ${selectedStep === "failed" ? "text-error bg-error/10 border-error/20" : "text-base-content/70 hover:text-error bg-base-200 border-base-300/40 hover:border-error/20"}`}
                    >
                      <span className="w-2 h-2 rounded-full bg-error shrink-0" />
                      <span className="font-medium">{displayStats.failed_prospects} failed / skipped</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Prospects table */}
        <div className="flex-1 min-w-0 overflow-y-auto">
          {displayStats.total_prospects === 0 ? (
            <div className="text-center py-20 text-base-content/70 text-sm border border-base-300/50 rounded-lg">
              {steps.length === 0
                ? isDraft ? <span>This draft has no steps yet. <button className="text-primary underline" onClick={() => setShowWizard(true)}>Open the draft.</button></span>
                : <span>No steps configured yet. <button className="text-primary underline" onClick={() => setShowWizard(true)}>Set up this campaign.</button></span>
                : isDraft ? <DraftSummary draft={draft!} lists={lists} emailAccounts={emailAccounts} emails={steps.filter(s => s.step_type === "email").length} />
                : <span>No prospects yet. <button className="text-primary underline" onClick={() => setShowWizard(true)}>Add prospects to start.</button></span>}
            </div>
          ) : (
            <div>
              {/* Search + filter + bulk action bar */}
              <div className="relative mb-2">
                {selected.size === 0 ? (
                  <div className="flex items-center gap-2.5 flex-wrap py-0.5">
                    <div className="relative shrink-0">
                      <RiSearchLine size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-base-content/70 pointer-events-none" />
                      <input
                        type="text"
                        placeholder="Search prospects…"
                        value={search}
                        onChange={(e) => { setSearch(e.target.value); setProspectsPage(0); }}
                        className="w-48 pl-7 pr-3 py-1.5 text-xs bg-base-200 border border-base-300/50 rounded-lg outline-none focus:border-primary/50 placeholder:text-base-content/70"
                      />
                    </div>
                    <div className="w-px h-4 bg-base-300/60 shrink-0" />
                    <FilterBar
                      filters={prospectFilters}
                      onChange={(f) => { setProspectFilters(f); setProspectsPage(0); }}
                      fieldSubset={["connection_status", "degree", "connection_requested_at", "connected_at", "message_sent_at", "seniority", "country", "company"]}
                    />
                  </div>
                ) : (() => {
                  const sel = prospects.filter((p) => selected.has(p.target_id));
                  const failedSel = sel.filter((p) => p.state === "failed");
                  const unenrollSel = sel.filter((p) => isActive && (p.state === "pending" || p.state === "in_progress"));
                  const removeSel = sel.filter((p) => p.state !== "completed");
                  return (
                    <div className="absolute inset-0 flex items-center gap-2 px-3 bg-base-200 border border-base-300/50 rounded-lg z-10">
                      <span className="text-xs text-base-content/70 flex-1">{selected.size} selected</span>
                      {failedSel.length > 0 && (
                        <button
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium bg-info/10 text-info border border-info/20 hover:bg-info/20 transition-colors"
                          onClick={() => bulkAction("retry", failedSel.map((p) => p.target_id))}
                        >
                          <RiRefreshLine size={12} /> Retry {failedSel.length} failed
                        </button>
                      )}
                      {unenrollSel.length > 0 && (
                        <button
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium bg-warning/10 text-warning border border-warning/20 hover:bg-warning/20 transition-colors"
                          onClick={() => bulkAction("unenroll", unenrollSel.map((p) => p.target_id))}
                        >
                          <RiDeleteBinLine size={12} /> Unenroll {unenrollSel.length}
                        </button>
                      )}
                      {removeSel.length > 0 && (
                        <button
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium bg-error/10 text-error border border-error/20 hover:bg-error/20 transition-colors"
                          onClick={() => bulkAction("remove", removeSel.map((p) => p.target_id))}
                        >
                          <RiDeleteBinLine size={12} /> Remove {removeSel.length}
                        </button>
                      )}
                      <button
                        className="text-xs text-base-content/70 hover:text-base-content transition-colors px-1"
                        onClick={() => setSelected(new Set())}
                      >
                        Cancel
                      </button>
                    </div>
                  );
                })()}
              </div>

              <div className="overflow-x-auto rounded-lg border border-base-300/50">
                <table className="table w-full text-sm">
                  <thead>
                    <tr className="border-base-300/50 text-base-content/70 text-xs uppercase tracking-wide">
                      <th className="w-8">
                        <input
                          type="checkbox"
                          aria-label="Select everyone on this page" className="checkbox checkbox-xs"
                          checked={prospects.length > 0 && prospects.every((p) => selected.has(p.target_id))}
                          onChange={() => {
                            if (prospects.every((p) => selected.has(p.target_id))) {
                              setSelected((prev) => { const n = new Set(prev); prospects.forEach((p) => n.delete(p.target_id)); return n; });
                            } else {
                              setSelected((prev) => { const n = new Set(prev); prospects.forEach((p) => n.add(p.target_id)); return n; });
                            }
                          }}
                        />
                      </th>
                      <th>Name</th>
                      <th>Company</th>
                      <th>Step</th>
                      <th>Status</th>
                      <th>Next Action</th>
                      <th className="w-8"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {prospects.length === 0 && (
                      <tr>
                        <td colSpan={7} className="text-center text-base-content/70 py-8 text-xs">
                          No prospects match this filter.
                        </td>
                      </tr>
                    )}
                    {prospects.map((p) => (
                      <tr
                        key={p.id}
                        className={`border-base-300/30 hover:bg-base-200/50 cursor-pointer ${selected.has(p.target_id) ? "bg-base-200/30" : ""}`}
                        onClick={() => router.push(`/contacts/${p.target_id}`)}
                      >
                        <td onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label="Select this person" className="checkbox checkbox-xs"
                            checked={selected.has(p.target_id)}
                            onChange={() => setSelected((prev) => { const n = new Set(prev); n.has(p.target_id) ? n.delete(p.target_id) : n.add(p.target_id); return n; })}
                          />
                        </td>
                        <td>
                          <p className="font-medium text-sm">{p.full_name ?? "—"}</p>
                          {p.title && <p className="text-xs text-base-content/70 truncate max-w-40">{p.title}</p>}
                        </td>
                        <td className="text-xs text-base-content/70">{p.company ?? "—"}</td>
                        <td className="text-xs text-base-content/70">
                          {(() => {
                            const activeTrack = typeof selectedStep === "object" && selectedStep !== null ? selectedStep.track : null;
                            const st = activeTrack === "email" ? p.em_step_type : activeTrack === "linkedin" ? p.li_step_type : p.step_type;
                            const named = prospectStep({ ...p, step_type: st });
                            if (named) return named;
                            return st === "connect" && p.connection_requested_at
                              ? "Awaiting acceptance"
                              : st === "email"
                              ? <span className="text-warning">Cold Email</span>
                              : st ? (STEP_LABELS[st] ?? st) : "—";
                          })()}
                        </td>
                        <td>
                          <div className="flex items-center gap-1.5">
                            {(() => {
                              const { label, tone } = prospectStatus(p);
                              const pillClass = tone === "warning"
                                ? "bg-warning/15 text-warning"
                                : tone === "success"
                                ? "bg-success/15 text-success"
                                : (STATE_PILL[p.state] ?? "bg-base-300 text-base-content/70");
                              return (
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium ${pillClass}`}>
                                  {label}
                                </span>
                              );
                            })()}
                            {(p.state === "failed" || (p.state === "skipped" && p.error_message && (p.error_message.includes("bounced") || p.error_message.includes("domain invalid")))) && p.error_message && (
                              <button
                                className="text-warning hover:text-warning transition-colors"
                                onClick={(e) => { e.stopPropagation(); setErrorModal(p.error_message!); }}
                              >
                                <RiErrorWarningLine size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="text-xs text-base-content/70">
                          {lacksAddress(p) ? "—" : formatNextAction(p.next_step_at, p.state)}
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-0.5">
                            {p.state === "failed" && (
                              <button
                                title="Retry"
                                onClick={() => retryProspect(p.run_id, p.target_id)}
                                className="inline-flex items-center p-1 rounded text-base-content/70 hover:text-info hover:bg-info/10 transition-colors"
                              >
                                <RiRefreshLine size={13} />
                              </button>
                            )}
                            {p.state !== "completed" && (
                              <button
                                title={isActive && p.state !== "failed" ? "Unenroll from campaign" : "Remove from campaign"}
                                onClick={() => isActive && p.state !== "failed"
                                  ? unenrollProspect(p.run_id, p.target_id)
                                  : removeProspect(p.run_id, p.target_id)
                                }
                                className="inline-flex items-center p-1 rounded text-base-content/70 hover:text-error hover:bg-error/10 transition-colors"
                              >
                                <RiDeleteBinLine size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {prospectsTotal > PROSPECTS_PAGE_SIZE && (
                <div className="flex items-center justify-between mt-3 text-sm text-base-content/70">
                  <span className="text-xs">{prospectsPage * PROSPECTS_PAGE_SIZE + 1}–{Math.min((prospectsPage + 1) * PROSPECTS_PAGE_SIZE, prospectsTotal)} of {prospectsTotal}</span>
                  <div className="flex items-center gap-1">
                    <button aria-label="Previous page"
                      className="inline-flex items-center justify-center w-6 h-6 rounded text-base-content/70 hover:text-base-content hover:bg-base-300/50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                      onClick={() => setProspectsPage((p) => p - 1)}
                      disabled={prospectsPage === 0}
                    >
                      <RiArrowLeftSLine size={15} />
                    </button>
                    <span className="px-2 text-xs">{prospectsPage + 1} / {Math.ceil(prospectsTotal / PROSPECTS_PAGE_SIZE)}</span>
                    <button aria-label="Next page"
                      className="inline-flex items-center justify-center w-6 h-6 rounded text-base-content/70 hover:text-base-content hover:bg-base-300/50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                      onClick={() => setProspectsPage((p) => p + 1)}
                      disabled={prospectsPage >= Math.ceil(prospectsTotal / PROSPECTS_PAGE_SIZE) - 1}
                    >
                      <RiArrowRightSLine size={15} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>}

      {/* ── Analytics tab ── */}
      {activeTab === "analytics" && (
        <AnalyticsPanel workflowId={initial.id} days={days} />
      )}

      {/* Wizard */}
      {showWizard && (
        <Wizard
          workflowId={initial.id}
          workflowName={workflowName}
          initialPrompt={initial.prompt ?? ""}
          initialSteps={steps}
          draft={wizardMode === "launch" ? draft : null}
          lists={lists}
          accounts={accounts}
          emailAccounts={emailAccounts}
          templates={templates}
          mode={wizardMode}
          activeRunId={activeRun?.id ?? null}
          activeRunListId={activeRun?.list_id ?? null}
          activeRunEmailAccountIds={activeRunEmailAccountIds}
          onClose={() => { setShowWizard(false); setWizardMode("launch"); refreshSteps(); refreshDraft(); }}
          onLaunched={() => { setShowWizard(false); setWizardMode("launch"); refreshSteps(); refreshDraft(); refreshStats(); refreshProspects(); }}
          onRenamed={setWorkflowName}
        />
      )}

      {/* Error details modal */}
      {errorModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={() => setErrorModal(null)}>
          <div className="bg-base-200 border border-base-300/50 rounded-xl p-5 max-w-lg w-full" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 mb-3">
              <RiErrorWarningLine className="text-error" size={16} />
              <span className="text-sm font-semibold">Error details</span>
            </div>
            <pre className="text-xs text-base-content/70 bg-base-300 rounded-lg p-3 overflow-auto max-h-64 whitespace-pre-wrap break-all">
              {errorModal}
            </pre>
            <button className="mt-4 btn btn-sm btn-ghost w-full" onClick={() => setErrorModal(null)}>Close</button>
          </div>
        </div>
      )}

      {/* Stop confirm */}
      {showStop && (
        <div className="modal modal-open">
          <div className="modal-box bg-base-200 border border-base-300/50 max-w-sm">
            <h3 className="font-semibold text-base mb-2">Stop campaign?</h3>
            <p className="text-sm text-base-content/70 mb-4">
              This will mark the campaign as completed. Active prospects stay in their current state.
            </p>
            <div className="modal-action">
              <button className="px-4 py-1.5 rounded-lg text-sm text-base-content/70 hover:text-base-content hover:bg-base-300 transition-colors" onClick={() => setShowStop(false)}>Cancel</button>
              <button className="px-4 py-1.5 rounded-lg text-sm font-medium bg-error/15 text-error border border-error/25 hover:bg-error/25 transition-colors" onClick={stopRun}>Stop Campaign</button>
            </div>
          </div>
          <div className="modal-backdrop" onClick={() => setShowStop(false)} />
        </div>
      )}
    </div>
    </>
  );
}
