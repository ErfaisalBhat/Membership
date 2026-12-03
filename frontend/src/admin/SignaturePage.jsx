import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiBlob } from "../api/client";
import { formatDate } from "../shared/format";
import { Alert, Field, PageHeader, Spinner, buttonClass } from "../ui/form";

// Admin: the Secretary's signature printed on ID cards.
// A new signature is used only for members registered from now on (including applications not
// yet approved). Members already registered keep the signature their card was issued with.
export default function SignaturePage() {
  const [info, setInfo] = useState(null);
  const [imageUrl, setImageUrl] = useState("");
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState("");
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0); // reloads the current image after saving

  useEffect(() => {
    api("/admin/secretary-signature")
      .then(setInfo)
      .catch((err) => setMessage({ kind: "error", text: err.message }));
  }, [version]);

  useEffect(() => {
    let url = "";
    let alive = true;
    apiBlob("/admin/secretary-signature/image")
      .then((blob) => {
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setImageUrl(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [version]);

  // Preview of the chosen file before saving.
  useEffect(() => {
    if (!file) return setPreview("");
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function save(e) {
    e.preventDefault();
    if (!file) return setMessage({ kind: "error", text: "Choose the new signature image first." });
    setMessage(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("signature", file);
      await api("/admin/secretary-signature", { method: "PUT", form: fd });
      setFile(null);
      e.target.reset();
      setVersion((v) => v + 1);
      setMessage({ kind: "success", text: "Signature saved. ID cards of members registered from now on will carry it." });
    } catch (err) {
      setMessage({ kind: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  if (!info && !message) return <Spinner />;

  const box = "flex h-24 items-center justify-center rounded-md border border-slate-200 bg-white p-3";

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Signature"
        back={
          <Link to="/admin/applications" className="text-sm text-slate-500 hover:text-slate-900 hover:underline">
            ← Approvals
          </Link>
        }
      />
      <form onSubmit={save} className="space-y-5 rounded-lg border border-slate-200 bg-white p-6 shadow-xs">
        {message && <Alert kind={message.kind}>{message.text}</Alert>}

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <p className="mb-1.5 text-sm font-medium text-slate-700">Current signature</p>
            <div className={box}>{imageUrl ? <img src={imageUrl} alt="Current signature" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-slate-400">Loading…</span>}</div>
            <p className="mt-1 text-xs text-slate-500">
              {info?.custom
                ? `Uploaded${info.updatedAt ? ` on ${formatDate(info.updatedAt)}` : ""}${info.updatedBy ? ` by ${info.updatedBy}` : ""}.`
                : "The original signature."}
            </p>
          </div>

          <div>
            <Field label="New signature" htmlFor="signature" hint="JPG or PNG, up to 5 MB. A clear signature on a white or transparent background works best.">
              <input
                id="signature"
                type="file"
                accept="image/jpeg,image/png"
                onChange={(e) => setFile(e.target.files[0] || null)}
                className="block w-full rounded-md border border-slate-300 bg-white text-sm text-slate-700 file:mr-3 file:border-0 file:border-r file:border-slate-200 file:bg-slate-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-brand-700 hover:file:bg-brand-50"
              />
            </Field>
            {preview && (
              <div className={`${box} mt-2`}>
                <img src={preview} alt="New signature" className="max-h-full max-w-full object-contain" />
              </div>
            )}
          </div>
        </div>

        <Alert kind="info" title="Who gets the new signature">
          Only members registered after you save, including applications that are still waiting for approval. Members already registered keep the
          signature on their current ID card, also when their card is downloaded or sent again.
        </Alert>

        <button type="submit" className={buttonClass.primary} disabled={busy || !file}>
          {busy ? "Saving…" : "Save signature"}
        </button>
      </form>
    </div>
  );
}
