import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { trackedEvents } from "../../supabase/functions/transactional-email/mail.mjs";
import { checkConfiguration, run, stagingWebhook } from "./transactionalEmailReadiness.mjs";

const ids = [
  "10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000002", "10000000-0000-4000-8000-000000000003",
];
function fixtures() {
  const legacy = [
    { record: "SPF", name: "send", type: "MX", priority: 10, value: "bounce.example.", status: "verified" },
    { record: "SPF", name: "send", type: "TXT", value: '"v=spf1 include:example.test ~all"', status: "verified" },
    { record: "DKIM", name: "selector._domainkey.feedx.my.", type: "TXT", value: "p=sample", status: "verified" },
  ];
  const cname = [
    { record: "SPF", name: "mail", type: "CNAME", value: "returnpath.example", status: "verified" },
    { record: "DKIM", name: "selector._domainkey", type: "CNAME", value: "key.example", status: "verified" },
  ];
  const domains = ["feedx.my", "idamans.com"].map((name, i) => ({
    name, id: ids[i], status: "verified", capabilities: { sending: "enabled" },
    open_tracking: false, click_tracking: false, records: i === 0 ? legacy : cname,
  }));
  const webhook = { id: ids[2], endpoint: stagingWebhook, status: "enabled", events: [...trackedEvents].reverse() };
  const answers = {
    "MX send.feedx.my": [{ priority: 10, exchange: "BOUNCE.example" }],
    "TXT send.feedx.my": [["v=spf1 include:", "example.test ~all"]],
    "TXT selector._domainkey.feedx.my": [["p=sam", "ple"]],
    "CNAME mail.idamans.com": ["returnpath.example."],
    "CNAME selector._domainkey.idamans.com": ["key.example."],
    "TXT _dmarc.feedx.my": [["v=DMARC1; p=none"]],
    "TXT _dmarc.idamans.com": [["v=DMARC1; p=reject; rua=mailto:reports@example.test;"]],
  };
  const resolver = {
    async resolve(name, type) {
      const answer = answers[type + " " + name];
      if (!answer) throw Object.assign(Error("no data"), { code: "ENODATA" });
      return answer;
    },
  };
  return { config: { domains, webhook }, resolver, answers };
}

test("accepts both DNS forms, priority, case-insensitive hostnames and split TXT records", async () => {
  const { config, resolver } = fixtures();
  assert.deepEqual((await checkConfiguration(config, resolver)).filter(row => !row.ok), []);
});

test("the optional Forge activation record neither blocks ordinary sending nor satisfies its SPF check", async () => {
  const { config, resolver } = fixtures();
  const domain = config.domains[0];
  domain.records.push({ record: "SPF", name: "mail", type: "CNAME", value: "send.forge.rmta.net", status: "not_started" });
  assert.deepEqual((await checkConfiguration(config, resolver)).filter(row => !row.ok), []);
  domain.records = domain.records.filter(row => row.type !== "MX" && !(row.record === "SPF" && row.type === "TXT"));
  assert.ok((await checkConfiguration(config, resolver)).some(row => !row.ok && row.label.includes("complete SPF")));
});

test("Tokyo CNAME-only sending requires the regional and shared aliases for both brands", async () => {
  const { config, resolver, answers } = fixtures();
  const aliases = { rsend: "rsend-apne1.forge.rmta.net", send: "send.forge.rmta.net" };
  for (const domain of config.domains) {
    domain.records = [{ record: "DKIM", type: "TXT", name: "resend._domainkey", value: "p=fixture", status: "verified" }];
    answers["TXT resend._domainkey." + domain.name] = [["p=fixture"]];
    for (const [name, value] of Object.entries(aliases)) {
      domain.records.push({ record: "SPF", type: "CNAME", name, value, status: "verified" });
      answers["CNAME " + name + "." + domain.name] = [value + "."];
    }
  }
  assert.deepEqual((await checkConfiguration(config, resolver)).filter(row => !row.ok), []);
  for (const domain of config.domains) {
    for (const [name, target] of Object.entries(aliases)) {
      const key = "CNAME " + name + "." + domain.name;
      for (const wrong of [[], ["unrelated.example"]]) {
        answers[key] = wrong;
        const failures = (await checkConfiguration(config, resolver)).filter(row => !row.ok);
        assert.deepEqual(failures.map(row => row.label), [name + "." + domain.name + " CNAME matches provider DNS"]);
      }
      answers[key] = [target];
      const incomplete = structuredClone(config);
      const entry = incomplete.domains.find(item => item.name === domain.name);
      entry.records = entry.records.filter(row => row.name !== name);
      assert.ok((await checkConfiguration(incomplete, resolver)).some(row => !row.ok && row.label.startsWith(domain.name + " provider supplied a complete SPF")));
    }
  }
});

test("fails closed for an incomplete sender, conflicting SPF, stale records, incorrect priority/target and DMARC", async () => {
  const { config, resolver, answers } = fixtures();
  const [feedx, idamans] = config.domains;
  feedx.status = "pending";
  feedx.records[0].priority = 20;
  feedx.records[1].status = "pending";
  answers["TXT send.feedx.my"].push(["v=spf1 -all"]);
  answers["TXT selector._domainkey.feedx.my"] = [["p=changed"]];
  answers["TXT _dmarc.feedx.my"].push(["v=DMARC1; p=reject"]);
  answers["TXT _dmarc.idamans.com"] = [["v=DMARC1; p=invalid"]];
  idamans.capabilities.sending = "disabled";
  idamans.open_tracking = true;
  idamans.records[0].value = "other.example";
  idamans.records.pop();
  const failures = (await checkConfiguration(config, resolver)).filter(row => !row.ok).map(row => row.label);
  for (const fragment of ["feedx.my verified", "MX matches", "TXT verified", "send.feedx.my TXT matches",
    "selector._domainkey.feedx.my TXT matches", "idamans.com verified", "tracking disabled", "complete SPF",
    "mail.idamans.com CNAME matches", "feedx.my DMARC=duplicate", "idamans.com DMARC=malformed"]) {
    assert.ok(failures.some(label => label.includes(fragment)), fragment);
  }
});

test("rejects duplicate roots, unsafe record names, a different endpoint, and missing or extra webhook events", async () => {
  const { config, resolver } = fixtures();
  config.domains.push(config.domains[0]);
  config.domains[1].records[0].name = "other.example.";
  config.webhook.endpoint = stagingWebhook + "?other=true";
  config.webhook.status = "disabled";
  config.webhook.events[0] = "email.opened";
  const failures = (await checkConfiguration(config, resolver)).filter(row => !row.ok).map(row => row.label);
  assert.ok(failures.includes("feedx.my requires one provider domain entry"));
  assert.ok(failures.includes("idamans.com invalid provider sending record"));
  assert.equal(failures.filter(label => label.startsWith("webhook ")).length, 3);
});

test("fails for a competing bounce exchanger or ambiguous DKIM selector", async () => {
  const { config, resolver, answers } = fixtures();
  answers["MX send.feedx.my"].push({ priority: 0, exchange: "unrelated.example" });
  answers["TXT selector._domainkey.feedx.my"].push(["p=other"]);
  const failures = (await checkConfiguration(config, resolver)).filter(row => !row.ok).map(row => row.label);
  assert.deepEqual(failures, ["send.feedx.my MX matches provider DNS", "selector._domainkey.feedx.my TXT matches provider DNS"]);
});

test("DNS inventory cannot pass readiness, and transport failures remain distinct from absent records", async () => {
  const { resolver } = fixtures();
  const lines = [];
  const offline = { fetcher: assert.fail, resolver, log: s => lines.push(s) };
  assert.equal(await run(["--dns-only"], offline), 1);
  assert.match(lines.at(-1), /INCOMPLETE/);
  await assert.rejects(run(["--provider"], { ...offline, env: {} }), /requires RESEND_READINESS_API_KEY/);
  await assert.rejects(run(["--dns-only"], { ...offline, resolver: {
    async resolve() { throw Object.assign(Error(), { code: "ETIMEOUT" }); },
  } }), /DNS lookup failed/);
});

test("public manifest mode accepts a snapshot and rejects an unredacted webhook export", async t => {
  const { config, resolver, answers } = fixtures();
  const dir = await mkdtemp(join(tmpdir(), "feedx-email-preflight-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "public.json");
  const lines = [];
  const options = { resolver, fetcher: assert.fail, log: s => lines.push(s) };
  await writeFile(file, JSON.stringify(config));
  assert.equal(await run(["--manifest", file], options), 0);
  delete answers["TXT _dmarc.feedx.my"];
  assert.equal(await run(["--manifest", file], options), 0);
  assert.ok(lines.some(line => /^WARN  feedx\.my has no DMARC policy/.test(line)));
  config.webhook.signing_secret = "test-secret";
  await writeFile(file, JSON.stringify(config));
  await assert.rejects(run(["--manifest", file], options), /Remove signing_secret/);
});

test("live mode reads only the three named resources and never outputs provider secrets or error bodies", async () => {
  const { config, resolver } = fixtures();
  const env = { RESEND_READINESS_API_KEY: "private-test-value", RESEND_FEEDX_DOMAIN_ID: ids[0],
    RESEND_IDAMANS_DOMAIN_ID: ids[1], RESEND_STAGING_WEBHOOK_ID: ids[2] };
  const responses = new Map(config.domains.map(domain => ["https://api.resend.com/domains/" + domain.id, domain]));
  responses.set("https://api.resend.com/webhooks/" + ids[2], { ...config.webhook, signing_secret: "private-test-signature" });
  const calls = [], logs = [];
  const options = { env, resolver, log: s => logs.push(s), async fetcher(url, init) {
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer " + env.RESEND_READINESS_API_KEY);
    assert.equal(init.method || "GET", "GET");
    calls.push(url);
    return Response.json(responses.get(url));
  } };
  assert.equal(await run(["--provider"], options), 0);
  assert.deepEqual(calls.sort(), [...responses.keys()].sort());
  assert.doesNotMatch(logs.join("\n"), /private-test/);
  await assert.rejects(run(["--provider"], { ...options, fetcher: () => Response.json({ error: "private-test" }, { status: 403 }) }),
    err => /HTTP 403/.test(err.message) && !/private-test/.test(err.message));
});
