import { traceFactoryRequest } from "../features/factory/utils/factoryRuntimePerformance.js";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { authService } from "./authService.js";
import { isProtectedRoleProfile } from "./rbac.js";
import { readPasswordSetupCallback } from "./passwordSetupCallback.js";

const AuthContext = createContext(null);
const pendingCallback = Symbol("pending password callback");
const failedCallback = Symbol("failed password callback");

function clearAuthCallbackUrl() {
  window.history.replaceState(null, "", `${window.location.origin}/#dashboard`);
}

function setSetupPasswordUrl() {
  window.history.replaceState(null, "", `${window.location.origin}/setup-password`);
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [source, setSource] = useState("loading");
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const setupSubjectRef = useRef(null);
  const currentUserRef = useRef(null);
  const currentProfileRef = useRef(null);
  const contextRequestRef = useRef(0);
  const pendingContextRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [contextLoading, setContextLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    currentUserRef.current = user;
  }, [user]);

  useEffect(() => {
    currentProfileRef.current = profile;
  }, [profile]);

  function loadContext(nextSession, { force = false } = {}) {
    const pending = pendingContextRef.current;
    if (!force && nextSession?.user && pending?.session?.user?.id === nextSession.user.id
      && pending.session.access_token === nextSession.access_token) return pending.promise;
    const requestId = ++contextRequestRef.current;
    const promise = applyContext(nextSession, requestId).finally(() => {
      if (pendingContextRef.current?.requestId === requestId) pendingContextRef.current = null;
    });
    pendingContextRef.current = { session: nextSession, requestId, promise };
    return promise;
  }

  async function applyContext(nextSession, requestId) {
    setSession(nextSession);
    setUser(nextSession?.user ?? null);
    setError("");

    if (!nextSession?.user) {
      setProfile(null);
      setPermissions([]);
      setSource("anonymous");
      setLoading(false);
      setContextLoading(false);
      return;
    }

    setContextLoading(true);
    try {
      const context = await traceFactoryRequest("startup.access-context", () => authService.getUserContext(nextSession.user), { kind: "startup" });
      if (contextRequestRef.current !== requestId) return;
      setProfile(context.profile);
      setPermissions(context.permissions);
      setSource(context.source);
    } catch (loadError) {
      if (contextRequestRef.current !== requestId) return;
      if (authService.isPasswordSetupRequiredError(loadError)) {
        setupSubjectRef.current = nextSession.user.id;
        setPasswordRecovery(true);
        setProfile(null);
        setPermissions([]);
        setSource("password-setup-required");
        setError("");
        setSetupPasswordUrl();
        setLoading(false);
        setContextLoading(false);
        return;
      }
      console.error("Unable to load user context", loadError);
      setError(loadError.message === "Unable to load role permissions." ? loadError.message : "Unable to load your access permissions. Please contact admin.");
      setProfile(null);
      setPermissions([]);
      setSource("error");
    } finally {
      if (contextRequestRef.current === requestId) { setLoading(false); setContextLoading(false); }
    }
  }

  useEffect(() => {
    let ignore = false;
    let sawAuthEvent = false;
    const recoveryCallback = readPasswordSetupCallback(window.location);
    if (recoveryCallback) setupSubjectRef.current = pendingCallback;
    const initialLoad = recoveryCallback
      ? (async () => {
          if (recoveryCallback.type === "invalid") throw Error("Invalid password link");
          const { accessToken, refreshToken } = recoveryCallback;
          const recoverySession = await authService.setSessionFromRecoveryTokens({ accessToken, refreshToken });
          if (ignore || setupSubjectRef.current !== pendingCallback) return;
          if (!recoverySession?.user?.id) throw Error("Missing password setup session");
          setSession(recoverySession);
          setUser(recoverySession.user);
          setupSubjectRef.current = recoverySession.user.id;
          setPasswordRecovery(true);
          setProfile(null);
          setPermissions([]);
          setSource(recoveryCallback.type === "invite" ? "password-invitation" : "password-recovery");
          setSetupPasswordUrl();
          setLoading(false);
          setContextLoading(false);
        })()
      : traceFactoryRequest("startup.session", () => authService.getSession(), { kind: "startup" }).then((initialSession) => {
          if (!ignore && !sawAuthEvent) loadContext(initialSession);
        });

    initialLoad
      .catch((sessionError) => {
        if (ignore) return;
        if (recoveryCallback && setupSubjectRef.current === pendingCallback) {
          setupSubjectRef.current = failedCallback;
          setPasswordRecovery(false);
          setSession(null);
          setUser(null);
          setSource("password-link-error");
          setError("This password link could not be opened. Request a new link to continue.");
          clearAuthCallbackUrl();
          setContextLoading(false);
          setLoading(false);
        } else if (!recoveryCallback && !sawAuthEvent) {
          console.error("Unable to load auth session", sessionError);
          setError("Unable to load login session.");
          setLoading(false);
        }
      });

    const { data } = authService.onAuthStateChange((event, nextSession) => {
      if (ignore) return;
      sawAuthEvent = true;
      if (recoveryCallback && event === "INITIAL_SESSION") return;
      if (setupSubjectRef.current === failedCallback && event !== "SIGNED_OUT") return;
      const currentUser = currentUserRef.current;
      const currentProfile = currentProfileRef.current;
      if (import.meta.env.DEV) {
        console.info("[FeedX auth event]", {
          event,
          currentUserId: currentUser?.id ?? null,
          nextUserId: nextSession?.user?.id ?? null,
          hasProfile: Boolean(currentProfile),
        });
      }
      if (event === "PASSWORD_RECOVERY" && nextSession?.user?.id) {
        contextRequestRef.current += 1;
        pendingContextRef.current = null;
        setSession(nextSession);
        setUser(nextSession?.user ?? null);
        setupSubjectRef.current = nextSession.user.id;
        setPasswordRecovery(true);
        setProfile(null);
        setPermissions([]);
        setSource("password-recovery");
        setSetupPasswordUrl();
        setLoading(false);
        setContextLoading(false);
        return;
      }
      if (event === "SIGNED_OUT" || (setupSubjectRef.current && setupSubjectRef.current !== pendingCallback &&
        nextSession?.user?.id && nextSession.user.id !== setupSubjectRef.current)) {
        if (setupSubjectRef.current) clearAuthCallbackUrl();
        setupSubjectRef.current = null;
        setPasswordRecovery(false);
        loadContext(event === "SIGNED_OUT" ? null : nextSession);
        return;
      }
      if (event === "TOKEN_REFRESHED" && nextSession?.user?.id === currentUser?.id) {
        setSession(nextSession);
        setUser(nextSession.user);
        return;
      }
      if (event === "SIGNED_IN" && nextSession?.user?.id === currentUser?.id && currentProfile) {
        setSession(nextSession);
        setUser(nextSession.user);
        return;
      }
      if (!setupSubjectRef.current) loadContext(nextSession, { force: event === "USER_UPDATED" });
    });

    return () => {
      ignore = true;
      setupSubjectRef.current = null;
      contextRequestRef.current += 1;
      pendingContextRef.current = null;
      data.subscription.unsubscribe();
    };
  }, []);

  async function completePasswordSetup(newPassword) {
    setError("");
    const subject = setupSubjectRef.current;
    async function currentSetupSession() {
      const current = await authService.getSession();
      if (!current?.user?.id || current.user.id !== subject || setupSubjectRef.current !== subject) {
        throw Error("Your password setup session has ended. Open a new password link to continue.");
      }
      return current;
    }
    await currentSetupSession();
    await authService.updatePassword(newPassword);
    const setupSession = await currentSetupSession();
    if (await authService.requiresEmployeePasswordSetup(setupSession.user)) {
      await currentSetupSession();
      await authService.completeEmployeePasswordSetup(setupSession.user);
    }
    const current = await currentSetupSession();
    clearAuthCallbackUrl();
    setupSubjectRef.current = null;
    setPasswordRecovery(false);
    await loadContext(current);
  }

  async function cancelPasswordSetup() {
    clearAuthCallbackUrl();
    setupSubjectRef.current = null;
    setPasswordRecovery(false);
    await signOut();
  }

  useEffect(() => {
    if (!import.meta.env.DEV || loading || contextLoading || !user) return;
    console.info("[FeedX RBAC]", {
      auth_uid: user.id,
      profile_id: profile?.id ?? null,
      role_name: profile?.role_name ?? null,
      role_outlet_ids: profile?.role_outlet_ids ?? [],
      access_state: profile?.access_state ?? null,
      source,
      permission_count: permissions.length,
      permission_sample: permissions.slice(0, 20),
    });
  }, [contextLoading, loading, permissions, profile, source, user]);

  async function signIn(email, password) {
    setError("");
    try {
      const result = await authService.signInWithPassword({ email, password });
      setupSubjectRef.current = null;
      setPasswordRecovery(false);
      await loadContext(result.session);
      return result;
    } catch (signInError) {
      throw signInError;
    }
  }

  async function signOut() {
    setupSubjectRef.current = null;
    setPasswordRecovery(false);
    await authService.signOut();
    await loadContext(null);
  }

  async function refreshContext() {
    const nextSession = await authService.getSession();
    await loadContext(nextSession, { force: true });
  }

  async function changePassword({ currentPassword, newPassword }) {
    if (!user?.email) throw new Error("Current login email is not available.");
    setError("");
    try {
      await authService.signInWithPassword({ email: user.email, password: currentPassword });
    } catch (passwordError) {
      const message = String(passwordError?.message || "");
      if (/invalid login credentials|invalid credentials|password/i.test(message)) {
        throw new Error("Current password is incorrect.");
      }
      throw passwordError;
    }
    await authService.updatePassword(newPassword);
    const nextSession = await authService.getSession();
    await loadContext(nextSession);
  }

  const permissionSet = useMemo(() => new Set(permissions), [permissions]);
  const protectedRole = useMemo(() => isProtectedRoleProfile(profile), [profile]);

  const value = useMemo(
    () => ({
      session,
      user,
      profile,
      permissions,
      source,
      passwordRecovery,
      loading,
      contextLoading,
      error,
      signIn,
      signOut,
      refreshContext,
      changePassword,
      resetPassword: authService.resetPassword,
      completePasswordSetup,
      cancelPasswordSetup,
      isProtectedRole: protectedRole,
      hasPermission: (permissionCode) => protectedRole || permissionSet.has(permissionCode),
      hasAnyPermission: (permissionCodes = []) => protectedRole || permissionCodes.some((code) => permissionSet.has(code)),
    }),
    [contextLoading, error, loading, passwordRecovery, permissionSet, permissions, profile, protectedRole, session, source, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
