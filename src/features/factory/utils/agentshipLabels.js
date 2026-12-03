export const salesModes = {
  wholesale: "Wholesale",
  consignment: "Consignment",
  referral: "Affiliate Sales",
  dropshipping: "Dropshipping",
};

export const salesChannels = { ...salesModes, direct: "Online Shop" };

export const affiliateCommission = "Affiliate Commission";
export const affiliateSalesRebate = "Affiliate Sales Rebate";

// Existing RPC error messages retain their contract wording.
export const displayAgentshipError = (message) => message
  ?.replace(/\bCustomer Referral\b/g, salesChannels.referral)
  .replace(/\bDirect Sales\b/g, salesChannels.direct);
