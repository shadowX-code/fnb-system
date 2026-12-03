import assert from "node:assert/strict";
import { createEmailAdmin } from "../transactional-email/admin.ts";

const origin = "https://fnb-system-staging.vercel.app";
const url = "https://ujkzdaaadnvcfayuldmh.supabase.co";

Deno.test("account usage reads only provider counters after existing Audit Logs authorization", async () => {
  let requested = 0;
  const secrets: Record<string,string> = { SUPABASE_URL:url, MAIL_RESEND_USAGE_KEY:"scoped-test-key",
    MAIL_WORKER_SECRET:"worker-fixture", MAIL_OPERATIONAL_QA_RECIPIENT_HASHES:"a".repeat(64)+",invalid",
    MAIL_RESEND_IDAMANS_KEY:"sender-fixture", MAIL_OPERATIONAL_ENABLED:"true" };
  const monitor=createEmailAdmin(key=>secrets[key] || "", async authorization=>authorization==="Bearer staff-fixture",
    async (target,init)=>{
      requested++;
      assert.equal(target,"https://api.resend.com/usage");
      assert.equal(init?.method,"GET");
      return Response.json({emails:{daily:{used:6,limit:100},monthly:{used:26,limit:3000}},other:"provider-private"});
    });
  const call=(authorization:string,caller=origin)=>monitor(new Request(url+"/admin-provider",{method:"POST",headers:{authorization,origin:caller}}));

  assert.equal((await call("Bearer unrelated")).status,403);
  assert.equal((await call("Bearer staff-fixture","https://idamans-agent.vercel.app")).status,404);
  assert.equal(requested,0);
  const response=await call("Bearer staff-fixture");
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.runtime.operational_recipients,1);
  assert.deepEqual(result.usage.monthly,{used:26,limit:3000,resets_at:null});
  assert.equal(JSON.stringify(result).includes("provider-private"),false);
  assert.equal(JSON.stringify(result).includes("sender-fixture"),false);
  delete secrets.MAIL_RESEND_USAGE_KEY;
  assert.equal((await (await call("Bearer staff-fixture")).json()).usage_status,"not_configured");
  assert.equal(requested,1);
});
