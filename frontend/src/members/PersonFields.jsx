import INDIAN_STATES from "../shared/indianStates";
import { getIn } from "../shared/formState";
import { formatBytes, formatDate, todayISO } from "../shared/format";
import DateInput from "../ui/DateInput";
import { personName, orgText, digitsOnly } from "../shared/inputRules";

// Latest date of birth the calendar offers: 18 years ago today (no future dates, no minors).
function adultBornBy() {
  const [y, m, d] = todayISO().split("-");
  const day = m === "02" && d === "29" ? "28" : d; // 29 Feb has no match 18 years earlier
  return `${Number(y) - 18}-${m}-${day}`;
}
import { Field, Section, buttonClass, inputClass } from "../ui/form";

// The applicant's details, in the order of the membership form:
// basic credentials, current address, institution of affiliation, document uploads.
// Used by the admin add/edit form and the public join form.

// The Society's format for the board resolution (Google Drive, open to anyone with the link).
const BOARD_RESOLUTION_FORMAT = "https://drive.google.com/file/d/1XNL33sAIdyE3qv0jCHsExJ9Lxcw1F3B7/view?usp=sharing";

const DOCS = {
  photo: { label: "Passport Size Photograph", accept: "image/jpeg,image/png", hint: "JPG or PNG, up to 5 MB. Printed on the ID card." },
  signature: { label: "Signature", accept: "image/jpeg,image/png", hint: "JPG or PNG, up to 5 MB. Printed on the ID card." },
  idProof: { label: "Valid ID Card", accept: "image/jpeg,image/png,application/pdf", hint: "JPG, PNG or PDF, up to 5 MB." },
  // Institutional only
  registrationCertificate: { label: "Registration Certificate of the Entity", accept: "image/jpeg,image/png,application/pdf", hint: "JPG, PNG or PDF, up to 5 MB." },
  boardResolution: {
    label: (
      <>
        Board Resolution on Letter Head (
        <a href={BOARD_RESOLUTION_FORMAT} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline">
          Click Here for Format
        </a>
        )
      </>
    ),
    accept: "image/jpeg,image/png,application/pdf",
    hint: "JPG, PNG or PDF, up to 5 MB.",
  },
};
const INSTITUTION_DOCS = ["registrationCertificate", "boardResolution"];

const PERSON_DOCS = ["photo", "signature"]; // not asked from institutions

// The chosen files to send for a plan: files picked before switching between the Institutional
// plan and a person's plan are left out when the new plan does not ask for them.
export const filesFor = (type, files) => {
  const notAsked = type === "INSTITUTIONAL" ? PERSON_DOCS : INSTITUTION_DOCS;
  return Object.entries(files).filter(([key, file]) => file && !notAsked.includes(key));
};

export default function PersonFields({
  form,
  set,
  errors,
  config,
  files,
  pickFile,
  existingDocs = {},
  lockedEmail = "", // join form: the verified email, shown read-only
  locked = [], // join form: fields filled from Aadhaar (DigiLocker), shown read-only
  aadhaarVerified = false, // join form: identity verified through DigiLocker, no ID proof upload
  aadhaarPhoto = "", // join form: the photo from Aadhaar (data: URL), used as the photograph
  documentsNote = "Documents are stored privately and are only visible to the membership office.",
  // join form, Institutional: checks the PAN with the Income Tax records (null = no Verify button)
  onVerifyPan = null,
  panBusy = false,
  panInfo = null, // { pan, name, panType } once verified
}) {
  const isLocked = (path) => locked.includes(path);
  // On the join form the alert above the form already says the pre-filled fields come from
  // Aadhaar, so the fields themselves carry no hint.
  const lockedHint = aadhaarVerified ? "" : "From your Aadhaar (DigiLocker).";
  // Joined through DigiLocker (join form, or the admin editing such a member): no ID proof
  // upload, and the Aadhaar address may have lines longer than the usual 30 characters.
  const viaAadhaar = aadhaarVerified || !!form.aadhaarVerified;
  const lineMax = viaAadhaar ? 100 : 30;
  const type = form.membershipType;
  const isInstitution = type === "INSTITUTIONAL";
  const affiliated = form.affiliated === "Yes";

  // Called as functions (not components) so inputs keep focus while typing.
  // digits: N = numbers only, at most N of them (letters, spaces and symbols are dropped as typed).
  // clean: drops characters the field does not allow as they are typed (see shared/inputRules).
  const text = (path, label, { required = true, type: inputType = "text", hint, lockedAs, maxLength, placeholder, autoComplete, className, inputMode, max, digits, clean } = {}) => {
    const value = getIn(form, path) ?? "";
    const counter = maxLength && !digits ? `${String(value).length}/${maxLength} characters` : null;
    return (
      <Field label={label} htmlFor={path} required={required} error={errors[path]} hint={isLocked(path) ? lockedAs || lockedHint : hint || counter} className={className}>
        <input
          id={path}
          type={inputType}
          className={inputClass(errors[path])}
          disabled={isLocked(path)}
          value={value}
          maxLength={digits || maxLength}
          max={max}
          placeholder={placeholder}
          autoComplete={autoComplete || "off"}
          inputMode={digits ? "numeric" : inputMode}
          pattern={digits ? `\\d{${digits}}` : undefined}
          onChange={(e) => set(path, digits ? digitsOnly(e.target.value, digits) : clean ? clean(e.target.value) : e.target.value)}
        />
      </Field>
    );
  };

  const select = (path, label, options, { required = true, className } = {}) => (
    <Field label={label} htmlFor={path} required={required} error={errors[path]} hint={isLocked(path) ? lockedHint : undefined} className={className}>
      <select
        id={path}
        className={inputClass(errors[path])}
        disabled={isLocked(path)}
        value={getIn(form, path) ?? ""}
        onChange={(e) => set(path, e.target.value)}
      >
        <option value="">Select…</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </Field>
  );

  const fileField = (key, { label, required = true } = {}) => {
    const doc = DOCS[key];
    const existing = existingDocs[key];
    const errKey = `documents.${key}`;
    if (key === "photo" && aadhaarPhoto && isLocked(errKey)) {
      return (
        <Field key={key} label={doc.label} htmlFor={errKey} hint="Printed on the ID card.">
          <img id={errKey} src={aadhaarPhoto} alt="Photograph from Aadhaar" className="h-36 w-28 rounded-md border border-slate-300 object-cover" />
        </Field>
      );
    }
    return (
      <Field
        key={key}
        label={label || doc.label}
        htmlFor={errKey}
        required={required && !existing}
        error={errors[errKey]}
        hint={existing && !files[key] ? `Uploaded: ${existing.originalName}. Choose a file only to replace it.` : doc.hint}
      >
        <input
          id={errKey}
          type="file"
          accept={doc.accept}
          onChange={(e) => pickFile(key, e.target.files[0])}
          className={`block w-full rounded-md border bg-white text-sm text-slate-700 file:mr-3 file:border-0 file:border-r file:border-slate-200 file:bg-slate-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-brand-700 hover:file:bg-brand-50 ${
            errors[errKey] ? "border-red-400" : "border-slate-300"
          }`}
        />
        {files[key] && (
          <p className="mt-1 text-xs text-slate-600">
            Selected: {files[key].name} ({formatBytes(files[key].size)})
          </p>
        )}
      </Field>
    );
  };

  return (
    <>
      <Section title="Basic Credentials">
        {lockedEmail ? (
          <Field label="Email" htmlFor="email" hint="Verified. Your ID card will be sent to this address.">
            <input id="email" className={inputClass()} value={lockedEmail} disabled />
          </Field>
        ) : (
          text("email", "Email", { type: "email" })
        )}
        {text("whatsapp", "Phone Number", { type: "tel", digits: 10, placeholder: "10-digit mobile number", hint: "Numbers only, 10 digits, without +91 or 0." })}
        {isInstitution && (
          <Field
            label="PAN of the Institution"
            htmlFor="pan"
            required
            error={errors.pan}
            className="sm:col-span-2"
            hint={
              panInfo
                ? `Verified with the Income Tax records${panInfo.panType ? ` · ${panInfo.panType}` : ""}.`
                : "The organisation's PAN, not a personal PAN." + (onVerifyPan ? " The institution name is filled in from the Income Tax records." : "")
            }
          >
            <div className="flex gap-2">
              <input
                id="pan"
                className={`${inputClass(errors.pan)} uppercase`}
                disabled={isLocked("pan")}
                value={form.pan ?? ""}
                maxLength={10}
                placeholder="e.g. AAABA1234B"
                autoComplete="off"
                onChange={(e) => set("pan", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
              />
              {onVerifyPan && !panInfo && (
                <button type="button" className={`${buttonClass.secondary} shrink-0`} disabled={panBusy} onClick={onVerifyPan}>
                  {panBusy ? "Verifying…" : "Verify PAN"}
                </button>
              )}
            </div>
          </Field>
        )}
        {text("name", isInstitution ? "Institution Name" : "Name", {
          className: "sm:col-span-2",
          clean: isInstitution ? orgText : personName,
          hint: isInstitution ? undefined : "As it should appear on the ID card.",
          lockedAs: isInstitution ? "As registered with the Income Tax Department (from the PAN)." : undefined,
        })}
        {isInstitution ? (
          text("contactPerson", "Authorized Contact Person", { clean: personName })
        ) : (
          <>
            {text("motherName", "Mother's Name", { clean: personName })}
            {text("fatherName", "Father's / Husband's Name", { clean: personName })}
            {select("gender", "Gender", config.genders)}
            <Field label="Date of Birth" htmlFor="dob" required error={errors.dob} hint={isLocked("dob") ? lockedHint : "Must be 18 or older."}>
              <DateInput
                id="dob"
                className={inputClass(errors.dob)}
                disabled={isLocked("dob")}
                value={form.dob}
                max={adultBornBy()}
                tooLate={`Must be 18 or older: born on or before ${formatDate(adultBornBy())}.`}
                onChange={(v) => set("dob", v)}
              />
            </Field>
          </>
        )}
      </Section>

      <Section title="Current Address">
        {text("address.line1", "Address Line 1", { maxLength: lineMax, className: "sm:col-span-2" })}
        {text("address.line2", "Address Line 2", { maxLength: lineMax, required: false, className: "sm:col-span-2" })}
        {text("address.city", "City", { clean: personName })}
        {select("address.state", "State", INDIAN_STATES)}
        {text("address.pincode", "PIN Code", { digits: 6 })}
      </Section>

      <Section title="Institution of Affiliation">
        <Field label="Are You Affiliated to Any Institute?" htmlFor="affiliated" required>
          <select id="affiliated" className={inputClass()} value={affiliated ? "Yes" : "No"} onChange={(e) => set("affiliated", e.target.value)}>
            <option value="No">No</option>
            <option value="Yes">Yes</option>
          </select>
        </Field>
        {affiliated && (
          <>
            {text("affiliation.designation", "Designation", { clean: orgText })}
            {text("affiliation.department", "Department", { clean: orgText })}
            {text("affiliation.institution", "University / Institution / Organization", { className: "sm:col-span-2", clean: orgText })}
            {select("affiliation.state", "State", INDIAN_STATES)}
          </>
        )}
      </Section>

      <Section title="Document Upload" description={documentsNote}>
        {!isInstitution && PERSON_DOCS.map((key) => fileField(key))}
        {viaAadhaar ? (
          <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800 sm:col-span-2">
            ID proof: not needed, your Aadhaar is verified.
          </p>
        ) : (
          <>
            {!isInstitution && select("idProofType", "Type of ID Card", config.idProofTypes)}
            {fileField("idProof", isInstitution ? { label: "Valid ID Card of the Authorized Person" } : {})}
          </>
        )}
        {/* Institutions registered before these were asked for can be saved without them. */}
        {isInstitution && INSTITUTION_DOCS.map((key) => fileField(key, { required: !form.institutionDocsOptional }))}
      </Section>
    </>
  );
}
