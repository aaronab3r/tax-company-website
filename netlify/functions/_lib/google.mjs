/**
 * Google Drive and Sheets helpers.
 * Service-account tokens are signed locally with Node crypto (RS256). No extra auth SDK.
 */

import crypto from "node:crypto";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";

let tokenCache = { token: "", exp: 0 };

function base64url(value) {
  const buffer = Buffer.isBuffer(value)
    ? value
    : Buffer.from(typeof value === "string" ? value : JSON.stringify(value));
  return buffer.toString("base64url");
}

export function normalizePrivateKey(key) {
  let value = String(key || "").trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  return value.replace(/\\n/g, "\n");
}

export function loadServiceAccount(env = process.env) {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (raw && String(raw).trim()) {
    const trimmed = String(raw).trim();
    const jsonText = trimmed.startsWith("{")
      ? trimmed
      : Buffer.from(trimmed, "base64").toString("utf8");
    const parsed = JSON.parse(jsonText);
    if (!parsed.client_email || !parsed.private_key) {
      throw new Error("Google service account JSON is missing client_email or private_key.");
    }
    return {
      client_email: parsed.client_email,
      private_key: normalizePrivateKey(parsed.private_key),
    };
  }
  const email = env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (!email || !key) {
    throw new Error("Google service account credentials are not configured.");
  }
  return { client_email: String(email).trim(), private_key: normalizePrivateKey(key) };
}

export function createSignedJwt(account, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: account.client_email,
    scope: `${DRIVE_SCOPE} ${SHEETS_SCOPE}`,
    aud: TOKEN_URL,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(account.private_key).toString("base64url");
  return `${unsigned}.${signature}`;
}

export function clearAccessTokenCache() {
  tokenCache = { token: "", exp: 0 };
}

export async function getAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache.token && tokenCache.exp - 60 > now) return tokenCache.token;
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim();
  const grant = clientId && clientSecret && refreshToken
    ? {
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
      }
    : {
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: createSignedJwt(loadServiceAccount(), now),
      };
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(grant),
  });
  if (!response.ok) {
    throw new Error(`Google token request failed (${response.status}).`);
  }
  const data = await response.json();
  if (!data.access_token) throw new Error("Google token request failed.");
  tokenCache = { token: data.access_token, exp: now + Number(data.expires_in || 3600) };
  return data.access_token;
}

async function googleFetch(url, options = {}) {
  const token = await getAccessToken();
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(url, { ...options, headers });
  return response;
}

export function buildFolderName(taxpayerName, submissionId, date = new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const shortId = String(submissionId).split("-").pop() || "FILE";
  const clean = String(taxpayerName || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "Client";
  return `${y}-${m}-${d}_${clean}_${shortId}`;
}

export function driveFolderUrl(folderId) {
  return `https://drive.google.com/drive/folders/${folderId}`;
}

export async function createDriveFolder(parentId, name) {
  if (!parentId) throw new Error("Google Drive folder is not configured.");
  const response = await googleFetch(
    "https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentId],
      }),
    },
  );
  if (!response.ok) throw new Error(`Drive folder creation failed (${response.status}).`);
  return response.json();
}

export async function uploadDriveTextFile(folderId, filename, content, mimeType = "text/plain") {
  const boundary = `rlc_${crypto.randomBytes(12).toString("hex")}`;
  const meta = JSON.stringify({ name: filename, parents: [folderId], mimeType });
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      "utf8",
    ),
    Buffer.from(content, "utf8"),
    Buffer.from(`\r\n--${boundary}--`, "utf8"),
  ]);
  const response = await googleFetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name",
    {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    },
  );
  if (!response.ok) throw new Error(`Drive file upload failed (${response.status}).`);
  return response.json();
}

export async function createDriveResumableUploadUrl({ folderId, filename, mimeType, fileSize, origin }) {
  const headers = {
    "Content-Type": "application/json; charset=UTF-8",
    "X-Upload-Content-Type": mimeType || "application/octet-stream",
    "X-Upload-Content-Length": String(fileSize),
  };
  if (origin) headers.Origin = origin;
  const response = await googleFetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true",
    {
      method: "POST",
      headers,
      body: JSON.stringify({ name: filename, parents: [folderId], mimeType }),
    },
  );
  const uploadUrl = response.headers.get("location");
  if (!response.ok || !uploadUrl) {
    throw new Error(`Drive upload session failed (${response.status}).`);
  }
  const session = new URL(uploadUrl);
  if (session.origin !== "https://www.googleapis.com" || session.pathname !== "/upload/drive/v3/files" ||
      !session.searchParams.get("upload_id")) {
    throw new Error("Invalid Drive upload session.");
  }
  return uploadUrl;
}

export async function getDriveFile(fileId) {
  const response = await googleFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,name,mimeType,parents,trashed`,
  );
  if (!response.ok) throw new Error(`Drive folder lookup failed (${response.status}).`);
  return response.json();
}

export async function listSubmissionFiles(folderId) {
  const query = new URLSearchParams({
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
    fields: "nextPageToken,files(id,name,size,mimeType)",
    q: `'${folderId}' in parents and trashed = false`,
  });
  const files = [];
  do {
    const response = await googleFetch(`https://www.googleapis.com/drive/v3/files?${query}`);
    if (!response.ok) throw new Error("Drive file lookup failed.");
    const page = await response.json();
    files.push(...(page.files || []));
    if (!page.nextPageToken) break;
    query.set("pageToken", page.nextPageToken);
  } while (true);
  return files;
}

export async function readSubmissionRecord(id) {
  const response = await googleFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true&alt=media`,
  );
  if (!response.ok) throw new Error("Drive record lookup failed.");
  return response.json();
}

export async function appendSheetRow(spreadsheetId, range, values) {
  if (!spreadsheetId) throw new Error("Google Sheet is not configured.");
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
  const response = await googleFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ values: [values.map((value) => String(value ?? ""))] }),
  });
  if (!response.ok) throw new Error(`Sheet append failed (${response.status}).`);
  return response.json();
}
