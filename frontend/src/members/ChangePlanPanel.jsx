import { useState } from "react";
import { ApiError, api } from "../api/client";
import { typeInfo } from "../api/useConfig";
import { formatDate, formatMoney, todayISO } from "../shared/format";
import { digitsOnly } from "../shared/inputRules";
import { WAIVED, withMode } from "../shared/payment";
import DateInput from "../ui/DateInput";
import { Alert, Field, buttonClass, inputClass } from "../ui/form";

// Change Membership: moves the member to another plan. The current plan ends on the change
// date, its ID and ID card stop being valid, and the new plan gets a new membership ID.
export default function ChangePlanPanel({ member, config, onDone }) {
  const isInstitution = member.membershipType === "INSTITUTIONAL";
  // Paid plans only go up (Conference → Annual → Life); Honorary / Emeritus can be conferred on
  // anyone. The server's list (config.planChanges) decides.
  const choices = (config.planChanges?.[member.membershipType] || [])
    .map((key) => config.membershipTypes.find((t) => t.key === key))
    .filter(Boolean);
  const [form, setForm] = useState({ membershipType: "", amount: "", mode: "", reference: "", date: todayISO() });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const target = config.membershipTypes.find((t) => t.key === form.membershipType);

  const set = (k, v) => {
    setForm((f) => (k === "mode" ? withMode(f, v, target?.fee) : { ...f, [k]: v }));
    setErrors((er) => ({ ...er, [k === "membershipType" ? k : `payment.${k}`]: undefined, ...(k === "mode" && { "payment.amount": undefined }) }));
  };
  const waived = form.mode === WAIVED;

  function pickPlan(key) {
    const t = config.membershipTypes.find((x) => x.key === key);
    setForm((f) => {
      const prev = config.membershipTypes.find((x) => x.key === f.membershipType);
      // Honorary / Emeritus are conferred free (Waived). Leaving one of them clears that mode; a
      // fee the admin waived for a paid plan stays waived (₹0).
      const mode = t?.adminOnly ? WAIVED : prev?.adminOnly && f.mode === WAIVED ? "" : f.mode;
      return { ...f, membershipType: key, mode, amount: t ? (mode === WAIVED ? 0 : t.fee) : "", reference: mode === WAIVED ? "" : f.reference };
    });
    setErrors((er) => ({ ...er, membershipType: undefined }));
  }

  async function submit(e) {
    e.preventDefault();
    if (!target) return setErrors({ membershipType: "Select the new plan." });
    const ok = window.confirm(
      `Change ${member.name} from ${member.typeLabel} to ${target.label}?\n\n` +
        `The ${member.typeLabel} plan ends, membership ID ${member.membershipId} and its ID card stop being valid, ` +
        `and a new membership ID is given.`
    );
    if (!ok) return;
    setError("");
    setBusy(true);
    try {
      const res = await api(`/members/${member._id}/change-plan`, { method: "POST", json: form });
      let msg = `Membership plan updated to ${res.member.typeLabel}. New membership ID: ${res.member.membershipId}. The previous membership (ID: ${member.membershipId}) has been closed.`;
      if (res.email?.sent && !res.email.simulated) {
        // No receipt when nothing was paid (fee waived, or Honorary / Emeritus).
        msg += waived || target.adminOnly
          ? " The new ID card has been sent to the member by email."
          : " The new ID card and payment receipt have been sent to the member by email.";
      }
      else if (res.email && !res.email.sent) msg += ` The email could not be sent: ${res.email.error}`;
      onDone(res.member, msg);
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.errors);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (isInstitution) return <p className="text-sm text-slate-600">An institution can only hold the Institutional plan.</p>;

  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      <p className="text-sm text-slate-600">
        Current plan: <span className="font-medium text-slate-800">{member.typeLabel}</span> ({member.membershipId}). The new plan gets a new
        membership ID and its validity starts from the change date. The current plan ends that day.
      </p>
      {!typeInfo(config, member.membershipType)?.adminOnly && <p className="text-xs text-slate-500">Upgrades only: Conference → Annual → Life.</p>}
      {error && <Alert>{error}</Alert>}
      <Field label="New plan" htmlFor="cp-type" required error={errors.membershipType}>
        <select id="cp-type" className={inputClass(errors.membershipType)} value={form.membershipType} onChange={(e) => pickPlan(e.target.value)}>
          <option value="">Select…</option>
          {choices.map((t) => (
            <option key={t.key} value={t.key}>
              {t.label}
              {!t.adminOnly && ` — ${formatMoney(t.fee)}${t.validityMonths ? ` / ${t.validityMonths} months` : " / lifetime"}`}
            </option>
          ))}
        </select>
      </Field>
      {target && (
        <>
          <div className="grid grid-cols-2 gap-3">
            {!target.adminOnly && (
              <>
                <Field label="Amount (₹)" htmlFor="cp-amount" required error={errors["payment.amount"]}>
                  <input
                    id="cp-amount"
                    inputMode="numeric"
                    maxLength={7}
                    className={inputClass(errors["payment.amount"])}
                    value={form.amount}
                    disabled={waived}
                    onChange={(e) => set("amount", digitsOnly(e.target.value, 7))}
                  />
                </Field>
                <Field label="Mode" htmlFor="cp-mode" required error={errors["payment.mode"]}>
                  <select id="cp-mode" className={inputClass(errors["payment.mode"])} value={form.mode} onChange={(e) => set("mode", e.target.value)}>
                    <option value="">Select…</option>
                    {config.paymentModes.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </Field>
                {!waived && (
                  <Field label="Reference" htmlFor="cp-ref" required error={errors["payment.reference"]}>
                    <input id="cp-ref" className={inputClass(errors["payment.reference"])} value={form.reference} onChange={(e) => set("reference", e.target.value)} />
                  </Field>
                )}
              </>
            )}
            <Field label="Change date" htmlFor="cp-date" required error={errors["payment.date"]}>
              <DateInput
                id="cp-date"
                max={todayISO()}
                tooLate="The change date cannot be in the future."
                className={inputClass(errors["payment.date"])}
                value={form.date}
                onChange={(v) => set("date", v)}
              />
            </Field>
          </div>
          <p className="text-xs text-slate-500">
            {target.validityMonths
              ? `${target.label}: valid for ${target.validityMonths} months from ${formatDate(form.date)}.`
              : `${target.label}: lifetime.`}
            {waived && !target.adminOnly && " Fee waived: amount ₹0, no receipt is issued."}
          </p>
        </>
      )}
      <button type="submit" className={`${buttonClass.primary} w-full`} disabled={busy || !choices.length}>
        {busy ? "Changing…" : "Change plan"}
      </button>
    </form>
  );
}
