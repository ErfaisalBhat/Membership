import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { api, apiBlob, openInNewTab } from "../api/client";
import { useConfig } from "../api/useConfig";
import { formatBytes, formatDate, formatMoney } from "../shared/format";
import StatusBadge from "../ui/StatusBadge";
import Icon from "../ui/icons";
import FileViewer from "../ui/FileViewer";
import { Alert, Card, Field, Spinner, buttonClass, inputClass } from "../ui/form";
import ChangePlanPanel from "./ChangePlanPanel";
import RenewPanel from "./RenewPanel";
import StatusPanel from "./StatusPanel";

const PAYMENT_KINDS = { NEW: "New membership", RENEWAL: "Renewal", CHANGE: "Plan change" };
const typeLabel = (config, key) => config.membershipTypes.find((t) => t.key === key)?.label || key;

const DOC_LABELS = {
  photo: "Passport size photograph",
  signature: "Signature",
  idProof: "Valid ID card",
};

// A row whose form opens on click, so rarely used forms don't make the page long.
// Used inside the "Administration" box, one row per action.
function Collapsible({ title, description, children }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-brand-50"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-brand-700">{title}</span>
          {description && <span className="block text-xs text-slate-500">{description}</span>}
        </span>
        <span className={`text-lg leading-none text-brand-500 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true">
          ›
        </span>
      </button>
      {open && <div className="border-t border-slate-100 bg-white p-5">{children}</div>}
    </div>
  );
}

// Disable / enable this member's access (log-in, ID card, QR verification). Not a debarment:
// the status stays as it is.
function AccessPanel({ member, onDone }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const disable = !member.accessDisabled;

  async function run() {
    if (!window.confirm(`${disable ? "Disable" : "Enable"} access for ${member.name}?`)) return;
    setError("");
    setBusy(true);
    try {
      await api("/members/access", { method: "POST", json: { ids: [member._id], disabled: disable } });
      const res = await api(`/members/${member._id}`);
      onDone(res.member, disable ? "Access disabled." : "Access enabled.");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      <p className="text-sm text-slate-600">
        {disable
          ? "The member will not be able to log in or download the ID card, and the card will show “Access disabled” when scanned. The membership status is not changed."
          : "The member will be able to log in and download the ID card again."}
      </p>
      <button type="button" className={`${disable ? buttonClass.danger : buttonClass.primary} w-full`} disabled={busy} onClick={run}>
        {busy ? "Saving…" : disable ? "Disable access" : "Enable access"}
      </button>
    </div>
  );
}

// The office marks re-KYC as done (identity checked in person, or DigiLocker could not be used).
function RekycDonePanel({ member, onDone }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run() {
    setError("");
    setBusy(true);
    try {
      const res = await api(`/members/${member._id}/rekyc-done`, { method: "POST", json: { note } });
      onDone(res.member, "Re-KYC recorded. The next one is due in 3 years.");
    } catch (e) {
      setError(e.errors?.note || e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      <Field label="How was the identity checked?" htmlFor="rk-note" required hint="For example: original Aadhaar seen at the office on 16/12/2026.">
        <textarea id="rk-note" rows={2} maxLength={300} className={inputClass()} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <button type="button" className={`${buttonClass.primary} w-full`} disabled={busy || !note.trim()} onClick={run}>
        {busy ? "Saving…" : "Mark re-KYC done"}
      </button>
    </div>
  );
}

// One fact in the strip under the member's name.
function Fact({ label, children, mono = false }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className={`mt-1 text-sm text-slate-900 ${mono ? "font-mono tracking-wide" : ""}`}>{children}</dd>
    </div>
  );
}

// Label / value rows separated by hairlines, like a printed register. wide rows span both columns.
function Register({ rows }) {
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-10">
      {rows
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .map(([label, value, wide]) => (
          <div key={label} className={`grid min-w-0 grid-cols-[8.5rem_1fr] gap-3 border-b border-slate-100 py-3 ${wide ? "sm:col-span-2" : ""}`}>
            <dt className="pt-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
            <dd className="min-w-0 break-words text-sm text-slate-900">{value}</dd>
          </div>
        ))}
    </dl>
  );
}

export default function MemberDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { config } = useConfig();
  const [member, setMember] = useState(null);
  const [otherPlans, setOtherPlans] = useState([]); // the same person's other plans (same email)
  const [error, setError] = useState("");
  const [flash, setFlash] = useState(location.state?.flash || "");
  const [photoUrl, setPhotoUrl] = useState(null);
  const [busy, setBusy] = useState("");
  // The document shown in the pop-up viewer ({ path, title }), or null.
  const [viewing, setViewing] = useState(null);
  const closeViewer = useCallback(() => setViewing(null), []);

  // Clear the flash from history so a refresh doesn't show it again.
  useEffect(() => {
    if (location.state?.flash) navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  useEffect(() => {
    let alive = true;
    api(`/members/${id}`)
      .then(({ member: m, otherPlans: others = [] }) => {
        if (!alive) return;
        setMember(m);
        setOtherPlans(others);
      })
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [id]);

  const photoKey = member?.documents?.photo ? `${member._id}:${member.updatedAt}` : null;
  useEffect(() => {
    if (!photoKey) return;
    let url;
    let alive = true;
    apiBlob(`/members/${id}/files/photo`)
      .then((blob) => {
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setPhotoUrl(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, photoKey]);

  function updated(m, message) {
    setMember(m);
    setFlash(message);
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function open(path) {
    setError("");
    try {
      await openInNewTab(path);
    } catch (e) {
      setError(e.message);
    }
  }

  async function emailCard() {
    setBusy("email");
    setError("");
    try {
      const res = await api(`/members/${id}/send-card`, { method: "POST" });
      setFlash(res.email?.simulated ? "Email is in log mode on the server, so nothing was sent." : `ID card emailed to ${member.email}.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  if (error && !member) return <Alert>{error}</Alert>;
  if (!member || !config) return <Spinner />;

  const isInstitution = member.membershipType === "INSTITUTIONAL";
  const canRenew = !!config.membershipTypes.find((t) => t.key === member.membershipType)?.validityMonths && member.status !== "INACTIVE";
  const verifyLink = `${window.location.origin}/verify/${member.verifyToken}`;
  const a = member.address || {};
  const af = member.affiliation || {};

  const addressText = [[a.line1, a.line2].filter(Boolean).join(", "), [a.city, a.state && `${a.state} – ${a.pincode}`].filter(Boolean).join(", ")]
    .filter(Boolean)
    .join(", ");
  const affiliationText = member.affiliated
    ? [af.designation, af.department, af.institution, af.state].filter(Boolean).join(", ")
    : "Not affiliated to any institute";

  const planStart = member.planStartDate || member.joinDate;
  const validity = member.expiryDate ? formatDate(member.expiryDate) : "Lifetime";

  return (
    <div className="space-y-5">
      <FileViewer file={viewing} onClose={closeViewer} />
      <nav aria-label="Breadcrumb" className="text-sm text-slate-500">
        <Link to="/admin/members" className="hover:text-brand-700 hover:underline">
          Members
        </Link>
        <span className="mx-2 text-slate-300">/</span>
        <span className="text-slate-700">{member.name}</span>
      </nav>

      {flash && (
        <Alert kind="success" onClose={() => setFlash("")}>
          {flash}
        </Alert>
      )}
      {error && <Alert onClose={() => setError("")}>{error}</Alert>}

      {/* Record header: photograph, name, plan and the key facts */}
      <section className="border border-t-4 border-slate-200 border-t-brand-700 bg-white">
        <div className="flex flex-col gap-6 p-6 sm:flex-row sm:items-start">
          {photoUrl ? (
            <button
              type="button"
              title="View photograph"
              className="h-32 w-26 shrink-0 overflow-hidden border border-slate-300 bg-slate-100 p-0.5 hover:border-brand-500"
              onClick={() => setViewing({ path: `/members/${id}/files/photo`, title: DOC_LABELS.photo })}
            >
              <img src={photoUrl} alt={`Photo of ${member.name}`} className="h-full w-full object-cover" />
            </button>
          ) : (
            <div className="flex h-32 w-26 shrink-0 items-center justify-center border border-slate-300 bg-slate-50 text-xs text-slate-400">No photo</div>
          )}

          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-600">{member.typeLabel}</p>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <h1 className="text-3xl leading-tight sm:text-4xl">{member.name}</h1>
              <StatusBadge status={member.status} />
            </div>
            {member.status === "INACTIVE" && member.statusReason && (
              <p className="mt-2 text-sm text-slate-700">
                <span className="font-semibold">Reason debarred:</span> {member.statusReason}
              </p>
            )}
            {member.accessDisabled && (
              <p className="mt-2 text-sm text-red-700">
                <span className="font-semibold">Access disabled:</span> this member cannot log in or download the ID card. Enable it again under
                Administration.
              </p>
            )}
            {member.rekyc?.required && (
              <p className="mt-2 text-sm text-amber-800">
                <span className="font-semibold">Re-KYC due since {formatDate(member.rekyc.dueOn)}:</span> the member can only log in to verify
                through DigiLocker, and the ID card does not verify until then.
              </p>
            )}

            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-slate-100 pt-4 sm:grid-cols-4">
              <Fact label="Membership No." mono>
                {member.membershipId}
              </Fact>
              <Fact label="Member since">{formatDate(member.joinDate)}</Fact>
              <Fact label="Valid till">{validity}</Fact>
              {member.rekyc && <Fact label="Next re-KYC">{formatDate(member.rekyc.dueOn)}</Fact>}
            </dl>
          </div>

          <div className="flex shrink-0 flex-row gap-2 sm:flex-col">
            <Link to={`/admin/members/${id}/edit`} className={buttonClass.secondary}>
              Edit details
            </Link>
          </div>
        </div>
      </section>

      {/* People registered before "one person, one plan" may have a separate record per plan. */}
      {otherPlans.length > 0 && (
        <section className="border border-amber-300 bg-amber-50">
          <p className="border-b border-amber-200 px-5 py-2.5 text-sm font-semibold text-amber-900">
            Other records with this email (registered before one person, one plan)
          </p>
          <ul className="divide-y divide-amber-200">
            {otherPlans.map((p) => (
              <li key={p._id}>
                <Link to={`/admin/members/${p._id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-amber-100/60">
                  <span className="min-w-0">
                    <span className="font-medium text-slate-900">{p.typeLabel}</span>
                    <span className="ml-2 font-mono text-sm text-slate-600">{p.membershipId}</span>
                    <span className="block text-xs text-slate-600">
                      Joined {formatDate(p.joinDate)} · {p.expiryDate ? `Valid till ${formatDate(p.expiryDate)}` : "Lifetime"}
                    </span>
                  </span>
                  <StatusBadge status={p.status} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="min-w-0 space-y-5 lg:col-span-2">
          <Card title="Member details">
            <Register
              rows={[
                ["Email", member.email],
                ["Mobile number", member.whatsapp],
                ...(isInstitution
                  ? [
                      ["Contact person", member.contactPerson],
                      [
                        "PAN",
                        member.pan?.number
                          ? `${member.pan.number}${member.pan.panType ? ` · ${member.pan.panType}` : ""}${member.pan.verified ? " · Verified" : " · Not verified"}`
                          : "–",
                      ],
                    ]
                  : [
                      ["Father's name", member.fatherName],
                      ["Mother's name", member.motherName],
                      ["Gender", member.gender],
                      ["Date of birth", formatDate(member.dob)],
                    ]),
                ["Address", addressText, true],
                ["Affiliation", affiliationText, true],
              ]}
            />
          </Card>

          <Card title="Payments" padded={false}>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="text-left text-[11px] font-semibold uppercase tracking-wider">
                  <tr>
                    <th className="px-5 py-2.5">Date</th>
                    <th className="px-5 py-2.5">Particulars</th>
                    <th className="px-5 py-2.5 text-right">Amount</th>
                    <th className="px-5 py-2.5">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...member.payments].reverse().map((p) => (
                    <tr key={p._id} className="align-top">
                      <td className="whitespace-nowrap px-5 py-3 tabular-nums">{formatDate(p.date)}</td>
                      <td className="px-5 py-3">
                        <span className="font-medium text-slate-900">{PAYMENT_KINDS[p.kind] || p.kind}</span>
                        <div className="text-xs text-slate-500">
                          {formatDate(p.periodFrom)} – {p.periodTo ? formatDate(p.periodTo) : "Lifetime"}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <span className="font-medium tabular-nums text-slate-900">{formatMoney(p.amount)}</span>
                        <div className="text-xs text-slate-500">{p.mode}</div>
                        {p.reference && <div className="break-all text-xs text-slate-500">{p.reference}</div>}
                      </td>
                      <td className="px-5 py-3">
                        {p.receiptNo ? (
                          <button type="button" className={`${buttonClass.ghost} font-mono text-xs`} onClick={() => open(`/members/${id}/receipts/${p._id}.pdf`)}>
                            {p.receiptNo}
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">No receipt</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {member.planHistory?.length > 0 && (
            <Card title="Plan history">
              <ol className="ml-1.5 space-y-5 border-l border-brand-200 pl-6">
                <li className="relative">
                  <span className="absolute -left-[1.85rem] top-1 h-3 w-3 rounded-full bg-brand-700 ring-4 ring-white" aria-hidden="true" />
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-600">Current plan</p>
                  <p className="mt-0.5 text-sm">
                    <span className="font-semibold text-slate-900">{member.typeLabel}</span>
                    <span className="ml-2 font-mono text-slate-600">{member.membershipId}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    From {formatDate(planStart)} · {member.expiryDate ? `valid till ${validity}` : "lifetime"}
                  </p>
                </li>
                {[...member.planHistory].reverse().map((p) => (
                  <li key={p._id} className="relative">
                    <span className="absolute -left-[1.85rem] top-1 h-3 w-3 rounded-full border-2 border-slate-400 bg-white ring-4 ring-white" aria-hidden="true" />
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Ended {formatDate(p.endedOn)}</p>
                    <p className="mt-0.5 text-sm">
                      <span className="font-semibold text-slate-700">{typeLabel(config, p.membershipType)}</span>
                      <span className="ml-2 font-mono text-slate-500 line-through">{p.membershipId}</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {formatDate(p.from)} – {formatDate(p.endedOn)} · changed to {typeLabel(config, p.changedTo)} ({p.changedToId})
                    </p>
                  </li>
                ))}
              </ol>
            </Card>
          )}

          <Card title="Documents" padded={false}>
            <ul className="divide-y divide-slate-100">
              {/* The photograph is shown at the top of the page (click it to enlarge). */}
              {Object.keys(DOC_LABELS)
                .filter((key) => key !== "photo")
                .map((key) => {
                  const doc = member.documents?.[key];
                  if (!doc) return null;
                  const title = `${DOC_LABELS[key]}${key === "idProof" && member.idProofType ? ` (${member.idProofType})` : ""}`;
                  return (
                    <li key={key} className="flex min-w-0 items-center justify-between gap-3 px-5 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900">{title}</p>
                        <p className="truncate text-xs text-slate-500" title={doc.originalName}>
                          {doc.originalName} · {formatBytes(doc.size)}
                        </p>
                      </div>
                      <button type="button" className={`${buttonClass.ghost} shrink-0`} onClick={() => setViewing({ path: `/members/${id}/files/${key}`, title })}>
                        View
                      </button>
                    </li>
                  );
                })}
            </ul>
          </Card>

          {member.rekyc && member.kycChecks?.length > 0 && (
            <Card title="Re-KYC history">
              <ul className="divide-y divide-slate-100 text-sm">
                {[...member.kycChecks].reverse().map((c) => (
                  <li key={c._id} className="py-2">
                    <span className="font-medium text-slate-900">{formatDate(c.at)}</span> ·{" "}
                    {c.method === "DigiLocker"
                      ? `DigiLocker, Aadhaar ending ${c.last4 || "····"}${c.nameOnAadhaar ? ` (${c.nameOnAadhaar})` : ""}`
                      : `Office: ${c.note}`}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {member.remarks && (
            <Card title="Office Use Only">
              <p className="whitespace-pre-line text-sm text-slate-800">{member.remarks}</p>
            </Card>
          )}
        </div>

        <div className="space-y-5">
          <Card title="ID card">
            <div className="space-y-2">
              <button type="button" className={`${buttonClass.primary} w-full`} onClick={() => open(`/members/${id}/card.pdf`)}>
                <Icon name="id" className="h-4 w-4" /> View / print
              </button>
              <button type="button" className={`${buttonClass.secondary} w-full`} disabled={busy === "email"} onClick={emailCard}>
                <Icon name="mail" className="h-4 w-4" /> {busy === "email" ? "Sending…" : "Email to member"}
              </button>
            </div>
            <div className="mt-4 border-t border-slate-100 pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">QR verification link</p>
              <a href={verifyLink} target="_blank" rel="noreferrer" className="mt-1 block break-all text-xs text-brand-600 hover:underline">
                {verifyLink}
              </a>
            </div>
          </Card>

          <Card title="Administration" padded={false}>
            <div className="divide-y divide-slate-100">
              {member.status !== "INACTIVE" && (
                <Collapsible key={`plan-${member.membershipId}`} title="Change Membership" description="Upgrade to a higher plan with a new ID">
                  <ChangePlanPanel key={member.membershipId} member={member} config={config} onDone={updated} />
                </Collapsible>
              )}

              {canRenew && (
                <Collapsible key={`renew-${member.expiryDate}`} title="Record a renewal" description="Extend the validity after payment">
                  <RenewPanel key={member.expiryDate} member={member} config={config} onDone={updated} />
                </Collapsible>
              )}

              <Collapsible
                key={`status-${member.status}`}
                title={member.status === "INACTIVE" ? "Reinstate" : "Debar"}
                description={member.status === "INACTIVE" ? "Make the membership active again" : "Suspend this membership"}
              >
                <StatusPanel member={member} onDone={updated} />
              </Collapsible>

              {member.rekyc && (
                <Collapsible
                  key={`rekyc-${member.kycChecks?.length || 0}`}
                  title="Mark re-KYC done"
                  description={member.rekyc.required ? "Identity checked by the office instead of DigiLocker" : `Next due on ${formatDate(member.rekyc.dueOn)}`}
                >
                  <RekycDonePanel member={member} onDone={updated} />
                </Collapsible>
              )}

              {/* Disabling a member's access is no longer offered; one disabled earlier can be enabled here. */}
              {member.accessDisabled && (
                <Collapsible key="access-enable" title="Enable access" description="Let this member log in and get the ID card again">
                  <AccessPanel member={member} onDone={updated} />
                </Collapsible>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
