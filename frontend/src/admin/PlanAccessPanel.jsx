import { useEffect, useState } from "react";
import { api } from "../api/client";
import { reloadConfig } from "../api/useConfig";
import { buttonClass } from "../ui/form";

// Card in the Dashboard's key-figures row: switch a plan (Conference) off or on. Off: the plan is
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
  if (!plans?.length) return <span className="self-center text-xs text-red-700">{message.text}</span>;

  // One card per plan, the size of the key-figure cards next to it. The result of a change
  // shows when hovering (and in red under the button if it failed).
  return plans.map((p) => (
    <div
      key={p.key}
      className="flex flex-col rounded-md border border-slate-200 bg-white px-3.5 py-2"
      title={
        message?.text ||
        (p.enabled ? "Open for new applications." : "Closed for new applications. Existing members are not affected.")
      }
    >
      <span className="truncate text-[10px] font-medium uppercase tracking-wide text-slate-500">{p.label} plan</span>
      <span className="mt-0.5 flex items-center gap-2.5 leading-6">
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            p.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
          }`}
        >
          {p.enabled ? "Enabled" : "Disabled"}
        </span>
        <button
          type="button"
          className={`${p.enabled ? buttonClass.danger : buttonClass.primary} shrink-0 px-3! py-1! text-xs!`}
          disabled={!!busy}
          onClick={() => toggle(p)}
        >
          {busy === p.key ? "Saving…" : p.enabled ? "Disable" : "Enable"}
        </button>
      </span>
      {message?.kind === "error" && <span className="max-w-40 text-[10px] leading-tight text-red-700">{message.text}</span>}
    </div>
  ));
}
