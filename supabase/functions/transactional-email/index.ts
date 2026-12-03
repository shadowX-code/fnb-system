import { createClient } from "npm:@supabase/supabase-js@2";
import { createEmailAdmin } from "./admin.ts";
import { createMailHandler } from "./handler.ts";

const env = (key: string) => Deno.env.get(key) ?? "";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

const admin = createEmailAdmin(env, async authorization => {
  const user = createClient(env("SUPABASE_URL"),env("SUPABASE_ANON_KEY"),{
    auth:{persistSession:false}, global:{headers:{Authorization:authorization}},
  });
  const { error } = await user.rpc("transactional_email_admin_monitor",{p_filters:{access_only:true}});
  return !error;
});

const mail = createMailHandler(env, async (name, args = {}, signal) => {
  const query = db.rpc(name, args);
  if (signal) query.abortSignal(signal);
  const { data, error } = await query;
  if (error) throw Error("Delivery ledger unavailable");
  return data;
});

Deno.serve(req => new URL(req.url).pathname.endsWith("/admin-provider") ? admin(req) : mail(req));
