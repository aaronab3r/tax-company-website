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
import vm from "node:vm";
import { CONTACT_CONFIRMATION, REMOTE_FILING_CONFIRMATION } from "../netlify/functions/_lib/apps-script.mjs";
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
    if (["node_modules", ".git", ".netlify"].includes(name)) continue;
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
  "mailto:ramirezlegacyconsulting@gmail.com",
  "tel:+17862670673",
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
  "Bring your tax questions to a consultation.",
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
  const footer = decode(raw.slice(footerStart, raw.indexOf("</footer>", footerStart)));
  order(footer, footerNeedles, `${file} footer`);
  const contactText = footer.match(/<div class="footer-contact">([\s\S]*?)<\/div>/)?.[1]
    .replace(/<[^>]+>/g, "").trim().replace(/\s+/g, " ");
  check(contactText === "ramirezlegacyconsulting@gmail.com (786) 267-0673", `${file} contact details only`);
  check(!/Serving individuals|<address|\b\d+\s+(?:[\w.-]+\s+){1,6}(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|way|court|ct)\b/i.test(footer),
    `${file} footer excludes service paragraph and street address`);
  check(raw.includes('target="_blank"'), `${file} opens schedule in a new tab`);
  check(raw.includes('rel="noopener noreferrer"'), `${file} uses noopener`);
  check(!raw.includes("[CONFIRM") && !text.includes("[CONFIRM"), `${file} has no CONFIRM placeholder`);
  check(!raw.includes("[AARON") && !text.includes("[AARON"), `${file} has no AARON placeholder`);
}

const home = decode(read("index.html"));
check(home.includes("TAX SERVICES MADE SIMPLE") || home.includes("Tax Services Made Simple"), "home eyebrow");
const hero = home.match(/<section class="hero">([\s\S]*?)<\/section>/)?.[1] || "";
check(hero.includes("<h1>Your Trusted Tax Team</h1>"), "home heading");
check(!/info-(band|grid|card)|Simple\. Reliable\. Experienced\./.test(home) &&
  /<\/section>\s*<section class="section section-gray">\s*<div class="container">\s*<div class="section-head">\s*<h2>More Than Just Taxes/.test(home.slice(home.indexOf(hero) + hero.length)),
  "services follow hero directly");
const checklist = home.match(/<h2>Why People Choose Us<\/h2>\s*<ul class="check-list">([\s\S]*?)<\/ul>/)?.[1] || "";
check((home.match(/15\+? years/gi) || []).length === 1, "one home experience claim");
check(
  home.includes(
    "Whether you are filing your first return or managing payroll for a growing business, we will help you get organized and answer your questions along the way.",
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
  "Help in English and Spanish",
  "Appointments in Person, by Phone, or on Zoom",
]) {
  check(checklist.includes(item), `why checklist ${item}`);
}
check(home.includes("Ready to File Your Taxes?"), "home closing heading");
check(home.includes("BOOK YOUR TAX APPOINTMENT TODAY"), "home closing button");
check(!/testimonial/i.test(home), "home has no testimonials");

const about = decode(read("about.html")).replaceAll("&nbsp;", " ");
check(about.includes("ABOUT US"), "about banner");
check(about.includes('<main id="main" class="about-page">'), "about typography scoped to main");
check(about.includes('<h2 class="about-intro"><span>A Trusted Partner for Individuals</span> <span>and Small Businesses</span></h2>'), "about subheading line break");
check(
  about.includes(
    "We bring more than 15 years of experience to our work preparing tax returns and keeping accurate books for families and small business owners.",
  ),
  "about paragraph 1",
);
check(
  about.includes(
    "We start by asking what has changed since your last return. A new job, a growing family, or a first employee can change which records you need.",
  ),
  "about paragraph 2",
);
check(
  about.includes(
    "Together, we review the numbers and discuss how to plan for the year ahead.",
  ),
  "about paragraph 3",
);
check(about.includes("Our Core Values"), "core values");
check(about.includes("Accuracy & Integrity"), "value 1 title");
check(about.includes("Careful, honest work on every return, report, and recommendation."), "value 1 text");
check(about.includes("Family First"), "value 2 title");
check(
  about.includes("We treat clients with patience and respect, and we explain things in plain language."),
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
const accounting = services.match(/<section[^>]*id="accounting-bookkeeping"[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? "";
check(accounting.includes("We organize your transactions each month so you can see where your money goes."), "bookkeeping description");
check(accounting.includes('src="/images/photos/service-bookkeeping.jpg"'), "bookkeeping photo");
check(accounting.includes('href="/contact?service=Accounting%20%26%20Bookkeeping">TALK TO AN ACCOUNTING SPECIALIST</a>'), "bookkeeping contact link");
check(!/What to Bring|Business tax identification number|Business banking information|Previous records/i.test(accounting), "no duplicate bookkeeping checklist");
const includesList = accounting.match(/>Includes<\/h3>\s*<ul[^>]*>([\s\S]*?)<\/ul>/)?.[1] ?? "";
check((includesList.match(/<li>/g) ?? []).length === 4, "four bookkeeping items");
for (const item of ["Monthly transaction tracking", "Financial reports", "QuickBooks setup support", "Year-end profit and loss summaries"]) {
  check(includesList.includes(item), `bookkeeping includes ${item}`);
}
check(services.includes("We do not promise an approval or a processing time."), "itin does not promise approval");
check(services.includes("Not Sure Which Service You Need?"), "services closing");

const bring = decode(read("what-to-bring.html"));
check(bring.includes("What to Bring to Your Tax Appointment"), "what to bring heading");
for (const item of [
  "Photo identification for you and your spouse",
  "Social Security cards for you, your spouse, and dependents",
  "W-2 forms from all employers",
  "1099-NEC or 1099-MISC for contract work",
  "Mortgage interest statement, Form 1098",
  "Profit and loss statement",
  "Hours worked and pay rates",
  "Chart of accounts, if available",
  "EIN letter",
  "Let us know what you need notarized so we can confirm what to bring.",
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
  "How do I send my documents securely?",
  "What happens after I submit the Remote Filing form?",
  "Do you offer notary services?",
  "Contact us before filing. Do not file with missing income forms if you can avoid it. We will tell you your options, which may include asking the employer or payer for a copy, checking what records are available, or waiting for the correct form so your return is accurate.",
  "It depends on how complete your documents are and how complex your return is. Once we have everything we need, most straightforward personal returns are prepared within a few business days. Business returns, bookkeeping cleanup, or missing documents can take longer. We will tell you if we need anything else.",
  "Yes. Bookkeeping and payroll are available year-round, not only during tax season, so your records stay ready before deadlines.",
  "After you submit the Remote Filing form, you will get a confirmation. We review your information and contact you within 1 to 2 business days. If documents are missing, we will let you know what we still need.",
  'href="/what-to-bring"',
  "a choice of an in-person meeting, a Zoom call, or a phone call",
];
for (const bit of faqBits) check(faq.includes(bit), `faq contains ${bit.slice(0, 48)}`);
check((faq.match(/<details/g) || []).length === 11, "faq has 11 accordion items");

const remote = decode(read("remote-filing.html"));
check(remote.includes("Please provide accurate information in each field that applies to you."), "remote intro");
check(remote.includes("Complete the form."), "remote step 1");
check(remote.includes("Upload your documents."), "remote step 2");
check(remote.includes("We will contact you."), "remote step 3");
check(remote.includes("Referred By"), "referred by");
check(remote.includes("Taxpayer Name"), "taxpayer name");
check(remote.includes("Last four digits of your Social Security number"), "ssn label");
check(remote.includes("Last four digits of your spouse’s Social Security number"), "spouse ssn label");
check(remote.includes("Mobile Phone"), "cell phone label");
check(remote.includes("Work Phone"), "work phone label");
check(remote.includes('Do you have health insurance through the Marketplace ("ObamaCare")? If so, please provide Form 1095-A.'), "marketplace question");
check(remote.includes("Are you or your spouse behind on child support, student loan payments, taxes owed to the IRS, or other federal loan payments?"), "delinquent question");
check(remote.includes("List your dependents from youngest to oldest."), "dependents note");
check(remote.includes("Name of the first dependent (First, Middle Initial, Last)"), "dependent 1");
check(remote.includes("Name of the second dependent (First, Middle Initial, Last)"), "dependent 2");
check(remote.includes("Name of the third dependent (First, Middle Initial, Last)"), "dependent 3");
check(remote.includes("Last four digits of the dependent's Social Security number"), "dependent ssn");
check(remote.includes("How many months did this dependent live in your home?"), "months label");
check(
  remote.includes(
    "If applicable, do you have Form 8332 or a similar statement from the custodial parent releasing the claim to the child’s exemption?",
  ),
  "form 8332",
);
check(remote.includes("Provider's Name"), "provider name");
check(remote.includes("Provider's SSN or EIN"), "provider tax id");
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
check(contact.includes("Tell us how we can help, and we will follow up with you."), "contact intro");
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
  const banner = page.match(/<p class="draft-banner">([\s\S]*?)<\/p>/)?.[1] || "";
  check(banner.includes("DRAFT") && banner.includes("Aaron and Andrea") && !banner.includes("@"),
    `${file} has a draft review banner without email addresses`);
}

const repositoryFiles = walk(root);
const blockedAccounts = [
  "aaron" + "aber3@gmail.com",
  "aaron" + "thegoat192@gmail.com",
  "andrea" + "ramirez1403",
];
for (const file of repositoryFiles) {
  const contents = readFileSync(file, "utf8").toLowerCase();
  check(!blockedAccounts.some(account => contents.includes(account)), `${relative(root, file)} excludes personal accounts`);
  if (/\.html?$/i.test(file)) {
    const html = decode(contents);
    check(!/se\s+habla\s+español|\bthru\b/i.test(html), `${file} uses approved wording`);
    const mentions = html.match(/spanish|español|bilingual/gi) || [];
    check(mentions.length === Number(file === join(root, "index.html")), `${file} language mentions`);
    check((html.match(/15\+? years/g) || []).length <= 2, `${file} limits experience claims`);
  }
}

const scannedFiles = repositoryFiles.filter((file) => file !== fileURLToPath(import.meta.url));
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
check(/\.about-page\s*\{[^}]*font-size: 1\.125rem;[^}]*line-height: 1\.7;/.test(css), "larger about body copy");
check(/\.about-page \.section h2\s*\{[^}]*font-size: clamp[^}]*font-weight: 700;[^}]*text-wrap: balance;/.test(css), "responsive about section headings");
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
check(!pkg.dependencies?.nodemailer, "no SMTP dependency");
const docs = read("docs/BACKEND_SETUP.md");
for (const name of ["APPS_SCRIPT_URL", "APPS_SCRIPT_SHARED_SECRET"]) {
  check(docs.includes(name), "docs name " + name);
}
check(docs.includes("ramirezlegacyconsulting@gmail.com"), "docs identify the business account");
check(docs.includes(REMOTE_FILING_CONFIRMATION), "docs include confirmation sentence");

for (const file of scannedFiles) {
  if (!/\.(html|css|js|mjs|md|json|toml)$/.test(file)) continue;
  if (file.startsWith(join(root, ".build-spec", "/"))) continue;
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
order(remote, ["Provider's Name", "Provider's SSN or EIN", "Provider's Address", "Amount Paid to Provider"], "childcare fields");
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
const endpoint = "https://script.google.com/macros/s/example/exec";
const staffEmail = "ramirezlegacyconsulting@gmail.com";
const folderId = complete.value.folderId;
const rows = [], mail = [], files = [];
const cache = new Map();
const folder = {
  getId: () => folderId,
  getUrl: () => "https://drive.google.com/drive/folders/" + folderId,
  isTrashed: () => false,
  getParents: () => ({ next: () => ({ getId: () => "parent" }) }),
  createFolder: () => folder,
  createFile(name, text) {
    const id = String(files.length);
    const file = { getId: () => id, getName: () => name.name || name, getSize: () => name.size, text };
    files.push(file);
    return file;
  },
  getFilesByName: name => ({ hasNext: () => files.some(file => file.getName() === name) }),
  getFiles() {
    let i = 0;
    return { hasNext: () => i < files.length, next: () => files[i++] };
  },
};
const sandbox = {
  Session: { getEffectiveUser: () => ({ getEmail: () => staffEmail }) },
  ContentService: { MimeType: { JSON: "json" }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) },
  PropertiesService: { getScriptProperties: () => ({ getProperties: () => ({
    ROOT_FOLDER_ID: "root", REMOTE_FILING_FOLDER_ID: "parent", SPREADSHEET_ID: "book",
  }) }) },
  DriveApp: { getFolderById: () => folder },
  SpreadsheetApp: { flush() {}, openById: () => ({
    getUrl: () => "https://docs.google.com/spreadsheets/d/book",
    getSheetByName: () => ({ appendRow: row => rows.push(row) }),
  }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({
    put: (key, value) => cache.set(key, value), get: key => cache.get(key) ?? null, remove: key => cache.delete(key),
  }) },
  ScriptApp: { getService: () => ({ getUrl: () => endpoint }) },
  Utilities: { getUuid: () => crypto.randomUUID(), base64Decode: value => Buffer.from(value, "base64"),
    newBlob: (bytes, type, name) => ({ name, size: bytes.length }) },
  MailApp: { sendEmail: (to, subject, body) => mail.push({ to, subject, body }) },
};
const source = read("apps-script/Code.gs");
for (const needle of ["function setupStorage", "function doPost", "contact", "remote_filing_init",
  "remote_filing_upload", "remote_filing_complete", REMOTE_FILING_CONFIRMATION, staffEmail,
  'const SHARED_SECRET = "__REPLACE_WITH_SHARED_SECRET__";']) check(source.includes(needle), "Apps Script " + needle);
const secret = crypto.randomUUID();
const run = code => vm.runInNewContext(code + "\ndoPost", { ...sandbox });
const configuredSource = source.replace("__REPLACE_WITH_SHARED_SECRET__", secret);
const wrongAccount = vm.runInNewContext(configuredSource + "\ndoPost", {
  ...sandbox, Session: { getEffectiveUser: () => ({ getEmail: () => "other@example.com" }) },
});
check(!wrongAccount({ postData: { contents: JSON.stringify({
  ...goodContact.value, action: "contact", sharedSecret: secret,
}) } }).ok && !rows.length && !mail.length, "wrong deployment account cannot store or email submissions");
const post = run(configuredSource);
const invoke = payload => post({ postData: { contents: JSON.stringify(payload) } });
check(!run(source)({ postData: { contents: JSON.stringify({ action: "contact", sharedSecret: "__REPLACE_WITH_SHARED_SECRET__" }) } }).ok, "placeholder blocked");
check(!invoke({ action: "contact", sharedSecret: "wrong" }).ok && !rows.length, "invalid secret blocked");

async function submit(handler, body, headers = {}) {
  const response = await handler(new Request("https://example.test/", {
    method: "POST", headers, body: JSON.stringify({ _startedAt: Date.now() - 5000, ...body }),
  }), { ip: "192.0.2.1" });
  check(response.headers.get("cache-control") === "no-store", "uncached function response");
  return { status: response.status, expired: response.headers.get("X-Upload-Expired"), ...await response.json() };
}

try {
  process.env = { APPS_SCRIPT_SHARED_SECRET: secret };
  const handlers = [[contactHandler, goodContact.value], [initHandler, validRemote()], [completeHandler, complete.value]];
  for (const [handler, body] of handlers) {
    consumeRateLimit.reset();
    delete process.env.APPS_SCRIPT_URL;
    for (const failure of ["unset", "network", "http", "invalid", "rejected"]) {
      if (failure !== "unset") process.env.APPS_SCRIPT_URL = endpoint;
      globalThis.fetch = async () => {
        if (failure === "http") return new Response("", { status: 502 });
        if (failure === "invalid") return new Response("invalid");
        if (failure === "rejected") return Response.json({ ok: false });
        throw new Error("offline");
      };
      const result = await submit(handler, body);
      check(result.status === 503 && result.ok === false && result.fallback === true &&
        result.error === "Online submissions are being set up. Please call (786) 267-0673 or email ramirezlegacyconsulting@gmail.com.",
        handler.name + " fallback " + failure);
    }
    check((await submit(handler, { ...body, company_website: "spam" })).status === 400, "honeypot " + handler.name);
    check((await submit(handler, { ...body, _startedAt: Date.now() })).status === 400, "timing " + handler.name);
    consumeRateLimit.reset();
    for (let i = 0; i < 9; i++) check((await submit(handler, {})).status === (i < 8 ? 400 : 429), "validation and rate " + handler.name);
  }
  consumeRateLimit.reset();
  globalThis.fetch = async () => Response.json({ ok: false, expired: true });
  const expired = await submit(completeHandler, complete.value);
  check(expired.status === 503 && expired.expired === "true" && expired.fallback, "expired session can restart");
  const pdf = { name: "doc.pdf", size: 3, type: "application/pdf" };
  for (const list of [Array(11).fill(pdf), [{ ...pdf, size: MAX_FILE_BYTES + 1 }], [{ ...pdf, name: "bad.exe" }]]) {
    check((await submit(initHandler, validRemote({ files: list }))).status === 400, "init blocks invalid metadata");
  }
  globalThis.fetch = async (url, options) => {
    const payload = JSON.parse(options.body);
    check(url === endpoint && options.redirect === "follow" && payload.sharedSecret === secret, "authenticated forwarding");
    check(!("testMode" in payload) && !("testEmailOverride" in payload), "no routing overrides forwarded");
    return Response.json(invoke(payload));
  };
  const inquiry = await submit(contactHandler, goodContact.value, { "X-Test-Mode": "true" });
  check(inquiry.ok && rows[0].length === 8, "contact delivery");
  const init = await submit(initHandler, validRemote({ files: [pdf], testMode: "true" }));
  check(init.ok && init.expectedCount === 1 && init.uploadEndpoint === endpoint && !JSON.stringify(init).includes(secret), "init response");
  check(files.length === 2 && !files.some(file => file.text.includes(secret)), "private records omit secret");
  const finish = { submissionId: init.submissionId, folderId, uploadedCount: 1 };
  check((await submit(completeHandler, finish)).status === 503, "missing file blocks completion");
  const upload = { action: "remote_filing_upload", submissionId: init.submissionId, uploadToken: init.uploadToken,
    index: 0, name: pdf.name, mimeType: pdf.type, size: 3, contentBase64: "YWJj" };
  for (const change of [{ index: 1 }, { submissionId: "other" }, { uploadToken: "wrong" }, { contentBase64: "YQ==" }, { name: "bad.exe" }])
    check(!invoke({ ...upload, ...change }).ok, "upload rejects " + Object.keys(change)[0]);
  check(invoke(upload).ok && invoke(upload).ok && files.length === 3, "one upload per index");
  const done = await submit(completeHandler, finish);
  check(done.ok && done.message === REMOTE_FILING_CONFIRMATION && !invoke(upload).ok, "completion consumes token");
  check((await submit(completeHandler, finish)).ok && rows.length === 2 && rows[1].length === 10, "idempotent completion");
  check(mail.length === 4 && mail.every(m => m.to === staffEmail) &&
    mail[3].body === REMOTE_FILING_CONFIRMATION, "business-only delivery and exact confirmation");
  check(!JSON.stringify([mail, rows[1]]).includes("1985-04-12") && !mail[2].body.includes("Ana Lopez"), "minimal notifications");
  check(mail[1].body === CONTACT_CONFIRMATION && mail[0].body.split("\n").length === 3 &&
    mail[2].body.split("\n").length === 3, "minimal staff notices and contact confirmation");
  const production = await submit(contactHandler, {
    ...goodContact.value, testMode: true, testEmailOverride: "other@example.com",
  });
  check(production.ok && mail.length === 6 && mail.every(m => m.to === staffEmail),
    "untrusted form fields cannot redirect mail");
} finally {
  globalThis.fetch = originalFetch;
  process.env = originalEnv;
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
