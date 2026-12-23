import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError, api } from "../api/client";
import { typeInfo, useConfig } from "../api/useConfig";
import { isoDate, todayISO } from "../shared/format";
import { emptyPerson, setIn } from "../shared/formState";
import { digitsOnly } from "../shared/inputRules";
import { WAIVED, withMode } from "../shared/payment";
import DateInput from "../ui/DateInput";
import { Alert, Field, PageHeader, Section, Spinner, buttonClass, inputClass } from "../ui/form";
import PersonFields, { filesFor } from "./PersonFields";

const emptyForm = () => ({
  ...emptyPerson(),
  membershipId: "", // empty on add = the next number automatically
  remarks: "",
  joinDate: todayISO(),
  payment: { amount: "", mode: "", reference: "", date: todayISO() },
});

function fromMember(m) {
  const f = emptyForm();
  return {
    ...f,
    membershipType: m.membershipType,
    membershipId: m.membershipId || "",
    name: m.name || "",
    contactPerson: m.contactPerson || "",
    pan: m.pan?.number || "",
    email: m.email || "",
    whatsapp: m.whatsapp || "",
    motherName: m.motherName || "",
    fatherName: m.fatherName || "",
    gender: m.gender || "",
    dob: isoDate(m.dob),
    affiliated: m.affiliated ? "Yes" : "No",
    address: { ...f.address, ...m.address },
    affiliation: { ...f.affiliation, ...m.affiliation },
    idProofType: m.idProofType || "",
    aadhaarVerified: !!m.aadhaar?.verified, // joined through DigiLocker: no ID proof upload
    institutionDocsOptional: true, // editing: the server asks for these only from new institutions
    showInPublicList: !!m.showInPublicList,
    remarks: m.remarks || "",
  };
}

// Admin: add a member (records the first payment) or edit one.
// One person, one plan: an existing member changes plan with "Change Membership" on
// their page, not by adding another record here.
export default function MemberFormPage() {
  const { id } = useParams();
  const isEdit = !!id;
  const navigate = useNavigate();
  const { config, error: configError } = useConfig();
  const [form, setForm] = useState(emptyForm);
  const [files, setFiles] = useState({});
  const [existingDocs, setExistingDocs] = useState({});
  const [membershipId, setMembershipId] = useState("");
  const [errors, setErrors] = useState({});
  const [banner, setBanner] = useState("");
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const topRef = useRef(null);

  useEffect(() => {
    if (!isEdit) return;
    api(`/members/${id}`)
      .then(({ member }) => {
        setExistingDocs(member.documents || {});
        setForm(fromMember(member));
        setMembershipId(member.membershipId);
      })
      .catch((e) => setBanner(e.message))
      .finally(() => setLoading(false));
  }, [id, isEdit]);

  const type = form.membershipType;

  function clearError(path) {
    setErrors((e) => {
      if (!e[path]) return e;
      const next = { ...e };
      delete next[path];
      return next;
    });
  }

  function set(path, value) {
    setForm((f) => setIn(f, path, value));
    clearError(path);
  }

  function changeType(newType) {
    setForm((f) => {
      let next = { ...f, membershipType: newType };
      const oldFee = typeInfo(config, f.membershipType)?.fee;
      const newFee = typeInfo(config, newType)?.fee;
      // Fill in the fee unless the admin already typed a different amount (or waived it: ₹0).
      if (f.payment.mode !== WAIVED && (f.payment.amount === "" || Number(f.payment.amount) === oldFee)) {
        next = setIn(next, "payment.amount", newFee ?? "");
      }
      // Honorary / Emeritus are conferred free: nothing is paid.
      if (typeInfo(config, newType)?.adminOnly) {
        next = setIn(next, "payment.amount", 0);
        next = setIn(next, "payment.mode", WAIVED);
      } else if (typeInfo(config, f.membershipType)?.adminOnly && f.payment.mode === WAIVED) {
        next = setIn(next, "payment.mode", "");
        next = setIn(next, "payment.amount", newFee ?? "");
      }
      return next;
    });
    clearError("membershipType");
  }

  function pickFile(key, file) {
    setFiles((f) => ({ ...f, [key]: file || undefined }));
    clearError(`documents.${key}`);
  }

  async function submit(e) {
    e.preventDefault();
    setBanner("");
    setSaving(true);
    const data = { ...form, affiliated: form.affiliated === "Yes" ? "Yes" : "No" };
    const fd = new FormData();
    fd.append("data", JSON.stringify(data));
    for (const [key, file] of filesFor(type, files)) fd.append(key, file);

    try {
      const res = await api(isEdit ? `/members/${id}` : "/members", { method: isEdit ? "PUT" : "POST", form: fd });
      let flash = isEdit ? "Member details saved." : `Member registered with ID ${res.member.membershipId}.`;
      if (!isEdit && res.email) {
        if (res.email.sent && !res.email.simulated) {
          flash += ` The ID card${form.payment.mode === WAIVED ? " was" : " and receipt were"} emailed to ${res.member.email}.`;
        }
        else if (res.email.simulated) flash += " (Email is in log mode on the server, so no email was sent.)";
        else flash += ` The welcome email could not be sent: ${res.email.error}`;
      }
      navigate(`/admin/members/${res.member._id}`, { state: { flash } });
    } catch (err) {
      setSaving(false);
      if (err instanceof ApiError && Object.keys(err.errors).length) setErrors(err.errors);
      setBanner(err.message);
      topRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }

  if (loading || (!config && !configError)) return <Spinner />;
  if (configError) return <Alert>{configError.message}</Alert>;

  const showRest = isEdit || !!type;
  const cancelTo = isEdit ? `/admin/members/${id}` : "/admin/members";

  return (
    <form onSubmit={submit} noValidate className="mx-auto max-w-3xl">
      <div ref={topRef}>
        <PageHeader
          title={isEdit ? "Edit Member" : "Add Member"}
          subtitle={isEdit ? membershipId : "Register a member whose application was submitted offline or whose payment was made at the office."}
          back={
            <Link to={cancelTo} className="text-sm text-slate-500 hover:text-slate-800">
              ← {isEdit ? "Back to member" : "Members"}
            </Link>
          }
        />
      </div>

      <div className="space-y-6">
        {banner && <Alert onClose={() => setBanner("")}>{banner}</Alert>}

        <Section title="Membership">
          <Field
            label="Membership Type"
            htmlFor="membershipType"
            required
            error={errors.membershipType}
            hint={isEdit ? 'To change the plan, use "Change Membership" on the member\'s page.' : undefined}
          >
            <select id="membershipType" className={inputClass(errors.membershipType)} value={type} disabled={isEdit} onChange={(e) => changeType(e.target.value)}>
              <option value="">Select…</option>
              {config.membershipTypes.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
          {showRest && (
            <Field
              label="Membership ID"
              htmlFor="membershipId"
              required={isEdit}
              error={errors.membershipId}
              hint={
                isEdit
                  ? "Changing it means the member's printed ID card no longer matches. Must not be used by another member."
                  : `Leave empty to give the next number automatically (${typeInfo(config, type)?.idPrefix || ""}0001 style). Must not be used by another member.`
              }
            >
              <input
                id="membershipId"
                className={`${inputClass(errors.membershipId)} uppercase`}
                maxLength={30}
                placeholder={isEdit ? "" : "Automatic"}
                value={form.membershipId}
                onChange={(e) => set("membershipId", e.target.value.toUpperCase())}
              />
            </Field>
          )}
          {!isEdit && showRest && (
            <Field label="Date of Joining" htmlFor="joinDate" required error={errors.joinDate} hint="Validity is counted from this date.">
              <DateInput
                id="joinDate"
                max={todayISO()}
                tooLate="Date of joining cannot be in the future."
                className={inputClass(errors.joinDate)}
                value={form.joinDate}
                onChange={(v) => set("joinDate", v)}
              />
            </Field>
          )}
        </Section>

        {showRest && (
          <>
            <PersonFields form={form}set={set} errors={errors} config={config} files={files} pickFile={pickFile} existingDocs={existingDocs} />

            {/* Honorary / Emeritus have no fee, so there is no payment to record. */}
            {!isEdit && !typeInfo(config, type)?.adminOnly && (
              <Section title="Payment Received">
                <Field label="Amount (₹)" htmlFor="payment.amount" required error={errors["payment.amount"]}>
                  <input
                    id="payment.amount"
                    inputMode="numeric"
                    maxLength={7}
                    className={inputClass(errors["payment.amount"])}
                    value={form.payment.amount}
                    disabled={form.payment.mode === WAIVED}
                    onChange={(e) => set("payment.amount", digitsOnly(e.target.value, 7))}
                  />
                </Field>
                <Field
                  label="Payment Mode"
                  htmlFor="payment.mode"
                  required
                  error={errors["payment.mode"]}
                  hint={form.payment.mode === WAIVED ? "Fee waived: amount ₹0, no receipt is issued." : undefined}
                >
                  <select
                    id="payment.mode"
                    className={inputClass(errors["payment.mode"])}
                    value={form.payment.mode}
                    onChange={(e) => {
                      const mode = e.target.value;
                      setForm((f) => ({ ...f, payment: withMode(f.payment, mode, typeInfo(config, f.membershipType)?.fee) }));
                      clearError("payment.mode");
                      clearError("payment.amount");
                    }}
                  >
                    <option value="">Select…</option>
                    {config.paymentModes.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </Field>
                {form.payment.mode !== WAIVED && (
                  <Field label="Transaction / Receipt Reference" htmlFor="payment.reference" required error={errors["payment.reference"]} hint="UTR, UPI reference, cheque or receipt number.">
                    <input id="payment.reference" className={inputClass(errors["payment.reference"])} value={form.payment.reference} onChange={(e) => set("payment.reference", e.target.value)} />
                  </Field>
                )}
                <Field label={form.payment.mode === WAIVED ? "Date" : "Payment Date"} htmlFor="payment.date" required error={errors["payment.date"]}>
                  <DateInput
                    id="payment.date"
                    max={todayISO()}
                    tooLate="Payment date cannot be in the future."
                    className={inputClass(errors["payment.date"])}
                    value={form.payment.date}
                    onChange={(v) => set("payment.date", v)}
                  />
                </Field>
              </Section>
            )}

            <Section title={isEdit ? "Directory and Office Use" : "Office Use Only"}>
              {/* New members are always listed; the office can take one off (or list an older member) here. */}
              {isEdit && (
                <label className="flex items-start gap-3 sm:col-span-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-700"
                    checked={form.showInPublicList}
                    onChange={(e) => set("showInPublicList", e.target.checked)}
                  />
                  <span className="text-sm text-slate-700">
                    Show in the public members directory (name, membership ID, type, status and date of joining only).
                  </span>
                </label>
              )}
              <Field label="Remarks (Office Use)" htmlFor="remarks" error={errors.remarks} className="sm:col-span-2">
                <textarea id="remarks" rows={3} maxLength={500} className={inputClass(errors.remarks)} value={form.remarks} onChange={(e) => set("remarks", e.target.value)} />
              </Field>
            </Section>

            <div className="flex justify-end gap-3">
              <Link to={cancelTo} className={buttonClass.secondary}>
                Cancel
              </Link>
              <button type="submit" className={buttonClass.primary} disabled={saving}>
                {saving ? "Saving…" : isEdit ? "Save changes" : "Register member"}
              </button>
            </div>
          </>
        )}
      </div>
    </form>
  );
}
