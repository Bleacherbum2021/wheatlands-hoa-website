// Weekly email sign-up report.
//
// Every Monday at 8 AM Central (14:00 UTC; 9 AM during daylight time) this
// emails an Excel file with two sheets:
//   "This week"    sign-ups received in the last 7 days
//   "All sign-ups" every sign-up so far (the master list)
//
// Environment variables (Netlify > Project configuration > Environment
// variables, scope Functions; mark the keys secret):
//   NETLIFY_FORMS_TOKEN  Netlify personal access token (reads the form)
//   RESEND_API_KEY       Resend API key (sends the email)
//   CONSENT_REPORT_TO    who gets it, comma-separated
//   CONSENT_REPORT_FROM  optional sender, default
//                        "Wheatlands HOA <noreply@wheatlandshoa.org>"
//
// Runs only on the published site. To send one now: Netlify > Logs >
// Functions > email-consent-weekly > Run now.
// The spreadsheet holds owners' contact details: it goes by email only and is
// never saved to the site or the repository.
import { createRequire } from "node:module";
import ExcelJS from "exceljs";

const require = createRequire(import.meta.url);
const addresses = require("../../src/_data/hoa_addresses.json");

const SITE_ID = "21ac6918-e487-4485-ba18-defaca57b937";
const API = "https://api.netlify.com/api/v1";
const TZ = "America/Chicago";
const GOAL = 744;
const TOTAL = 991;

const norm = (s) => String(s || "").split(",")[0].replace(/\s+/g, " ").trim().toLowerCase();
const homes = new Set(addresses.map(norm));
const fmtDate = (d, opts) => new Date(d).toLocaleString("en-US", { timeZone: TZ, ...opts });

async function api(path, token) {
  const res = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Netlify API ${res.status} on ${path.split("?")[0]}`);
  return res.json();
}

async function allSubmissions(token, siteId) {
  const forms = await api(`/sites/${siteId}/forms`, token);
  const form = forms.find((f) => f.name === "email-consent");
  if (!form) return [];
  const out = [];
  for (let page = 1; page <= 50; page++) {
    const subs = await api(`/forms/${form.id}/submissions?per_page=100&page=${page}`, token);
    out.push(...subs);
    if (subs.length < 100) break;
  }
  return out.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

const COLUMNS = [
  { header: "Received", key: "received", width: 20 },
  { header: "Property address", key: "address", width: 26 },
  { header: "Owner name(s)", key: "owners", width: 28 },
  { header: "Email", key: "email", width: 32 },
  { header: "Email notices", key: "notices", width: 14 },
  { header: "Online voting", key: "voting", width: 14 },
  { header: "Signature", key: "signature", width: 24 },
  { header: "Date signed", key: "signed", width: 18 },
  { header: "Daytime phone", key: "phone", width: 16 },
  { header: "Mailing address", key: "mailing", width: 30 },
  { header: "Fax", key: "fax", width: 14 },
  { header: "Check", key: "check", width: 40 },
];

// One row per submission. Later sign-ups for a home already on the list are
// marked, and so are addresses not on the HOA list.
export function toRows(subs) {
  const seen = new Map();
  return subs.map((s) => {
    const d = s.data || {};
    const key = norm(d.property_address);
    const notes = [];
    if (!homes.has(key)) notes.push("Address not on the HOA list");
    if (seen.has(key)) notes.push(`Repeat: home already signed up ${seen.get(key)}`);
    const received = fmtDate(s.created_at, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    if (!seen.has(key)) seen.set(key, fmtDate(s.created_at, { month: "short", day: "numeric", year: "numeric" }));
    return {
      at: new Date(s.created_at),
      home: homes.has(key) ? key : null,
      received,
      address: String(d.property_address || ""),
      owners: String(d.owner_names || ""),
      email: String(d.email || ""),
      notices: d.consent_electronic_notice ? "Yes" : "No",
      voting: d.consent_electronic_voting ? "Yes" : "No",
      signature: String(d.signature || ""),
      signed: String(d.signed_date || ""),
      phone: String(d.daytime_phone || ""),
      mailing: String(d.mailing_address || ""),
      fax: String(d.fax || ""),
      check: notes.join("; "),
    };
  });
}

function addSheet(wb, name, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = COLUMNS;
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1E8D2" } };
  // Everything goes in as plain text, so nothing typed into the form can run as a formula.
  for (const r of rows) ws.addRow(COLUMNS.map((c) => r[c.key]));
  ws.autoFilter = { from: "A1", to: { row: 1, column: COLUMNS.length } };
  return ws;
}

export async function buildReport(subs, now = new Date()) {
  const rows = toRows(subs);
  const since = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
  const week = rows.filter((r) => r.at >= since);
  const homesTotal = new Set(rows.map((r) => r.home).filter(Boolean)).size;
  const homesWeek = week.filter((r) => r.home && !r.check.includes("Repeat")).length;

  const wb = new ExcelJS.Workbook();
  wb.creator = "wheatlandshoa.org";
  addSheet(wb, "This week", week);
  addSheet(wb, "All sign-ups", rows);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());

  const day = (d, o) => fmtDate(d, { month: "long", day: "numeric", ...o });
  const range = `${day(since)} – ${day(now, { year: "numeric" })}`;
  const flagged = week.filter((r) => r.check).length;
  const text = [
    `Email sign-ups, ${range}`,
    "",
    `New this week: ${week.length} sign-up${week.length === 1 ? "" : "s"} (${homesWeek} new home${homesWeek === 1 ? "" : "s"})`,
    `Homes signed up online so far: ${homesTotal} of ${TOTAL} (goal ${GOAL})`,
    flagged ? `${flagged} sign-up${flagged === 1 ? "" : "s"} this week need a look (see the Check column).` : "",
    "",
    "Attached: \"This week\" has the new sign-ups to send to RealManage; \"All sign-ups\" is the master list.",
    "Paper forms aren't included. The online count above doesn't include them either.",
    "",
    "This spreadsheet has homeowners' contact details. Please keep it within the Board and RealManage.",
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");

  const stamp = fmtDate(now, { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/(\d+)\/(\d+)\/(\d+)/, "$3-$1-$2");
  return {
    subject: `Email sign-ups: ${week.length} new this week, ${homesTotal} homes total`,
    text,
    filename: `wheatlands-email-signups-${stamp}.xlsx`,
    buffer,
  };
}

export default async (req, context) => {
  const token = Netlify.env.get("NETLIFY_FORMS_TOKEN");
  const resendKey = Netlify.env.get("RESEND_API_KEY");
  const to = (Netlify.env.get("CONSENT_REPORT_TO") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const from = Netlify.env.get("CONSENT_REPORT_FROM") || "Wheatlands HOA <noreply@wheatlandshoa.org>";
  if (!token || !resendKey || !to.length) {
    console.error("[weekly report] Missing NETLIFY_FORMS_TOKEN, RESEND_API_KEY or CONSENT_REPORT_TO; nothing sent.");
    return;
  }

  const subs = await allSubmissions(token, context?.site?.id || SITE_ID);
  const report = await buildReport(subs);

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to,
      subject: report.subject,
      text: report.text,
      attachments: [{ filename: report.filename, content: report.buffer.toString("base64") }],
    }),
  });
  if (!res.ok) {
    console.error(`[weekly report] Resend ${res.status}: ${await res.text()}`);
    return;
  }
  console.log(`[weekly report] Sent to ${to.length} recipient(s): ${report.subject}`);
};

export const config = {
  schedule: "0 14 * * 1", // Mondays 14:00 UTC = 8 AM CST / 9 AM CDT
};
