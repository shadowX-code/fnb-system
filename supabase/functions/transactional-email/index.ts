import { Webhook } from "npm:standardwebhooks@1.0.0";
import { createClient } from "npm:@supabase/supabase-js@2";
import { authBrand, authMessages, workflowMessage, resendProvider } from "./mail.mjs";

const env=(key:string)=>Deno.env.get(key) ?? "";
const base=env("SUPABASE_URL");
const origins={feedx:["https://fnb-system-staging.vercel.app",...env("MAIL_FEEDX_EXTRA_ORIGINS").split(",").filter(Boolean)],idamans:["https://idamans-agent.vercel.app"]};
async function digest(value:string) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
const allowed=new Set(env("MAIL_QA_RECIPIENT_HASHES").split(",").map(x=>x.trim()).filter(Boolean));
const send=resendProvider((brand:string)=>env("MAIL_RESEND_"+brand.toUpperCase()+"_KEY"));
const reply=(status:number)=>Response.json(status===200?{}:{error:{http_code:status,message:"Email service unavailable"}},{status,headers:{"Cache-Control":"no-store"}});
function verified(req:Request,raw:string,secret:string,provider=false) {
  if(!secret) throw Error("Missing signature");
  const headers=Object.fromEntries(["id","timestamp","signature"].map(name=>["webhook-"+name,req.headers.get((provider?"svix-":"webhook-")+name) || ""]));
  return new Webhook(secret.replace(/^v1,/,"")).verify(raw,headers) as any;
}
Deno.serve(async req=>{
  if(req.method!=="POST" || base!=="https://ujkzdaaadnvcfayuldmh.supabase.co")return reply(404);
  const route=new URL(req.url).pathname.split("/").at(-1);
  const db=createClient(base,env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false}});
  async function rpc(name:string,args={}){const {data,error}=await db.rpc(name,args);if(error)throw Error("Delivery ledger unavailable");return data;}
  try{
    if(route==="dispatch"){
      if(env("MAIL_OPERATIONAL_ENABLED")!=="true" || !env("MAIL_WORKER_SECRET") || req.headers.get("authorization")!=="Bearer "+env("MAIL_WORKER_SECRET"))return reply(403);
      const jobs=await rpc("transactional_email_claim");
      await Promise.all(jobs.map(async(job:any)=>{
        let outcome="suppressed",provider=null;
        if(job.email && allowed.has(await digest(job.email.trim().toLowerCase()))){
          try{provider=await send(workflowMessage(job,origins[job.brand as keyof typeof origins][0]),"workflow/"+job.id);outcome="accepted";}
          catch(error){outcome=(error as {permanent?:boolean}).permanent?"failed":"retry";}
        }
        await rpc("transactional_email_ack",{p_id:job.id,p_lease:job.lease,p_outcome:outcome,p_provider:provider});
      }));
      return reply(200);
    }
    if(!["auth","events"].includes(route??""))return reply(404);
    if(Number(req.headers.get("content-length"))>65536)return reply(413);
    const raw=await req.text();if(raw.length>65536)return reply(413);
    if(route==="events"){
      let e;try{e=verified(req,raw,env("MAIL_RESEND_WEBHOOK_SECRET"),true);}catch{return reply(401);}
      if(/^email\.(sent|delivered|delivery_delayed|bounced|complained|failed|suppressed)$/.test(e.type))
        await rpc("transactional_email_event",{p_event:req.headers.get("svix-id"),p_provider:e.data.email_id,p_type:e.type,p_at:e.created_at});
      return reply(200);
    }
    if(env("MAIL_AUTH_ENABLED")!=="true")return reply(503);
    let payload;try{payload=verified(req,raw,env("MAIL_AUTH_HOOK_SECRET"));}catch{return reply(401);}
    const agentPurpose=authBrand(payload.user)==="idamans" && ["signup","magiclink","recovery","email"].includes(payload.email_data.email_action_type)
      ? await rpc("transactional_agent_mail_purpose",{p_subject:payload.user.id}) : null;
    const messages=authMessages(payload,{supabaseUrl:base,origins,agentPurpose});
    for(const m of messages)if(!allowed.has(await digest(m.to.trim().toLowerCase())))return reply(403);
    for(const [i,m] of messages.entries()){
      const key="auth/"+await digest(req.headers.get("webhook-id")+"|"+i);
      const provider=await send(m,key);
      await rpc("transactional_auth_receipt",{p_key:key,p_brand:m.brand,p_provider:provider});
    }
    return reply(200);
  }catch{return reply(503);}
});
