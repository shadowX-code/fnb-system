import { Resolver } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { brands, trackedEvents } from "../../supabase/functions/transactional-email/mail.mjs";

const domains = Object.values(brands).map(({ address }) => address.split("@")[1]);
export const stagingWebhook = "https://ujkzdaaadnvcfayuldmh.supabase.co/functions/v1/transactional-email/events";
const usage = "Use --dns-only, --manifest <public-json-file>, or --provider. See docs/contracts/transactional-email.md.";
const hostname = (value) => value.toLowerCase().replace(/\.$/, "");

function recordHost(name, domain) {
  if (typeof name !== "string" || !/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?$/i.test(name)) return null;
  const normalized = hostname(name);
  if (normalized.endsWith("." + domain)) return normalized;
  if (name.endsWith(".") || normalized === domain) return null;
  return normalized + "." + domain;
}

// Providers may format a DNS TXT string as quoted, contiguous DNS character-strings.
function txtValue(value) {
  return /^(?:"[^"]*"\s*)+$/.test(value) ? [...value.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join("") : value;
}

async function records(resolver, name, type) {
  try {
    const answers = await resolver.resolve(name, type);
    return type === "TXT" ? answers.map(parts => parts.join("")) : answers;
  } catch (error) {
    if (["ENODATA", "ENOTFOUND"].includes(error.code)) return [];
    throw Error("DNS lookup failed for " + type + " " + name + ". Retry using a working DNS resolver.");
  }
}

async function dmarcPolicy(resolver, domain) {
  const answers = await records(resolver, "_dmarc." + domain, "TXT");
  if (!answers.length) return "missing";
  const policies = answers.filter(value => /^v\s*=\s*DMARC1(?:\s*;|\s*$)/i.test(value));
  if (policies.length > 1) return "duplicate";
  if (!policies.length) return "malformed";
  const tags = policies[0].trim().split(";").map(tag => tag.trim()).filter(Boolean);
  if (tags[0] !== "v=DMARC1" || tags.filter(tag => /^p\s*=/i.test(tag)).length !== 1) return "malformed";
  return /^p\s*=\s*(none|quarantine|reject)$/i.exec(tags[1] || "")?.[1].toLowerCase() || "malformed";
}

async function matchesRecord(resolver, name, record, sending) {
  const answers = await records(resolver, name, record.type);
  if (record.type === "CNAME") return answers.length === 1 && hostname(answers[0]) === hostname(record.value);
  if (record.type === "MX") {
    const expected = sending.filter(row => row.type === "MX" && row.host === name);
    return answers.length === expected.length && expected.every(row => Number.isInteger(row.priority) &&
      typeof row.value === "string" && answers.some(answer =>
        answer.priority === row.priority && hostname(answer.exchange) === hostname(row.value)));
  }
  const expected = txtValue(record.value);
  if (record.record === "SPF" && (!/^v=spf1(?:\s|$)/i.test(expected) ||
    answers.filter(answer => /^v=spf1(?:\s|$)/i.test(answer)).length !== 1)) return false;
  if (record.record === "DKIM" && answers.length !== 1) return false;
  return answers.includes(expected);
}

function sendingRecords(rows, domain) {
  const issued = rows.filter(row => ["SPF", "DKIM"].includes(row?.record))
    .map(row => ({ ...row, host: recordHost(row.name, domain) }));
  const spf = issued.filter(row => row.record === "SPF");
  const legacy = spf.some(mx => mx.type === "MX" && mx.host &&
    spf.some(txt => txt.type === "TXT" && txt.host === mx.host));
  const cnames = spf.filter(row => row.type === "CNAME" && typeof row.value === "string");
  const shared = cnames.find(row => hostname(row.value) === "send.forge.rmta.net");
  const regional = cnames.find(row => /^rsend-[a-z0-9-]+\.forge\.rmta\.net$/.test(hostname(row.value)));
  // A legacy MX/TXT setup can advertise a separate, optional migration to Forge.
  // On new Forge domains the shared and regional aliases are both sending records.
  const sending = legacy && !regional ? issued.filter(row => row !== shared) : issued;
  const cnameSet = regional ? Boolean(shared && shared.host !== regional.host) : cnames.some(row => row !== shared);
  const dkim = sending.some(row => row.record === "DKIM" && ["TXT", "CNAME"].includes(row.type));
  return { sending, complete: dkim && (regional ? cnameSet : legacy || cnameSet) };
}

export async function checkConfiguration(config, resolver) {
  const checks = [];
  const check = (ok, label) => checks.push({ ok, label });
  for (const domain of domains) {
    const matches = Array.isArray(config?.domains) ? config.domains.filter(item => item?.name === domain) : [];
    if (matches.length !== 1) {
      check(false, domain + " requires one provider domain entry");
      continue;
    }
    const [entry] = matches;
    check(entry.status === "verified" && entry.capabilities?.sending === "enabled", domain + " verified for sending");
    check(entry.open_tracking === false && entry.click_tracking === false, domain + " open/click tracking disabled");
    const rows = Array.isArray(entry.records) ? entry.records : [];
    const { sending, complete } = sendingRecords(rows, domain);
    check(complete, domain + " provider supplied a complete SPF and DKIM record set");
    for (const row of sending) {
      if (!row.host || !["TXT", "MX", "CNAME"].includes(row.type) || typeof row.value !== "string" || !row.value) {
        check(false, domain + " invalid provider sending record");
        continue;
      }
      check(row.status === "verified", row.host + " " + row.type + " verified by Resend");
      check(await matchesRecord(resolver, row.host, row, sending), row.host + " " + row.type + " matches provider DNS");
    }
    const policy = await dmarcPolicy(resolver, domain);
    if (policy === "missing") {
      checks.push({ ok: true, warning: true, label: domain + " has no DMARC policy. Schedule a monitoring policy with the DNS owner." });
    } else {
      check(!["duplicate", "malformed"].includes(policy), domain + " DMARC=" + policy);
    }
  }
  const hook = config?.webhook;
  check(hook?.endpoint === stagingWebhook, "webhook endpoint matches FeedX Staging");
  check(hook?.status === "enabled", "webhook enabled");
  check(Array.isArray(hook?.events) && hook.events.length === trackedEvents.length &&
    trackedEvents.every(event => hook.events.includes(event)), "webhook subscribes to exactly the supported delivery events");
  return checks;
}

async function providerConfiguration(env, fetcher) {
  const identifiers = [env.RESEND_FEEDX_DOMAIN_ID, env.RESEND_IDAMANS_DOMAIN_ID, env.RESEND_STAGING_WEBHOOK_ID];
  if (!env.RESEND_READINESS_API_KEY || identifiers.some(id => !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))) {
    throw Error("Provider access requires RESEND_READINESS_API_KEY and the three resource IDs. Use --manifest for credential-free verification.");
  }
  const resources = await Promise.all(identifiers.map(async (id, index) => {
    const resource = index === 2 ? "webhooks" : "domains";
    let response;
    try {
      response = await fetcher("https://api.resend.com/" + resource + "/" + id, {
        headers: { Authorization: "Bearer " + env.RESEND_READINESS_API_KEY },
        redirect: "error", signal: AbortSignal.timeout(10_000),
      });
    } catch { throw Error("Resend resource lookup failed. Check network access."); }
    if (!response.ok) throw Error("Resend " + resource + " lookup returned HTTP " + response.status + ". Check resource access.");
    let data;
    try { data = await response.json(); } catch { throw Error("Invalid Resend resource response."); }
    if (data?.id !== id || (index < 2 && data.name !== domains[index])) throw Error("Resend resource does not match the requested Staging configuration.");
    // GET /webhooks/:id also returns its signing secret. Only project public evidence.
    if (index === 2) return { endpoint: data.endpoint, status: data.status, events: data.events };
    return data;
  }));
  return { domains: resources.slice(0, 2), webhook: resources[2] };
}

export async function run(args, { env = process.env, fetcher = fetch, resolver = new Resolver({ timeout: 3000, tries: 2 }), log = console.log } = {}) {
  if (args.length === 1 && args[0] === "--dns-only") {
    for (const domain of domains) {
      const status = await Promise.all([["rsend", "CNAME"], ["send", "MX"], ["send", "TXT"], ["send", "CNAME"],
        ["resend._domainkey", "TXT"], ["resend._domainkey", "CNAME"]].map(async ([label, type]) =>
        label + " " + type + "=" + (await records(resolver, label + "." + domain, type)).length));
      log(domain + " · " + status.join(", ") + ", DMARC=" + await dmarcPolicy(resolver, domain));
    }
    log("INCOMPLETE  DNS inventory covers Staging sending labels. Supply provider settings to verify actual records and webhook.");
    return 1;
  }

  let config;
  if (args.length === 2 && args[0] === "--manifest") {
    try { config = JSON.parse(await readFile(args[1], "utf8")); }
    catch { throw Error("Cannot read the public configuration manifest as JSON."); }
    if (config?.webhook && Object.hasOwn(config.webhook, "signing_secret")) {
      throw Error("Remove signing_secret from the public manifest.");
    }
    log("Checking the operator-supplied Resend snapshot against current DNS.");
  } else if (args.length === 1 && args[0] === "--provider") {
    config = await providerConfiguration(env, fetcher);
    log("Checking live Resend configuration against current DNS.");
  } else {
    throw Error(usage);
  }
  const checks = await checkConfiguration(config, resolver);
  for (const { ok, warning, label } of checks) log((warning ? "WARN  " : ok ? "PASS  " : "BLOCK ") + label);
  return checks.every(check => check.ok) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
    console.error("BLOCK " + error.message);
    process.exitCode = 1;
  });
}
