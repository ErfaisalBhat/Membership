import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, apiBlob, openInNewTab } from "../api/client";
import { useConfig } from "../api/useConfig";
import { formatDate, formatMoney } from "../shared/format";
import Checkout from "../payments/Checkout";
import CodeForm from "../ui/CodeForm";
import StatusBadge from "../ui/StatusBadge";
import Icon from "../ui/icons";
import { Alert, Card, Details, Field, Spinner, buttonClass, inputClass } from "../ui/form";
import { loginNotice, useMemberAuth } from "./MemberAuthContext";

const LOGIN_SERVICES = [
  { icon: "id", title: "ID card", text: "Download and print your membership ID card." },
  { icon: "document", title: "Receipts", text: "View and download your payment receipts." },
  { icon: "refresh", title: "Renewal", text: "Renew your membership online before it expires." },
];

function LoginView() {
  const { requestCode, verifyCode, debarredNotice, setDebarredNotice } = useMemberAuth();
  const { config } = useConfig();
  const [step, setStep] = useState("email");
  // A debarred member (or one whose access is disabled) gets this message instead of a login code.
  const verifyOrStop = async (email, code) => {
    try {
      await verifyCode(email, code);
    } catch (err) {
      const notice = loginNotice(err.code, err.message);
      if (notice) return setDebarredNotice(notice);
      throw err;
    }
  };
  const onRequestError = (err) => {
    const notice = loginNotice(err.code, err.message);
    if (!notice) return false;
    setDebarredNotice(notice);
    return true;
  };
  return (
    <div className="bg-slate-50">
      <div className="mx-auto grid max-w-5xl items-center gap-10 px-4 py-12 sm:px-6 sm:py-16 lg:grid-cols-[1fr_440px] lg:gap-16">
        {/* Left: the Society and what members can do here */}
        <div className="order-2 lg:order-1">
          <p className="mt-6 text-xs font-semibold uppercase tracking-[0.18em] text-brand-700">Member Login</p>
          <div className="mt-4 h-0.5 w-12 bg-brand-700" aria-hidden="true" />

          <ul className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
            {LOGIN_SERVICES.map((s) => (
              <li key={s.title} className="flex items-start gap-4 py-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-brand-700">
                  <Icon name={s.icon} className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-slate-900">{s.title}</p>
                  <p className="mt-0.5 text-sm text-slate-500">{s.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* Right: the login form */}
        <div className="order-1 lg:order-2">
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
            <div className="h-1 bg-brand-700" aria-hidden="true" />
            <div className="px-6 pb-8 pt-7 sm:px-8">
              {debarredNotice ? (
                <div role="alert">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-red-50 text-red-600 ring-1 ring-red-200">
                    <Icon name="warning" className="h-5 w-5" />
                  </span>
                  <h1 className="mt-4 text-xl font-semibold text-slate-900">{debarredNotice.title}</h1>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{debarredNotice.message}</p>
                  {(config?.contact?.email || config?.contact?.phone) && (
                    <div className="mt-5 space-y-1.5 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                      {config.contact.email && (
                        <p className="flex items-center gap-2">
                          <Icon name="mail" className="h-4 w-4 text-slate-400" />
                          <a href={`mailto:${config.contact.email}`} className="hover:underline">{config.contact.email}</a>
                        </p>
                      )}
                      {config.contact.phone && (
                        <p className="flex items-center gap-2">
                          <Icon name="phone" className="h-4 w-4 text-slate-400" />
                          {config.contact.phone}
                        </p>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    className={`${buttonClass.secondary} mt-6 w-full`}
                    onClick={() => {
                      setDebarredNotice(null);
                      setStep("email");
                    }}
                  >
                    Back to login
                  </button>
                </div>
              ) : (
                <>
              <h1 className="text-xl font-semibold text-slate-900">{step === "email" ? "Member Login" : "Enter Verification Code"}</h1>
              {step === "code" && <p className="mt-1 text-sm text-slate-500">Check your email for the 6-digit code.</p>}

              <div className="mt-6 border-t border-slate-100 pt-6">
                <CodeForm
                  requestCode={requestCode}
                  verifyCode={verifyOrStop}
                  onRequestError={onRequestError}
                  onStepChange={setStep}
                  emailLabel="Registered email address"
                  submitLabel="Send login code"
                />
              </div>
                </>
              )}

              {!debarredNotice && step === "email" && (
                <p className="mt-5 flex items-start gap-2 text-xs leading-relaxed text-slate-500">
                  <Icon name="shield" className="mt-px h-4 w-4 shrink-0 text-slate-400" />
                  No password is needed. A one-time login code will be sent to your registered email address.
                </p>
              )}
            </div>
            <div className="border-t border-slate-200 bg-slate-50 px-6 py-4 text-center text-sm text-slate-600 sm:px-8">
              Not a member yet?{" "}
              <Link to="/join" className="font-medium text-brand-700 hover:underline">
                Apply for membership
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function daysUntil(date) {
  if (!date) return null;
  const today = new Date();
  const utcToday = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((new Date(date).getTime() - utcToday) / 86400000);
}

// One button per plan of this person (same email). The open one is marked.
function PlanList({ plans, currentId, onPick, busyId }) {
  return (
    <ul className="space-y-2">
      {plans.map((p) => {
        const current = p._id === currentId;
        return (
          <li key={p._id}>
            <button
              type="button"
              disabled={!!busyId}
              onClick={() => onPick(p)}
              className={`flex w-full items-center justify-between gap-3 rounded-md border px-4 py-3 text-left hover:bg-slate-50 disabled:opacity-60 ${
                current ? "border-brand-500 ring-1 ring-brand-500/40" : "border-slate-200"
              }`}
            >
              <span className="min-w-0">
                <span className="block font-medium text-slate-900">{p.typeLabel}</span>
                <span className="block font-mono text-xs text-slate-500">
                  {p.membershipId} · {p.expiryDate ? `Valid till ${formatDate(p.expiryDate)}` : "Lifetime"}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {busyId === p._id && <span className="text-xs text-slate-500">Opening…</span>}
                <StatusBadge status={p.status} />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// Several plans with one email: open the chosen one (the first is already open).
function usePlanSwitch() {
  const { account, switchPlan, setChoosingPlan } = useMemberAuth();
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  async function pick(plan) {
    setError("");
    if (plan._id === account.member._id) return setChoosingPlan(false);
    setBusyId(plan._id);
    try {
      await switchPlan(plan._id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId("");
    }
  }
  return { pick, busyId, error, setError };
}

function PlanChooser() {
  const { account, logout } = useMemberAuth();
  const { pick, busyId, error } = usePlanSwitch();
  return (
    <div className="mx-auto max-w-md px-4 py-14 sm:px-6">
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Choose a membership</h1>
        <p className="mt-1 text-sm text-slate-500">You have more than one membership with this email address. Which one do you want to open?</p>
      </div>
      <Card>
        <div className="space-y-4">
          {error && <Alert>{error}</Alert>}
          <PlanList plans={account.plans} currentId={null} onPick={pick} busyId={busyId} />
        </div>
      </Card>
      <p className="mt-6 text-center text-sm">
        <button type="button" className="text-slate-500 hover:text-slate-800" onClick={logout}>
          Log Out
        </button>
      </p>
    </div>
  );
}

// renewRequest: goes up by one each time "Renew" in the header is clicked; the card then
// scrolls into view and opens the payment when renewal is open.
function RenewCard({ account, onUpdated, renewRequest = 0 }) {
  const { member, renewal, onlinePayments } = account;
  const [checkout, setCheckout] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const cardRef = useRef(null);

  useEffect(() => {
    if (!renewRequest) return;
    cardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (renewal.canRenew && onlinePayments && !checkout && !busy) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renewRequest]);

  async function start() {
    setMessage(null);
    setBusy(true);
    try {
      const res = await api("/account/renew/checkout", { method: "POST", auth: "member" });
      setCheckout(res.checkout);
    } catch (err) {
      setMessage({ kind: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const onResult = useCallback(
    async (result) => {
      const order = checkout;
      setCheckout(null);
      setBusy(true);
      try {
        const res = await api(`/account/orders/${order.orderId}/confirm`, { method: "POST", json: { result }, auth: "member" });
        onUpdated({ member: res.member, renewal: res.renewal, rekyc: res.rekyc || null, onlinePayments: res.onlinePayments, plans: res.plans || [] });
        if (res.order.status === "PAID") {
          setMessage({ kind: "success", text: `Renewed. Your membership is now valid till ${formatDate(res.member.expiryDate)}. The updated ID card and receipt have been emailed to you.` });
        } else if (res.order.status === "FAILED") {
          setMessage({ kind: "error", text: "The payment was not completed. You can try again." });
        } else {
          setMessage(null);
        }
      } catch (err) {
        setMessage({ kind: "error", text: err.message });
      } finally {
        setBusy(false);
      }
    },
    [checkout, onUpdated]
  );
  const onCancel = useCallback(() => setCheckout(null), []);

  // Life membership: "Valid till: Lifetime" above already says there is nothing to renew.
  if (member.expiryDate === null) return null;

  return (
    <div ref={cardRef} className="scroll-mt-6">
    <Card title="Renewal">
      <div className="space-y-4">
        {message && <Alert kind={message.kind}>{message.text}</Alert>}
        {renewal.canRenew ? (
          <>
            <p className="text-sm text-slate-600">
              Renewing now extends your membership to <strong className="text-slate-900">{formatDate(renewal.periodTo)}</strong>.
            </p>
            <div className="flex items-baseline justify-between rounded-md bg-slate-50 px-4 py-3">
              <span className="text-sm text-slate-600">Renewal fee</span>
              <span className="text-xl font-semibold tabular-nums">{formatMoney(renewal.amount)}</span>
            </div>
            {!onlinePayments ? (
              <Alert kind="warning">Online payment is not available yet. Please contact the membership office to renew.</Alert>
            ) : checkout ? (
              <Checkout checkout={checkout} onResult={onResult} onCancel={onCancel} />
            ) : (
              <button type="button" className={`${buttonClass.primary} w-full`} disabled={busy} onClick={start}>
                {busy ? "Please wait…" : "Renew now"}
              </button>
            )}
          </>
        ) : (
          <p className="text-sm text-slate-600">
            {renewal.reason}
            {renewal.opensOn && ` You can renew on or after ${formatDate(renewal.opensOn)}.`}
          </p>
        )}
      </div>
    </Card>
    </div>
  );
}

function Dashboard() {
  const { account, setAccount, logout } = useMemberAuth();
  const [photoUrl, setPhotoUrl] = useState(null);
  const [flash, setFlash] = useState("");
  const [error, setError] = useState("");
  const [renewRequest, setRenewRequest] = useState(0);
  const [opening, setOpening] = useState(""); // the ID card or receipt being prepared
  const planSwitch = usePlanSwitch();
  const { config } = useConfig();
  const member = account.member;
  const plans = account.plans || [];
  // Plans held before a plan change, newest first (planHistory is stored oldest first).
  const pastPlans = [...(member.planHistory || [])].reverse();
  const planLabel = (key) => config?.membershipTypes?.find((t) => t.key === key)?.label || key;

  useEffect(() => {
    if (!member.documents?.photo) return;
    let url;
    let alive = true;
    apiBlob("/account/photo", { auth: "member" })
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
  }, [member._id, member.documents?.photo]);

  async function open(path) {
    setError("");
    setOpening(path);
    try {
      await openInNewTab(path, "member");
    } catch (e) {
      setError(e.message);
    } finally {
      setOpening("");
    }
  }

  const a = member.address || {};
  const af = member.affiliation || {};
  const isInstitution = member.membershipType === "INSTITUTIONAL";

  const daysLeft = member.status === "ACTIVE" ? daysUntil(member.expiryDate) : null;

  return (
    <div className="bg-slate-50">
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Welcome to Membership Portal</h1>
        <button type="button" className={buttonClass.secondary} onClick={logout}>
          <Icon name="logout" className="h-4 w-4" /> Log Out
        </button>
      </div>

      {flash && <Alert kind="success" onClose={() => setFlash("")}>{flash}</Alert>}
      {error && <Alert onClose={() => setError("")}>{error}</Alert>}
      {planSwitch.error && <Alert onClose={() => planSwitch.setError("")}>{planSwitch.error}</Alert>}

      {plans.length > 1 && (
        <Card title="My memberships">
          <PlanList plans={plans} currentId={member._id} onPick={planSwitch.pick} busyId={planSwitch.busyId} />
        </Card>
      )}

      {/* Membership summary */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="h-1 bg-brand-700" aria-hidden="true" />
        <div className="flex flex-col gap-6 p-6 sm:p-7 md:flex-row md:items-center">
          {/* Institutions have no photograph. */}
          {(!isInstitution || member.documents?.photo) && (
            <div className="h-32 w-26 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100">
              {photoUrl ? (
                <img src={photoUrl} alt={`Photo of ${member.name}`} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">No photo</div>
              )}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="break-words text-xl font-semibold text-slate-900">{member.name}</h2>
              <StatusBadge status={member.status} />
            </div>
            <p className="mt-0.5 text-sm text-slate-500">{member.typeLabel}</p>

            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-slate-100 pt-4 sm:grid-cols-3">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Membership ID</dt>
                <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-900">{member.membershipId}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Member since</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">{formatDate(member.joinDate)}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Valid till</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                  {member.expiryDate ? formatDate(member.expiryDate) : "Lifetime"}
                  {daysLeft !== null && daysLeft >= 0 && daysLeft <= 60 && (
                    <span className="ml-2 rounded-sm bg-amber-50 px-1.5 py-0.5 align-middle text-[11px] font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20">
                      {daysLeft === 0 ? "Expires today" : `${daysLeft} days left`}
                    </span>
                  )}
                </dd>
              </div>
              {pastPlans.length > 0 && (
                <div className="col-span-full">
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    {pastPlans.length > 1 ? "Previous memberships" : "Previous membership"}
                  </dt>
                  <dd className="mt-1 space-y-1">
                    {pastPlans.map((p) => (
                      <p key={p._id || p.membershipId} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm">
                        <span className="font-mono font-semibold text-slate-700">{p.membershipId}</span>
                        <span className="text-slate-700">{planLabel(p.membershipType)}</span>
                        <span className="text-xs tabular-nums text-slate-500">
                          {p.from ? `${formatDate(p.from)} – ` : "Until "}
                          {formatDate(p.endedOn)}
                        </span>
                      </p>
                    ))}
                  </dd>
                </div>
              )}
            </dl>
            {member.status === "INACTIVE" && member.statusReason && <p className="mt-4 text-sm text-slate-600">Reason: {member.statusReason}</p>}
          </div>

          <div className="flex shrink-0 flex-col gap-2 sm:flex-row md:flex-col">
            <button type="button" className={buttonClass.primary} disabled={!!opening} onClick={() => open("/account/card.pdf")}>
              {opening === "/account/card.pdf" ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" /> Preparing ID card…
                </>
              ) : (
                <>
                  <Icon name="download" className="h-4 w-4" /> Download ID card
                </>
              )}
            </button>
            {/* Memberships that expire: opens the Renewal box (and the payment, once renewal is open). */}
            {member.expiryDate && (
              <button type="button" className={buttonClass.secondary} onClick={() => setRenewRequest((n) => n + 1)}>
                <Icon name="refresh" className="h-4 w-4" /> Renew membership
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Lifetime memberships have no Renewal box, so the page then uses the full width. */}
      <div className={`grid gap-6 ${member.expiryDate ? "lg:grid-cols-[1fr_340px]" : ""}`}>
        <div className="min-w-0 space-y-6">
          <Card title="Payments and receipts" padded={false}>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5">Date</th>
                    <th className="px-5 py-2.5">For</th>
                    <th className="px-5 py-2.5 text-right">Amount</th>
                    <th className="px-5 py-2.5">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...member.payments].reverse().map((p) => (
                    <tr key={p._id}>
                      <td className="whitespace-nowrap px-5 py-3 tabular-nums">{formatDate(p.date)}</td>
                      <td className="px-5 py-3">
                        <span className="font-medium text-slate-900">{{ NEW: "New membership", RENEWAL: "Renewal", CHANGE: "Plan change" }[p.kind] || p.kind}</span>
                        <div className="text-xs text-slate-500">
                          {formatDate(p.periodFrom)} – {p.periodTo ? formatDate(p.periodTo) : "Lifetime"}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums">
                        {formatMoney(p.amount)}
                      </td>
                      <td className="px-5 py-3">
                        {p.receiptNo ? (
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-brand-700 ring-1 ring-inset ring-brand-200 transition hover:bg-brand-50 disabled:opacity-60"
                            disabled={!!opening}
                            onClick={() => open(`/account/receipts/${p._id}.pdf`)}
                            title="Download receipt"
                          >
                            <Icon name="download" className="h-3.5 w-3.5" />
                            {p.receiptNo}
                          </button>
                        ) : (
                          <span className="text-slate-400">–</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="My details">
            <Details
              rows={[
                ["Email", member.email],
                ["Phone Number", member.whatsapp],
                ...(isInstitution
                  ? [["Authorized contact person", member.contactPerson], ...(member.pan?.number ? [["PAN", member.pan.number]] : [])]
                  : [
                      ["Father's / Husband's name", member.fatherName],
                      ["Mother's name", member.motherName],
                      ["Date of birth", formatDate(member.dob)],
                    ]),
                ["Address", [a.line1, a.line2, a.city, a.state && `${a.state} – ${a.pincode}`].filter(Boolean).join(", ")],
                ["Affiliation", member.affiliated ? [af.designation, af.department, af.institution].filter(Boolean).join(", ") : "Not affiliated"],
              ]}
            />
          </Card>
        </div>

        <div className="space-y-6">
          <RenewCard account={account} onUpdated={setAccount} renewRequest={renewRequest} />
        </div>
      </div>
    </div>
    </div>
  );
}

// Re-KYC due (Life and Institutional, every 3 years): the account shows only the DigiLocker step
// until it is done. DigiLocker sends the member back to /account?rekyc=<id>.
function RekycView() {
  const { account, setAccount, logout } = useMemberAuth();
  // Imported Annual members come here from the payment (PaymentView).
  const paid = account.rekyc?.pending && account.member.payments?.length > 0;
  const [params, setParams] = useSearchParams();
  const returned = params.get("rekyc") || "";
  const [busy, setBusy] = useState(!!returned);
  const [error, setError] = useState("");
  const done = useRef("");

  useEffect(() => {
    if (!returned || done.current === returned) return;
    done.current = returned;
    api("/account/rekyc/complete", { method: "POST", json: { verificationId: returned }, auth: "member" })
      .then((data) => setAccount((a) => ({ ...a, ...data })))
      .catch((e) => setError(e.message))
      .finally(() => {
        setBusy(false);
        setParams({}, { replace: true });
      });
  }, [returned, setAccount, setParams]);

  async function start() {
    setBusy(true);
    setError("");
    try {
      const { url } = await api("/account/rekyc/start", { method: "POST", auth: "member" });
      window.location.href = url;
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-14 sm:px-6">
      <Card>
        <div className="flex flex-col items-center gap-4 py-2 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-md bg-brand-50 text-brand-700">
            <Icon name="shield" />
          </span>
          {error && <Alert>{error}</Alert>}
          {paid && !error && <Alert kind="success">Payment received. Next, verify with DigiLocker.</Alert>}
          <button type="button" className={`${buttonClass.primary} w-full`} disabled={busy} onClick={start}>
            {busy ? "Please wait…" : "Verify with DigiLocker"}
          </button>
        </div>
      </Card>
      <p className="mt-6 text-center text-sm">
        <button type="button" className="text-slate-500 hover:text-slate-800" onClick={logout}>
          Log Out
        </button>
      </p>
    </div>
  );
}

// Annual and Conference members brought in from the Society's earlier records: the renewal fee comes first,
// before DigiLocker. Paying moves the account to the next step.
function PaymentView() {
  const { account, setAccount, logout } = useMemberAuth();
  const { member } = account;
  return (
    <div className="mx-auto max-w-md space-y-4 px-4 py-14 sm:px-6">
      <Card>
        <Details
          rows={[
            ["Name", member.name],
            ["Membership ID", member.membershipId],
            ["Membership", member.typeLabel],
            [member.status === "EXPIRED" ? "Expired on" : "Valid till", formatDate(member.expiryDate)],
          ]}
        />
      </Card>
      <RenewCard account={account} onUpdated={setAccount} />
      <p className="text-center text-sm">
        <button type="button" className="text-slate-500 hover:text-slate-800" onClick={logout}>
          Log Out
        </button>
      </p>
    </div>
  );
}

const FILE_INPUT =
  "block w-full rounded-md border border-slate-300 bg-white text-sm text-slate-700 file:mr-3 file:border-0 file:border-r file:border-slate-200 file:bg-slate-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-brand-700 hover:file:bg-brand-50";

// Members brought in from the Society's earlier records, right after DigiLocker: their signature
// (which Aadhaar does not have) and a valid ID card, as on the join form. The membership card is
// emailed once they are uploaded.
function DocumentsView() {
  const { setAccount, logout } = useMemberAuth();
  const { config } = useConfig();
  const [signature, setSignature] = useState(null);
  const [idProof, setIdProof] = useState(null);
  const [idProofType, setIdProofType] = useState("");
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (!signature) return setPreview("");
    const url = URL.createObjectURL(signature);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [signature]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setErrors({});
    try {
      const form = new FormData();
      form.append("idProofType", idProofType);
      form.append("signature", signature);
      form.append("idProof", idProof);
      const data = await api("/account/documents", { method: "POST", form, auth: "member" });
      setAccount((a) => ({ ...a, ...data }));
    } catch (err) {
      setError(err.message);
      setErrors(err.errors || {});
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-14 sm:px-6">
      <Card title="Document Upload">
        <form onSubmit={save} className="space-y-4">
          {error && <Alert>{error}</Alert>}
          <Field label="Signature" htmlFor="signature" required error={errors["documents.signature"]} hint="JPG or PNG, up to 5 MB. Printed on the ID card.">
            <input id="signature" type="file" accept="image/jpeg,image/png" onChange={(e) => setSignature(e.target.files[0] || null)} className={FILE_INPUT} />
          </Field>
          {preview && (
            <div className="flex h-24 items-center justify-center rounded-md border border-slate-200 bg-white p-3">
              <img src={preview} alt="Your signature" className="max-h-full max-w-full object-contain" />
            </div>
          )}
          <Field label="Type of ID Card" htmlFor="idProofType" required error={errors.idProofType}>
            <select id="idProofType" className={inputClass(errors.idProofType)} value={idProofType} onChange={(e) => setIdProofType(e.target.value)}>
              <option value="">Select…</option>
              {(config?.idProofTypes || []).map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Valid ID Card" htmlFor="idProof" required error={errors["documents.idProof"]} hint="JPG, PNG or PDF, up to 5 MB.">
            <input
              id="idProof"
              type="file"
              accept="image/jpeg,image/png,application/pdf"
              onChange={(e) => setIdProof(e.target.files[0] || null)}
              className={FILE_INPUT}
            />
          </Field>
          <button type="submit" className={`${buttonClass.primary} w-full`} disabled={busy || !signature || !idProofType || !idProof}>
            {busy ? "Please wait…" : "Save and get my ID card"}
          </button>
        </form>
      </Card>
      <p className="mt-6 text-center text-sm">
        <button type="button" className="text-slate-500 hover:text-slate-800" onClick={logout}>
          Log Out
        </button>
      </p>
    </div>
  );
}

export default function AccountPage() {
  const { status, account, choosingPlan } = useMemberAuth();
  if (status === "checking") return <Spinner label="Checking your session…" />;
  if (status !== "in") return <LoginView />;
  if (choosingPlan && account?.plans?.length > 1) return <PlanChooser />;
  // Steps of members brought in from the earlier records (backend members/importSteps.js).
  if (account?.member?.nextStep === "PAYMENT") return <PaymentView key={account.member._id} />;
  if (account?.rekyc?.required) return <RekycView key={account.member._id} />;
  if (account?.member?.nextStep === "DOCUMENTS") return <DocumentsView key={account.member._id} />;
  // key: switching plans starts the page afresh (photo, renewal box).
  return <Dashboard key={account.member._id} />;
}
