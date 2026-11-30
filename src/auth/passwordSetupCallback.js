export function readPasswordSetupCallback(url) {
  const hash = new URLSearchParams(url.hash.slice(1));
  const query = new URLSearchParams(url.search);
  const value = (key) => hash.get(key) || query.get(key);
  const type = value("type");
  const accessToken = value("access_token");
  const refreshToken = value("refresh_token");
  const setupPath = url.pathname === "/setup-password";
  if (type === "invite" || type === "recovery") {
    if (accessToken && refreshToken) return { type, accessToken, refreshToken };
    if (setupPath || accessToken || refreshToken) return { type: "invalid" };
  }
  if (setupPath && (value("error") || value("error_code") || value("error_description"))) return { type: "invalid" };
  return null;
}

// The provider validates the password link's session. Let Supabase keep its
// normal implicit URL detection for OAuth, email changes and other auth flows.
export function detectSupabaseSessionInUrl(url, params) {
  return !readPasswordSetupCallback(url) && Boolean(params.access_token || params.error_description);
}
