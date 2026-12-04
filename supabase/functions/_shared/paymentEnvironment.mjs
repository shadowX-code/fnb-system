const deployments = {
  "https://ujkzdaaadnvcfayuldmh.supabase.co": {
    environment: "staging",
    adminOrigins: ["https://fnb-system-staging.vercel.app"],
  },
  "https://oyfobxdoyfuzsodogpgs.supabase.co": {
    environment: "production",
    adminOrigins: ["https://os.feedx.my", "https://feedx-os.vercel.app"],
  },
};

export function paymentDeployment(supabaseUrl) {
  return Object.hasOwn(deployments, supabaseUrl) ? deployments[supabaseUrl] : null;
}

export function billplzOrigin(environment) {
  if (environment === "staging") return "https://www.billplz-sandbox.com";
  if (environment === "production") return "https://www.billplz.com";
  throw Error("Payment environment unavailable");
}

export function idamansPaymentReturnUrl(environment, code, publicShop, corporate, agentOrder) {
  let destination;
  if (environment === "production") {
    destination = agentOrder ? "https://agent.idamans.com/portal/orders" : "https://idamans.com/track";
  } else if (environment === "staging") {
    destination = agentOrder ? "https://idamans-agent.vercel.app/portal/orders"
      : corporate ? "https://idamans-staging.vercel.app/track"
      : publicShop ? "https://idamans-shop-staging.vercel.app/track"
      : "https://idamans-agent.vercel.app/shop";
  } else {
    throw Error("Payment environment unavailable");
  }
  const redirect = new URL(destination);
  if (agentOrder) redirect.searchParams.set("id", agentOrder.id);
  if (code) redirect.searchParams.set("ref", code);
  redirect.searchParams.set("payment", "return");
  return redirect.href;
}
