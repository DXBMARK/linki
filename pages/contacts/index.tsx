import { linkiFetch } from "@/lib/app-path";
import Busy from "@/components/ui/Busy";
import Head from "next/head";
import Link from "next/link";
import ExportButton, { type ExportScope } from "@/components/ExportButton";
import { useState, useEffect, useRef } from "react";
import { GetServerSideProps } from "next";
import { useRouter } from "next/router";
import { getDb } from "@/lib/db";
import { TEST_CONTACTS } from "@/lib/test-contacts";
import { toast } from "sonner";
import {
  RiExternalLinkLine, RiArrowLeftSLine, RiArrowRightSLine,
  RiUserFollowLine, RiUserAddLine, RiUserLine,
  RiMessage2Line, RiReplyLine, RiMailCheckLine, RiAtLine, RiMailLine,
  RiSearchLine, RiAddLine, RiMailSendLine, RiListCheck2, RiDeleteBinLine,
} from "react-icons/ri";
import SendEmailModal from "@/components/modals/SendEmailModal";
import FilterBar, { ActiveFilter, filtersToParams } from "@/components/ui/FilterBar";

const PAGE_SIZE = 50;

interface Contact {
  id: string;
  linkedin_url: string | null;
  full_name: string | null;
  title: string | null;
  company: string | null;
  company_id?: string | null;
  location: string | null;
  email: string | null;
  email_status: string | null;
  phone: string | null;
  degree: number | null;
  connection_requested_at: string | null;
  connected_at: string | null;
  message_sent_at: string | null;
  last_replied_at: string | null;
  apollo_enriched_at: string | null;
  seniority: string | null;
  created_at: string;
}

interface ListOption {
  id: string;
  name: string;
  target_count: number;
}

export const getServerSideProps: GetServerSideProps = async () => {
  const db = getDb();
  const lists = db
    .prepare(
      `SELECT l.id, l.name, COUNT(lt.target_id) as target_count
       FROM lists l
       LEFT JOIN list_targets lt ON lt.list_id = l.id
       GROUP BY l.id
       ORDER BY l.name ASC`
    )
    .all() as ListOption[];
  const total = (
    db
      .prepare("SELECT COUNT(*) as c FROM targets t WHERE EXISTS (SELECT 1 FROM list_targets lt WHERE lt.target_id = t.id)")
      .get() as { c: number }
  ).c;
  const tests = (db.prepare(`SELECT COUNT(*) c FROM (${TEST_CONTACTS})`).get() as { c: number }).c;
  return { props: { lists, total, tests } };
};

function ConnectionIcon({ t }: { t: Contact }) {
  if (t.degree === 1) {
    return <span title="Connected" className="text-success"><RiUserFollowLine size={14} /></span>;
  }
  if (t.connection_requested_at) {
    return <span title="Request sent" className="text-warning"><RiUserAddLine size={14} /></span>;
  }
  return (
    <span title={t.degree === 2 ? "2nd degree" : t.degree === 3 ? "3rd degree" : "Not connected"} className="text-base-content/70">
      <RiUserLine size={14} />
    </span>
  );
}

export default function ContactsPage({ lists: initialLists, total: initialTotal, tests }: { lists: ListOption[]; total: number; tests: number }) {
  const router = useRouter();
  const [lists, setLists] = useState(initialLists);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [total, setTotal] = useState(initialTotal);
  const [page, setPage] = useState(0);
  const [listId, setListId] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filters, setFilters] = useState<ActiveFilter[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadVersion, setReloadVersion] = useState(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [showNewContact, setShowNewContact] = useState(false);
  const [emailTo, setEmailTo] = useState<Contact | null>(null);
  const [newContactForm, setNewContactForm] = useState({ full_name: "", linkedin_url: "", title: "", company: "", location: "", email: "", phone: "", list_id: "" });
  const [newContactLoading, setNewContactLoading] = useState(false);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showAddToList, setShowAddToList] = useState(false);
  const [addToListId, setAddToListId] = useState("");
  const [addToListLoading, setAddToListLoading] = useState(false);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const totalPages = Math.ceil(total / PAGE_SIZE);

  useEffect(() => {
    if (search === debouncedSearch) return;
    debounceRef.current = setTimeout(() => {
      setLoading(true);
      setSelected(new Set());
      setDebouncedSearch(search);
    }, 300);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [search, debouncedSearch]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (listId) params.set("list_id", listId);
    if (debouncedSearch) params.set("search", debouncedSearch);
    filtersToParams(filters).forEach((v, k) => params.set(k, v));
    linkiFetch(`/api/targets?${params}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load contacts");
        return res.json();
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setContacts(data.contacts);
        setTotal(data.total);
      })
      .catch(() => { if (!controller.signal.aborted) toast.error("Failed to load contacts"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, listId, debouncedSearch, filters, reloadVersion]);

  async function refreshListOptions() {
    try {
      const response = await linkiFetch("/api/lists");
      if (!response.ok) throw new Error("List refresh failed");
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("Invalid list response");
      setLists((data as ListOption[]).sort((a, b) => a.name.localeCompare(b.name)));
    } catch { toast.error("Could not refresh list counts"); }
  }

  function resetQuery() { setLoading(true); setSelected(new Set()); }
  function reloadContacts() { resetQuery(); setReloadVersion((v) => v + 1); }
  function changePage(p: number) { if (p !== page) { resetQuery(); setPage(p); } }
  function changeList(lid: string) {
    if (lid !== listId || page !== 0) { resetQuery(); setListId(lid); setPage(0); }
  }
  function changeSearch(q: string) {
    if (q === search) return;
    setSelected(new Set());
    if (page !== 0) { resetQuery(); setPage(0); }
    setSearch(q);
  }
  function changeFilters(f: ActiveFilter[]) {
    if (f !== filters || page !== 0) { resetQuery(); setFilters(f); setPage(0); }
  }

  const allPageSelected = contacts.length > 0 && contacts.every((c) => selected.has(c.id));

  function toggleAll() {
    if (allPageSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(contacts.map((c) => c.id)));
    }
  }

  function toggleOne(id: string) {
    setSelected((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  async function addSelectedToList() {
    if (!addToListId || selected.size === 0) return;
    setAddToListLoading(true);
    const res = await linkiFetch(`/api/lists/${addToListId}/add-members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contact_ids: [...selected] }),
    });
    setAddToListLoading(false);
    const data = await res.json();
    if (!res.ok) { toast.error(data.error ?? "Failed to add to list"); return; }
    const listName = lists.find((l) => l.id === addToListId)?.name ?? "list";
    toast.success(
      data.already_members > 0
        ? `Added ${data.added} to ${listName} (${data.already_members} already there)`
        : `Added ${data.added} to ${listName}`
    );
    setShowAddToList(false);
    setAddToListId("");
    setSelected(new Set());
    void refreshListOptions();
    reloadContacts();
  }

  async function deleteSelected() {
    if (selected.size === 0) return;
    setDeleteLoading(true);
    const res = await linkiFetch("/api/targets", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_ids: [...selected] }),
    });
    setDeleteLoading(false);
    const data = await res.json();
    if (!res.ok) { toast.error(data.error ?? "Failed to delete contacts"); return; }
    toast.success(`Deleted ${data.deleted} contact${data.deleted !== 1 ? "s" : ""}`);
    setShowDeleteConfirm(false);
    setSelected(new Set());
    void refreshListOptions();
    reloadContacts();
  }

  async function createContact(e: React.FormEvent) {
    e.preventDefault();
    setNewContactLoading(true);
    const res = await linkiFetch("/api/targets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newContactForm),
    });
    setNewContactLoading(false);
    if (!res.ok) {
      const data = await res.json();
      toast.error(data.error ?? "Failed to create contact");
      return;
    }
    toast.success("Contact created");
    setShowNewContact(false);
    setNewContactForm({ full_name: "", linkedin_url: "", title: "", company: "", location: "", email: "", phone: "", list_id: "" });
    void refreshListOptions();
    if (page === 0) reloadContacts(); else changePage(0);
  }

  const hasActiveFilters = filters.length > 0 || listId || search;
  const exportScopes: ExportScope[] = [
    ...(selected.size > 0 ? [{ key: "selected", label: `Selected contacts (${selected.size})`, selection: { scope: "selected" as const, ids: [...selected] } }] : []),
    ...(hasActiveFilters ? [{ key: "filtered", label: "Filtered results, every page", selection: { scope: "filtered" as const, list_id: listId || undefined, search: debouncedSearch || undefined, filters }, offersTest: !listId }] : []),
    { key: "all", label: "All contacts", selection: { scope: "all" as const }, offersTest: true },
  ];

  return (
    <>
      <Head>
        <title>Contacts — Linki</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      {emailTo?.email && (
        <SendEmailModal targetId={emailTo.id} toName={emailTo.full_name} toEmail={emailTo.email} onClose={() => setEmailTo(null)} />
      )}
      <div>
        {/* Header */}
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="text-xl font-semibold">Contacts</h1>
            <p className="text-base-content/70 text-sm mt-0.5">
              {total.toLocaleString()} contact{total !== 1 ? "s" : ""}
              {hasActiveFilters ? " matching filters" : " total"}
              {!hasActiveFilters && tests > 0 ? `, ${tests} of them for testing` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ExportButton kind="contacts" scopes={exportScopes} lists={lists.map((l) => ({ id: l.id, name: l.name, count: l.target_count }))} />
            <button
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors"
              onClick={() => setShowNewContact(true)}
            >
              <RiAddLine size={15} /> New Contact
            </button>
          </div>
        </div>

        {/* Filter row */}
        <div className="flex items-center gap-3 mb-5 flex-wrap" data-tour="contacts-filters">
          {/* Search */}
          <div className="relative">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-base-content/70 pointer-events-none">
              <RiSearchLine size={13} />
            </span>
            <input
              type="text"
              className="w-56 bg-base-200 border border-base-300/50 rounded-lg pl-8 pr-3 py-1.5 text-sm text-base-content placeholder:text-base-content/70 focus:outline-none focus:border-primary/40"
              placeholder="Search name, company…"
              value={search}
              onChange={(e) => changeSearch(e.target.value)}
            />
          </div>

          {/* List selector */}
          <select
            className="bg-base-200 border border-base-300/50 rounded-lg px-2.5 py-1.5 text-sm text-base-content focus:outline-none focus:border-primary/40 h-8"
            value={listId}
            onChange={(e) => changeList(e.target.value)}
          >
            <option value="">All lists</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.target_count})
              </option>
            ))}
          </select>

          {/* Divider */}
          <div className="w-px h-4 bg-base-300/60" />

          {/* FilterBar */}
          <FilterBar filters={filters} onChange={changeFilters} />
        </div>

        {selected.size > 0 && (
          <div className="flex items-center gap-3 mb-3 px-3 py-2 rounded-lg bg-primary/5 border border-primary/20">
            <span className="text-xs text-base-content/70 flex-1">{selected.size} selected</span>
            <button
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-base-300/60 text-base-content/70 hover:bg-base-300 transition-colors"
              onClick={() => setShowAddToList(true)}
            >
              <RiListCheck2 size={13} /> Add to list
            </button>
            <button
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-error/10 text-error border border-error/20 hover:bg-error/20 transition-colors"
              onClick={() => setShowDeleteConfirm(true)}
            >
              <RiDeleteBinLine size={13} /> Delete
            </button>
            <button
              className="text-xs text-base-content/70 hover:text-base-content transition-colors"
              onClick={() => setSelected(new Set())}
            >
              Clear
            </button>
          </div>
        )}

        {/* Table */}
        {loading && contacts.length === 0 ? (
          <div className="flex items-center justify-center py-20 text-base-content/70 text-sm gap-2">
            <span className="loading loading-spinner loading-sm" /> Loading...
          </div>
        ) : contacts.length === 0 ? (
          <div className="text-center py-20 text-base-content/70 text-sm">
            {hasActiveFilters ? "No contacts match these filters." : listId ? "No contacts in this list." : "No contacts yet. Import from a list."}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto rounded-lg border border-base-300/50">
              <table className="table w-full text-sm">
                <thead>
                  <tr className="border-base-300/50 text-base-content/70 text-xs uppercase tracking-wide">
                    <th className="w-8" data-tour="contacts-select">
                      <input type="checkbox" aria-label="Select everyone on this page" className="w-3.5 h-3.5 rounded border border-base-300 bg-base-300/50 accent-primary cursor-pointer" checked={allPageSelected} onChange={toggleAll} />
                    </th>
                    <th>Name</th>
                    <th>Title</th>
                    <th>Company</th>
                    <th>Location</th>
                    <th>Email</th>
                    <th className="w-24">Status</th>
                    <th className="w-8"></th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((c) => (
                    <tr
                      key={c.id}
                      className={`border-base-300/30 hover:bg-base-200/50 cursor-pointer ${selected.has(c.id) ? "bg-primary/5" : ""}`}
                      onClick={() => router.push(`/contacts/${c.id}`)}
                    >
                      <td onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${c.full_name ?? "contact"}`}
                          className="w-3.5 h-3.5 rounded border border-base-300 bg-base-300/50 accent-primary cursor-pointer"
                          checked={selected.has(c.id)}
                          onChange={() => toggleOne(c.id)}
                        />
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full bg-base-300 flex items-center justify-center text-xs font-semibold text-base-content/70 shrink-0">
                            {(c.full_name ?? "?").charAt(0).toUpperCase()}
                          </div>
                          <span className="font-medium truncate max-w-36">{c.full_name ?? "—"}</span>
                        </div>
                      </td>
                      <td className="text-base-content/70 max-w-44 truncate">{c.title ?? "—"}</td>
                      <td className="text-base-content/70 truncate max-w-36" onClick={(e) => c.company_id && e.stopPropagation()}>
                        {c.company_id ? <Link className="link link-hover" href={`/companies/${c.company_id}`}>{c.company ?? "Company"}</Link> : c.company ?? "—"}
                      </td>
                      <td className="text-base-content/70 text-xs truncate max-w-32">{c.location ?? "—"}</td>
                      <td className="text-base-content/70 text-xs font-mono max-w-40" onClick={(e) => e.stopPropagation()}>
                        {c.email ? (
                          <button onClick={() => setEmailTo(c)} title="Send email" className="group flex items-center gap-1.5 max-w-full hover:text-primary transition-colors">
                            <span className="truncate">{c.email}</span>
                            <RiMailSendLine size={12} className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100" />
                          </button>
                        ) : <span className="text-base-content/70">—</span>}
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-1.5">
                          <ConnectionIcon t={c} />
                          {c.message_sent_at && (
                            <span title="LinkedIn message sent" className="text-info"><RiMessage2Line size={13} /></span>
                          )}
                          {c.last_replied_at && (
                            <span title="Replied" className="text-success"><RiReplyLine size={13} /></span>
                          )}
                          {c.email && c.email_status === "verified" && (
                            <span title="Verified email" className="text-success"><RiMailCheckLine size={13} /></span>
                          )}
                          {c.email && c.email_status !== "verified" && (
                            <span title={`Email (${c.email_status ?? "unverified"})`} className="text-warning"><RiAtLine size={13} /></span>
                          )}
                          {c.apollo_enriched_at && !c.email && (
                            <span title="Apollo enriched — no email" className="text-base-content/70"><RiMailLine size={13} /></span>
                          )}
                        </div>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        {c.linkedin_url && (
                          <a
                            href={c.linkedin_url}
                            aria-label={`Open ${c.full_name ?? "contact"} on LinkedIn`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center p-1 rounded text-base-content/70 hover:text-base-content transition-colors"
                          >
                            <RiExternalLinkLine size={13} />
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between mt-3 text-sm text-base-content/70">
                <span>
                  {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total.toLocaleString()}
                </span>
                <div className="flex items-center gap-1">
                  <button aria-label="Previous page"
                    className="inline-flex items-center justify-center w-6 h-6 rounded text-base-content/70 hover:text-base-content hover:bg-base-300/50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                    onClick={() => changePage(page - 1)}
                    disabled={page === 0 || loading}
                  >
                    <RiArrowLeftSLine size={15} />
                  </button>
                  <span className="px-2">{page + 1} / {totalPages}</span>
                  <button aria-label="Next page"
                    className="inline-flex items-center justify-center w-6 h-6 rounded text-base-content/70 hover:text-base-content hover:bg-base-300/50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                    onClick={() => changePage(page + 1)}
                    disabled={page >= totalPages - 1 || loading}
                  >
                    <RiArrowRightSLine size={15} />
                  </button>
                </div>
              </div>
            )}

            {loading && contacts.length > 0 && (
              <div className="flex items-center gap-1.5 mt-3 text-xs text-base-content/70">
                <span className="loading loading-spinner loading-xs" /> Loading...
              </div>
            )}
          </>
        )}
      </div>
      {showNewContact && (
        <div className="modal modal-open">
          <div className="modal-box bg-base-200 border border-base-300/50 max-w-md">
            <h3 className="font-semibold text-base mb-4">New Contact</h3>
            <form onSubmit={createContact} className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="label text-xs text-base-content/70 pb-1">Full name *</label>
                  <input
                    className="input input-bordered input-sm w-full bg-base-300/50"
                    placeholder="Jane Smith"
                    value={newContactForm.full_name}
                    onChange={(e) => setNewContactForm({ ...newContactForm, full_name: e.target.value })}
                    required
                  />
                </div>
                <div className="col-span-2">
                  <label className="label text-xs text-base-content/70 pb-1">LinkedIn URL</label>
                  <input
                    className="input input-bordered input-sm w-full bg-base-300/50 font-mono text-xs"
                    placeholder="https://linkedin.com/in/..."
                    value={newContactForm.linkedin_url}
                    onChange={(e) => setNewContactForm({ ...newContactForm, linkedin_url: e.target.value })}
                  />
                </div>
                <div>
                  <label className="label text-xs text-base-content/70 pb-1">Title</label>
                  <input
                    className="input input-bordered input-sm w-full bg-base-300/50"
                    placeholder="CEO"
                    value={newContactForm.title}
                    onChange={(e) => setNewContactForm({ ...newContactForm, title: e.target.value })}
                  />
                </div>
                <div>
                  <label className="label text-xs text-base-content/70 pb-1">Company</label>
                  <input
                    className="input input-bordered input-sm w-full bg-base-300/50"
                    placeholder="Acme Inc."
                    value={newContactForm.company}
                    onChange={(e) => setNewContactForm({ ...newContactForm, company: e.target.value })}
                  />
                </div>
                <div>
                  <label className="label text-xs text-base-content/70 pb-1">Location</label>
                  <input
                    className="input input-bordered input-sm w-full bg-base-300/50"
                    placeholder="Berlin, Germany"
                    value={newContactForm.location}
                    onChange={(e) => setNewContactForm({ ...newContactForm, location: e.target.value })}
                  />
                </div>
                <div>
                  <label className="label text-xs text-base-content/70 pb-1">Email</label>
                  <input
                    type="email"
                    className="input input-bordered input-sm w-full bg-base-300/50"
                    placeholder="jane@acme.com"
                    value={newContactForm.email}
                    onChange={(e) => setNewContactForm({ ...newContactForm, email: e.target.value })}
                  />
                </div>
                <div>
                  <label className="label text-xs text-base-content/70 pb-1">Phone</label>
                  <input
                    type="tel"
                    className="input input-bordered input-sm w-full bg-base-300/50"
                    placeholder="+49 30 1234567"
                    value={newContactForm.phone}
                    onChange={(e) => setNewContactForm({ ...newContactForm, phone: e.target.value })}
                  />
                </div>
                {lists.length > 0 && (
                  <div className="col-span-2">
                    <label className="label text-xs text-base-content/70 pb-1">Add to list (optional)</label>
                    <select
                      className="w-full px-3 py-1.5 rounded-lg text-sm bg-base-300 border border-base-300/80 text-base-content focus:outline-none focus:border-primary/50 cursor-pointer"
                      value={newContactForm.list_id}
                      onChange={(e) => setNewContactForm({ ...newContactForm, list_id: e.target.value })}
                    >
                      <option value="">No list</option>
                      {lists.map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              <div className="modal-action mt-2">
                <button type="button" className="btn btn-ghost btn-sm text-base-content/70" onClick={() => setShowNewContact(false)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors disabled:opacity-50"
                  disabled={newContactLoading}
                >
                  <Busy when={newContactLoading}>Create</Busy>
                </button>
              </div>
            </form>
          </div>
          <div className="modal-backdrop" onClick={() => setShowNewContact(false)} />
        </div>
      )}
      {showAddToList && (
        <div className="modal modal-open">
          <div className="modal-box bg-base-200 border border-base-300/50 max-w-sm">
            <h3 className="font-semibold text-base mb-1">Add to list</h3>
            <p className="text-xs text-base-content/70 mb-4">
              {selected.size} contact{selected.size !== 1 ? "s" : ""} will be added. Contacts already in the list are skipped.
            </p>
            <select
              className="w-full px-3 py-2 rounded-lg text-sm bg-base-300 border border-base-300/80 text-base-content focus:outline-none focus:border-primary/50 cursor-pointer"
              value={addToListId}
              onChange={(e) => setAddToListId(e.target.value)}
            >
              <option value="">Select a list…</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
            <div className="modal-action mt-4">
              <button type="button" className="btn btn-ghost btn-sm text-base-content/70" onClick={() => { setShowAddToList(false); setAddToListId(""); }}>
                Cancel
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors disabled:opacity-50"
                disabled={!addToListId || addToListLoading}
                onClick={addSelectedToList}
              >
                <Busy when={addToListLoading}>Add</Busy>
              </button>
            </div>
          </div>
          <div className="modal-backdrop" onClick={() => { setShowAddToList(false); setAddToListId(""); }} />
        </div>
      )}
      {showDeleteConfirm && (
        <div className="modal modal-open">
          <div className="modal-box bg-base-200 border border-base-300/50 max-w-sm">
            <h3 className="font-semibold text-base mb-1">Delete {selected.size} contact{selected.size !== 1 ? "s" : ""}?</h3>
            <p className="text-xs text-base-content/70 mb-4 leading-relaxed">
              This permanently deletes {selected.size === 1 ? "this contact" : "these contacts"} and their run history — not just from this list, but from Linki entirely. This can&apos;t be undone.
            </p>
            <div className="modal-action mt-2">
              <button type="button" className="btn btn-ghost btn-sm text-base-content/70" onClick={() => setShowDeleteConfirm(false)} disabled={deleteLoading}>
                Cancel
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-medium bg-error text-white hover:bg-error/90 transition-colors disabled:opacity-50"
                disabled={deleteLoading}
                onClick={deleteSelected}
              >
                <Busy when={deleteLoading}>Delete permanently</Busy>
              </button>
            </div>
          </div>
          <div className="modal-backdrop" onClick={() => !deleteLoading && setShowDeleteConfirm(false)} />
        </div>
      )}
    </>
  );
}
