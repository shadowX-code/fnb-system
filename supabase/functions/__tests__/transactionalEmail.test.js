import {describe,it,expect,vi} from "vitest";
import {authBrand,authMessages,workflowMessage,resendProvider} from "../transactional-email/mail.mjs";

const env={supabaseUrl:"https://qa.example.test",origins:{feedx:["https://staff.example.test"],idamans:["https://partner.example.test"]}};
const staff={email:"staff@example.test",role:"authenticated",user_metadata:{feedx_agent_programme:"idamans"}};
const agent={email:"partner@example.test",role:"feedx_portal_agent",app_metadata:{feedx_identity:"agent_portal_v1",feedx_agent_programme:"idamans"}};
const data={token:"01234567",token_hash:"hash-fixture",email_action_type:"magiclink"};
describe("Multi-brand mail",()=>{
 it("derives the sender from the signed identity boundary",()=>{
  expect(authBrand(staff)).toBe("feedx");
  expect(authBrand(agent)).toBe("idamans");
  expect(()=>authBrand({...staff,app_metadata:agent.app_metadata})).toThrow();
  expect(()=>authBrand({...agent,app_metadata:{}})).toThrow();
 });
 it("preserves numeric Agent verification and staff recovery links",()=>{
  const [otp]=authMessages({user:agent,email_data:data},env);
  expect(otp.text).toContain("01234567");expect(otp.html).not.toContain("hash-fixture");
  const [recovery]=authMessages({user:agent,email_data:data},{...env,agentPurpose:"reset"});
  expect(recovery.subject).toContain("Reset your Agent password");expect(recovery.text).toContain("01234567");
  const [link]=authMessages({user:staff,email_data:{...data,email_action_type:"recovery",redirect_to:"https://staff.example.test/setup-password"}},env);
  expect(link.text).toContain("type=recovery");expect(link.text).toContain("setup-password");expect(link.html).not.toContain("01234567");
  expect(()=>authMessages({user:staff,email_data:{...data,redirect_to:"https://foreign.example.test/"}},env)).toThrow();
 });
 it("pairs both email-change hashes with the intended inbox",()=>{
  const [old,next]=authMessages({user:{...staff,new_email:"next@example.test"},email_data:{...data,email_action_type:"email_change",token_new:"99999999",token_hash_new:"current-hash"}},env);
  expect(old.text).toContain("token=current-hash");expect(next.text).toContain("token=hash-fixture");expect(next.to).toBe("next@example.test");
 });
 it("uses domain-scoped credentials and repeatable provider keys",async()=>{
  const mock=vi.fn(async()=>Response.json({id:"test-receipt"}));
  const send=resendProvider(()=> "disposable-test",mock);
  for(const topic of ["application","membership","order","payment","consignment","settlement","rebate","customer_referral","agent_referral"]){
   const msg=workflowMessage({brand:"idamans",email:agent.email,topic,state:"approved"},env.origins.idamans[0]);
   expect(await send(msg,"workflow/fixture-"+topic)).toBe("test-receipt");
   const [,init]=mock.mock.lastCall;
   expect(JSON.parse(init.body).from).toBe("Idamans <noreply@idamans.com>");expect(init.headers["Idempotency-Key"]).toBe("workflow/fixture-"+topic);
  }
  const staffMail=workflowMessage({brand:"feedx",email:staff.email,topic:"order",state:"approved"},env.origins.feedx[0]);
  expect(staffMail.text).toContain("https://staff.example.test/factory/agent-programme/orders");
  const unavailable=resendProvider(()=>"",mock);
  await expect(unavailable({brand:"feedx"},"qa")).rejects.toThrow();
 });
});
