import { useEffect, useState } from "react";
import { api } from "../api/client";
import { reloadConfig } from "../api/useConfig";
import { buttonClass } from "../ui/form";

// Footer of the Dashboard's "Members by plan" card: switch a plan (Conference) off or on. Off: the plan is
// not shown on the website and nobody can apply for it. Its existing members are not affected:
// they keep logging in, downloading their ID card and renewing.
export default function PlanAccessPanel() {
  const [plans, setPlans] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    api("/admin/plan-access")
      .then((res) => setPlans(res.plans))
      .catch((err) => setMessage({ kind: "error", text: err.message }));
  }, []);

  async function toggle(p) {
    const enabled = !p.enabled;
    const question = enabled
      ? `Enable the ${p.label} plan?\n\nThe plan will be open for new applications.`
      : `Disable the ${p.label} plan?\n\nThe plan will be closed for new applications. Existing members are not affected.`;
    if (!window.confirm(question)) return;
    setMessage(null);
    setBusy(p.key);
    try {
      const res = await api("/admin/plan-access", { method: "PUT", json: { type: p.key, enabled } });
      setPlans(res.plans);
      reloadConfig().catch(() => {}); // the plan list on the website pages of this browser
      setMessage({ kind: "success", text: `${p.label} plan ${enabled ? "enabled" : "disabled"}.` });
    } catch (err) {
      setMessage({ kind: "error", text: err.message });
    } finally {
      setBusy("");
    }
  }

  if (!plans?.length && !message) return null;

  // One card per plan that can be switched, in the Dashboard's key-figures row and styled like
  // the cards next to it: name, state with the button, and a note (or the result of a change).
  if (!plans?.length) return <span className="self-center text-xs text-red-700">{message.text}</span>;
  return plans.map((p) => {
    const name = p.label.replace(/ Member$/, "");
    const note = message
      ? message.text
      : p.enabled
        ? "Open for new applications"
        : "Existing members not affected";
    return (
      <div
        key={p.key}
        className={`flex min-w-0 flex-col gap-0.5 border border-t-[3px] border-slate-200 ${
          p.enabled ? "border-t-emerald-600" : "border-t-slate-400"
        } bg-white px-4 py-2.5`}
        title={p.enabled ? "Open for new applications." : "Closed for new applications. Existing members are not affected."}
      >
        <span className="truncate text-[11px] font-semibold uppercase leading-4 tracking-wide text-slate-500">{name} sign-ups</span>
        <span className="flex h-7 items-center justify-between gap-2">
          <span className={`text-lg font-bold ${p.enabled ? "text-emerald-700" : "text-slate-600"}`}>{p.enabled ? "Open" : "Closed"}</span>
          <button
            type="button"
            className={`${p.enabled ? buttonClass.danger : buttonClass.primary} shrink-0 px-3! py-1! text-xs!`}
            disabled={!!busy}
            onClick={() => toggle(p)}
          >
            {busy === p.key ? "Saving…" : p.enabled ? "Disable" : "Enable"}
          </button>
        </span>
        <span
          className={`truncate text-xs leading-4 ${message?.kind === "error" ? "text-red-700" : message ? "text-emerald-700" : "text-slate-500"}`}
          title={note}
        >
          {note}
        </span>
      </div>
    );
  });
}
