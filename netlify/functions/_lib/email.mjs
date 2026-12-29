/**
 * Transactional email for form notices.
 * Resend is used when RESEND_API_KEY is set. Otherwise SMTP via nodemailer is used.
 * EMAIL_DISABLED=true skips sending. TEST_EMAIL_OVERRIDE redirects every message.
 */

export const REMOTE_FILING_CONFIRMATION =
  "Thank you. We received your Remote Filing information. We will review it and contact you within 1 to 2 business days. If documents are missing, we will let you know what we still need.";

export const CONTACT_CONFIRMATION = "Thank you. We received your message and will contact you.";

const PREVIEW_PREFIX = "[PREVIEW TEST] ";

const SENSITIVE_PATTERNS = [
  /\b\d{3}-\d{2}-\d{4}\b/,
  /\b(?:ssn|social security)\b/i,
  /\brouting(?:\s+number)?\b/i,
  /\baccount\s+number\b/i,
  /\bdate of birth\b/i,
  /\bdob\b/i,
  /\b(?:ssnLast4|routingNumber|accountNumber|dateOfBirth|spouseSsnLast4)\b/,
];

export function assertEmailIsSafe(text) {
  const value = String(text || "");
  for (const pattern of SENSITIVE_PATTERNS) {
    if (pattern.test(value)) {
      throw new Error("Email content failed the privacy check.");
    }
  }
}

export function notificationRecipient(env = process.env) {
  return String(env.NOTIFICATION_EMAIL || "ramirezlegacyconsulting@gmail.com").trim();
}

export function buildNotification({ submissionId, link }) {
  const text = [
    "A new submission arrived.",
    `Submission ID: ${submissionId}`,
    `Restricted link: ${link}`,
  ].join("\n");
  assertEmailIsSafe(text);
  return {
    subject: `New website submission ${submissionId}`,
    text,
  };
}

export function buildRemoteClientEmail() {
  assertEmailIsSafe(REMOTE_FILING_CONFIRMATION);
  return {
    subject: "We received your Remote Filing information",
    text: REMOTE_FILING_CONFIRMATION,
  };
}

export function buildContactClientEmail() {
  const text = [
    CONTACT_CONFIRMATION,
    "",
    "Ramirez Legacy Consulting LLC",
    "ramirezlegacyconsulting@gmail.com",
    "(786) 267-0673",
  ].join("\n");
  assertEmailIsSafe(text);
  return {
    subject: "We received your message",
    text,
  };
}

export function prepareDelivery({ to, subject, text }, env = process.env) {
  assertEmailIsSafe(text);
  const override = String(env.TEST_EMAIL_OVERRIDE || "").trim();
  if (override) {
    const nextSubject = subject.startsWith(PREVIEW_PREFIX) ? subject : `${PREVIEW_PREFIX}${subject}`;
    return { to: override, subject: nextSubject, text, preview: true };
  }
  return { to, subject, text, preview: false };
}

export async function sendEmail({ to, subject, text }, env = process.env) {
  const delivery = prepareDelivery({ to, subject, text }, env);
  if (String(env.EMAIL_DISABLED || "").toLowerCase() === "true") {
    return { sent: false, skipped: true, preview: delivery.preview };
  }
  if (env.RESEND_API_KEY) {
    const from = env.RESEND_FROM || env.SMTP_FROM;
    if (!from) throw new Error("Email from-address is not configured.");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [delivery.to],
        subject: delivery.subject,
        text: delivery.text,
      }),
    });
    if (!response.ok) throw new Error(`Email send failed (${response.status}).`);
    return { sent: true, skipped: false, preview: delivery.preview };
  }
  if (env.SMTP_HOST) {
    if (!env.SMTP_FROM) throw new Error("Email from-address is not configured.");
    const nodemailer = (await import("nodemailer")).default;
    const port = Number(env.SMTP_PORT || 587);
    const transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
    await transporter.sendMail({
      from: env.SMTP_FROM,
      to: delivery.to,
      subject: delivery.subject,
      text: delivery.text,
    });
    return { sent: true, skipped: false, preview: delivery.preview };
  }
  throw new Error("Email is not configured.");
}
