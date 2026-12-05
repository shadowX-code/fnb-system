// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createPortalHandler } from "../agent-portal-v1/handler.mjs";
import { liveAgentEmailChangeDelivery, liveAgentPasswordDelivery } from "../agent-portal-v1/liveAgentMail.mjs";
import { idamansDeployment } from "../_shared/idamansDeployment.mjs";
import { stagingDeliveryEvent, workflowMessage } from "../transactional-email/mail.mjs";

const base = "https://oyfobxdoyfuzsodogpgs.supabase.co";
const live = idamansDeployment(base);
const email = "fixture@example.invalid";
const subject = "d977f4e3-e0e2-43a3-8454-379b269bfb81";
const reservation = "d977f4e3-e0e2-43a3-8454-379b269bfb82";
const agent = { id:subject, email, role:"feedx_portal_agent",
  app_metadata:{ feedx_identity:"agent_portal_v1", feedx_agent_programme:"idamans" } };

describe("Production Idamans isolation", () => {
  it("binds different Production workloads to their approved projects", () => {
    expect(live.workload("shop").projectId).toBe("prj_lrmF35QS9xnRpKqQLfhAg5kOFVSO");
    expect(live.workload("agent").projectId).toBe("prj_D0d0nEiuwAbVG4P97tpgMVT3XmyM");
    expect(idamansDeployment("https://ujkzdaaadnvcfayuldmh.supabase.co").environment).toBe("staging");
    expect(idamansDeployment("https://other.supabase.co")).toBeNull();
  });

  it("requires the Live Agent workload and accepts exactly six digits while keeping Email Change closed", async () => {
    const completePassword = vi.fn().mockResolvedValue({ state:"password_updated" });
    const check = vi.fn().mockResolvedValue(true);
    const verifyEmailChange = vi.fn();
    const handler = createPortalHandler({
      programmes:new Set(["idamans"]), emailChangesAvailable:false,
      authorizeWorkload:check, completePassword, verifyEmailChange,
    });
    const call = (code, withProof) => handler(new Request(base + "/functions/v1/agent-portal-v1/idamans/auth/password/complete", {
      method:"POST",
      headers:{ "Content-Type":"application/json", ...(withProof && { "x-feedx-idamans-workload":"proof.test.token" }) },
      body:JSON.stringify({ email, code, password:"isolated-password", purpose:"reset" }),
    }));
    expect((await call("012345",false)).status).not.toBe(200);
    expect((await call("01234567",true)).status).toBe(400);
    expect(completePassword).not.toHaveBeenCalled();
    expect((await call("012345",true)).status).toBe(200);
    expect(check).toHaveBeenCalledWith("proof.test.token","agent");
    expect(completePassword).toHaveBeenCalledTimes(1);
    const emailChange = await handler(new Request(base + "/functions/v1/agent-portal-v1/idamans/account/email/verify", {
      method:"POST",
      headers:{ "Content-Type":"application/json", "x-feedx-idamans-workload":"proof.test.token", authorization:"Bearer agent.test.token" },
      body:JSON.stringify({ email, address:"current", code:"012345" }),
    }));
    expect(emailChange.status).toBe(503);
    expect(verifyEmailChange).not.toHaveBeenCalled();
  });

  it("uses the six-digit native code only after verified beneficiary and challenge checks", async () => {
    const record = vi.fn();
    const generateLink = vi.fn().mockResolvedValue({ data:{ user:agent, properties:{ email_otp:"012345", verification_type:"signup" } } });
    const fetcher = vi.fn().mockResolvedValue(Response.json({ id:"fixture-provider" }));
    const confirm = vi.fn().mockResolvedValue({ subject });
    const delivery = liveAgentPasswordDelivery({ getUser:vi.fn().mockResolvedValue({ data:{ user:agent } }),
      generateLink, record, senderKey:"fixture-key", supabaseUrl:base, fetcher });
    await delivery({ email, programme:"idamans",purpose:"register",subject,reservation,confirm });
    const [url, request] = fetcher.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(generateLink).toHaveBeenCalledWith(expect.objectContaining({ type:"signup", email, password:"" }));
    expect(JSON.parse(request.body)).toMatchObject({
      from:"Idamans <noreply@idamans.com>", to:[email], text:expect.stringContaining("012345"),
      tags:expect.arrayContaining([{ name:"feedx_service", value:"transactional_email_production" }]),
    });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ p_brand:"idamans", p_notification:"agent_registration", p_provider:"fixture-provider" }));
    expect(JSON.stringify(record.mock.calls)).not.toContain("012345");
    fetcher.mockClear();
    record.mockClear();
    confirm.mockClear();
    generateLink.mockResolvedValue({ data:{ user:agent, properties:{ email_otp:"01234567", verification_type:"signup" } } });
    await delivery({ email,programme:"idamans",purpose:"register",subject,reservation,confirm });
    expect(confirm).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    generateLink.mockResolvedValue({ data:{ user:{ ...agent, role:"authenticated" }, properties:{ email_otp:"012345", verification_type:"signup" } } });
    await expect(delivery({ email,programme:"idamans",purpose:"register",subject,reservation,confirm })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends the old inbox only its code and the new inbox only its native verification link", async () => {
    const target = "next@example.invalid";
    const code = "012345";
    const nativeToken = "f".repeat(56);
    const redirect = "https://agent.idamans.com/portal/profile";
    const actionLink = base + "/auth/v1/verify?" + new URLSearchParams({ token:nativeToken, type:"email_change", redirect_to:redirect });
    const generateLink = vi.fn()
      .mockResolvedValueOnce({ data:{ user:agent, properties:{ email_otp:code, verification_type:"email_change_current" } } })
      .mockResolvedValueOnce({ data:{ user:agent, properties:{ email_otp:"654321", verification_type:"email_change_new", action_link:actionLink, hashed_token:"unused" } } });
    const record = vi.fn();
    const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json({ id:"fixture-provider" })));
    const delivery = liveAgentEmailChangeDelivery({ getUser:vi.fn().mockResolvedValue({ data:{ user:agent } }),
      generateLink, record, senderKey:"fixture-key", supabaseUrl:base, fetcher });
    await delivery({ actor:{ subject, email }, email:target, reservation });
    expect(generateLink.mock.calls.map(([arg]) => [arg.type, arg.email, arg.newEmail, arg.options.redirectTo])).toEqual([
      ["email_change_current", email, target, redirect], ["email_change_new", email, target, redirect],
    ]);
    const [oldMail, newMail] = fetcher.mock.calls.map(([, request]) => JSON.parse(request.body));
    expect(oldMail).toMatchObject({ from:"Idamans <noreply@idamans.com>", to:[email], text:expect.stringContaining(code) });
    expect(oldMail.text).not.toContain(nativeToken);
    expect(newMail).toMatchObject({ from:"Idamans <noreply@idamans.com>", to:[target], text:expect.stringContaining(nativeToken) });
    expect(newMail.text).not.toContain(code);
    expect(newMail.text).not.toContain("654321");
    expect(record.mock.calls.map(([args]) => args.p_key)).toEqual([
      "auth/agent/email-change/" + reservation + "/current", "auth/agent/email-change/" + reservation + "/new",
    ]);
    expect(JSON.stringify(record.mock.calls)).not.toContain(nativeToken);
  });

  it("fails closed before sending when GoTrue cannot generate both proofs", async () => {
    const generateLink = vi.fn()
      .mockResolvedValueOnce({ data:{ user:agent, properties:{ email_otp:"012345", verification_type:"email_change_current" } } })
      .mockResolvedValueOnce({ error:{ code:"email_exists" } });
    const fetcher = vi.fn();
    const delivery = liveAgentEmailChangeDelivery({ getUser:vi.fn().mockResolvedValue({ data:{ user:agent } }),
      generateLink, record:vi.fn(), senderKey:"fixture-key", supabaseUrl:base, fetcher });
    await delivery({ actor:{ subject, email }, email:"next@example.invalid", reservation });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps private mail links and signed event scope in the Production environment", () => {
    const event = { type:"email.delivered", created_at:"2026-12-04T06:45:00Z", data:{ from:"Idamans <noreply@idamans.com>",
      email_id:"fixture-provider", tags:{ feedx_brand:"idamans", feedx_service:"transactional_email_production" } } };
    expect(stagingDeliveryEvent(event,"fixture-event")).toBeNull();
    expect(stagingDeliveryEvent(event,"fixture-event","production")).toMatchObject({ p_provider:"fixture-provider" });
    const message = workflowMessage({ brand:"idamans",email,topic:"payment_result",state:"verified",audience:"guest",
      order_id:subject,order_number:"OS-261204-01",mode:"direct",tracking_token:"0".repeat(64) }, "", live);
    expect(message.text).toContain("https://idamans.com/track#receipt=");
    expect(message.text).not.toContain("staging");
  });
});
