const operations = {
  trade: new Set([
    "checkout_quote", "order_list", "order_detail", "retail_submit", "order_submit", "order_payment", "order_cancel", "order_return_request",
    "order_delivery_link", "dropshipping_payment_options", "dropshipping_start_payment",
    "consignment_list", "consignment_detail", "consignment_request", "consignment_cancel", "consignment_receive", "consignment_sale_declare",
    "consignment_disposition_request", "consignment_return_cancel", "consignment_return_tracking", "consignment_settlement_list", "consignment_settlement_detail",
    "consignment_settlement_payment", "payments_workspace", "trade_payment_instructions", "trade_fulfilment_options", "trade_payment_slip",
  ]),
  earnings: new Set(["earnings_dashboard", "earnings_statement", "referral_link", "notification_read", "agent_invitation", "simulate"]),
  storefront: new Set(["storefront_catalogue", "storefront_quote", "storefront_submit", "storefront_status", "storefront_payment", "storefront_slip", "storefront_start_payment"]),
};

export function readCommerceCommand(section, input) {
  const publicShop = section === "public_shop";
  if (Object.keys(input).length !== 2 || !operations[publicShop ? "storefront" : section]?.has(input.action) || !input.data ||
      typeof input.data !== "object" || Array.isArray(input.data)) throw Error();
  if (Object.hasOwn(input.data, "save_contact") &&
      (section !== "trade" || input.action !== "order_submit" || input.data.mode !== "dropshipping" ||
        !input.data.save_contact || typeof input.data.save_contact !== "object" || Array.isArray(input.data.save_contact) ||
        Object.keys(input.data.save_contact).some(key => key !== "email"))) throw Error();
  if (section !== "storefront" && !publicShop) return { action: input.action, data: input.data };
  const { code, ...data } = input.data;
  if (Object.hasOwn(data, "online_only")) throw Error();
  if ((!publicShop || code != null) && (typeof code !== "string" || !/^[a-f0-9]{32}$/.test(code))) throw Error();
  if (publicShop && ["storefront_payment", "storefront_slip"].includes(input.action)) throw Error();
  if (input.action === "storefront_start_payment" &&
      (Object.keys(data).some(key => !["order_id", "lookup_token", ...(publicShop ? ["gateway_code"] : [])].includes(key)) ||
        (Object.hasOwn(data, "gateway_code") && (typeof data.gateway_code !== "string" || !/^[A-Za-z0-9_-]{2,48}$/.test(data.gateway_code))) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(data.order_id ?? "") ||
        !/^[0-9a-f]{64}$/.test(data.lookup_token ?? ""))) throw Error();
  if (input.action === "storefront_submit" &&
      (typeof data.quote_token !== "string" || !/^[a-f0-9]{64}$/.test(data.quote_token) ||
        !data.fulfilment || typeof data.fulfilment !== "object" || !["delivery", "pickup"].includes(data.fulfilment.method))) throw Error();
  return { action: input.action.slice("storefront_".length), code: code ?? null, data };
}
