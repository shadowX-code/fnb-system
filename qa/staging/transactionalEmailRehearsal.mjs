// Exercise the deployed sender and webhook before connecting project-wide Auth.
// Only Resend's own delivery simulators are reachable from this command.
import { createHash, createHmac, randomBytes } from "node:crypto";

const authEndpoint = "https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/transactional-email/auth";
const sha = (text) => createHash("sha256").update(text).digest("hex");
const [mode, suppliedRun, ...extra] = process.argv.slice(2);
const run = suppliedRun ?? (mode === "plan" ? Date.now() + "-" + randomBytes(5).toString("hex") : "");
const runPattern = /^\d{13}-[0-9a-f]{10}$/;

function casesForRun() {
  return ["feedx", "idamans"].flatMap((brand) => ["delivered", "bounced"].map((expected) => {
    const recipient = expected + "+feedx-staging-" + brand + "@resend.dev";
    const hookId = ["msg", "feedxqa", run, brand, expected].join("_");
    return { brand, expected, recipient, hookId, requestKey: "auth/" + sha(hookId + "|0") };
  }));
}

function evidenceQuery(cases) {
  // The only interpolated values are constants or hex digests. Never query recipient data.
  const rows = cases.map((c) => "('" + [c.brand, "email." + c.expected, c.requestKey].join("','") + "')");
  return `with wanted(brand, expected, request_key) as (values ${rows.join(",\n")})
select w.brand, w.expected, r.provider_id is not null as provider_accepted,
       coalesce(bool_or(d.event_type = w.expected), false) as expected_event_received,
       coalesce(array_agg(distinct d.event_type order by d.event_type)
         filter (where d.event_type is not null), '{}') as events
from wanted w
left join transactional_mail.auth_receipts r on (r.brand, r.request_key) = (w.brand, w.request_key)
left join transactional_mail.deliveries d on d.provider_id = r.provider_id
group by w.brand, w.expected, r.provider_id order by w.brand, w.expected;`;
}

async function main() {
  if (extra.length || !["plan", "send", "sql"].includes(mode) || !runPattern.test(run)) {
    throw Error("Usage: node qa/staging/transactionalEmailRehearsal.mjs plan | send RUN_ID | sql RUN_ID");
  }
  const cases = casesForRun();
  if (mode === "sql") return console.log(evidenceQuery(cases));
  if (mode === "plan") {
    console.log("Run ID:", run);
    console.table(cases.map(({ brand, recipient }) => ({ brand, recipient, recipientHash: sha(recipient) })));
    return;
  }
  const elapsed = Date.now() - Number(run.split("-")[0]);
  if (elapsed < 0 || elapsed > 20 * 60 * 60 * 1000) throw Error("Start a new run inside the provider deduplication window.");
  const match = /^(?:v1,)?whsec_([A-Za-z0-9+/]+={0,2})$/.exec(process.env.MAIL_AUTH_HOOK_SECRET || "");
  if (!match) throw Error("Supply the Staging MAIL_AUTH_HOOK_SECRET from approved secret storage.");
  for (const fixture of cases) {
    const isAgent = fixture.brand === "idamans";
    const body = JSON.stringify({
      user: {
        email: fixture.recipient,
        role: isAgent ? "feedx_portal_agent" : "authenticated",
        app_metadata: isAgent ? { feedx_identity: "agent_portal_v1", feedx_agent_programme: "idamans" } : {},
      },
      // This fixture contains no OTP, account identity or actionable confirmation link.
      email_data: { email_action_type: "password_changed_notification" },
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", Buffer.from(match[1], "base64"))
      .update([fixture.hookId, timestamp, body].join(".")).digest("base64");
    const response = await fetch(authEndpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: {
        "Content-Type": "application/json", "webhook-id": fixture.hookId,
        "webhook-timestamp": timestamp, "webhook-signature": "v1," + signature,
      },
      body,
    });
    console.log(fixture.brand, fixture.expected, "HTTP", response.status);
    if (!response.ok) throw Error("Submission incomplete. After resolving the cause, retry with the same run ID within 20 hours.");
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
