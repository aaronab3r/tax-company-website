const nav = document.querySelector("#site-nav");
const toggle = document.querySelector(".menu-toggle");
const servicesLink = document.querySelector('[data-nav="services"]');
const servicesItem = servicesLink ? servicesLink.closest(".has-sub") : null;
const mobileQuery = window.matchMedia("(max-width: 1100px)");

function setMenu(open) {
  if (!nav || !toggle) return;
  if (!open) {
    servicesItem?.classList.remove("is-open");
    servicesLink?.setAttribute("aria-expanded", "false");
  }
  nav.classList.toggle("is-open", open);
  toggle.setAttribute("aria-expanded", open ? "true" : "false");
  toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  document.body.classList.toggle("nav-open", open);
}

mobileQuery.addEventListener("change", () => setMenu(false));

toggle?.addEventListener("click", () => {
  setMenu(!nav.classList.contains("is-open"));
});

servicesLink?.addEventListener("click", (event) => {
  if (!mobileQuery.matches || !nav.classList.contains("is-open")) return;
  const expanded = servicesLink.getAttribute("aria-expanded") === "true";
  if (!expanded) {
    event.preventDefault();
    servicesLink.setAttribute("aria-expanded", "true");
    servicesItem.classList.add("is-open");
  }
});

document.addEventListener("click", (event) => {
  if (servicesItem && !servicesItem.contains(event.target)) {
    servicesItem.classList.remove("is-open");
    servicesLink?.setAttribute("aria-expanded", "false");
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && nav?.classList.contains("is-open")) {
    setMenu(false);
    toggle?.focus();
  }
});

nav?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    if (!mobileQuery.matches || !nav.classList.contains("is-open")) return;
    if (link === servicesLink && servicesLink.getAttribute("aria-expanded") !== "true") return;
    if (link === servicesLink) return;
    setMenu(false);
  });
});

const current = document.querySelector(`.nav-list > li > a[data-nav="${document.body.dataset.page}"]`);
if (current) current.setAttribute("aria-current", "page");

document.querySelectorAll('input[name="_startedAt"]').forEach((input) => {
  if (!input.value) input.value = String(Date.now());
});
