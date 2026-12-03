import {describe,it,expect,vi} from "vitest";
import {authBrand,authMessages,workflowMessage,resendProvider} from "../transactional-email/mail.mjs";

const env={supabaseUrl:"https://qa.example.test",origins:{feedx:["https://staff.example.test"],idamans:["https://partner.example.test"]}};
const staff={email:"staff@example.test",role:"authenticated",user_metadata:{feedx_agent_programme:"idamans"}};
const agent={email:"partner@example.test",role:"feedx_portal_agent",app_metadata:{feedx_identity:"agent_portal_v1",feedx_agent_programme:"idamans"}};
const data={token:"012345",token_hash:"hash-fixture",email_action_type:"magiclink"};
describe("Multi-brand mail",()=>{
 it("derives the sender from the signed identity boundary",()=>{
  expect(authBrand(staff)).toBe("feedx");
  expect(authBrand(agent)).toBe("idamans");
  expect(()=>authBrand({...staff,app_metadata:agent.app_metadata})).toThrow();
  expect(()=>authBrand({...agent,app_metadata:{}})).toThrow();
 });
 it("preserves numeric Agent verification and staff recovery links",()=>{
  const [otp]=authMessages({user:agent,email_data:data},env);
  expect(otp.text).toContain("012345");expect(otp.html).not.toContain("hash-fixture");
  const [recovery]=authMessages({user:agent,email_data:data},{...env,agentPurpose:"reset"});
  expect(recovery.subject).toContain("Reset your Agent password");expect(recovery.text).toContain("012345");
  const [link]=authMessages({user:staff,email_data:{...data,email_action_type:"recovery",redirect_to:"https://staff.example.test/setup-password"}},env);
  expect(link.text).toContain("type=recovery");expect(link.text).toContain("setup-password");expect(link.html).not.toContain("012345");
  expect(()=>authMessages({user:staff,email_data:{...data,redirect_to:"https://foreign.example.test/"}},env)).toThrow();
 });
 it("pairs both email-change hashes with the intended inbox",()=>{
  const [old,next]=authMessages({user:{...staff,new_email:"next@example.test"},email_data:{...data,email_action_type:"email_change",token_new:"99999999",token_hash_new:"current-hash"}},env);
  expect(old.text).toContain("token=current-hash");expect(next.text).toContain("token=hash-fixture");expect(next.to).toBe("next@example.test");
 });
 it("sends an Agent OTP only to the current address and a native link to the new address",()=>{
  const [old,next]=authMessages({user:{...agent,new_email:"next@example.test"},email_data:{
    ...data,email_action_type:"email_change",token_new:"999999",token_hash_new:"current-hash",
    redirect_to:"https://untrusted.example.test/",
  }},env);
  expect(old.to).toBe(agent.email);
  expect(old.text).toContain("012345");
  expect(old.text).not.toContain("token=");
  expect(next.to).toBe("next@example.test");
  expect(next.text).toContain("https://qa.example.test/auth/v1/verify?token=hash-fixture&type=email_change");
  expect(next.text).toContain(encodeURIComponent("https://partner.example.test/portal/profile"));
  expect(next.text).not.toContain("999999");
  expect(next.text).not.toContain("untrusted");
 });
 it("renders verified guest updates for Idamans without an Agent sign-in or tracking bearer",()=>{
  const order={brand:"idamans",email:"buyer@example.test",order_number:"ID-123",state:"verified"};
  const payment=workflowMessage({...order,topic:"shop_payment"},env.origins.idamans[0]);
  expect(payment.subject).toBe("Idamans · Payment confirmed");
  expect(payment.text).toContain("ID-123");
  expect(payment.text).not.toContain("https:");
  expect(workflowMessage({...order,topic:"shop_dispatch",delivery_method:"pickup"},env.origins.idamans[0]).subject).toContain("Ready for collection");
  expect(()=>workflowMessage({...order,topic:"shop_order",brand:"feedx"},env.origins.feedx[0])).toThrow();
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

it("uses the authenticated, guest and delivery-only destinations for the right audiences", () => {
  const order = {brand:"idamans",email:"qa@example.test",order_id:"00000000-0000-4000-8000-000000000040",
    order_number:"AG-D-40",tracking_token:"c".repeat(64),delivery_method:"delivery"};
  const recipient = workflowMessage({...order,audience:"delivery",mode:"dropshipping",topic:"shipment",state:"dispatched",
    amount:"MYR 200",margin:"private-margin",payment_evidence:"private-slip"});
  expect(recipient.text).toContain("/delivery#" + order.order_id + "." + order.tracking_token);
  expect(recipient.html).not.toMatch(/MYR 200|private-margin|private-slip|portal\/orders/);
  expect(() => workflowMessage({...order,audience:"delivery",mode:"dropshipping",topic:"payment_result",state:"verified"})).toThrow();
  const buyer = workflowMessage({...order,order_number:"AG-W-40",audience:"guest",mode:"referral",topic:"order_confirmed",state:"approved",
    referral:"a".repeat(32)});
  expect(buyer.text).toContain("https://idamans-staging.vercel.app/track?ref=" + "a".repeat(32) + "#receipt=" + order.order_id);
  const financial = workflowMessage({...order,audience:"agent",mode:"dropshipping",topic:"payment_result",state:"verified"});
  expect(financial.text).toContain("https://idamans-agent.vercel.app/portal/orders?id=" + order.order_id);
  expect(financial.text).not.toContain(order.tracking_token);
});

it("includes Agentship business references without changing tracking authorities", () => {
  const order_id = "a402bba2-bc47-4d32-8f5d-13003497bea0";
  const tracking_token = "c".repeat(64);
  const guest = workflowMessage({ brand:"idamans", email:"buyer@example.test", topic:"payment_result", state:"verified",
    audience:"guest", mode:"direct", order_id, order_number:"OS-261203-100", record_reference:"PM-261203-01", tracking_token });
  expect(guest.text).toContain("OS-261203-100");
  expect(guest.text).toContain("PM-261203-01");
  expect(guest.text).toContain(order_id + "." + tracking_token);
  const recipient = workflowMessage({ brand:"idamans", email:"recipient@example.test", topic:"shipment", state:"dispatched",
    audience:"delivery", mode:"dropshipping", delivery_method:"delivery", order_id, order_number:"DS-261203-01",
    record_reference:"PM-261203-02", tracking_token });
  expect(recipient.text).toContain("DS-261203-01");
  expect(recipient.text).not.toContain("PM-261203-02");
  const payout = workflowMessage({ brand:"idamans", email:"agent@example.test", topic:"reward_paid", state:"rebate",
    audience:"agent", related_id:order_id, record_reference:"RP-2611-01" });
  expect(payout.text).toContain("RP-2611-01");
});
