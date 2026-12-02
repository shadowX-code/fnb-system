import { supabase } from "../lib/supabase";
import { throwSupabaseError } from "./supabaseError.js";

export const TRANSACTIONAL_EMAIL_STAGING = import.meta.env?.VITE_SUPABASE_URL === "https://ujkzdaaadnvcfayuldmh.supabase.co";

export const transactionalEmailService = {
  async read(filters) {
    const { data,error } = await supabase.rpc("transactional_email_admin_monitor",{p_filters:filters});
    throwSupabaseError("transactional_email.monitor",error);
    return data;
  },
  async provider() {
    const { data,error } = await supabase.functions.invoke("transactional-email/admin-provider",{body:{}});
    throwSupabaseError("transactional_email.provider",error);
    return data;
  },
};
