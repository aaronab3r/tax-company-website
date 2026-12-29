// Deploy as ramirezlegacyconsulting@gmail.com. Execute as Me, access Anyone.
const SHARED_SECRET = "__REPLACE_WITH_SHARED_SECRET__";
const STAFF_EMAIL = "ramirezlegacyconsulting@gmail.com";
const TEST_EMAIL = "aaronthegoat192@gmail.com";
const ROOT_FOLDER_NAME = "Ramirez Legacy Consulting – Website Submissions";
const REMOTE_FILING_SUBFOLDER_NAME = "Remote Filing Submissions";
const SHEET_NAME = "Ramirez Legacy Consulting – Website Inquiries & Submissions";
const REMOTE_FILING_CONFIRMATION_TEXT = "Thank you. We received your Remote Filing information. We will review it and contact you within 1 to 2 business days. If documents are missing, we will let you know what we still need.";
const CONTACT_TAB = "Get in Touch Inquiries";
const FILING_TAB = "Remote Filing Log";
const MAX_BYTES = 10 * 1024 * 1024;

function locked_(work) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return work();
  } finally {
    lock.releaseLock();
  }
}

function setupStorage() {
  return locked_(() => {
    const props = PropertiesService.getScriptProperties();
    const ids = props.getProperties();
    if (ids.ROOT_FOLDER_ID && ids.REMOTE_FILING_FOLDER_ID && ids.SPREADSHEET_ID) return ids;
    const root = DriveApp.getRootFolder().createFolder(ROOT_FOLDER_NAME);
    root.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    const remote = root.createFolder(REMOTE_FILING_SUBFOLDER_NAME);
    const book = SpreadsheetApp.create(SHEET_NAME);
    const file = DriveApp.getFileById(book.getId());
    file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    file.moveTo(root);
    function header(tab, columns) {
      tab.getRange(1, 1, 1, columns.length).setValues([columns]).setFontWeight("bold");
      tab.setFrozenRows(1);
    }
    header(book.getSheets()[0].setName(CONTACT_TAB),
      ["Submitted at", "Submission ID", "Name", "Email", "Phone", "Service type", "Notes", "Source"]);
    header(book.insertSheet(FILING_TAB),
      ["Submitted at", "Submission ID", "Referred by", "Taxpayer name", "Email", "Phone", "Filing status", "Uploaded files", "Drive folder", "Status"]);
    SpreadsheetApp.flush();
    const storage = { ROOT_FOLDER_ID: root.getId(), REMOTE_FILING_FOLDER_ID: remote.getId(), SPREADSHEET_ID: book.getId() };
    props.setProperties(storage);
    return storage;
  });
}

function ensureStorage_() {
  const ids = PropertiesService.getScriptProperties().getProperties();
  return ids.ROOT_FOLDER_ID && ids.REMOTE_FILING_FOLDER_ID && ids.SPREADSHEET_ID ? ids : setupStorage();
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  return json_({ ok: true, service: "Ramirez Legacy Consulting Backend" });
}

function authorized_(value) {
  if (!SHARED_SECRET || SHARED_SECRET.startsWith("__REPLACE_") || typeof value !== "string") return false;
  let diff = value.length ^ SHARED_SECRET.length;
  for (let i = 0; i < SHARED_SECRET.length; i++) diff |= value.charCodeAt(i) ^ SHARED_SECRET.charCodeAt(i);
  return diff === 0;
}

function doPost(e) {
  try {
    const p = JSON.parse(e.postData.contents);
    if (p.action === "remote_filing_upload") return json_(upload_(p));
    if (!authorized_(p.sharedSecret)) return json_({ ok: false, error: "Unauthorized" });
    delete p.sharedSecret;
    p.testMode = p.testMode === true || p.testEmailOverride === TEST_EMAIL;
    delete p.testEmailOverride;
    const ids = ensureStorage_();
    switch (p.action) {
      case "contact": return json_(contact_(p, ids));
      case "remote_filing_init": return json_(init_(p, ids));
      case "remote_filing_complete": return json_(locked_(() => complete_(p, ids)));
      default: return json_({ ok: false, error: "Unknown action" });
    }
  } catch {
    return json_({ ok: false, error: "Submission unavailable" });
  }
}

function append_(book, tab, values) {
  book.getSheetByName(tab).appendRow(values.map(value =>
    typeof value === "string" && /^[=+@-]/.test(value) ? "'" + value : value));
  SpreadsheetApp.flush();
}

function notify_(record, kind, link, confirmation) {
  const prefix = record.testMode ? "[TEST MODE] " : "";
  const notice = "New " + kind + " received";
  MailApp.sendEmail(record.testMode ? TEST_EMAIL : STAFF_EMAIL, prefix + notice,
    notice + "\nSubmission ID: " + record.submissionId + "\n" + link);
  MailApp.sendEmail(record.testMode ? TEST_EMAIL : record.email, prefix + "Ramirez Legacy Consulting – Confirmation", confirmation);
}

function contact_(p, ids) {
  const book = SpreadsheetApp.openById(ids.SPREADSHEET_ID);
  append_(book, CONTACT_TAB, [new Date(), p.submissionId, p.name, p.email, p.phone, p.serviceType, p.notes, "Website"]);
  notify_(p, "Get in Touch inquiry", book.getUrl(), "Thank you. We received your message and will contact you.");
  return { ok: true, submissionId: p.submissionId };
}

function init_(p, ids) {
  const { action, summary, ...record } = p;
  const { submissionId, taxpayerName, email, phoneCell, filingStatus, referredBy, testMode, files } = record;
  if (!Array.isArray(files) || files.length > 10) throw new Error("Invalid files");
  const name = taxpayerName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/gi, "_");
  const folder = DriveApp.getFolderById(ids.REMOTE_FILING_FOLDER_ID)
    .createFolder([p.submittedAt.slice(0, 10), name, submissionId.split("-").pop()].join("_"));
  folder.createFile("submission-summary.txt", summary, "text/plain");
  folder.createFile("submission-data.json", JSON.stringify(record, null, 2), "application/json");
  const folderId = folder.getId();
  const folderUrl = folder.getUrl();
  const uploadToken = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, "");
  const session = {
    submissionId, folderId, folderUrl, expectedCount: files.length, expectedFiles: files,
    taxpayerName, email, phoneCell, filingStatus, referredBy, testMode,
    uploaded: {}, expires: Date.now() + 1800000,
  };
  const cache = CacheService.getScriptCache();
  cache.put(uploadToken, JSON.stringify(session), 1800);
  cache.put("folder:" + folderId, uploadToken, 1800);
  return { ok: true, submissionId, folderId, folderUrl, uploadToken, uploadEndpoint: ScriptApp.getService().getUrl() };
}

function upload_(p) {
  const token = p.uploadToken;
  if (typeof token !== "string" || !/^[a-f0-9-]{68}$/i.test(token)) return { ok: false };
  const cache = CacheService.getScriptCache();
  function session() {
    const s = JSON.parse(cache.get(token));
    return s && s.submissionId === p.submissionId && s.expires > Date.now() ? s : null;
  }
  const s = session();
  if (!s) return { ok: false, expired: true };
  const file = s.expectedFiles[p.index];
  if (!Number.isInteger(p.index) || !file || p.index >= 10 || file.name !== p.name ||
      !/\.(pdf|jpg|jpeg|png|heic|doc|docx|xls|xlsx|csv)$/i.test(p.name) ||
      file.contentType !== p.mimeType || p.size !== file.size || p.size > MAX_BYTES ||
      typeof p.contentBase64 !== "string" || p.contentBase64.length !== 4 * Math.ceil(p.size / 3)) return { ok: false };
  const bytes = Utilities.base64Decode(p.contentBase64);
  if (!bytes.length || bytes.length !== p.size || bytes.length > MAX_BYTES) return { ok: false };
  return locked_(() => {
    const current = session();
    if (!current) return { ok: false, expired: true };
    if (!current.uploaded[p.index]) {
      const folder = DriveApp.getFolderById(current.folderId);
      const saved = folder.createFile(Utilities.newBlob(bytes, file.contentType, file.name));
      current.uploaded[p.index] = { fileId: saved.getId(), name: file.name };
      cache.put(token, JSON.stringify(current), Math.max(1, Math.ceil((current.expires - Date.now()) / 1000)));
    }
    return { ok: true, ...current.uploaded[p.index] };
  });
}

function complete_(p, ids) {
  const { submissionId, folderId, uploadedCount } = p;
  const folder = DriveApp.getFolderById(folderId);
  if (folder.isTrashed() || folder.getParents().next().getId() !== ids.REMOTE_FILING_FOLDER_ID) return { ok: false };
  const result = { ok: true, submissionId, message: REMOTE_FILING_CONFIRMATION_TEXT };
  const marker = "completed-" + submissionId + "-" + uploadedCount + ".txt";
  if (folder.getFilesByName(marker).hasNext()) return result;
  const cache = CacheService.getScriptCache();
  const key = "folder:" + folderId;
  const token = cache.get(key);
  const s = token && JSON.parse(cache.get(token));
  if (!s || s.expires <= Date.now()) return { ok: false, expired: true };
  if (s.folderId !== folderId || s.submissionId !== submissionId || s.expectedCount !== uploadedCount ||
      Object.keys(s.uploaded).length !== uploadedCount) return { ok: false };
  const files = folder.getFiles();
  const present = new Map();
  while (files.hasNext()) {
    const file = files.next();
    present.set(file.getId(), file);
  }
  for (const expected of s.expectedFiles) {
    const saved = present.get(s.uploaded[expected.index].fileId);
    if (!saved || saved.getName() !== expected.name || saved.getSize() !== expected.size) return { ok: false };
  }
  if (!s.logged) {
    append_(SpreadsheetApp.openById(ids.SPREADSHEET_ID), FILING_TAB, [new Date(), submissionId,
      s.referredBy, s.taxpayerName, s.email, s.phoneCell, s.filingStatus, uploadedCount, s.folderUrl, "Received"]);
    s.logged = true;
    cache.put(token, JSON.stringify(s), Math.max(1, Math.ceil((s.expires - Date.now()) / 1000)));
  }
  s.testMode = s.testMode || p.testMode;
  notify_(s, "Remote Filing submission", s.folderUrl, REMOTE_FILING_CONFIRMATION_TEXT);
  folder.createFile(marker, submissionId);
  cache.remove(token);
  cache.remove(key);
  return result;
}
