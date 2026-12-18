import { useEffect, useLayoutEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { useConfig } from "../api/useConfig";
import { formatDate, formatMoney } from "../shared/format";
import Icon from "../ui/icons";
import { Alert, Spinner } from "../ui/form";
import PlanAccessPanel from "./PlanAccessPanel";

// On wide screens (xl and up) the Dashboard fills the window exactly, without a scrollbar: the
// tables show as many rows as fit in their card. Below that the page flows normally.
const WIDE = "(min-width: 1280px)";
const ROW_H = 37; // h-9 row + 1px divider
const HEAD_H = 32; // h-8 header row
const FETCH = 25; // most rows a table can show on a tall screen
const NARROW_ROWS = 5;

const MIN_H = 480; // smallest Dashboard height on wide screens (below it the page scrolls)

// Height that makes the element end at the bottom of the window (less its parent's bottom
// padding), so the whole Dashboard is on screen. Null below xl: the page flows normally.
function useFillHeight() {
  const [el, setEl] = useState(null);
  const [height, setHeight] = useState(null);
  useLayoutEffect(() => {
    if (!el) return undefined;
    const wide = window.matchMedia(WIDE);
    const measure = () => {
      if (!wide.matches) return setHeight(null);
      const top = el.getBoundingClientRect().top + window.scrollY;
      const padBottom = parseFloat(getComputedStyle(el.parentElement).paddingBottom) || 0;
      setHeight(Math.max(MIN_H, Math.floor(window.innerHeight - top - padBottom)));
    };
    measure();
    window.addEventListener("resize", measure);
    wide.addEventListener("change", measure);
    return () => {
      window.removeEventListener("resize", measure);
      wide.removeEventListener("change", measure);
    };
  }, [el]);
  return [setEl, height];
}

// Number of table rows that fit in the element (a card body), recounted when it is resized.
function useFitRows() {
  const [el, setEl] = useState(null);
  const [rows, setRows] = useState(NARROW_ROWS);
  useEffect(() => {
    if (!el) return undefined;
    const wide = window.matchMedia(WIDE);
    const measure = () =>
      setRows(wide.matches ? Math.max(3, Math.floor((el.clientHeight - HEAD_H) / ROW_H)) : NARROW_ROWS);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    wide.addEventListener("change", measure);
    measure();
    return () => {
      ro.disconnect();
      wide.removeEventListener("change", measure);
    };
  }, [el]);
  return [setEl, rows];
}

// Accent colours of the key-figure cards (full class names, so Tailwind keeps them).
const TONES = {
  navy: { bar: "border-t-brand-700", icon: "text-brand-700 bg-brand-50" },
  green: { bar: "border-t-emerald-600", icon: "text-emerald-700 bg-emerald-50" },
  amber: { bar: "border-t-amber-500", icon: "text-amber-700 bg-amber-50" },
  red: { bar: "border-t-red-600", icon: "text-red-700 bg-red-50" },
};

// One key figure: label, number and a short note; the whole card opens the matching list.
function Stat({ label, value, note, to, icon, tone = "navy" }) {
  const t = TONES[tone];
  return (
    <Link
      to={to}
      className={`group flex min-w-0 flex-col gap-0.5 border border-t-[3px] border-slate-200 ${t.bar} bg-white px-4 py-2.5 transition-colors hover:border-slate-300 hover:bg-slate-50`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="truncate text-[11px] font-semibold uppercase leading-4 tracking-wide text-slate-500">{label}</span>
        <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${t.icon}`}>
          <Icon name={icon} className="h-3.5 w-3.5" />
        </span>
      </span>
      <span className="text-2xl font-bold leading-7 tabular-nums text-brand-700">{(value ?? 0).toLocaleString("en-IN")}</span>
      <span className="truncate text-xs leading-4 text-slate-500">{note}</span>
    </Link>
  );
}

// A card with a title bar (title, optional count) and an optional "View all" link.
function Panel({ title, count, to, linkLabel = "View All", children, className = "" }) {
  return (
    <section className={`flex min-h-0 min-w-0 flex-col overflow-hidden border border-slate-200 bg-white ${className}`}>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-brand-100 px-4 py-2.5">
        <h2 className="flex min-w-0 items-center gap-2 truncate text-sm font-semibold">
          {title}
          {count > 0 && (
            <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-brand-700">{count}</span>
          )}
        </h2>
        {to && (
          <Link to={to} className="shrink-0 text-xs font-medium text-brand-700 hover:underline">
            {linkLabel} →
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function Empty({ icon, children }) {
  return (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-2 px-4 py-6 text-center text-sm text-slate-500">
      <span className="grid h-10 w-10 place-items-center rounded-full bg-slate-100 text-slate-400">
        <Icon name={icon} className="h-5 w-5" />
      </span>
      {children}
    </div>
  );
}

// Tables use a fixed layout and cut long text with "…", so they never scroll sideways.
const th = "px-4 text-left text-[11px] font-semibold uppercase tracking-wide";
const td = "truncate px-4 align-middle";

const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

export default function DashboardPage() {
  const { config } = useConfig();
  const [stats, setStats] = useState(null);
  const [payments, setPayments] = useState(null);
  const [applications, setApplications] = useState(null);
  const [error, setError] = useState("");
  const [appsBody, appRows] = useFitRows();
  const [payBody, payRows] = useFitRows();
  const [pageRef, height] = useFillHeight();

  useEffect(() => {
    Promise.all([
      api("/members/stats"),
      api(`/admin/payments?limit=${FETCH}&status=PAID`), // successful payments only
      api(`/admin/applications?status=PENDING&limit=${FETCH}`),
    ])
      .then(([s, p, a]) => {
        setStats(s);
        setPayments(p);
        setApplications(a);
      })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!stats || !payments || !applications || !config) return <Spinner />;

  return (
    <div ref={pageRef} className="flex flex-col gap-4" style={height ? { height } : undefined}>
      <div className="min-w-0">
        <h1 className="text-lg leading-6 tracking-tight">Dashboard</h1>
        <div className="mt-0.5 text-xs text-slate-500">Membership overview · {today}</div>
      </div>

      {/* Key figures */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-label="Key figures">
        <Stat label="Total members" value={stats.total} note="All registered members" to="/admin/members" icon="users" />
        <Stat label="Active" value={stats.active} note="Membership in force" to="/admin/members?status=ACTIVE" icon="check" tone="green" />
        <Stat label="Expiring soon" value={stats.expiringSoon} note="Within the next 30 days" to="/admin/members?expiring=30" icon="calendar" tone="amber" />
        <Stat label="Expired" value={stats.expired} note="Due for renewal" to="/admin/members?status=EXPIRED" icon="refresh" tone="red" />
        <PlanAccessPanel />
      </section>

      <div className="grid gap-4 lg:grid-cols-2 xl:min-h-0 xl:flex-1 xl:grid-rows-[minmax(0,1fr)]">
        <Panel title="Pending Approvals" count={applications.total} to="/admin/applications">
          <div ref={appsBody} className="min-h-0 flex-1 overflow-hidden">
            {applications.items.length === 0 ? (
              <Empty icon="check">No applications awaiting review.</Empty>
            ) : (
              <table className="w-full table-fixed text-sm">
                <thead>
                  <tr className="h-8">
                    <th className={`${th} w-[46%]`}>Applicant</th>
                    <th className={th}>Plan</th>
                    <th className={`${th} w-28 text-right`}>Applied on</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {applications.items.slice(0, appRows).map((a) => (
                    <tr key={a._id} className="h-9 hover:bg-slate-50">
                      <td className={td}>
                        <Link to={`/admin/applications/${a._id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline" title={a.name}>
                          {a.name}
                        </Link>
                      </td>
                      <td className={`${td} text-slate-600`} title={a.typeLabel}>{a.typeLabel}</td>
                      <td className={`${td} text-right tabular-nums text-slate-600`}>{formatDate(a.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Panel>

        <Panel title="Recent Online Payments" count={payments.total}>
          <div ref={payBody} className="min-h-0 flex-1 overflow-hidden">
            {payments.items.length === 0 ? (
              <Empty icon="card">No online payments yet.</Empty>
            ) : (
              <table className="w-full table-fixed text-sm">
                <thead>
                  <tr className="h-8">
                    <th className={`${th} w-[42%]`}>Payer</th>
                    <th className={th}>Paid On</th>
                    <th className={`${th} w-28 text-right`}>Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payments.items.slice(0, payRows).map((p) => {
                    const purpose = p.purpose === "NEW" ? "New membership" : "Renewal";
                    return (
                      <tr key={p._id} className="h-9 hover:bg-slate-50" title={`${p.name} · ${purpose}`}>
                        <td className={`${td} font-medium text-slate-900`}>{p.name}</td>
                        <td className={`${td} tabular-nums text-slate-600`}>
                          {formatDate(p.createdAt)}
                          <span className="ml-1.5 text-xs text-slate-400">{p.purpose === "NEW" ? "New" : "Renewal"}</span>
                        </td>
                        <td className={`${td} text-right font-semibold tabular-nums text-slate-900`}>{formatMoney(p.amount)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </Panel>

      </div>
    </div>
  );
}
