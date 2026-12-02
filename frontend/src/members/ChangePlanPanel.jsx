import { useState } from "react";
import { ApiError, api } from "../api/client";
import { formatDate, formatMoney, todayISO } from "../shared/format";
import { digitsOnly } from "../shared/inputRules";
import DateInput from "../ui/DateInput";
import { Alert, Field, buttonClass, inputClass } from "../ui/form";

// Upgrade / downgrade: moves the member to another plan. The current plan ends on the change
// date, its ID and ID card stop being valid, and the new plan gets a new membership ID.
export default function ChangePlanPanel({ member, config, onDone }) {
  const isInstitution = member.membershipType === "INSTITUTIONAL";
  // A person's plans only (the Institutional plan is for institutions).
  const choices = config.membershipTypes.filter((t) => t.key !== member.membershipType && t.key !== "INSTITUTIONAL");
  const [form, setForm] = useState({ membershipType: "", amount: "", mode: "", reference: "", date: todayISO() });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const target = config.membershipTypes.find((t) => t.key === form.membershipType);

  const set = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((er) => ({ ...er, [k === "membershipType" ? k : `payment.${k}`]: undefined }));
  };

  function pickPlan(key) {
    const t = config.membershipTypes.find((x) => x.key === key);
    setForm((f) => ({
      ...f,
      membershipType: key,
      // The new plan's fee; Honorary / Emeritus are conferred free.
      amount: t ? (t.adminOnly ? 0 : t.fee) : "",
      mode: t?.adminOnly ? "Waived" : f.mode === "Waived" ? "" : f.mode,
    }));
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
      let msg = `Plan changed to ${res.member.typeLabel}. New membership ID: ${res.member.membershipId}. The previous plan (${member.membershipId}) has ended.`;
      if (res.email?.sent && !res.email.simulated) msg += " The new ID card and receipt were emailed to the member.";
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
                <Field label="Reference" htmlFor="cp-ref" error={errors["payment.reference"]}>
                  <input id="cp-ref" className={inputClass(errors["payment.reference"])} value={form.reference} onChange={(e) => set("reference", e.target.value)} />
                </Field>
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
          </p>
        </>
      )}
      <button type="submit" className={`${buttonClass.primary} w-full`} disabled={busy || !choices.length}>
        {busy ? "Changing…" : "Change plan"}
      </button>
    </form>
  );
}
