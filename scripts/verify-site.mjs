import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_EXTENSIONS,
  FILING_STATUSES,
  MAX_FILE_BYTES,
  MAX_FILES,
  SERVICE_TYPES,
  US_STATES,
  checkFillTime,
  checkHoneypot,
  createRateLimiter,
  createSubmissionId,
  guardPost,
  isValidAbaRouting,
  normalizeUsPhone,
  originsMatch,
  validateContact,
  validateFiles,
  validateRemoteComplete,
  validateRemoteFiling,
  consumeRateLimit,
} from "../netlify/functions/_lib/security.mjs";
import {
  buildFolderName,
  clearAccessTokenCache,
  createSignedJwt,
  getAccessToken,
  loadServiceAccount,
} from "../netlify/functions/_lib/google.mjs";
import {
  CONTACT_CONFIRMATION,
  REMOTE_FILING_CONFIRMATION,
  buildContactClientEmail,
  buildNotification,
  buildRemoteClientEmail,
  prepareDelivery,
  sendEmail,
} from "../netlify/functions/_lib/email.mjs";
import contactHandler from "../netlify/functions/contact.mjs";
import completeHandler from "../netlify/functions/remote-filing-complete.mjs";
import initHandler, { formatSubmissionSummary } from "../netlify/functions/remote-filing-init.mjs";

const root = join(fileURLToPath(new URL("..", import.meta.url)));
const failures = [];
let passed = 0;

function check(condition, message) {
  if (condition) passed += 1;
  else failures.push(message);
}

function decode(html) {
  return html
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

function read(path) {
  return readFileSync(join(root, path), "utf8");
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".git", ".netlify", ".build-spec"].includes(name)) continue;
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

function order(haystack, needles, label) {
  let pos = -1;
  for (const needle of needles) {
    const next = haystack.indexOf(needle, pos + 1);
    check(next !== -1, `${label} is missing ${needle}`);
    if (next === -1) return;
    pos = next;
  }
}

const pages = {
  "index.html": "Ramirez Legacy Consulting LLC | Tax Preparation & Bookkeeping",
  "about.html": "About Us | Ramirez Legacy Consulting LLC",
  "services.html": "Our Services | Ramirez Legacy Consulting LLC",
  "what-to-bring.html": "What to Bring | Ramirez Legacy Consulting LLC",
  "remote-filing.html": "Remote Filing | Ramirez Legacy Consulting LLC",
  "faq.html": "FAQ | Ramirez Legacy Consulting LLC",
  "contact.html": "Get in Touch | Ramirez Legacy Consulting LLC",
  "privacy.html": "Privacy Policy | Ramirez Legacy Consulting LLC",
  "terms.html": "Terms of Service | Ramirez Legacy Consulting LLC",
};

const faviconBits = [
  "favicon.ico",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "favicon-48x48.png",
  "apple-touch-icon.png",
  "site.webmanifest",
];

const navNeedles = [
  'href="/" data-nav="home"',
  'href="/about" data-nav="about"',
  'href="/services" data-nav="services"',
  'href="/services#personal-tax"',
  'href="/services#corporate-tax"',
  'href="/services#accounting-bookkeeping"',
  'href="/what-to-bring">What to Bring',
  'href="/services#business-planning"',
  'href="/services#payroll-services"',
  'href="/remote-filing">Remote Filing',
  'href="/services#itin-services"',
  'href="/services#notary-services"',
  'href="/what-to-bring" data-nav="what-to-bring"',
  'href="/remote-filing" data-nav="remote-filing"',
  'href="/faq" data-nav="faq"',
  'href="/contact" data-nav="contact"',
  'class="btn btn-gold btn-schedule"',
  "SCHEDULE",
];

const footerNeedles = [
  "Serving individuals and small businesses for more than 15 years. We make filing taxes clear, simple, and stress free, wherever you are.",
  "mailto:ramirezlegacyconsulting@gmail.com",
  "tel:+17862670673",
  "Se habla español",
  ">Home</a>",
  ">About Us</a>",
  ">Services</a>",
  ">What to Bring</a>",
  ">Remote Filing</a>",
  ">FAQ</a>",
  ">Contact</a>",
  "Personal Tax Preparation",
  "Corporate Tax Preparation",
  "Accounting & Bookkeeping",
  "Business Planning & Setup",
  "Payroll Services",
  "ITIN Application & Renewal",
  "Notary Public Services",
  "Need Help With Your Taxes?",
  "We will walk you through the process, whether you are filing for yourself or your business.",
  "BOOK A CONSULTATION",
  "© Ramirez Legacy Consulting LLC. All rights reserved.",
  'href="/privacy"',
  'href="/terms"',
];

check(!existsSync(join(root, "WhatToBring.html")), "legacy WhatToBring.html is removed");

for (const [file, title] of Object.entries(pages)) {
  const full = join(root, file);
  check(existsSync(full), `${file} exists`);
  if (!existsSync(full)) continue;
  const raw = readFileSync(full, "utf8");
  const text = decode(raw);
  check(text.includes(`<title>${title}</title>`), `${file} title`);
  for (const bit of faviconBits) check(raw.includes(bit), `${file} favicon bit ${bit}`);
  const navStart = raw.indexOf('id="site-nav"');
  const navEnd = raw.indexOf("</nav>", navStart);
  const nav = decode(raw.slice(navStart, navEnd));
  order(nav, navNeedles, `${file} header`);
  const footerStart = raw.indexOf("<footer");
  order(decode(raw.slice(footerStart)), footerNeedles, `${file} footer`);
  check(raw.includes('target="_blank"'), `${file} opens schedule in a new tab`);
  check(raw.includes('rel="noopener noreferrer"'), `${file} uses noopener`);
  check(!raw.includes("[CONFIRM") && !text.includes("[CONFIRM"), `${file} has no CONFIRM placeholder`);
  check(!raw.includes("[AARON") && !text.includes("[AARON"), `${file} has no AARON placeholder`);
}

const home = decode(read("index.html"));
check(home.includes("TAX SERVICES MADE SIMPLE") || home.includes("Tax Services Made Simple"), "home eyebrow");
check(home.includes("Trusted Tax Experts with Over 15 Years of Experience"), "home heading");
check(
  home.includes(
    "Ramirez Legacy Consulting helps individuals and small businesses with tax preparation, bookkeeping, payroll, and business services, in person, by phone, by Zoom, or through remote filing. Se habla español.",
  ),
  "home subheading",
);
check(home.includes("SCHEDULE AN APPOINTMENT"), "home schedule button");
check(home.includes("START REMOTE FILING"), "home remote button");
check(home.includes("More Than Just Taxes"), "services preview heading");
check(home.includes("We Are Your Partners in Financial Clarity"), "services preview subheading");
check(home.includes("Learn More"), "learn more links");
check(home.includes("Why People Choose Us"), "why section");
for (const item of [
  "15+ Years of Experience",
  "Personalized Attention",
  "Services for Individuals and Small Businesses",
  "Remote Filing Available",
  "In Person, Phone, and Zoom Appointments",
  "Se habla español",
]) {
  check(home.includes(item), `why checklist ${item}`);
}
check(home.includes("Ready to File Your Taxes?"), "home closing heading");
check(home.includes("BOOK YOUR TAX APPOINTMENT TODAY"), "home closing button");
check(!/testimonial/i.test(home), "home has no testimonials");

const about = decode(read("about.html"));
check(about.includes("ABOUT US"), "about banner");
check(about.includes("A Trusted Partner for Individuals and Small Businesses"), "about subheading");
check(
  about.includes(
    "Ramirez Legacy Consulting is a client-focused tax preparation and bookkeeping firm dedicated to helping individuals and small businesses move forward with confidence. With over 15 years of experience, our mission is to provide accurate, personalized, and reliable financial solutions tailored to your unique needs.",
  ),
  "about paragraph 1",
);
check(
  about.includes(
    "With expertise in tax strategies, bookkeeping, and clear financial insight, we help clients make smarter business decisions. We believe in building long-term relationships based on trust, integrity, and exceptional service.",
  ),
  "about paragraph 2",
);
check(
  about.includes(
    "Whether you need help with tax filing, bookkeeping support, or guidance for future financial planning, our team is here to help every step of the way. Let us handle the numbers, so you can focus on what matters most to you.",
  ),
  "about paragraph 3",
);
check(about.includes("Our Core Values"), "core values");
check(about.includes("Accuracy & Integrity"), "value 1 title");
check(about.includes("Careful, honest work on every return, report, and recommendation."), "value 1 text");
check(about.includes("Family First"), "value 2 title");
check(
  about.includes("We treat clients with patience and respect, and we explain things in plain language. Se habla español."),
  "value 2 text",
);
check(
  about.includes(
    "We are proud to serve individuals, families, and small businesses in our community and beyond through remote services.",
  ),
  "value 3 text",
);
check(
  about.includes("Clear communication about what we need from you, what happens next, and how we can help."),
  "value 4 text",
);
check(
  about.includes("We help clients understand their taxes and finances so they can make confident decisions."),
  "value 5 text",
);
check(about.includes("Serving Our Community and Beyond"), "community heading");
check(!/\b(Miami|Doral|Hialeah|Orlando|Tampa)\b/.test(about), "community section does not name a city");
check(!about.includes("Our Team"), "about has no Our Team section");

const services = decode(read("services.html"));
const serviceButtons = [
  ["REQUEST PERSONAL TAX HELP", "/contact?service=Personal%20Tax%20Preparation"],
  ["GET HELP WITH BUSINESS TAXES", "/contact?service=Corporate%20Tax%20Preparation"],
  ["TALK TO AN ACCOUNTING SPECIALIST", "/contact?service=Accounting%20%26%20Bookkeeping"],
  ["REQUEST BUSINESS PLANNING SUPPORT", "/contact?service=Business%20Planning%20%26%20Setup"],
  ["GET PAYROLL ASSISTANCE", "/contact?service=Payroll%20Services"],
  ["START REMOTE FILING PROCESS", "/remote-filing"],
  ["REQUEST ITIN HELP", "/contact?service=ITIN%20Application%20%26%20Renewal"],
  ["REQUEST NOTARY SERVICES", "/contact?service=Notary%20Public%20Services"],
];
for (const [label, href] of serviceButtons) {
  check(services.includes(`href="${href}">${label}`), `service button ${label}`);
}
check(services.includes('href="/contact">REQUEST GUIDANCE'), "guidance link leaves service unselected");
check(services.includes("Individual tax preparation"), "personal includes");
check(services.includes("QuickBooks setup support"), "bookkeeping includes");
check(services.includes("Business tax ID"), "bookkeeping what to bring");
check(services.includes("We do not promise an approval or a processing time."), "itin does not promise approval");
check(services.includes("Not Sure Which Service You Need?"), "services closing");

const bring = decode(read("what-to-bring.html"));
check(bring.includes("What to Bring to Your Tax Appointment"), "what to bring heading");
for (const item of [
  "Photo ID for you and your spouse",
  "Social Security cards for you, your spouse, and dependents",
  "W-2 forms from all employers",
  "1099-NEC or 1099-MISC for contract work",
  "Mortgage interest statement, Form 1098",
  "Profit and loss statement",
  "Hours worked and pay rates",
  "Chart of accounts, if available",
  "EIN letter",
  "Contact us before your appointment and we will tell you exactly which documents to bring.",
]) {
  check(bring.includes(item), `what to bring item ${item}`);
}
check(!/download/i.test(bring) && !/printable/i.test(bring), "no downloadable checklist");

const faq = decode(read("faq.html"));
check(faq.includes("Frequently Asked Questions"), "faq heading");
const faqBits = [
  "How does remote filing work?",
  "What documents do I need to file my taxes?",
  "What if I am missing a W-2 or another tax form?",
  "Can I file taxes if I do not have a Social Security number? What is an ITIN?",
  "How long does it take to prepare my return?",
  "Can you help with both my personal and business taxes?",
  "Do you offer bookkeeping and payroll services outside tax season?",
  "Can I meet in person, by phone, or by Zoom?",
  "Do you speak Spanish?",
  "How do I send my documents securely?",
  "What happens after I submit the Remote Filing form?",
  "Do you offer notary services?",
  "Contact us before filing. Do not file with missing income forms if you can avoid it. We will tell you your options, which may include asking the employer or payer for a copy, checking what records are available, or waiting for the correct form so your return is accurate.",
  "It depends on how complete your documents are and how complex your return is. Once we have everything we need, most straightforward personal returns are prepared within a few business days. Business returns, bookkeeping cleanup, or missing documents can take longer. We will tell you if we need anything else.",
  "Yes. Bookkeeping and payroll are available year-round, not only during tax season, so your records stay ready before deadlines.",
  "After you submit the Remote Filing form, you will get a confirmation. We review your information and contact you within 1 to 2 business days. If documents are missing, we will let you know what we still need.",
  'href="/what-to-bring"',
  "Se habla español.",
  "In Person Meeting and Zoom / Phone Call Meeting",
];
for (const bit of faqBits) check(faq.includes(bit), `faq contains ${bit.slice(0, 48)}`);
check((faq.match(/<details/g) || []).length === 12, "faq has 12 accordion items");

const remote = decode(read("remote-filing.html"));
check(remote.includes("Please complete all the fields with your accurate information."), "remote intro");
check(remote.includes("Complete the form."), "remote step 1");
check(remote.includes("Upload your documents."), "remote step 2");
check(remote.includes("We contact you."), "remote step 3");
check(remote.includes("Referred By"), "referred by");
check(remote.includes("Tax Payer Name"), "taxpayer name");
check(remote.includes("Last 4 numbers of SSN"), "ssn label");
check(remote.includes("Spouse Last 4 numbers of SSN"), "spouse ssn label");
check(remote.includes("Phone (CELL)"), "cell phone label");
check(remote.includes("Phone (WORK)"), "work phone label");
check(remote.includes('Do you have Insurance thru the market place "ObamaCare"? If yes Form 1095A is Required.'), "marketplace question");
check(remote.includes("Are you/spouse delinquent on child support, student loans, IRS, or any other federal loans?"), "delinquent question");
check(remote.includes("List youngest first."), "dependents note");
check(remote.includes("Name of the first dependent (First, Middle Initial, Last)"), "dependent 1");
check(remote.includes("Name of the second dependent (First, Middle Initial, Last)"), "dependent 2");
check(remote.includes("Name of the third dependent (First, Middle Initial, Last)"), "dependent 3");
check(remote.includes("Last 4 numbers of dependent's SSN"), "dependent ssn");
check(remote.includes("Months lived in your home?"), "months label");
check(
  remote.includes(
    "If applies, do you have Form 8332 or similar statement to release claim to exemption for the child by the custodial parent?",
  ),
  "form 8332",
);
check(remote.includes("Provider's Name"), "provider name");
check(remote.includes("Provider's SSN/EIN"), "provider tax id");
check(remote.includes("Provider's Address"), "provider address");
check(remote.includes("Amount Paid to Provider"), "amount paid");
check(remote.includes("Would you like your refund deposited into your bank account?"), "refund question");
check(remote.includes("Routing Number"), "routing label");
check(remote.includes("Account Number"), "account label");
check(remote.includes("Bank Name"), "bank label");
check(
  remote.includes(
    "Accepted file types: PDF, JPG, JPEG, PNG, HEIC, DOC, DOCX, XLS, XLSX, CSV. Maximum 10 MB per file. Up to 10 files per submission.",
  ),
  "upload limits",
);
check(
  remote.includes(
    "I HEREBY CERTIFY THAT I WOULD LIKE MY TAXES PREPARED AND THAT THE INFORMATION I HAVE PROVIDED ABOVE IS ACCURATE TO THE BEST OF MY KNOWLEDGE.",
  ),
  "certification text",
);
check(remote.includes(">SEND<"), "send button");
check(remote.includes(REMOTE_FILING_CONFIRMATION), "on-screen confirmation");
for (const status of FILING_STATUSES) check(remote.includes(status), `filing status ${status}`);
const stateValues = [...remote.matchAll(/<option value="([A-Z]{2})">/g)].map((match) => match[1]);
check(
  US_STATES.every(([code]) => stateValues.includes(code)),
  "state dropdown matches validator",
);

const contact = decode(read("contact.html"));
check(contact.includes("Get in Touch"), "contact heading");
check(contact.includes("Please fill out the form and we will contact you."), "contact intro");
check(contact.includes("Schedule an Appointment"), "contact schedule button");
check(contact.includes(">GET IN TOUCH<"), "contact submit");
check(contact.includes(CONTACT_CONFIRMATION), "contact confirmation");
check(contact.includes("company_website"), "contact honeypot");
for (const service of SERVICE_TYPES) check(contact.includes(service), `contact option ${service}`);
check(read("js/contact.js").includes("URLSearchParams"), "contact reads the service query");
check(read("js/contact.js").includes("serviceType"), "contact prefill uses serviceType");

for (const file of ["privacy.html", "terms.html"]) {
  const page = decode(read(file));
  check(page.includes("DRAFT"), `${file} is marked draft`);
  check(page.includes("Aaron and Andrea"), `${file} names the reviewers`);
}

const scannedFiles = walk(root).filter((file) => file !== fileURLToPath(import.meta.url));
const banned = [
  /\[CONFIRM/,
  /\[AARON/,
  /Our Team/,
  /testimonial/i,
  /countdown/i,
  /office hours/i,
  /business hours/i,
  /\bpricing\b/i,
  /\$\s?\d/,
  /google\.com\/maps/i,
  /<iframe/i,
];
for (const file of scannedFiles) {
  if (!/\.(html|css|js|mjs)$/.test(file)) continue;
  const text = decode(readFileSync(file, "utf8"));
  for (const pattern of banned) {
    check(!pattern.test(text), `${relative(root, file)} contains ${pattern}`);
  }
}

const css = read("styles.css").toLowerCase();
for (const bad of ["teal", "#00d084", "#10b981", "#00c853", "#008080", "#14b8a6", "#20c997", "seagreen", "limegreen", "emerald"]) {
  check(!css.includes(bad), `css contains ${bad}`);
}
check(!/\bgreen\b/.test(css), "css has no green accent");
for (const color of ["#0b1f3a", "#0f2544", "#16335b", "#c89b2b", "#d4a93a", "#e3bd52", "#ffffff", "#f5f7fa", "#3b82f6"]) {
  check(css.includes(color), `css includes ${color}`);
}

const manifest = JSON.parse(read("site.webmanifest"));
check(manifest.theme_color === "#0F2544", "manifest theme color");
check(manifest.background_color === "#0F2544", "manifest background color");
const iconSrcs = manifest.icons.map((icon) => icon.src).join(" ");
check(iconSrcs.includes("android-chrome-192x192.png"), "manifest 192 icon");
check(iconSrcs.includes("android-chrome-512x512.png"), "manifest 512 icon");

const toml = read("netlify.toml");
check(toml.includes('publish = "."'), "netlify publish");
check(toml.includes('functions = "netlify/functions"'), "netlify functions dir");
check(toml.includes('node_bundler = "esbuild"'), "esbuild bundler");
for (const pair of [
  ["/about", "/about.html"],
  ["/services", "/services.html"],
  ["/what-to-bring", "/what-to-bring.html"],
  ["/remote-filing", "/remote-filing.html"],
  ["/faq", "/faq.html"],
  ["/contact", "/contact.html"],
  ["/privacy", "/privacy.html"],
  ["/terms", "/terms.html"],
]) {
  check(toml.includes(`from = "${pair[0]}"`) && toml.includes(`to = "${pair[1]}"`), `redirect ${pair[0]}`);
}
check(toml.includes('from = "/WhatToBring.html"') && toml.includes('to = "/what-to-bring"') && toml.includes("301"), "legacy redirect");
check(toml.includes("Strict-Transport-Security"), "hsts");
check(toml.includes("X-Frame-Options = \"DENY\""), "frame deny");
check(toml.includes("X-Content-Type-Options = \"nosniff\""), "nosniff");
check(toml.includes("Referrer-Policy = \"strict-origin-when-cross-origin\""), "referrer policy");
check(toml.includes("Permissions-Policy"), "permissions policy");

const pkg = JSON.parse(read("package.json"));
check(pkg.type === "module", "package type module");
check(pkg.scripts && pkg.scripts.test === "node scripts/verify-site.mjs", "test script");
check(pkg.dependencies && pkg.dependencies.nodemailer, "nodemailer dependency");

const docs = read("docs/BACKEND_SETUP.md");
for (const name of [
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
  "GOOGLE_OAUTH_REFRESH_TOKEN",
  "GOOGLE_SERVICE_ACCOUNT_JSON",
  "GOOGLE_SERVICE_ACCOUNT_EMAIL",
  "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY",
  "GOOGLE_DRIVE_REMOTE_FILING_FOLDER_ID",
  "GOOGLE_SHEETS_ID",
  "NOTIFICATION_EMAIL",
  "RESEND_API_KEY",
  "RESEND_FROM",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASS",
  "SMTP_FROM",
  "EMAIL_DISABLED",
  "TEST_EMAIL_OVERRIDE",
]) {
  check(docs.includes(name), `docs name ${name}`);
}
check(docs.includes("[PREVIEW TEST]"), "docs explain preview prefix");
check(docs.includes(REMOTE_FILING_CONFIRMATION), "docs include confirmation sentence");

for (const file of scannedFiles) {
  if (!/\.(html|css|js|mjs|md|json|toml)$/.test(file)) continue;
  check(!readFileSync(file, "utf8").includes(".build-spec"), `${relative(root, file)} does not mention build-spec`);
}

const scriptFiles = walk(root).filter((file) => /\.(js|mjs)$/.test(file));
for (const file of scriptFiles) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  check(result.status === 0, `syntax ${relative(root, file)} ${result.stderr || ""}`);
}

check(checkHoneypot({ company_website: "" }).ok, "empty honeypot passes");
check(checkHoneypot({}).ok, "missing honeypot passes");
check(checkHoneypot({ company_website: "   " }).ok, "blank honeypot passes");
check(!checkHoneypot({ company_website: "https://spam.test" }).ok, "filled honeypot fails");
check(!checkHoneypot({ company_website: ["x"] }).ok, "array honeypot fails");

const now = 5_000_000;
check(!checkFillTime(now - 1499, now).ok, "fill time under 1500 fails");
check(checkFillTime(now - 1500, now).ok, "fill time at 1500 passes");
check(checkFillTime(now - 24 * 60 * 60 * 1000, now).ok, "fill time at 24h passes");
check(!checkFillTime(now - 24 * 60 * 60 * 1000 - 1, now).ok, "fill time over 24h fails");
check(!checkFillTime("later", now).ok, "bad fill time fails");

const limiter = createRateLimiter({ limit: 2, windowMs: 1000 });
check(limiter("a", 10000).ok && limiter("a", 10010).ok, "rate limit allows two");
check(!limiter("a", 10020).ok, "rate limit blocks the third");
check(limiter("b", 10020).ok, "rate limit is per key");
check(limiter("a", 11001).ok, "sliding window releases an old hit");

check(originsMatch("", "ramirezlegacyconsulting.com").ok, "missing origin passes");
check(originsMatch("https://ramirezlegacyconsulting.com", "ramirezlegacyconsulting.com").ok, "same host passes");
check(originsMatch("https://www.ramirezlegacyconsulting.com", "ramirezlegacyconsulting.com").ok, "www and apex pass");
check(originsMatch("http://localhost:8888", "localhost:8888").ok, "local host passes");
check(!originsMatch("https://evil.example", "ramirezlegacyconsulting.com").ok, "foreign origin fails");

check(normalizeUsPhone("(786) 267-0673") === "+17862670673", "phone parentheses");
check(normalizeUsPhone("+1 786-267-0673") === "+17862670673", "phone plus one");
check(normalizeUsPhone("1234567890") === null, "phone area code 1 fails");
check(normalizeUsPhone("0782670673") === null, "phone area code 0 fails");
check(isValidAbaRouting("021000021"), "known routing checksum");
check(!isValidAbaRouting("021000022"), "bad routing checksum");
check(ALLOWED_EXTENSIONS.length === 10, "ten extensions");
check(MAX_FILE_BYTES === 10485760, "10 MB constant");
check(MAX_FILES === 10, "10 file constant");

const goodContact = validateContact({
  name: "Ana Lopez",
  email: "ana@example.com",
  phone: "(786) 267-0673",
  serviceType: "Personal Tax Preparation",
  notes: "I need help with a personal return.",
});
check(goodContact.ok && goodContact.value.phone === "+17862670673", "contact happy path");
check(!validateContact({ ...goodContact.value, phone: "(786) 267-0673", email: "nope", notes: "Hi", name: "Ana Lopez", serviceType: "Personal Tax Preparation" }).ok, "contact bad email");
check(!validateContact({ name: "Ana Lopez", email: "ana@example.com", phone: "7862670673", serviceType: "Not a service", notes: "Hi" }).ok, "contact bad service");
check(!validateContact({ name: "A", email: "ana@example.com", phone: "7862670673", serviceType: "Remote Filing", notes: "Hi" }).ok, "contact short name");
for (const service of SERVICE_TYPES) {
  check(validateContact({ name: "Ana Lopez", email: "ana@example.com", phone: "7862670673", serviceType: service, notes: "Hello" }).ok, `service ${service}`);
}

function validRemote(overrides = {}) {
  return {
    referredBy: "Friend",
    taxpayerName: "Ana Lopez",
    ssnLast4: "1234",
    dateOfBirth: "1985-04-12",
    address: "100 Main Street",
    city: "Winston-Salem",
    state: "NC",
    zip: "27101",
    phoneCell: "(786) 267-0673",
    phoneWork: "",
    email: "ana@example.com",
    filingStatus: "SINGLE",
    delinquent: "No",
    marketplaceInsurance: "No",
    form8332: "",
    refundDeposit: "No",
    certification: "YES",
    files: [],
    ...overrides,
  };
}

const happyRemote = validateRemoteFiling(validRemote());
check(happyRemote.ok, "remote happy path");
check(!validateRemoteFiling(validRemote({ certification: "NO" })).ok, "certification no fails");
check(!validateRemoteFiling(validRemote({ certification: "" })).ok, "certification blank fails");
check(validateRemoteFiling(validRemote({ certification: "no" })).fields?.certification, "lowercase no fails closed");
check(!validateRemoteFiling(validRemote({ zip: "2710" })).ok, "short zip fails");
check(!validateRemoteFiling(validRemote({ zip: "27101-1234" })).ok, "zip plus four fails");
check(!validateRemoteFiling(validRemote({ ssnLast4: "12" })).ok, "short ssn fails");
check(!validateRemoteFiling(validRemote({ email: "ana@example" })).ok, "bad email fails");
check(!validateRemoteFiling(validRemote({ dateOfBirth: "2099-01-01" })).ok, "future dob fails");
check(!validateRemoteFiling(validRemote({ dateOfBirth: "2024-02-31" })).ok, "impossible date fails");
check(!validateRemoteFiling(validRemote({ filingStatus: "MARRIED FILING JOINTLY" })).ok, "married without spouse fails");
check(
  validateRemoteFiling(
    validRemote({
      filingStatus: "MARRIED FILING SEPARATELY",
      spouseName: "Luis Lopez",
      spouseDateOfBirth: "1986-01-02",
      spouseSsnLast4: "5678",
    }),
  ).ok,
  "married with spouse passes",
);
check(!validateRemoteFiling(validRemote({ refundDeposit: "Yes" })).ok, "deposit without bank fails");
check(
  validateRemoteFiling(
    validRemote({
      refundDeposit: "Yes",
      routingNumber: "021000021",
      accountNumber: "123456789",
      bankName: "Example Bank",
    }),
  ).ok,
  "deposit with valid bank passes",
);
check(
  !validateRemoteFiling(
    validRemote({
      refundDeposit: "Yes",
      routingNumber: "021000022",
      accountNumber: "123456789",
      bankName: "Example Bank",
    }),
  ).ok,
  "bad routing fails",
);
check(!validateRemoteFiling(validRemote({ dep1Name: "Sam Lopez" })).ok, "partial dependent fails");
check(
  validateRemoteFiling(
    validRemote({
      dep1Name: "Sam Lopez",
      dep1Dob: "2018-06-01",
      dep1Ssn: "4321",
      dep1Relationship: "child",
      dep1Months: "12",
    }),
  ).ok,
  "complete dependent passes",
);
check(
  validateRemoteFiling(
    validRemote({
      dep1Name: "Sam Lopez",
      dep1Dob: "2018-06-01",
      dep1Ssn: "4321",
      dep1Relationship: "child",
      dep1Months: "13",
    }),
  ).fields?.dep1Months,
  "months over 12 fails",
);
const tenMb = validateFiles([{ name: "return.PDF", size: MAX_FILE_BYTES, type: "application/pdf" }]);
check(tenMb.ok && tenMb.files[0].contentType === "application/pdf", "10 MB pdf passes");
check(!validateFiles([{ name: "return.pdf", size: MAX_FILE_BYTES + 1, type: "application/pdf" }]).ok, "over 10 MB fails");
check(!validateFiles([{ name: "virus.exe", size: 20, type: "application/octet-stream" }]).ok, "exe fails");
check(validateFiles([{ name: "photo.HEIC", size: 20, type: "" }]).ok, "heic passes");
check(!validateFiles(Array.from({ length: 11 }, (_, i) => ({ name: `${i}.pdf`, size: 20, type: "application/pdf" }))).ok, "11 files fail");
check(validateFiles(undefined).ok && validateFiles(undefined).files.length === 0, "no files passes");
check(!validateFiles(null).ok, "explicit null file list is invalid");

const complete = validateRemoteComplete({
  submissionId: "RF-20261229-AB12CD",
  folderId: "1a2b3c4d5e6f7g8h9i0",
  folderUrl: "https://drive.google.com/drive/folders/1a2b3c4d5e6f7g8h9i0",
  referredBy: "Friend",
  taxpayerName: "Ana Lopez",
  email: "ana@example.com",
  phoneCell: "+17862670673",
  filingStatus: "SINGLE",
  uploadedCount: 1,
  ssnLast4: "1234",
  routingNumber: "021000021",
});
check(complete.ok && !("ssnLast4" in complete.value) && !("routingNumber" in complete.value), "complete payload drops sensitive fields");
check(!validateRemoteComplete({ ...complete.value, uploadedCount: 11 }).ok, "complete count fails");

const summary = formatSubmissionSummary(happyRemote.value, "RF-20261229-AB12CD", "2026-12-29T00:00:00.000Z");
check(summary.includes("1234") && summary.includes("Ana Lopez"), "drive summary keeps the return details");
const notice = buildNotification({
  submissionId: "RF-20261229-AB12CD",
  link: "https://drive.google.com/drive/folders/1a2b3c4d5e6f7g8h9i0",
});
check(notice.text.split("\n").length === 3, "notification is three lines");
check(!/ssn|routing|account number|date of birth|1234/i.test(notice.text), "notification has no tax details");
check(buildRemoteClientEmail().text === REMOTE_FILING_CONFIRMATION, "client email text is exact");
check(buildContactClientEmail().text.startsWith(CONTACT_CONFIRMATION), "contact email starts with confirmation");
let threw = false;
try {
  buildNotification({ submissionId: "RF-20261229-AB12CD", link: "https://example.com/ssn-file" });
} catch {
  threw = true;
}
check(threw, "notification rejects a sensitive link");

const savedOverride = process.env.TEST_EMAIL_OVERRIDE;
const savedDisabled = process.env.EMAIL_DISABLED;
process.env.TEST_EMAIL_OVERRIDE = "preview@example.com";
const preview = prepareDelivery({
  to: "ramirezlegacyconsulting@gmail.com",
  subject: "New website submission RF-20261229-AB12CD",
  text: notice.text,
});
check(preview.to === "preview@example.com", "preview override recipient");
check(preview.subject.startsWith("[PREVIEW TEST] "), "preview subject prefix");
process.env.EMAIL_DISABLED = "true";
const skipped = await sendEmail({ to: "client@example.com", subject: "Hello", text: REMOTE_FILING_CONFIRMATION });
check(skipped.sent === false && skipped.skipped === true && skipped.preview === true, "disabled email skips sending");
if (savedOverride == null) delete process.env.TEST_EMAIL_OVERRIDE;
else process.env.TEST_EMAIL_OVERRIDE = savedOverride;
if (savedDisabled == null) delete process.env.EMAIL_DISABLED;
else process.env.EMAIL_DISABLED = savedDisabled;

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });
const account = loadServiceAccount({
  GOOGLE_SERVICE_ACCOUNT_EMAIL: "sa@example.iam.gserviceaccount.com",
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: pem.replace(/\n/g, "\\n"),
});
check(account.private_key.includes("\n"), "escaped private key newlines are restored");
const token = createSignedJwt(account, 1_700_000_000);
const [encodedHeader, encodedClaims, signature] = token.split(".");
const verifier = crypto.createVerify("RSA-SHA256");
verifier.update(`${encodedHeader}.${encodedClaims}`);
verifier.end();
check(verifier.verify(publicKey, Buffer.from(signature, "base64url")), "jwt signature verifies");
const claims = JSON.parse(Buffer.from(encodedClaims, "base64url").toString("utf8"));
check(claims.iss === "sa@example.iam.gserviceaccount.com", "jwt issuer");
check(claims.aud === "https://oauth2.googleapis.com/token", "jwt audience");
check(claims.exp === 1_700_000_000 + 3600, "jwt expiry");
check(String(claims.scope).includes("https://www.googleapis.com/auth/drive"), "jwt drive scope");
check(String(claims.scope).includes("https://www.googleapis.com/auth/spreadsheets"), "jwt sheets scope");
const rawJson = JSON.stringify({ client_email: "json@example.iam.gserviceaccount.com", private_key: pem });
const fromJson = loadServiceAccount({ GOOGLE_SERVICE_ACCOUNT_JSON: rawJson });
const fromBase64 = loadServiceAccount({ GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(rawJson).toString("base64") });
check(fromJson.client_email === fromBase64.client_email, "json and base64 service accounts match");
let missing = false;
try {
  loadServiceAccount({});
} catch {
  missing = true;
}
check(missing, "missing service account throws");
check(
  buildFolderName("Ana María López", "RF-20261229-AB12CD", new Date(Date.UTC(2026, 11, 29))) === "2026-12-29_Ana_Maria_Lopez_AB12CD",
  "folder name format",
);
check(/^GT-\d{8}-[A-F0-9]{6}$/.test(createSubmissionId("GT", new Date(Date.UTC(2026, 11, 29)))), "submission id shape");

consumeRateLimit.reset();
const guarded = await guardPost(
  new Request("https://ramirezlegacyconsulting.com/.netlify/functions/contact", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ company_website: "", _startedAt: Date.now() - 5000 }),
  }),
  {},
  { bucket: "verify" },
);
check(!guarded.errorResponse && guarded.body._startedAt, "guard accepts a normal post");
const tooFast = await guardPost(
  new Request("https://ramirezlegacyconsulting.com/.netlify/functions/contact", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ company_website: "", _startedAt: Date.now() }),
  }),
  {},
  { bucket: "verify-fast" },
);
check(tooFast.errorResponse && tooFast.errorResponse.status === 400, "guard blocks a fast post");
const spam = await guardPost(
  new Request("https://ramirezlegacyconsulting.com/.netlify/functions/contact", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ company_website: "http://spam.test", _startedAt: Date.now() - 5000 }),
  }),
  {},
  { bucket: "verify-spam" },
);
check(spam.errorResponse && spam.errorResponse.status === 400, "guard blocks honeypot");
const wrongMethod = await guardPost(new Request("https://ramirezlegacyconsulting.com/", { method: "GET" }), {}, { bucket: "verify-get" });
check(wrongMethod.errorResponse && wrongMethod.errorResponse.status === 405, "guard blocks GET");

for (const file of ["contact.html", "remote-filing.html"]) {
  const html = read(file);
  check(/<form [^>]*method="post"/.test(html) && /type="submit" disabled/.test(html), file + " safe before scripts load");
}
order(remote, ["Provider's Name", "Provider's SSN/EIN", "Provider's Address", "Amount Paid to Provider"], "childcare fields");
check(!validateContact({ ...goodContact.value, notes: {} }).ok, "notes must be text");
check(!validateContact({ ...goodContact.value, email: "bad..email@example.com" }).ok, "invalid email dots");
check(!normalizeUsPhone("abc7862670673"), "phone rejects letters");
check(!isValidAbaRouting("000000000"), "zero routing number");
for (const changes of [
  { providerName: "Daycare", providerTaxId: "abc" },
  { providerName: "Daycare", amountPaid: "1,2" },
  { refundDeposit: "Yes", bankName: "Bank", routingNumber: "021000021", accountNumber: "123a45" },
  { certification: ["YES"] },
  { files: [{ name: "doc.pdf", size: 1.5 }] },
  { files: [{ name: "doc.pdf", size: 10, type: "text/html" }] },
]) check(!validateRemoteFiling(validRemote(changes)).ok, "reject malformed remote " + Object.keys(changes).at(-1));
check(!validateRemoteComplete({ ...complete.value, uploadedCount: null }).ok, "count must be numeric");
check(!validateRemoteComplete({ ...complete.value, folderUrl: complete.value.folderUrl + "?extra" }).ok, "canonical folder only");

// Exercise the actual Netlify Request/Response handlers without network or live credentials.
const originalFetch = globalThis.fetch;
const originalEnv = process.env;
const origin = "https://example.test";
const folderId = complete.value.folderId;
const location = "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=mock";
const rows = [];
const mail = [];
const files = [];
let folder;
let record;
async function submit(handler, body) {
  const request = new Request(origin + "/", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, company_website: "", _startedAt: Date.now() - 3000 }),
  });
  const response = await handler(request, { ip: "192.0.2.1" });
  check(response.headers.get("cache-control") === "no-store", "uncached function response");
  return { status: response.status, ...await response.json() };
}
try {
  process.env = {
    GOOGLE_SERVICE_ACCOUNT_JSON: rawJson, GOOGLE_SHEETS_ID: "sheet",
    GOOGLE_DRIVE_REMOTE_FILING_FOLDER_ID: "parent", RESEND_API_KEY: "fake",
    RESEND_FROM: "from@example.test", TEST_EMAIL_OVERRIDE: "preview@example.test",
  };
  Object.assign(process.env, {
    GOOGLE_OAUTH_CLIENT_ID: "test-client",
    GOOGLE_OAUTH_CLIENT_SECRET: "secret+&",
    GOOGLE_OAUTH_REFRESH_TOKEN: "refresh/token",
  });
  let exchanges = 0;
  globalThis.fetch = async (url, options) => {
    exchanges++;
    check(url === "https://oauth2.googleapis.com/token" && options.method === "POST", "OAuth token endpoint");
    check(options.headers["Content-Type"] === "application/x-www-form-urlencoded", "OAuth form encoding");
    const form = new URLSearchParams(options.body.toString());
    check(form.get("grant_type") === "refresh_token" && !form.has("assertion"), "OAuth takes precedence");
    check(form.get("client_id") === "test-client" && form.get("client_secret") === "secret+&" &&
      form.get("refresh_token") === "refresh/token", "OAuth refresh credentials");
    return Response.json({ access_token: "oauth-access", expires_in: 3600 });
  };
  check(await getAccessToken() === "oauth-access", "OAuth token exchange");
  check(await getAccessToken() === "oauth-access" && exchanges === 1, "OAuth access token cached");
  clearAccessTokenCache();
  delete process.env.GOOGLE_OAUTH_REFRESH_TOKEN;

  globalThis.fetch = async (url, options) => {
    const target = new URL(url);
    if (target.host === "oauth2.googleapis.com") {
      check(options.body.has("assertion"), "incomplete OAuth credentials fall back to service account");
      return Response.json({ access_token: "fake" });
    }
    if (target.host === "sheets.googleapis.com") {
      rows.push(JSON.parse(options.body).values[0]);
      return Response.json({});
    }
    if (target.host === "api.resend.com") {
      mail.push(JSON.parse(options.body));
      return Response.json({});
    }
    if (target.searchParams.get("uploadType") === "resumable") {
      check(options.headers.get("origin") === origin, "session receives browser origin");
      check(options.headers.get("x-upload-content-length") === "10", "session length");
      check(options.headers.get("x-upload-content-type") === "application/pdf", "session MIME");
      check(JSON.parse(options.body).parents[0] === folderId, "upload restricted to folder");
      return new Response(null, { headers: { location } });
    }
    if (target.searchParams.get("uploadType") === "multipart") {
      const parts = options.body.toString().split("\r\n\r\n");
      const meta = JSON.parse(parts[1].split("\r\n")[0]);
      if (meta.name === "submission-data.json") record = JSON.parse(parts[2].split("\r\n--")[0]);
      files.push({ id: meta.name, name: meta.name });
      return Response.json(meta);
    }
    if (target.searchParams.has("q")) return Response.json({ files });
    if (target.searchParams.get("alt") === "media") return Response.json(record);
    if (options.method === "POST") folder = { ...JSON.parse(options.body), id: folderId };
    return Response.json(folder);
  };
  for (const handler of [contactHandler, initHandler, completeHandler]) {
    check((await submit(handler, {})).status === 400, "reject invalid function payload");
    check((await handler(new Request(origin))).status === 405, "function requires POST");
  }
  const inquiry = await submit(contactHandler, goodContact.value);
  check(inquiry.ok && rows[0]?.length === 8, "contact row saved");
  const init = await submit(initHandler, validRemote({ files: [{ name: "doc.pdf", size: 10 }] }));
  check(init.ok && init.uploads[0].uploadUrl === location && record.ssnLast4 === "1234", "init stores record and returns session");
  const finish = { ...complete.value, submissionId: init.submissionId };
  check((await submit(completeHandler, finish)).status === 409, "missing upload blocks completion");
  files.push({ name: "doc.pdf", size: "10", mimeType: "application/pdf" });
  check((await submit(completeHandler, { ...finish, email: "changed@example.com" })).status === 400, "reject changed recipient");
  const done = await submit(completeHandler, finish);
  check(done.ok && done.message === REMOTE_FILING_CONFIRMATION, "remote confirmation");
  check((await submit(completeHandler, finish)).ok && rows.length === 2 && rows[1].length === 10, "repeat completion avoids duplicate row");
  check(mail.length === 4 && mail.every((m) => m.to[0] === "preview@example.test") &&
    mail.some((m) => m.text === REMOTE_FILING_CONFIRMATION), "preview deliveries and exact remote email");
} finally {
  globalThis.fetch = originalFetch;
  process.env = originalEnv;
  clearAccessTokenCache();
}

const referenced = new Set();
for (const file of Object.keys(pages)) {
  const html = read(file);
  for (const match of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    const url = match[1].split("#")[0].split("?")[0];
    if (url.startsWith("/images/") || url.startsWith("/js/") || url === "/styles.css" || url === "/favicon.ico" || url === "/site.webmanifest") {
      referenced.add(url);
    }
  }
}
for (const url of referenced) {
  const local = url === "/favicon.ico" ? "favicon.ico" : url.slice(1);
  check(existsSync(join(root, local)), `asset ${url} exists`);
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:\n`);
  for (const failure of failures) console.error(`- ${failure}`);
  console.error(`\n${passed} checks passed.`);
  process.exit(1);
}

console.log(`${passed} checks passed.`);
