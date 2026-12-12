import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { useConfig } from "../api/useConfig";
import { formatDate, formatMoney } from "../shared/format";
import StatusBadge from "../ui/StatusBadge";
import { Alert, PageHeader, Spinner } from "../ui/form";
import PlanAccessPanel from "./PlanAccessPanel";

// One small key-figure card: label and number. The note shows when hovering.
function Stat({ label, value, note, to }) {
  const body = (
    <>
      <span className="truncate text-[10px] font-medium uppercase tracking-wide text-slate-500">{label}</span>
      <span className="text-base font-semibold leading-6 tabular-nums text-slate-900">{value ?? "–"}</span>
    </>
  );
  const cls = "flex w-36 flex-col rounded-md border border-slate-200 bg-white px-3 py-1.5";
  if (!to) return <div className={cls} title={note}>{body}</div>;
  return (
    <Link to={to} className={`${cls} hover:bg-slate-50`} title={note}>
      {body}
    </Link>
  );
}

// A card with a title bar and an optional "View all" link.
function Panel({ title, to, linkLabel = "View all", children, className = "" }) {
  return (
    <section className={`min-w-0 overflow-hidden rounded-md border border-slate-200 bg-white ${className}`}>
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-2">
        <h2 className="truncate text-sm font-semibold text-slate-900">{title}</h2>
        {to && (
          <Link to={to} className="shrink-0 text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline">
            {linkLabel} →
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function Empty({ children }) {
  return <p className="px-4 py-4 text-center text-sm text-slate-500">{children}</p>;
}

// Tables use a fixed layout and cut long text with "…", so they never scroll sideways.
const th = "px-4 py-1.5 text-left text-[11px] font-medium uppercase tracking-wide text-slate-500";
const td = "truncate px-4 py-2 align-middle";

const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

export default function DashboardPage() {
  const { config } = useConfig();
  const [stats, setStats] = useState(null);
  const [overview, setOverview] = useState(null);
  const [payments, setPayments] = useState(null);
  const [applications, setApplications] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      api("/members/stats"),
      api("/admin/overview"),
      api("/admin/payments?limit=5&final=1"), // paid or failed only, not payments still open
      api("/admin/applications?status=PENDING&limit=5"),
    ])
      .then(([s, o, p, a]) => {
        setStats(s);
        setOverview(o);
        setPayments(p.items);
        setApplications(a.items);
      })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!stats || !overview || !config) return <Spinner />;

  return (
    <div className="space-y-4">
      <PageHeader title="Dashboard" subtitle={`Membership overview · ${today}`} />

      {overview.paymentsNeedingAttention > 0 && (
        <Alert kind="warning" title={`${overview.paymentsNeedingAttention} payment(s) need attention`}>
          Money was received but something went wrong (for example, paid twice).
        </Alert>
      )}

      {/* Key figures */}
      <section className="flex flex-wrap gap-2" aria-label="Key figures">
        <Stat label="Total members" value={stats.total} note="All registered members" to="/admin/members" />
        <Stat label="Active" value={stats.active} note="Membership in force" to="/admin/members?status=ACTIVE" />
        <Stat label="Expiring soon" value={stats.expiringSoon} note="Within the next 30 days" to="/admin/members?expiring=30" />
        <Stat label="Expired" value={stats.expired} note="Due for renewal" to="/admin/members?status=EXPIRED" />
        <Stat
          label="Online this month"
          value={formatMoney(overview.onlineThisMonth.total)}
          note={`${overview.onlineThisMonth.count} payment${overview.onlineThisMonth.count === 1 ? "" : "s"}`}
        />
        <PlanAccessPanel />
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Pending applications" to="/admin/applications">
          {applications.length === 0 ? (
            <Empty>No applications awaiting review.</Empty>
          ) : (
            <table className="w-full table-fixed text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className={`${th} w-[45%]`}>Applicant</th>
                  <th className={th}>Type</th>
                  <th className={`${th} w-28 text-right`}>Applied on</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {applications.map((a) => (
                  <tr key={a._id} className="hover:bg-slate-50">
                    <td className={td}>
                      <Link to={`/admin/applications/${a._id}`} className="font-medium text-slate-900 hover:underline" title={a.name}>
                        {a.name}
                      </Link>
                    </td>
                    <td className={`${td} text-slate-600`}>{a.typeLabel}</td>
                    <td className={`${td} text-right tabular-nums text-slate-600`}>{formatDate(a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <Panel title="Recent online payments">
          {payments.length === 0 ? (
            <Empty>No online payments yet.</Empty>
          ) : (
            <table className="w-full table-fixed text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className={`${th} w-[45%]`}>Payer</th>
                  <th className={`${th} text-right`}>Amount</th>
                  <th className={`${th} w-28`}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <tr key={p._id} className="hover:bg-slate-50">
                    <td className={td}>
                      <div className="truncate font-medium text-slate-900" title={p.name}>{p.name}</div>
                      <div className="truncate text-xs text-slate-500">
                        {p.purpose === "NEW" ? "New membership" : "Renewal"} · {formatDate(p.createdAt)}
                      </div>
                    </td>
                    <td className={`${td} text-right font-medium tabular-nums text-slate-900`}>{formatMoney(p.amount)}</td>
                    <td className={td}>
                      <StatusBadge status={p.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>
    </div>
  );
}
