// Shared by browser forms and Netlify Functions.
export const MAX_FILE_BYTES = 10485760;
export const MAX_FILES = 10;
export const ALLOWED_EXTENSIONS = Object.freeze([
  "pdf",
  "jpg",
  "jpeg",
  "png",
  "heic",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "csv",
]);

export const MIME_BY_EXTENSION = Object.freeze({
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
});

export const SERVICE_TYPES = Object.freeze([
  "Personal Tax Preparation",
  "Corporate Tax Preparation",
  "Accounting & Bookkeeping",
  "Business Planning & Setup",
  "Payroll Services",
  "Remote Filing",
  "ITIN Application & Renewal",
  "Notary Public Services",
  "Not Sure / Other",
]);

export const FILING_STATUSES = Object.freeze([
  "SINGLE",
  "MARRIED FILING JOINTLY",
  "HEAD OF HOUSEHOLD",
  "QUALIFYING WIDOWER",
  "MARRIED FILING SEPARATELY",
]);

export const US_STATES = Object.freeze([
  ["AL", "Alabama"],
  ["AK", "Alaska"],
  ["AZ", "Arizona"],
  ["AR", "Arkansas"],
  ["CA", "California"],
  ["CO", "Colorado"],
  ["CT", "Connecticut"],
  ["DE", "Delaware"],
  ["DC", "District of Columbia"],
  ["FL", "Florida"],
  ["GA", "Georgia"],
  ["HI", "Hawaii"],
  ["ID", "Idaho"],
  ["IL", "Illinois"],
  ["IN", "Indiana"],
  ["IA", "Iowa"],
  ["KS", "Kansas"],
  ["KY", "Kentucky"],
  ["LA", "Louisiana"],
  ["ME", "Maine"],
  ["MD", "Maryland"],
  ["MA", "Massachusetts"],
  ["MI", "Michigan"],
  ["MN", "Minnesota"],
  ["MS", "Mississippi"],
  ["MO", "Missouri"],
  ["MT", "Montana"],
  ["NE", "Nebraska"],
  ["NV", "Nevada"],
  ["NH", "New Hampshire"],
  ["NJ", "New Jersey"],
  ["NM", "New Mexico"],
  ["NY", "New York"],
  ["NC", "North Carolina"],
  ["ND", "North Dakota"],
  ["OH", "Ohio"],
  ["OK", "Oklahoma"],
  ["OR", "Oregon"],
  ["PA", "Pennsylvania"],
  ["RI", "Rhode Island"],
  ["SC", "South Carolina"],
  ["SD", "South Dakota"],
  ["TN", "Tennessee"],
  ["TX", "Texas"],
  ["UT", "Utah"],
  ["VT", "Vermont"],
  ["VA", "Virginia"],
  ["WA", "Washington"],
  ["WV", "West Virginia"],
  ["WI", "Wisconsin"],
  ["WY", "Wyoming"],
  ["AS", "American Samoa"],
  ["GU", "Guam"],
  ["MP", "Northern Mariana Islands"],
  ["PR", "Puerto Rico"],
  ["VI", "U.S. Virgin Islands"],
]);

const STATE_CODES = new Set(US_STATES.map(([code]) => code));
const MARRIED_STATUSES = new Set(["MARRIED FILING JOINTLY", "MARRIED FILING SEPARATELY"]);
const NAME_RE = /^[\p{L}][\p{L}\p{M}\s.'’,-]{1,119}$/u;
const CITY_RE = /^[\p{L}][\p{L}\p{M}\s.'’.-]*$/u;
const ADDRESS_RE = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}\s.,#'’/&()-]{1,199}$/u;
const TEXT_RE = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}\s.'’,&()/#-]{0,199}$/u;
const MIME_ALIASES = {
  csv: ["application/vnd.ms-excel", "text/plain", "application/csv"],
  heic: ["image/heif", "image/heic-sequence"],
  jpg: ["image/jpg", "image/pjpeg"],
  jpeg: ["image/jpg", "image/pjpeg"],
  png: ["image/x-png"],
  docx: ["application/zip"],
  xlsx: ["application/zip"],
};

export function isValidEmail(value) {
  const email = clean(value);
  if (/^\.|\.\.|\.@/.test(email) || email.split("@")[0].length > 64) return false;
  if (email.length < 6 || email.length > 254) return false;
  return /^[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(email);
}

export function normalizeUsPhone(input) {
  const phone = clean(input);
  if (!/^(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}$/.test(phone)) return null;
  const national = phone.replace(/\D/g, "").slice(-10);
  const area = national.slice(0, 3);
  const exchange = national.slice(3, 6);
  if (!/^[2-9]\d{2}$/.test(area)) return null;
  if (!/^[2-9]\d{2}$/.test(exchange)) return null;
  return `+1${national}`;
}

export function isValidZip(value) {
  return /^\d{5}$/.test(String(value || "").trim());
}

export function isValidLast4(value) {
  return /^\d{4}$/.test(String(value || "").trim());
}

export function isValidDate(value, { required = false } = {}) {
  const raw = String(value || "").trim();
  if (!raw) return !required;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return false;
  }
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  if (date.getTime() > todayUtc) return false;
  return true;
}

export function isValidAbaRouting(value) {
  const digits = clean(value);
  if (digits === "000000000" || !/^\d{9}$/.test(digits)) return false;
  const n = digits.split("").map(Number);
  const sum =
    3 * (n[0] + n[3] + n[6]) +
    7 * (n[1] + n[4] + n[7]) +
    (n[2] + n[5] + n[8]);
  return sum % 10 === 0;
}

function clean(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function fail(fields) {
  return { ok: false, fields, error: "Please correct the highlighted fields." };
}

export function validateContact(body) {
  const fields = {};
  const name = clean(body?.name);
  const email = clean(body?.email);
  const phone = normalizeUsPhone(body?.phone);
  const serviceType = clean(body?.serviceType);
  const notes = typeof body?.notes === "string" ? body.notes.trim() : "";

  if (!NAME_RE.test(name)) fields.name = "Enter your name.";
  if (!isValidEmail(email)) fields.email = "Enter a valid email address.";
  if (!phone) fields.phone = "Enter a United States phone number, including area code.";
  if (!SERVICE_TYPES.includes(serviceType)) fields.serviceType = "Select a service.";
  if (!notes || notes.length > 4000 || /[<>]/.test(notes)) {
    fields.notes = "Enter a note so we know how to help.";
  }
  if (Object.keys(fields).length) return fail(fields);
  return {
    ok: true,
    value: { name, email, phone, serviceType, notes },
  };
}

function extensionOf(name) {
  const base = String(name || "").trim().toLowerCase();
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1);
}

export function safeFileName(name) {
  const base = String(name || "").split(/[/\\]/).pop().replace(/[\u0000-\u001f]/g, "").trim();
  const ext = extensionOf(base);
  const stem = base.slice(0, base.length - (ext ? ext.length + 1 : 0));
  const cleanedStem = stem.replace(/[^A-Za-z0-9 ()_-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
  const safeStem = (cleanedStem || "document").slice(0, 80);
  return ext ? `${safeStem}.${ext.toLowerCase()}` : safeStem;
}

export function validateFiles(files) {
  const list = files === undefined ? [] : files;
  if (!Array.isArray(list)) {
    return fail({ documents: "The file list could not be read." });
  }
  if (list.length > MAX_FILES) {
    return fail({ documents: "You can upload up to 10 files." });
  }
  const cleaned = [];
  const problems = [];
  list.forEach((file, index) => {
    const original = typeof file?.name === "string" ? file.name.trim() : "";
    const size = file?.size;
    const ext = extensionOf(original);
    const label = original || `File ${index + 1}`;
    if (!original || original.length > 180 || /[\\/]/.test(original) || original.includes("..")) {
      problems.push(`${label}: Use a simple file name.`);
      return;
    }
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      problems.push(`${label}: This file type is not accepted. Use PDF, JPG, JPEG, PNG, HEIC, DOC, DOCX, XLS, XLSX, or CSV.`);
      return;
    }
    if (!Number.isSafeInteger(size) || size < 1) {
      problems.push(`${label}: Invalid or empty file.`);
      return;
    }
    if (size > MAX_FILE_BYTES) {
      problems.push(`${label}: Each file must be 10 MB or smaller.`);
      return;
    }
    const allowed = ["", "application/octet-stream", MIME_BY_EXTENSION[ext], ...(MIME_ALIASES[ext] || [])];
    if ([file.type, file.contentType].some((type) =>
      type !== undefined && (typeof type !== "string" || !allowed.includes(type.trim().toLowerCase()))
    )) {
      problems.push(`${label}: This file type is not accepted.`);
      return;
    }
    cleaned.push({
      index,
      name: safeFileName(original),
      size,
      contentType: MIME_BY_EXTENSION[ext],
    });
  });
  if (problems.length) return fail({ documents: problems.join(" ") });
  return { ok: true, files: cleaned };
}

function optionalName(value, key, label, fields, { required }) {
  const text = clean(value);
  if (!text) {
    if (required) fields[key] = `Enter ${label}.`;
    return "";
  }
  if (!NAME_RE.test(text)) fields[key] = `Enter ${label}.`;
  return text;
}

function yesNo(value, key, fields, { required }) {
  const text = clean(value);
  if (!text && !required) return "";
  if (text !== "Yes" && text !== "No") {
    fields[key] = "Select Yes or No.";
    return "";
  }
  return text;
}

export function validateRemoteFiling(body) {
  const fields = {};
  const source = body || {};
  for (const [key, value] of Object.entries(source)) {
    if (key !== "files" && key !== "_startedAt" && typeof value !== "string") {
      return fail({ form: "Invalid form data." });
    }
  }
  const referredBy = clean(source.referredBy);
  const taxpayerName = clean(source.taxpayerName);
  const ssnLast4 = clean(source.ssnLast4);
  const dateOfBirth = clean(source.dateOfBirth);
  const address = clean(source.address);
  const city = clean(source.city);
  const state = clean(source.state).toUpperCase();
  const zip = clean(source.zip);
  const email = clean(source.email);
  const filingStatus = clean(source.filingStatus);
  const phoneCell = normalizeUsPhone(source.phoneCell);
  const phoneWorkRaw = clean(source.phoneWork);
  const phoneWork = phoneWorkRaw ? normalizeUsPhone(phoneWorkRaw) : "";

  if (!referredBy || referredBy.length > 120 || !TEXT_RE.test(referredBy)) {
    fields.referredBy = "Enter who referred you.";
  }
  if (!NAME_RE.test(taxpayerName)) fields.taxpayerName = "Enter the taxpayer name.";
  if (!isValidLast4(ssnLast4)) fields.ssnLast4 = "Enter the last 4 digits of the SSN.";
  if (!isValidDate(dateOfBirth, { required: true })) fields.dateOfBirth = "Enter a valid date of birth.";
  if (!ADDRESS_RE.test(address)) fields.address = "Enter the address.";
  if (!city || city.length > 80 || !CITY_RE.test(city)) fields.city = "Enter the city.";
  if (!STATE_CODES.has(state)) fields.state = "Select a state.";
  if (!isValidZip(zip)) fields.zip = "Enter a 5-digit ZIP code.";
  if (!phoneCell) fields.phoneCell = "Enter a United States cell phone number in +1 format.";
  if (phoneWorkRaw && !phoneWork) fields.phoneWork = "Enter a United States work phone number in +1 format.";
  if (!isValidEmail(email)) fields.email = "Enter a valid email address.";
  if (!FILING_STATUSES.includes(filingStatus)) fields.filingStatus = "Select a filing status.";

  const married = MARRIED_STATUSES.has(filingStatus);
  const spouseName = optionalName(source.spouseName, "spouseName", "the spouse name", fields, { required: married });
  const spouseDateOfBirth = clean(source.spouseDateOfBirth);
  const spouseSsnLast4 = clean(source.spouseSsnLast4);
  const spouseAny = Boolean(spouseName || spouseDateOfBirth || spouseSsnLast4);
  if (married || spouseAny) {
    if (!spouseName && !fields.spouseName) fields.spouseName = "Enter the spouse name.";
    if (!isValidDate(spouseDateOfBirth, { required: true })) {
      fields.spouseDateOfBirth = "Enter a valid spouse date of birth.";
    }
    if (!isValidLast4(spouseSsnLast4)) fields.spouseSsnLast4 = "Enter the last 4 digits of the spouse SSN.";
  }

  const delinquent = yesNo(source.delinquent, "delinquent", fields, { required: true });
  const marketplaceInsurance = yesNo(source.marketplaceInsurance, "marketplaceInsurance", fields, { required: true });
  const form8332 = yesNo(source.form8332, "form8332", fields, { required: false });

  const dependents = [];
  for (let i = 1; i <= 3; i += 1) {
    const prefix = `dep${i}`;
    const name = clean(source[`${prefix}Name`]);
    const dob = clean(source[`${prefix}Dob`]);
    const ssn = clean(source[`${prefix}Ssn`]);
    const relationship = clean(source[`${prefix}Relationship`]);
    const monthsRaw = clean(source[`${prefix}Months`]);
    const any = Boolean(name || dob || ssn || relationship || monthsRaw);
    if (!any) continue;
    if (!NAME_RE.test(name)) fields[`${prefix}Name`] = "Enter the dependent's name.";
    if (!isValidDate(dob, { required: true })) fields[`${prefix}Dob`] = "Enter a valid dependent date of birth.";
    if (!isValidLast4(ssn)) fields[`${prefix}Ssn`] = "Enter the last 4 digits of the dependent's SSN.";
    if (!relationship || relationship.length > 60 || !TEXT_RE.test(relationship)) {
      fields[`${prefix}Relationship`] = "Enter the dependent's relationship to you.";
    }
    if (!/^(?:0|[1-9]|1[0-2])$/.test(monthsRaw)) {
      fields[`${prefix}Months`] = "Enter how many months the dependent lived in your home, from 0 to 12.";
    }
    if (!fields[`${prefix}Name`] && !fields[`${prefix}Dob`] && !fields[`${prefix}Ssn`] && !fields[`${prefix}Relationship`] && !fields[`${prefix}Months`]) {
      dependents.push({
        name,
        dateOfBirth: dob,
        ssnLast4: ssn,
        relationship,
        monthsLived: Number(monthsRaw),
      });
    }
  }

  const providerName = clean(source.providerName);
  const taxId = clean(source.providerTaxId);
  const providerTaxId = taxId.replaceAll("-", "");
  const providerAddress = clean(source.providerAddress);
  const amountRaw = clean(source.amountPaid);
  const careAny = Boolean(clean(source.providerName) || clean(source.providerTaxId) || providerAddress || clean(source.amountPaid));
  let amountPaid = "";
  if (careAny && !NAME_RE.test(providerName) && !TEXT_RE.test(providerName)) {
    fields.providerName = "Enter the childcare provider's name.";
  } else if (careAny && providerName.length < 2) {
    fields.providerName = "Enter the childcare provider's name.";
  }
  if (careAny && providerName && providerName.length > 120) {
    fields.providerName = "Enter the childcare provider's name.";
  }
  if (taxId && !/^(?:\d{9}|\d{3}-\d{2}-\d{4}|\d{2}-\d{7})$/.test(taxId)) {
    fields.providerTaxId = "Enter the provider's 9-digit SSN or EIN.";
  }
  if (providerAddress && !ADDRESS_RE.test(providerAddress)) {
    fields.providerAddress = "Enter the provider's address.";
  }
  if (amountRaw) {
    if (!/^\$?(?:\d{1,7}|\d{1,3},\d{3}|\d,\d{3},\d{3})(\.\d{1,2})?$/.test(amountRaw)) {
      fields.amountPaid = "Enter the amount paid as a number.";
    } else {
      amountPaid = amountRaw.replace(/[$,]/g, "");
    }
  }

  const refundDeposit = yesNo(source.refundDeposit, "refundDeposit", fields, { required: true });
  let routingNumber = "";
  let accountNumber = "";
  let bankName = "";
  if (refundDeposit === "Yes") {
    const routing = clean(source.routingNumber);
    const account = clean(source.accountNumber);
    bankName = clean(source.bankName);
    if (!isValidAbaRouting(routing)) fields.routingNumber = "Enter a valid 9-digit routing number.";
    else routingNumber = routing;
    if (!/^\d{4,17}$/.test(account)) fields.accountNumber = "Enter the account number.";
    else accountNumber = account;
    if (!bankName || bankName.length > 80 || !TEXT_RE.test(bankName)) fields.bankName = "Enter the bank name.";
  }

  const certification = clean(source.certification).toUpperCase();
  if (certification === "NO") {
    fields.certification = "Select YES to certify that your information is accurate. We cannot submit this form when NO is selected.";
  } else if (certification !== "YES") {
    fields.certification = "Select YES to certify that your information is accurate.";
  }

  const fileResult = validateFiles(source.files);
  if (!fileResult.ok) Object.assign(fields, fileResult.fields);

  if (Object.keys(fields).length) return fail(fields);

  return {
    ok: true,
    value: {
      referredBy,
      taxpayerName,
      ssnLast4,
      dateOfBirth,
      spouseName: spouseName || "",
      spouseDateOfBirth: spouseDateOfBirth || "",
      spouseSsnLast4: spouseSsnLast4 || "",
      address,
      city,
      state,
      zip,
      phoneCell,
      phoneWork: phoneWork || "",
      email,
      filingStatus,
      delinquent,
      marketplaceInsurance,
      dependents,
      form8332,
      childcare: {
        providerName: providerName || "",
        providerTaxId: providerTaxId || "",
        providerAddress: providerAddress || "",
        amountPaid,
      },
      refundDeposit,
      routingNumber,
      accountNumber,
      bankName,
      certification: "YES",
      files: fileResult.files,
    },
  };
}

export function validateRemoteComplete(body) {
  const fields = {};
  const source = body || {};
  const submissionId = clean(source.submissionId);
  const folderId = clean(source.folderId);
  const folderUrl = clean(source.folderUrl);
  const referredBy = clean(source.referredBy);
  const taxpayerName = clean(source.taxpayerName);
  const email = clean(source.email);
  const phoneCell = normalizeUsPhone(source.phoneCell);
  const filingStatus = clean(source.filingStatus);
  const uploadedCount = source.uploadedCount;

  if (!/^RF-\d{8}-[A-F0-9]{6}$/.test(submissionId)) fields.submissionId = "Submission reference is invalid.";
  if (!/^[A-Za-z0-9_-]{10,80}$/.test(folderId)) fields.folderId = "Folder reference is invalid.";
  if (folderUrl !== "https://drive.google.com/drive/folders/" + folderId) {
    fields.folderUrl = "Folder link is invalid.";
  }
  if (!TEXT_RE.test(referredBy) || referredBy.length > 120) fields.referredBy = "Referred by is required.";
  if (!NAME_RE.test(taxpayerName)) fields.taxpayerName = "Taxpayer name is required.";
  if (!isValidEmail(email)) fields.email = "Email is invalid.";
  if (!phoneCell) fields.phoneCell = "Phone is invalid.";
  if (!FILING_STATUSES.includes(filingStatus)) fields.filingStatus = "Filing status is invalid.";
  if (!Number.isInteger(uploadedCount) || uploadedCount < 0 || uploadedCount > MAX_FILES) {
    fields.uploadedCount = "Upload count is invalid.";
  }
  if (Object.keys(fields).length) return fail(fields);
  return {
    ok: true,
    value: {
      submissionId,
      folderId,
      folderUrl,
      referredBy,
      taxpayerName,
      email,
      phoneCell,
      filingStatus,
      uploadedCount,
    },
  };
}
