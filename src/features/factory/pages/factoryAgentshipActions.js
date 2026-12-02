const reason = { name: "reason", label: "Reason", type: "textarea", required: true };
const reference = { name: "reference", label: "Payment reference", required: true };
const dispatch = { name: "dispatch_id", label: "Completed Factory dispatch", type: "dispatch", required: true };
const review = (label, approve, fields = []) => ({ label, defaults: { approve }, fields });

const paymentFields = [
  { name: "amount", label: "Full outstanding amount (RM)", type: "number", required: true, readOnly: true },
  { name: "paid_on", label: "Payment date", type: "date", required: true },
  { name: "method", label: "Payment method", type: "choice", required: true, options: [
    ["bank_transfer", "Bank transfer"], ["cash", "Cash"], ["card", "Card"], ["other", "Other"],
  ] }, reference,
  { name: "evidence", label: "Payment evidence or receipt reference", type: "textarea", required: true },
  { name: "notes", label: "Notes (optional)", type: "textarea" },
];
const deliveryFee = { label: "Confirm Delivery Fee", fields: [{ name: "delivery_fee", label: "Delivery fee (RM)", type: "number", required: true }] };
const paymentReview = (action) => ({ label: "Review Payment", submitLabel: "Confirm review", action, fields: [
  { name: "decision", label: "Decision", type: "choice", required: true, options: [["verify", "Verify payment"], ["reject", "Reject payment"]] },
] });

export const tradeActions = {
  staff_order_payment: { label: "Record Payment", fields: paymentFields },
  staff_statement_payment: { label: "Record Payment", fields: paymentFields },
  review_order_payment: paymentReview("order_verify_payment"),
  review_statement_payment: paymentReview("consignment_settlement_verify_payment"),
  retail_approve: { label: "Verify retail sale", fields: [{ name: "verified_reference", label: "Verified third-party seller and transaction reference", required: true }, reason] },
  retail_reject: { label: "Reject retail evidence", fields: [reason] },
  retail_refund: { label: "Record retail refund", fields: [{ name: "packs", label: "Refunded packs", type: "number", required: true }, reason] },
  order_confirm_delivery_fee: deliveryFee,
  consignment_confirm_delivery_fee: deliveryFee,
  order_approve: { label: "Approve order" },
  order_reject: { label: "Reject order", fields: [reason] },
  order_cancel: { label: "Cancel order", fields: [reason, { name: "refund_reference", label: "Refund reference (if paid)" }] },
  order_verify_payment: review("Verify payment", true),
  order_reject_payment: { ...review("Reject payment evidence", false), action: "order_verify_payment" },
  order_dispatch_link: { label: "Link dispatch", fields: [dispatch] },
  order_tracking_update: { label: "Update delivery tracking", submitLabel: "Save tracking", fields: [
    { name: "carrier", label: "Carrier", required: true },
    { name: "tracking_reference", label: "Tracking reference", required: true },
  ] },
  order_deliver: { label: "Confirm delivery" },
  order_return_request: { label: "Record return request", fields: [{ name: "items", label: "Returned products", type: "returned_items", required: true }, reason] },
  order_return_review: review("Approve return", true, [{ name: "restock", label: "Return these batches to available stock", type: "restock" }]),
  order_return_reject: { ...review("Reject return", false, [reason]), action: "order_return_review" },
  consignment_approve: { label: "Approve stock request" },
  consignment_reject: { label: "Reject stock request", fields: [reason] },
  consignment_cancel: { label: "Cancel stock request", fields: [reason] },
  consignment_dispatch_link: { label: "Link dispatch", fields: [dispatch] },
  consignment_close: { label: "Close consignment" },
  consignment_sale_review: review("Confirm declared sale", true),
  consignment_sale_reject: { ...review("Reject declared sale", false, [reason]), action: "consignment_sale_review" },
  consignment_disposition_review: review("Approve stock adjustment", true),
  consignment_return_no_restock: {
    label: "Record return without restocking", action: "consignment_disposition_review",
    defaults: { approve: true, restock: false }, fields: [reason],
  },
  consignment_disposition_reject: { ...review("Reject stock adjustment", false, [reason]), action: "consignment_disposition_review" },
  consignment_settlement_verify_payment: review("Verify settlement payment", true),
  consignment_settlement_reject_payment: {
    ...review("Reject settlement evidence", false), action: "consignment_settlement_verify_payment",
  },

};

export const earningsActions = {
  earnings_generate: {
    label: "Generate draft statement",
    fields: [
      { name: "agent_id", label: "Agent", type: "select", required: true },
      { name: "month", label: "Closed month", type: "month", required: true },
    ],
  },
  earnings_adjust: {
    label: "Add adjustment",
    fields: [{ name: "amount", label: "Amount (MYR)", type: "number", required: true }, reason],
  },
  earnings_approve: { label: "Approve statement" },
  earnings_settle: { label: "Record settlement", fields: [reference] },
  referral_settings: {
    label: "Edit storefront settings", submitLabel: "Save",
    fields: [
      { name: "customer_id", label: "Factory retail customer", type: "customer", required: true },
    ],
  },
  material_save: {
    label: "Save marketing material", submitLabel: "Save",
    fields: [
      { name: "title", label: "Title", required: true },
      { name: "body", label: "Content", type: "textarea", required: true },
      { name: "url", label: "HTTPS link (optional)", type: "url" },
    ],
  },
  material_archive: { label: "Archive material" },
};

export const settlementActions = {
  select_sales: {
    label: "Prepare statement draft",
    fields: [{ name: "event_ids", label: "Confirmed sales", type: "events", required: true }],
  },
};
