import { useEffect, useRef, useState } from "react";
import Icon from "./icons";
import { Alert, Field, buttonClass, inputClass } from "./form";

const CODE_LENGTH = 6;

// Six boxes for the one-time code. One real (invisible) input lies on top of them, so typing,
// pasting and the phone's "fill code from email/SMS" all work as with a normal field.
function CodeBoxes({ id, value, onChange, disabled }) {
  const ref = useRef(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => ref.current?.focus(), []);
  const active = Math.min(value.length, CODE_LENGTH - 1);
  return (
    <div className="relative" onClick={() => ref.current?.focus()}>
      <div className="grid grid-cols-6 gap-2 sm:gap-2.5" aria-hidden="true">
        {Array.from({ length: CODE_LENGTH }, (_, i) => {
          const isActive = focused && i === active;
          return (
            <div
              key={i}
              className={`flex h-12 items-center justify-center rounded-lg border bg-white font-mono text-xl font-semibold text-slate-900 shadow-xs transition sm:h-14 ${
                isActive ? "border-brand-600 ring-4 ring-brand-600/15" : value[i] ? "border-slate-400" : "border-slate-300"
              }`}
            >
              {value[i] || (isActive ? <span className="h-6 w-px animate-pulse bg-brand-700" /> : "")}
            </div>
          );
        })}
      </div>
      <input
        ref={ref}
        id={id}
        className="absolute inset-0 h-full w-full cursor-text opacity-0"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={CODE_LENGTH}
        disabled={disabled}
      />
    </div>
  );
}

// Two-step "email -> 6-digit code" form, used for joining and for member login.
//
// requestCode(email) -> Promise; verifyCode(email, code) -> Promise.
// Errors thrown by either are shown in the form; onRequestError lets the page
// handle special cases (e.g. "already a member") instead. onStepChange("email" | "code")
// lets the page change its heading with the step.
export default function CodeForm({
  requestCode,
  verifyCode,
  emailLabel = "Email address",
  submitLabel = "Send code",
  onRequestError,
  onStepChange,
  intro,
}) {
  const [step, setStepState] = useState("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [resent, setResent] = useState(false);

  function setStep(s) {
    setStepState(s);
    onStepChange?.(s);
  }

  async function send(e) {
    e?.preventDefault();
    const again = step === "code";
    setError("");
    setNote("");
    setResent(false);
    setBusy(true);
    try {
      const res = await requestCode(email.trim());
      setStep("code");
      setCode("");
      if (again) setResent(true);
      if (res?.emailLogOnly) setNote("Email is in log mode on the server: the code is printed in the backend console.");
    } catch (err) {
      if (!(onRequestError && onRequestError(err))) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e) {
    e?.preventDefault();
    setError("");
    setBusy(true);
    try {
      await verifyCode(email.trim(), code);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  if (step === "email") {
    return (
      <form onSubmit={send} className="space-y-5" noValidate>
        {intro}
        {error && <Alert>{error}</Alert>}
        <Field label={emailLabel} htmlFor="code-email">
          <div className="relative">
            <Icon name="mail" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="code-email"
              type="email"
              className={`${inputClass()} py-2.5 pl-10`}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              placeholder="name@example.com"
              required
              autoFocus
            />
          </div>
        </Field>
        <button type="submit" className={`${buttonClass.primary} w-full py-2.5`} disabled={busy || !email.trim()}>
          {busy ? "Sending…" : submitLabel}
          {!busy && <Icon name="arrowRight" className="h-4 w-4" />}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={verify} className="space-y-5" noValidate>
      <div className="flex items-start gap-3 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">
        <Icon name="mail" className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
        <p>
          We sent a 6-digit code to <strong className="break-all font-semibold text-slate-900">{email}</strong>. It is valid for 10 minutes.
        </p>
      </div>
      {note && <Alert kind="info">{note}</Alert>}
      {resent && !error && <Alert kind="success">A new code has been sent.</Alert>}
      {error && <Alert>{error}</Alert>}
      <div>
        <label htmlFor="code-value" className="mb-1.5 block text-sm font-medium text-slate-700">
          Verification code
        </label>
        <CodeBoxes id="code-value" value={code} onChange={setCode} disabled={busy} />
      </div>
      <button type="submit" className={`${buttonClass.primary} w-full py-2.5`} disabled={busy || code.length !== CODE_LENGTH}>
        {busy ? "Checking…" : "Verify and continue"}
      </button>
      <div className="flex items-center justify-between text-sm">
        <button type="button" className={buttonClass.ghost} onClick={() => setStep("email")}>
          ← Change email
        </button>
        <button type="button" className={buttonClass.ghost} onClick={send} disabled={busy}>
          Resend code
        </button>
      </div>
    </form>
  );
}
