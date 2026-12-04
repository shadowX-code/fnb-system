export const brands = Object.freeze({
  feedx: { name: "FeedX", address: "noreply@feedx.my", accent: "#194f87" },
  idamans: { name: "Idamans", address: "noreply@idamans.com", accent: "#0b4936" },
});
const subjects = {
  signup: "Verify your email address", invite: "Accept your invitation", magiclink: "Sign in securely",
  email: "Verify your email address", recovery: "Reset your password", email_change: "Confirm your email change",
  reauthentication: "Verify your identity", password_changed_notification: "Your password changed",
  email_changed_notification: "Your email address changed", phone_changed_notification: "Your phone number changed",
  identity_linked_notification: "A sign-in method was added", identity_unlinked_notification: "A sign-in method was removed",
  mfa_factor_enrolled_notification: "An authentication factor was added", mfa_factor_unenrolled_notification: "An authentication factor was removed",
};
const factoryPaths = {
  application:"agents",membership:"agents",order:"orders",payment:"settlements",consignment:"consignment",
  settlement:"settlements",rebate:"settlements",customer_referral:"settlements",agent_referral:"settlements",
};
const topics = {
  application: ["Application update", "/"], membership: ["Membership update", "/"],
  order: ["Order update", "/portal/orders"], payment: ["Payment update", "/portal/payments"],
  consignment: ["Consignment update", "/portal/consignment"], settlement: ["Settlement update", "/portal/payments"],
  rebate: ["Monthly rebate statement", "/portal/earnings"], customer_referral: ["Customer Referral update", "/portal/referrals"],
  agent_referral: ["Agent Referral statement", "/portal/earnings"],
};
function escape(value) { return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
export function render(brand, title, body, {code, url, action, operational = false} = {}) {
  const { name } = brands[brand];
  const accent = operational && brand === "idamans" ? "#9c2423" : brands[brand].accent;
  const subject = name + " · " + title;
  const html = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#f4f4ef;color:#1d2723;font:16px/1.55 Arial,sans-serif"><main style="margin:32px auto;max-width:520px;background:white;border-top:6px solid ${accent};padding:${operational ? "24px" : "32px"}"><header style="font-size:23px;font-weight:700;color:${accent}">${name}</header><h1 style="font-size:26px;line-height:1.18;margin-top:36px">${escape(title)}</h1><p>${escape(body)}</p>${code ? `<p style="font:700 30px monospace;letter-spacing:3px">${escape(code)}</p>` : ""}${url ? `<a style="display:inline-block;padding:12px 18px;background:${accent};color:white;border-radius:6px" href="${escape(url)}">${escape(action)}</a>` : ""}<footer style="margin-top:40px;border-top:1px solid #ddd;padding-top:12px;font-size:13px">${name} ${operational ? "order and account updates" : "account communications"}</footer></main></body></html>`;
  return {subject,html,text:[title,body,code,url && action+" "+url].filter(Boolean).join("\n\n")};
}
export function authBrand(user) {
  const meta = user.app_metadata ?? {};
  if (user.role === "feedx_portal_agent" && meta.feedx_identity === "agent_portal_v1" && meta.feedx_agent_programme === "idamans") return "idamans";
  if (user.role !== "authenticated" || meta.feedx_identity === "agent_portal_v1" || meta.feedx_agent_programme) throw Error("Unrecognized identity realm");
  return "feedx";
}
export function authMessages({user,email_data:d}, {supabaseUrl, origins, agentPurpose, agentOtpLength = 6}) {
  const brand=authBrand(user), type=d.email_action_type, title=subjects[type];
  if (!Object.hasOwn(subjects,type)) throw Error("Unsupported auth action");
  function message(to, token, hash) {
    let template;
    if (!to || /[\r\n,;]/.test(to)) throw Error("Invalid recipient");
    if (type.endsWith("_notification")) template=render(brand,title,"If you did not make this change, contact your account administrator.");
    else if (brand==="idamans" && type==="email_change" && to===user.new_email) {
      if (!hash) throw Error("Missing email confirmation token");
      const redirect=new URL("/portal/profile",origins.idamans[0]);
      const url=new URL("/auth/v1/verify",supabaseUrl);
      url.search=new URLSearchParams({token:hash,type:"email_change",redirect_to:redirect.href}).toString();
      template=render(brand,title,"Verify the code sent to your current address, then confirm this new address. Your existing sign-in stays active until both are verified.",{url:url.href,action:"Confirm new email address"});
    }
    else if ((brand==="idamans" && ["magiclink","signup","email","recovery","email_change"].includes(type)) || type==="reauthentication") {
      const validCode = brand === "idamans"
        ? typeof token === "string" && token.length === agentOtpLength && /^\d+$/.test(token)
        : /^\d{6,10}$/.test(token);
      if (!validCode) throw Error("Missing verification code");
      if (brand==="idamans" && type==="email_change") {
        template=render(brand,title,"Enter this code for your current address in Agent Portal. Never share it with anyone.",{code:token});
        return {brand,to,...template};
      }
      const agentTitle={register:"Verify your Agent registration",setup:"Set your Agent password",reset:"Reset your Agent password"};
      const heading=brand==="idamans" ? (agentTitle[agentPurpose] || (type==="recovery" ? agentTitle.reset : "Your Agent verification code")) : title;
      template=render(brand,heading,agentTitle[agentPurpose] && brand==="idamans" ? "Enter this code within five minutes on the screen where you started. Never share it with anyone." : "Enter this one-time code in the screen where you started. Never share it with anyone.",{code:token});
    } else {
      const redirect=new URL(d.redirect_to || origins[brand][0]);
      if (!origins[brand].includes(redirect.origin) || redirect.username || redirect.password || !hash) throw Error("Unrecognized confirmation destination");
      const url=new URL("/auth/v1/verify",supabaseUrl);
      url.search=new URLSearchParams({token:hash,type,redirect_to:redirect.href}).toString();
      template=render(brand,title,"Use this secure link to complete your request.",{url:url.href,action:title});
    }
    return {brand,to,...template};
  }
  if (type==="email_change") {
    if (d.token && d.token_new) return [message(user.email,d.token,d.token_hash_new),message(user.new_email,d.token_new,d.token_hash)];
    return [message(user.new_email,d.token_new||d.token,d.token_hash||d.token_hash_new)];
  }
  return [message(type==="email_changed_notification" ? (d.old_email || user.email) : user.email,d.token,d.token_hash)];
}
const milestones = {
  order_received: { submitted: ["We received your order", "We're reviewing your order. Check its status for the next step."] },
  order_confirmed: { approved: ["Your order is confirmed", "Open your order to see the confirmed details and next action."] },
  order_closed: {
    cancelled: ["Your order was cancelled", "Check your order for any payment or refund updates."],
    rejected: ["We could not confirm your order", "Open your order or contact Idamans to check what happened."],
    expired: ["Your payment deadline passed", "Your unpaid order expired. Open the order to check its final status."],
  },
  payment_result: {
    verified: ["Payment confirmed", "Idamans verified your payment. Follow the order to see the next fulfilment update."],
    rejected: ["Payment evidence needs attention", "Open the order to see what’s needed and whether you can resubmit."],
  },
  payment_reminder: { due: ["Payment is due soon", "Open your order to check the deadline and current payment status. If you already paid, check the status before trying again."] },
  refund: { approved: ["Refund recorded", "Idamans recorded a refund for this order. Open the order for the details."] },
  consignment_stock: {
    dispatched: ["Consignment stock dispatched", "Open your consignment to review the stock and confirm receipt when it arrives."],
    received: ["Consignment receipt recorded", "Open your consignment to review the received stock and record confirmed sales."],
  },
  consignment_statement: {
    outstanding: ["Consignment statement issued", "Sign in to review confirmed sales, the statement balance and the available payment action."],
    settled: ["Consignment statement settled", "The issued statement is settled. Sign in to see the recorded payment."],
  },
  reward_paid: {
    commission: ["Affiliate Commission payout recorded", "Sign in to Earnings to view your paid Affiliate Commission statement."],
    rebate: ["Monthly Rebate payout recorded", "Sign in to Earnings to view your paid Monthly Rebate statement."],
  },
  application: {
    submitted: ["Agent application received", "Sign in to view your application status. We’ll let you know if we need more information."],
    information_requested: ["More information needed", "Sign in to read the request and continue your application."],
    approved: ["Agent application approved", "Sign in to see your membership status and any remaining steps."],
    rejected: ["Agent application decision", "Sign in to view the outcome of your application."],
  },
  membership: {
    active: ["Your Agentship membership is active", "Sign in to open your Agent Portal and check the sales channels available to you."],
    suspended: ["Agentship membership paused", "Sign in to review your current membership status and available next steps."],
    terminated: ["Agentship membership closed", "Sign in to review your membership status or contact Idamans for help."],
  },
};
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const retailOrderPattern = /^(?:(?:ID|AG-W)-[0-9]+|(?:OS|AS)-[0-9]{6}-[0-9]{2,})$/;
const tradeOrderPattern = /^(?:AG-[WCD]-[0-9]+|(?:WS|CS|DS)-[0-9]{6}-[0-9]{2,})$/;
const businessRecordPattern = /^(?:AG-[0-9]{4,}|APP-[0-9]{4,}|(?:PM|RF)-[0-9]{6}-[0-9]{2,}|(?:ST|RP)-[0-9]{4}-[0-9]{2,}|ASS-[0-9]+)$/;
const tokenPattern = /^[0-9a-f]{64}$/;


function idamansWorkflow({ brand,email,topic,state,audience,order_id,order_number,mode,delivery_method,related_id,tracking_token,referral,record_reference }, { agentOrigin, shopOrigin }) {
  if (brand !== "idamans" || !["agent","guest","delivery"].includes(audience)) throw Error("Invalid notification audience");
  const isGuest = audience === "guest", isDelivery = audience === "delivery";
  const hasOrder = idPattern.test(order_id ?? "") && (retailOrderPattern.test(order_number ?? "") || tradeOrderPattern.test(order_number ?? ""));
  if ((isGuest || isDelivery) && (!hasOrder || !tokenPattern.test(tracking_token ?? ""))) throw Error("Invalid tracking grant");
  if (isGuest && (!["direct","referral"].includes(mode) || !["order_received","order_confirmed","payment_result","payment_reminder","shipment","order_closed","refund"].includes(topic))) throw Error("Invalid guest event");
  if (isDelivery && (mode !== "dropshipping" || topic !== "shipment" || delivery_method !== "delivery")) throw Error("Invalid delivery event");
  if (audience === "agent" && ["direct","referral"].includes(mode)) throw Error("Invalid Agent event");

  let copy = Object.hasOwn(milestones,topic) && Object.hasOwn(milestones[topic],state) ? milestones[topic][state] : null;
  if (topic === "shipment" && state === "dispatched") {
    copy = delivery_method === "pickup" ? ["Ready for collection", "Your order is ready. Open the order for the collection point, hours and instructions."]
      : ["Your order has shipped", "Open the tracking details for the latest delivery status."];
  }
  if (topic === "shipment" && state === "delivered") {
    copy = delivery_method === "pickup" ? ["Your order was collected", "Collection has been recorded for this order."]
      : ["Delivery recorded", "Delivery has been recorded. Open the tracking details for the latest status."];
  }
  if (!copy) throw Error("Invalid Idamans event");

  let link, action;
  if (isDelivery) {
    link = new URL("/delivery",agentOrigin);
    link.hash = order_id + "." + tracking_token;
    action = "Track delivery";
  } else if (isGuest) {
    link = new URL("/track",shopOrigin);
    if (mode === "referral") {
      if (!/^[0-9a-f]{32}$/.test(referral ?? "")) throw Error("Invalid Affiliate order link");
      link.searchParams.set("ref",referral);
    }
    link.hash = new URLSearchParams({receipt:order_id + "." + tracking_token}).toString();
    action = "View order";
  } else {
    const path = topic === "reward_paid" ? "/portal/earnings" : topic === "consignment_statement" ? "/portal/payments"
      : hasOrder ? mode === "consignment" ? "/portal/consignment" : "/portal/orders" : "/";
    link = new URL(path,agentOrigin);
    if (hasOrder) link.searchParams.set("id",order_id);
    if (["reward_paid","consignment_statement"].includes(topic) && idPattern.test(related_id ?? "")) link.searchParams.set("id",related_id);
    if (topic === "consignment_statement") link.searchParams.set("transaction","consignment");
    action = "Open Agent Portal";
  }
  const source = !isDelivery && businessRecordPattern.test(record_reference ?? "") ? "Reference " + record_reference + ". " : "";
  return {brand,to:email,...render(brand,copy[0],(hasOrder ? "Order " + order_number + ". " : "") + source + copy[1],
    {url:link.href,action,operational:true})};
}

export function workflowMessage(job,origin, idamansOrigins = {
  agentOrigin: "https://idamans-agent.vercel.app", shopOrigin: "https://idamans-staging.vercel.app",
}) {
  if (job.audience) return idamansWorkflow(job,idamansOrigins);
  const {brand,email,topic,state,order_number,delivery_method} = job;
  if (["shop_order", "shop_payment", "shop_dispatch"].includes(topic)) {
    if (brand !== "idamans" || !retailOrderPattern.test(order_number ?? "") ||
        typeof email !== "string" || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)) {
      throw Error("Invalid shop event");
    }
    const title = {
      shop_order: "We received your order",
      shop_payment: "Payment confirmed",
      shop_dispatch: delivery_method === "pickup" ? "Ready for collection" : "Your order has shipped",
    }[topic];
    return {brand,to:email,...render(brand,title,
      `Order ${order_number}. Open the private tracking link you saved at checkout to see the latest update.`)};
  }
  if (!Object.hasOwn(topics,topic) || !Object.hasOwn(brands,brand) || !/^[a-z_]{1,40}$/.test(state)) throw Error("Invalid event");
  const [title,portalPath]=topics[topic];
  const path=brand==="feedx"?"/factory/agent-programme/"+factoryPaths[topic]:portalPath;
  return {brand,to:email,...render(brand,title,"Current status: "+state.replaceAll("_"," ")+". Sign in to see the details.",{url:new URL(path,origin).href,action:brand==="feedx"?"View in Factory":"View in portal"})};
}
export function resendProvider(keyForBrand,fetcher=fetch,environment="staging") {
  return async function deliver({brand,to,subject,html,text},key,signal=AbortSignal.timeout(4500)) {
    if (!Object.hasOwn(brands,brand)) throw Error("Unrecognized sender");
    const token = keyForBrand(brand);
    if (!token) throw Object.assign(Error("Provider unavailable"),{diagnostic:"provider_unavailable"});
    const sender = brands[brand];
    const response = await fetcher("https://api.resend.com/emails", {
      method: "POST", signal, redirect: "error",
      headers: {"Authorization":"Bearer "+token,"Content-Type":"application/json","Idempotency-Key":key},
      body: JSON.stringify({
        from: sender.name+" <"+sender.address+">", to:[to], subject, html, text,
        tags: [{name:"feedx_service",value:serviceTag(environment)}, {name:"feedx_brand",value:brand}],
      }),
    });
    if (!response.ok) {
      const error = new Error("Delivery unavailable");
      let name;
      if (response.status === 409) name = (await response.json().catch(()=>null))?.name;
      error.permanent = [400,422].includes(response.status) || name === "invalid_idempotent_request";
      error.diagnostic = response.status === 429 ? "provider_rate_limit"
        : response.status === 409 ? "provider_conflict"
        : [401,403].includes(response.status) ? "provider_unauthorized"
        : error.permanent ? "provider_rejected" : "provider_unavailable";
      throw error;
    }
    const {id} = await response.json();
    if (typeof id !== "string" || !id) throw Error("Missing delivery receipt");
    return id;
  };
}

const serviceTag = (environment) => "transactional_email_" + environment;
export const trackedEvents = Object.freeze([
  "email.sent", "email.delivered", "email.delivery_delayed", "email.bounced",
  "email.complained", "email.failed", "email.suppressed",
]);

// A Resend team can send webhook events for other senders and environments.
export function stagingDeliveryEvent(event, eventId, environment="staging") {
  const data = event?.data;
  const brand = data?.tags?.feedx_brand;
  if (environment === "production" && brand !== "idamans") return null;
  if (!trackedEvents.includes(event?.type) || data?.tags?.feedx_service !== serviceTag(environment) || !Object.hasOwn(brands,brand)) return null;
  const sender = brands[brand];
  if (data.from !== sender.address && data.from !== sender.name + " <" + sender.address + ">") return null;
  if (!eventId || typeof data.email_id !== "string" || !data.email_id || !Number.isFinite(Date.parse(event.created_at))) {
    throw Error("Invalid provider event");
  }
  return {p_event:eventId, p_provider:data.email_id, p_type:event.type, p_at:event.created_at};
}
