import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, apiBlob, downloadBlob } from "../api/client";
import { useConfig } from "../api/useConfig";
import { formatDate } from "../shared/format";
import StatusBadge from "../ui/StatusBadge";
import Pagination from "../ui/Pagination";
import { Alert, EmptyState, PageHeader, Spinner, buttonClass, inputClass } from "../ui/form";
import Icon from "../ui/icons";
import { RESET_QUESTION, resetDoneMessage } from "../admin/resetApplication";

const FILTER_KEYS = ["search", "type", "status", "expiring", "access", "rejected", "rekyc"];
const PAGE_SIZES = [25, 50, 100]; // the server allows at most 100
const DEFAULT_PAGE_SIZE = 50;

// Online applications the admin rejected: who applied, for which plan, when, and why it was rejected.
function RejectedList({ data, onPage, onReset, onError }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState("");

  // "Reset": the applicant is emailed to fill the form again; a payment they made is kept.
  async function reset(a) {
    if (!window.confirm(RESET_QUESTION(a.name))) return;
    onError("");
    setBusy(a._id);
    try {
      const res = await api(`/admin/applications/${a._id}/reset`, { method: "POST" });
      onReset(resetDoneMessage(a.name, res));
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy("");
    }
  }

  if (data.items.length === 0) return <EmptyState>No rejected applications.</EmptyState>;
  return (
    <>
      <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-xs">
          <thead className="bg-slate-50 text-left text-[11px] font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-1.5">Name</th>
              <th className="px-3 py-1.5">Type</th>
              <th className="px-3 py-1.5">Applied</th>
              <th className="px-3 py-1.5">Rejected</th>
              <th className="px-3 py-1.5">Reason</th>
              <th className="px-3 py-1.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.items.map((a) => (
              <tr key={a._id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(`/admin/applications/${a._id}`)}>
                <td className="px-3 py-1.5">
                  <Link to={`/admin/applications/${a._id}`} className="font-medium text-slate-900 hover:text-brand-700" onClick={(e) => e.stopPropagation()}>
                    {a.name}
                  </Link>
                  <div className="text-[11px] text-slate-500">{a.email}</div>
                </td>
                <td className="whitespace-nowrap px-3 py-1.5">{a.typeLabel}</td>
                <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{formatDate(a.createdAt)}</td>
                <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{a.reviewedAt ? formatDate(a.reviewedAt) : "–"}</td>
                <td className="max-w-xs px-3 py-1.5 text-slate-600">
                  <span className="line-clamp-2" title={a.reviewNote}>
                    {a.reviewNote || "–"}
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right">
                  <button
                    type="button"
                    className={`${buttonClass.secondary} px-2.5! py-1! text-xs!`}
                    disabled={!!busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      reset(a);
                    }}
                  >
                    <Icon name="refresh" className="h-3.5 w-3.5" /> {busy === a._id ? "Resetting…" : "Reset"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination page={data.page} pages={data.pages} total={data.total} noun="application" onChange={onPage} />
    </>
  );
}

export default function MembersPage() {
  const { config } = useConfig();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [searchInput, setSearchInput] = useState(params.get("search") || "");
  const [data, setData] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  const query = new URLSearchParams();
  for (const k of FILTER_KEYS) if (params.get(k)) query.set(k, params.get(k));
  const page = Number(params.get("page") || 1);
  const limit = PAGE_SIZES.includes(Number(params.get("limit"))) ? Number(params.get("limit")) : DEFAULT_PAGE_SIZE;
  const filterQuery = query.toString();

  function update(changes) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!("page" in changes)) next.delete("page");
    setParams(next, { replace: true });
  }

  // Debounce typing in the search box.
  useEffect(() => {
    const current = params.get("search") || "";
    if (searchInput === current) return;
    const t = setTimeout(() => update({ search: searchInput.trim() }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  // The Rejected tab lists online applications the admin rejected (they never became members).
  const rejected = params.get("rejected") === "1";
  // Goes up by one to load the list and the tab counts again (after a rejection is reset).
  const [reload, setReload] = useState(0);
  const [flash, setFlash] = useState("");

  useEffect(() => {
    let alive = true;
    setError("");
    setData(null);
    const q = new URLSearchParams(filterQuery);
    q.set("page", page);
    q.set("limit", limit);
    if (rejected) {
      q.delete("rejected");
      q.set("status", "REJECTED");
    }
    api(rejected ? `/admin/applications?${q}` : `/members?${q}`)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [filterQuery, page, limit, rejected, reload]);

  useEffect(() => {
    api("/members/stats").then(setStats).catch(() => {});
  }, [reload]);

  const status = params.get("status") || "";
  const expiring = params.get("expiring") === "30";
  const accessOff = params.get("access") === "disabled";
  const hasFilters = FILTER_KEYS.some((k) => params.get(k));

  // Downloads what the open tab and filters show, as a CSV for Excel (members: the list's columns).
  async function exportCsv() {
    setExporting(true);
    setError("");
    try {
      const q = new URLSearchParams(filterQuery);
      q.delete("rejected");
      if (rejected) q.set("status", "REJECTED");
      const path = rejected ? `/admin/applications/export.csv?${q}` : `/members/export.csv?${q}`;
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(await apiBlob(path), `${rejected ? "rejected-applications" : "members"}-${stamp}.csv`);
    } catch (e) {
      setError(e.message);
    } finally {
      setExporting(false);
    }
  }

  const rekycDue = params.get("rekyc") === "due";
  const off = { status: "", expiring: "", access: "", rejected: "", rekyc: "" };
  const tabs = [
    { label: "All", count: stats?.total, active: !status && !expiring && !accessOff && !rejected && !rekycDue, set: off },
    { label: "Active", count: stats?.active, active: status === "ACTIVE", set: { ...off, status: "ACTIVE" } },
    { label: "Expired", count: stats?.expired, active: status === "EXPIRED", set: { ...off, status: "EXPIRED" } },
    { label: "Rejected", count: stats?.rejected, active: rejected, set: { ...off, rejected: "1" } },
    { label: "Debarred", count: stats?.inactive, active: status === "INACTIVE", set: { ...off, status: "INACTIVE" } },
    { label: "Expiring in 30 days", count: stats?.expiringSoon, active: expiring, set: { ...off, expiring: "30" } },
  ];

  return (
    <div>
      <PageHeader
        title="Members"
        actions={
          <button type="button" className={buttonClass.secondary} onClick={exportCsv} disabled={exporting}>
            <Icon name="download" className="h-4 w-4" /> {exporting ? "Preparing…" : "Download CSV"}
          </button>
        }
      />

      <div className="space-y-3">
        <div className="-mx-1 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 px-1">
          {tabs.map((t) => (
            <button
              key={t.label}
              type="button"
              onClick={() => update(t.set)}
              className={`-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-xs font-medium ${
                t.active ? "border-brand-700 text-brand-800" : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {t.label}
              <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${t.active ? "bg-brand-50 text-brand-800" : "bg-slate-100 text-slate-600"}`}>{t.count ?? "–"}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            type="search"
            placeholder="Search name, membership ID, email or mobile"
            className={`${inputClass()} py-1! text-xs! sm:max-w-xs`}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search members"
          />
          <select className={`${inputClass()} py-1! text-xs! sm:w-44`} value={params.get("type") || ""} onChange={(e) => update({ type: e.target.value })} aria-label="Filter by type">
            <option value="">All types</option>
            {config?.membershipTypes.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
          <select
            className={`${inputClass()} py-1! text-xs! sm:w-28`}
            value={limit}
            onChange={(e) => update({ limit: Number(e.target.value) === DEFAULT_PAGE_SIZE ? "" : e.target.value })}
            aria-label="Members per page"
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n} per page
              </option>
            ))}
          </select>
          {hasFilters && (
            <button
              type="button"
              className="text-xs text-slate-500 underline hover:text-slate-900"
              onClick={() => {
                setSearchInput("");
                setParams(new URLSearchParams(), { replace: true });
              }}
            >
              Clear filters
            </button>
          )}
        </div>

        {error && <Alert>{error}</Alert>}

        {!data ? (
          !error && <Spinner />
        ) : rejected ? (
          <>
            {flash && (
              <Alert kind="success" onClose={() => setFlash("")}>
                {flash}
              </Alert>
            )}
            <RejectedList
              data={data}
              onPage={(p) => update({ page: String(p) })}
              onError={setError}
              onReset={(message) => {
                setFlash(message);
                setReload((n) => n + 1);
              }}
            />
          </>
        ) : data.items.length === 0 ? (
          <EmptyState>{hasFilters ? "No members match these filters." : "No members yet. Use “Add Members” to register the first one."}</EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-1.5">Name</th>
                    <th className="px-3 py-1.5">Membership ID</th>
                    <th className="px-3 py-1.5">Type</th>
                    <th className="px-3 py-1.5">Status</th>
                    <th className="px-3 py-1.5">Joined</th>
                    <th className="px-3 py-1.5">Valid till</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((m) => (
                    <tr key={m._id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(`/admin/members/${m._id}`)}>
                      <td className="px-3 py-1.5">
                        <Link to={`/admin/members/${m._id}`} className="font-medium text-slate-900 hover:text-brand-700" onClick={(e) => e.stopPropagation()}>
                          {m.name}
                        </Link>
                        <div className="text-[11px] text-slate-500">{m.email}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-slate-600">{m.membershipId}</td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        {m.typeLabel}
                        {m.source === "ONLINE" && <div className="text-[11px] text-slate-500">Joined online</div>}
                      </td>
                      <td className="px-3 py-1.5">
                        <StatusBadge status={m.status} />
                        {m.accessDisabled && <div className="mt-0.5 text-[11px] font-medium text-red-700">Access disabled</div>}
                        {m.rekycDue && <div className="mt-0.5 text-[11px] font-medium text-amber-700">Re-KYC due</div>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{formatDate(m.joinDate)}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{m.expiryDate ? formatDate(m.expiryDate) : "Lifetime"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onChange={(p) => update({ page: String(p) })} />
          </>
        )}
      </div>
    </div>
  );
}
