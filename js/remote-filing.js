import { FALLBACK_MESSAGE, validateRemoteFiling } from "./validation.js";

const form = document.querySelector("#remote-filing-form");
if (form) {
  const success = document.querySelector("#filing-success");
  const progressWrap = document.querySelector("#upload-status");
  const progressText = document.querySelector("#upload-status-text");
  const progressBar = document.querySelector("#upload-bar");
  const progressMeter = document.querySelector("#upload-meter");
  const submitButton = form.querySelector('button[type="submit"]');
  let pending = null;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearErrors(form);
    const payload = collectPayload(form);
    const result = validateRemoteFiling(payload);
    if (!result.ok) {
      showErrors(form, result.fields);
      return;
    }

    const selected = [...form.documents.files];
    const snapshot = JSON.stringify(payload);
    const controls = [...form.querySelectorAll("input, select, textarea")];
    controls.forEach((control) => { control.disabled = true; });
    submitButton.disabled = true;
    try {
      if (!pending || pending.snapshot !== snapshot ||
          selected.some((file, index) => file !== pending.selected[index])) {
        progress(0, "Saving your information…");
        const initResponse = await postJson("/.netlify/functions/remote-filing-init", payload);
        pending = { ...initResponse, snapshot, selected, next: 0 };
      }
      if (pending.expectedCount !== selected.length) throw new Error(FALLBACK_MESSAGE);
      for (let index = pending.next; index < selected.length; index++) {
        const { name, contentType, size } = result.value.files[index];
        progress(index / selected.length, `Uploading ${name}…`);
        await postJson(pending.uploadEndpoint, {
          action: "remote_filing_upload", submissionId: pending.submissionId,
          uploadToken: pending.uploadToken, index, name, mimeType: contentType, size,
          contentBase64: await readBase64(selected[index]),
        }, "text/plain;charset=utf-8");
        pending.next++;
        progress(pending.next / selected.length, `Uploaded ${name}`);
      }
      progress(1, "Finishing your submission…");
      const complete = await postJson("/.netlify/functions/remote-filing-complete", {
        company_website: payload.company_website,
        _startedAt: payload._startedAt,
        submissionId: pending.submissionId,
        folderId: pending.folderId,
        uploadedCount: selected.length,
      });
      const message = document.querySelector("#filing-success-text");
      if (message) message.textContent = complete.message || message.textContent;
      pending = null;
      form.reset();
      form.hidden = true;
      progressWrap.hidden = true;
      success.hidden = false;
      success.focus();
    } catch (error) {
      controls.forEach((control) => { control.disabled = false; });
      if (error.expired) pending = null;
      progressWrap.hidden = true;
      if (error.fields) showErrors(form, error.fields);
      else showFormError(form, error.publicMessage || FALLBACK_MESSAGE);
      submitButton.disabled = false;
    }
  });

  submitButton.disabled = false;

  function progress(fraction, text) {
    progressWrap.hidden = false;
    progressText.textContent = text;
    const percent = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    progressBar.style.width = `${percent}%`;
    progressMeter.setAttribute("aria-valuenow", String(percent));
  }
}

function collectPayload(form) {
  const data = {
    company_website: form.company_website.value,
    _startedAt: Number(form._startedAt.value),
    files: [...form.documents.files].map((file) => ({
      name: file.name,
      size: file.size,
      type: file.type,
    })),
  };
  const names = [
    "referredBy",
    "taxpayerName",
    "ssnLast4",
    "dateOfBirth",
    "spouseName",
    "spouseDateOfBirth",
    "spouseSsnLast4",
    "address",
    "city",
    "state",
    "zip",
    "phoneCell",
    "phoneWork",
    "email",
    "filingStatus",
    "delinquent",
    "marketplaceInsurance",
    "form8332",
    "providerName",
    "providerTaxId",
    "providerAddress",
    "amountPaid",
    "refundDeposit",
    "routingNumber",
    "accountNumber",
    "bankName",
    "certification",
  ];
  names.forEach((name) => {
    data[name] = form.elements[name] ? form.elements[name].value : "";
  });
  for (let i = 1; i <= 3; i += 1) {
    ["Name", "Dob", "Ssn", "Relationship", "Months"].forEach((part) => {
      const key = `dep${i}${part}`;
      data[key] = form.elements[key] ? form.elements[key].value : "";
    });
  }
  return data;
}

async function postJson(url, payload, contentType = "application/json") {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) {
    const error = new Error(FALLBACK_MESSAGE);
    if (response.status === 400 || response.status === 429) {
      error.fields = data.fields;
      error.publicMessage = data.error;
    }
    error.expired = data.expired === true || response.headers.get("X-Upload-Expired") === "true";
    throw error;
  }
  return data;
}

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reader.onabort = reject;
    reader.readAsDataURL(file);
  });
}

function clearErrors(form) {
  form.querySelectorAll("[data-error-for]").forEach((slot) => {
    slot.textContent = "";
  });
  form.querySelectorAll("[aria-invalid]").forEach((field) => field.removeAttribute("aria-invalid"));
  const summary = form.querySelector("[data-error-summary]");
  if (summary) {
    summary.hidden = true;
    summary.textContent = "";
  }
}

function showErrors(form, fields) {
  let first = null;
  Object.entries(fields).forEach(([key, message]) => {
    const slot = form.querySelector(`[data-error-for="${key}"]`);
    const field = form.querySelector(`[name="${key}"]`);
    if (slot) slot.textContent = message;
    if (field) {
      field.setAttribute("aria-invalid", "true");
      if (!first) first = field;
    }
  });
  showFormError(form, "Please correct the highlighted fields. Your answers are still on this page.");
  first?.focus();
}

function showFormError(form, message) {
  const summary = form.querySelector("[data-error-summary]");
  if (!summary) return;
  summary.hidden = false;
  summary.textContent = message;
  if (!form.querySelector("[aria-invalid]")) summary.focus();
}
