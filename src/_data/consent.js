// Email sign-up progress, recounted on every build (every publish).
//
// count = homes with an online sign-up (Netlify form "email-consent", one per
//         address on the HOA list) + site.json email_consent.paper_count
//
// Needs the NETLIFY_FORMS_TOKEN environment variable (a Netlify personal access
// token, Builds scope) to read the form submissions. Without it, or if Netlify
// can't be reached, the page falls back to the hand-typed email_consent.count.
// Only the total is published; never which homes signed up.
import { readFile } from "node:fs/promises";

const API = "https://api.netlify.com/api/v1";
const norm = (s) => String(s || "").split(",")[0].replace(/\s+/g, " ").trim().toLowerCase();

async function readJSON(file) {
  return JSON.parse(await readFile(new URL(file, import.meta.url), "utf8"));
}

async function api(path, token) {
  const res = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Netlify API ${res.status} on ${path.split("?")[0]}`);
  return res.json();
}

export async function countOnline({ token, siteId, homes }) {
  const forms = await api(`/sites/${siteId}/forms`, token);
  const form = forms.find((f) => f.name === "email-consent");
  if (!form) return 0;
  const seen = new Set();
  for (let page = 1; page <= 50; page++) {
    const subs = await api(`/forms/${form.id}/submissions?per_page=100&page=${page}`, token);
    for (const s of subs) {
      const a = norm(s.data?.property_address);
      if (homes.has(a)) seen.add(a);
    }
    if (subs.length < 100) break;
  }
  return seen.size;
}

export default async function () {
  const site = await readJSON("./site.json");
  const ec = site.email_consent;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

  const token = process.env.NETLIFY_FORMS_TOKEN;
  const siteId = process.env.SITE_ID;
  if (token && siteId) {
    try {
      const homes = new Set((await readJSON("./hoa_addresses.json")).map(norm));
      const online = await countOnline({ token, siteId, homes });
      const paper = Number(ec.paper_count) || 0;
      console.log(`[consent] ${online} online + ${paper} paper`);
      return { ...ec, count: Math.min(online + paper, ec.total), updated: today, auto: true };
    } catch (err) {
      console.warn(`[consent] Couldn't count sign-ups (${err.message}); using the typed-in count.`);
    }
  }
  return { ...ec, auto: false };
}
