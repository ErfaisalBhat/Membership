import { useEffect, useState } from "react";
import { api } from "../api/client";
import { buttonClass } from "../ui/form";

// Card in the Dashboard's key-figures row: switch all members of a plan (Conference members) off or
// on at once. Off: they cannot log in or download their ID card, and their card shows "Access
// disabled" when scanned. Each member can also be disabled on the Members page.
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
      ? `Enable all ${p.label}s?\n\nThey will be able to log in and download their ID card again, and their card will show as valid when scanned. You can disable them again at any time.`
      : `Disable all ${p.label}s?\n\nThey will not be able to log in or download their ID card, and their card will show "Access disabled" when scanned. You can enable them again at any time.`;
    if (!window.confirm(question)) return;
    setMessage(null);
    setBusy(p.key);
    try {
      const res = await api("/admin/plan-access", { method: "PUT", json: { type: p.key, enabled } });
      setPlans(res.plans);
      setMessage({ kind: "success", text: `${p.label}s ${enabled ? "enabled" : "disabled"}.` });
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
        (p.enabled ? `${p.label}s can log in and download their ID card.` : `${p.label}s cannot log in or download their ID card.`)
      }
    >
      <span className="truncate text-[10px] font-medium uppercase tracking-wide text-slate-500">{p.label}s</span>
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
