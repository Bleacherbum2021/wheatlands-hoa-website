// One email sign-up per home.
//
// The sign-up page calls this before it submits the Netlify form:
//   POST /api/email-consent/claim    address=<property address>
//     200 {token}  -> this home has no sign-up yet; it is now reserved
//     409          -> this home already signed up online
//   POST /api/email-consent/release  address=<...>&token=<token>
//     frees the reservation if the form submission then failed
//
// Reserved homes live in Netlify Blobs (private; never shown on the site).
// Deploy previews use a separate store so test sign-ups never lock real homes.
// To let a home sign up again (e.g. a new email), delete its key under
// Data & Storage > Blobs > email-consent-homes in the Netlify UI.
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { getStore } from "@netlify/blobs";

const require = createRequire(import.meta.url);
const addresses = require("../../src/_data/hoa_addresses.json");

const norm = (s) => String(s || "").split(",")[0].replace(/\s+/g, " ").trim().toLowerCase();
const homes = new Map(addresses.map((a) => [norm(a), a]));

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export default async (req, context) => {
  const action = context.params.action;
  let form;
  try {
    form = new URLSearchParams(await req.text());
  } catch {
    return json({ error: "Bad request." }, 400);
  }

  const home = homes.get(norm(form.get("address")));
  if (!home) return json({ error: "Please pick your address from the list." }, 400);

  const live = context.deploy?.context === "production";
  const store = getStore({ name: live ? "email-consent-homes" : "email-consent-homes-preview", consistency: "strong" });
  const key = norm(home);

  if (action === "claim") {
    const token = randomUUID();
    const { modified } = await store.setJSON(key, { token, at: new Date().toISOString() }, { onlyIfNew: true });
    if (!modified) {
      return json({ error: "This home is already signed up. Only one sign-up per home is needed. To change the email address on file, email Wheatlandshoa@gmail.com." }, 409);
    }
    return json({ token });
  }

  if (action === "release") {
    const entry = await store.get(key, { type: "json" });
    if (entry && entry.token && entry.token === form.get("token")) await store.delete(key);
    return json({ ok: true });
  }

  return json({ error: "Not found." }, 404);
};

export const config = {
  path: "/api/email-consent/:action",
  method: "POST",
};
