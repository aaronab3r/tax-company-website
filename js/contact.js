import { validateContact } from "./validation.js";

const form = document.querySelector("#contact-form");
if (form) {
  const select = form.querySelector("#serviceType");
  const requested = new URLSearchParams(window.location.search).get("service");
  if (requested && [...select.options].some((option) => option.value === requested)) {
    select.value = requested;
  }

  const success = document.querySelector("#contact-success");
  const submitButton = form.querySelector('button[type="submit"]');

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearErrors(form);
    const payload = {
      company_website: form.company_website.value,
      _startedAt: Number(form._startedAt.value),
      name: form.name.value,
      email: form.email.value,
      phone: form.phone.value,
      serviceType: form.serviceType.value,
      notes: form.notes.value,
    };
    const result = validateContact(payload);
    if (!result.ok) {
      showErrors(form, result.fields);
      return;
    }
    submitButton.disabled = true;
    try {
      const response = await fetch("/.netlify/functions/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        if (data.fields) showErrors(form, data.fields);
        showFormError(form, data.error || "We could not send your message. Please call us or try again.");
        submitButton.disabled = false;
        return;
      }
      const message = document.querySelector("#contact-success-text");
      if (message) message.textContent = data.message || message.textContent;
      form.hidden = true;
      success.hidden = false;
      success.focus();
    } catch {
      showFormError(form, "We could not send your message. Please call us or try again.");
      submitButton.disabled = false;
    }
  });
  submitButton.disabled = false;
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
  showFormError(form, "Please correct the highlighted fields.");
  first?.focus();
}

function showFormError(form, message) {
  const summary = form.querySelector("[data-error-summary]");
  if (!summary) return;
  summary.hidden = false;
  summary.textContent = message;
  if (!form.querySelector("[aria-invalid]")) summary.focus();
}
