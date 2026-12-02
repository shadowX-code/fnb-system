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
export function render(brand, title, body, {code, url, action} = {}) {
  const { name, accent } = brands[brand];
  const subject = name + " · " + title;
  const html = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#f4f4ef;color:#1d2723;font:16px/1.55 Arial,sans-serif"><main style="margin:32px auto;max-width:520px;background:white;border-top:6px solid ${accent};padding:32px"><header style="font-size:23px;font-weight:700;color:${accent}">${name}</header><h1 style="font-size:26px;line-height:1.18;margin-top:36px">${escape(title)}</h1><p>${escape(body)}</p>${code ? `<p style="font:700 30px monospace;letter-spacing:3px">${escape(code)}</p>` : ""}${url ? `<a style="display:inline-block;padding:12px 18px;background:${accent};color:white;border-radius:6px" href="${escape(url)}">${escape(action)}</a>` : ""}<footer style="margin-top:40px;border-top:1px solid #ddd;padding-top:12px;font-size:13px">${name} account communications</footer></main></body></html>`;
  return {subject,html,text:[title,body,code,url && action+" "+url].filter(Boolean).join("\n\n")};
}
export function authBrand(user) {
  const meta = user.app_metadata ?? {};
  if (user.role === "feedx_portal_agent" && meta.feedx_identity === "agent_portal_v1" && meta.feedx_agent_programme === "idamans") return "idamans";
  if (user.role !== "authenticated" || meta.feedx_identity === "agent_portal_v1" || meta.feedx_agent_programme) throw Error("Unrecognized identity realm");
  return "feedx";
}
export function authMessages({user,email_data:d}, {supabaseUrl, origins, agentPurpose}) {
  const brand=authBrand(user), type=d.email_action_type, title=subjects[type];
  if (!Object.hasOwn(subjects,type)) throw Error("Unsupported auth action");
  function message(to, token, hash) {
    let template;
    if (!to || /[\r\n,;]/.test(to)) throw Error("Invalid recipient");
    if (type.endsWith("_notification")) template=render(brand,title,"If you did not make this change, contact your account administrator.");
    else if ((brand==="idamans" && ["magiclink","signup","email","recovery"].includes(type)) || type==="reauthentication") {
      if (!(brand==="idamans" ? /^\d{6}$/ : /^\d{6,10}$/).test(token)) throw Error("Missing verification code");
      const agentTitle={register:"Verify your Agent registration",setup:"Set your Agent password",reset:"Reset your Agent password"};
      const heading=brand==="idamans" ? (agentTitle[agentPurpose] || (type==="recovery" ? agentTitle.reset : "Your Agent verification code")) : title;
      template=render(brand,heading,agentTitle[agentPurpose] && brand==="idamans" ? "Enter this six-digit code within five minutes on the screen where you started. Never share it with anyone." : "Enter this one-time code in the screen where you started. Never share it with anyone.",{code:token});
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
export function workflowMessage({brand,email,topic,state,order_number,delivery_method},origin) {
  if (["shop_order", "shop_payment", "shop_dispatch"].includes(topic)) {
    if (brand !== "idamans" || !/^(ID|AG-W)-[0-9]+$/.test(order_number ?? "") ||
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
export function resendProvider(keyForBrand,fetcher=fetch) {
  return async function deliver({brand,to,subject,html,text},key,signal=AbortSignal.timeout(4500)) {
    if (!Object.hasOwn(brands,brand)) throw Error("Unrecognized sender");
    const token = keyForBrand(brand);
    if (!token) throw Error("Provider unavailable");
    const sender = brands[brand];
    const response = await fetcher("https://api.resend.com/emails", {
      method: "POST", signal, redirect: "error",
      headers: {"Authorization":"Bearer "+token,"Content-Type":"application/json","Idempotency-Key":key},
      body: JSON.stringify({
        from: sender.name+" <"+sender.address+">", to:[to], subject, html, text,
        tags: [{name:"feedx_service",value:stagingService}, {name:"feedx_brand",value:brand}],
      }),
    });
    if (!response.ok) {
      const error = new Error("Delivery unavailable");
      let name;
      if (response.status === 409) name = (await response.json().catch(()=>null))?.name;
      error.permanent = [400,422].includes(response.status) || name === "invalid_idempotent_request";
      throw error;
    }
    const {id} = await response.json();
    if (typeof id !== "string" || !id) throw Error("Missing delivery receipt");
    return id;
  };
}

const stagingService = "transactional_email_staging";
export const trackedEvents = Object.freeze([
  "email.sent", "email.delivered", "email.delivery_delayed", "email.bounced",
  "email.complained", "email.failed", "email.suppressed",
]);

// A Resend team can send webhook events for other senders and environments.
export function stagingDeliveryEvent(event, eventId) {
  const data = event?.data;
  const brand = data?.tags?.feedx_brand;
  if (!trackedEvents.includes(event?.type) || data?.tags?.feedx_service !== stagingService || !Object.hasOwn(brands,brand)) return null;
  const sender = brands[brand];
  if (data.from !== sender.address && data.from !== sender.name + " <" + sender.address + ">") return null;
  if (!eventId || typeof data.email_id !== "string" || !data.email_id || !Number.isFinite(Date.parse(event.created_at))) {
    throw Error("Invalid provider event");
  }
  return {p_event:eventId, p_provider:data.email_id, p_type:event.type, p_at:event.created_at};
}
