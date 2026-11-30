import { createClient } from "npm:@supabase/supabase-js@2";
import { createMailHandler } from "./handler.ts";

const env = (key: string) => Deno.env.get(key) ?? "";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

Deno.serve(createMailHandler(env, async (name, args = {}, signal) => {
  const query = db.rpc(name, args);
  if (signal) query.abortSignal(signal);
  const { data, error } = await query;
  if (error) throw Error("Delivery ledger unavailable");
  return data;
}));
