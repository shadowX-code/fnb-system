import { createClient, type AdminUserAttributes } from "https://esm.sh/@supabase/supabase-js@2.105.4";
import { createPortalIdentity } from "./identity.mjs";
import { createPortalHandler } from "./handler.mjs";

const url = Deno.env.get("SUPABASE_URL") || "";
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const publicKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const environments = new Set(["ujkzdaaadnvcfayuldmh.supabase.co", "oyfobxdoyfuzsodogpgs.supabase.co"]);
const allowed = url && key && publicKey && environments.has(new URL(url).hostname);
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const service = allowed ? createClient(url, key, opts) : null;
const programmes = new Set(allowed ? (Deno.env.get("AGENT_PORTAL_ENABLED_PROGRAMMES") || "").split(",").map((value) => value.trim()).filter(Boolean) : []);
const identity = createPortalIdentity({
  issuer: url ? new URL("/auth/v1", url).href : "",
  authClient: () => createClient(url, publicKey, opts).auth,
  createUser: (attributes: AdminUserAttributes) => service!.auth.admin.createUser(attributes),
  lookup: async (programme: string, email: string, subject: string | null = null, issue = false) => {
    const { data, error } = await service!.rpc("factory_agent_portal_auth_identity", {
      p_slug: programme, p_email: email, p_subject: subject, p_issue: issue,
    });
    if (error) throw Error("Agent identity lookup failed.");
    return data;
  },
});
Deno.serve(createPortalHandler({
  programmes,
  ...identity,
  command: (parameters: Record<string, unknown>) => service!.rpc("factory_agent_portal_v1", parameters),
}));
