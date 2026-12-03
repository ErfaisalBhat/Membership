// Google Drive storage (Drive API v3 over plain HTTPS, no extra packages).
//
// Switched on with GOOGLE_DRIVE_ENABLED=true and the OAuth keys in .env (see .env.example).
// All files go under one folder ("ASSSR Membership" by default, or GOOGLE_DRIVE_FOLDER_ID):
//   Documents/            photos, signatures and ID proofs (members and applications)
//   Secretary Signatures/ signatures uploaded on the admin's Signature page
//   ID Cards/             the latest ID card PDF of each member
//
// Scope drive.file: the app only sees the files and folders it created itself.

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const TIMEOUT_MS = 30000;

// Quotes or a comma copied along with a key from Google's JSON ("1//0g...",) are ignored.
const env = (k) => String(process.env[k] || "").trim().replace(/^["']+|["',]+$/g, "");

function driveEnabled() {
  return env("GOOGLE_DRIVE_ENABLED").toLowerCase() === "true";
}

// Why Drive cannot be used, or "" when it can.
function driveProblem() {
  if (!driveEnabled()) return "off (GOOGLE_DRIVE_ENABLED is not true)";
  const missing = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"].filter((k) => !env(k));
  return missing.length ? `missing ${missing.join(", ")}` : "";
}

class DriveError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// ---------- Access token (refreshed a minute before it runs out) ----------

let token = null; // { value, expiresAt }
let tokenPromise = null;

async function accessToken() {
  if (token && token.expiresAt > Date.now() + 60000) return token.value;
  if (!tokenPromise) {
    tokenPromise = (async () => {
      const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: env("GOOGLE_CLIENT_ID"),
          client_secret: env("GOOGLE_CLIENT_SECRET"),
          refresh_token: env("GOOGLE_REFRESH_TOKEN"),
          grant_type: "refresh_token",
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.access_token) {
        throw new DriveError(`Google login failed: ${body.error_description || body.error || res.status}`, res.status);
      }
      token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in || 3600) * 1000 };
      return token.value;
    })().finally(() => {
      tokenPromise = null;
    });
  }
  return tokenPromise;
}

// One Drive request; retried once on 401 (new token) and on 429 / 5xx (short wait).
async function call(url, { method = "GET", headers = {}, body, raw = false } = {}, attempt = 0) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, ...headers },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.ok) {
    if (raw) return Buffer.from(await res.arrayBuffer());
    return res.status === 204 ? null : res.json();
  }
  if (attempt === 0 && (res.status === 401 || res.status === 429 || res.status >= 500)) {
    if (res.status === 401) token = null;
    else await new Promise((r) => setTimeout(r, 1000));
    return call(url, { method, headers, body, raw }, 1);
  }
  const text = await res.text().catch(() => "");
  let message = text;
  try {
    message = JSON.parse(text).error.message;
  } catch {
    // keep the text
  }
  throw new DriveError(`Google Drive ${method} failed (${res.status}): ${String(message).slice(0, 300)}`, res.status);
}

const qs = (params) => new URLSearchParams({ supportsAllDrives: "true", ...params }).toString();
const quote = (s) => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

// ---------- Folders ----------

async function findOrCreateFolder(name, parentId) {
  const q = `name = '${quote(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false and '${quote(parentId || "root")}' in parents`;
  const found = await call(`${API}/files?${qs({ q, fields: "files(id)", pageSize: "1", includeItemsFromAllDrives: "true" })}`);
  if (found.files && found.files[0]) return found.files[0].id;
  const created = await call(`${API}/files?${qs({ fields: "id" })}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId || "root"] }),
  });
  return created.id;
}

const folderPromises = new Map();

// "Documents", "Secretary Signatures" or "ID Cards" inside the app's main folder.
function folderId(sub) {
  if (!folderPromises.has(sub)) {
    const p = (async () => {
      const root = env("GOOGLE_DRIVE_FOLDER_ID") || (await findOrCreateFolder(env("GOOGLE_DRIVE_FOLDER_NAME") || "ASSSR Membership", "root"));
      return findOrCreateFolder(sub, root);
    })();
    p.catch(() => folderPromises.delete(sub)); // try again next time
    folderPromises.set(sub, p);
  }
  return folderPromises.get(sub);
}

// ---------- Files ----------

function multipartBody(metadata, buffer, mimeType) {
  const boundary = "drive" + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
    buffer,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  return { body, contentType: `multipart/related; boundary=${boundary}` };
}

// Returns the new file's Drive ID.
async function uploadFile(buffer, { name, mimeType, folder = "Documents" }) {
  const { body, contentType } = multipartBody({ name, parents: [await folderId(folder)] }, buffer, mimeType);
  const out = await call(`${UPLOAD_API}/files?${qs({ uploadType: "multipart", fields: "id" })}`, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
  });
  return out.id;
}

// Replaces the content (and name) of an existing file.
async function updateFile(id, buffer, { name, mimeType }) {
  const { body, contentType } = multipartBody({ name }, buffer, mimeType);
  await call(`${UPLOAD_API}/files/${encodeURIComponent(id)}?${qs({ uploadType: "multipart", fields: "id" })}`, {
    method: "PATCH",
    headers: { "Content-Type": contentType },
    body,
  });
}

async function downloadFile(id) {
  return call(`${API}/files/${encodeURIComponent(id)}?${qs({ alt: "media" })}`, { raw: true });
}

async function deleteFile(id) {
  try {
    await call(`${API}/files/${encodeURIComponent(id)}?${qs({})}`, { method: "DELETE" });
  } catch (err) {
    if (err.status !== 404) throw err; // already gone
  }
}

async function copyFile(id, name) {
  const out = await call(`${API}/files/${encodeURIComponent(id)}/copy?${qs({ fields: "id" })}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return out.id;
}

module.exports = { driveEnabled, driveProblem, uploadFile, updateFile, downloadFile, deleteFile, copyFile, folderId, DriveError };
