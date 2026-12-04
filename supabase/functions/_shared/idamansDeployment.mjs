import { paymentDeployment } from "./paymentEnvironment.mjs";

export const liveAgentOrigin = "https://agent.idamans.com";
export const liveShopOrigin = "https://idamans.com";
export const liveAgentRedirect = liveAgentOrigin + "/portal/profile";

export function isAgentEmailOtp(value) {
  return typeof value === "string" && value.length === 6 && /^[0-9]+$/.test(value);
}

const workload = {
  ownerId: "team_4Xt5PL4r56PxeproAxgfJgqa",
  environment: "production",
  issuer: "https://oidc.vercel.com/shadowxs-projects-5e91a0d4",
  audience: "https://vercel.com/shadowxs-projects-5e91a0d4",
};
const stagingProject = "prj_6OqDzpEHcAjqrx5NUzbcHuWEL02q";
const productionProjects = { agent: "prj_D0d0nEiuwAbVG4P97tpgMVT3XmyM", shop: "prj_lrmF35QS9xnRpKqQLfhAg5kOFVSO" };

export function idamansDeployment(supabaseUrl) {
  const environment = paymentDeployment(supabaseUrl)?.environment;
  if (!environment) return null;
  const live = environment === "production";
  return {
    environment, live,
    agentOrigin: live ? liveAgentOrigin : "https://idamans-agent.vercel.app",
    shopOrigin: live ? liveShopOrigin : "https://idamans-staging.vercel.app",
    workload: surface => ({
      ...workload,
      projectId: live ? productionProjects[surface] : stagingProject,
    }),
  };
}

/** A Live tester route requires an explicitly configured short window. */
export function liveUatOpen(until, now = Date.now()) {
  const endsAt = Date.parse(until ?? "");
  return endsAt > now && endsAt <= now + 2 * 60 * 60 * 1000;
}
