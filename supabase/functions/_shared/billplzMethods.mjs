const bankNames = {
  ABMB0212: "Alliance Bank", ABB0233: "Affin Bank", AMBB0209: "AmBank", AGRO01: "Agrobank",
  BCBB0235: "CIMB", BIMB0340: "Bank Islam", BKRM0602: "Bank Rakyat", BMMB0341: "Bank Muamalat",
  BSN0601: "BSN", CIT0219: "Citibank", HLB0224: "Hong Leong Bank", HSBC0223: "HSBC", KFH0346: "Kuwait Finance House",
  MB2U0227: "Maybank2u", MBU0227: "Maybank2u", MBB0228: "Maybank2E", OCBC0229: "OCBC",
  PBB0233: "Public Bank", RHB0218: "RHB", SCB0216: "Standard Chartered", UOB0226: "UOB",
  ABB0234: "Affin Sandbox", BOCM01: "Bank of China Sandbox", UOB0229: "UOB Sandbox",
};
const other = {
  "BP-BILLPLZ1": ["card", "Visa / Mastercard (Billplz)", ["billplz"]],
  "BP-OCBC1": ["card", "Visa / Mastercard (OCBC)", ["ocbc"]],
  "BP-2C2PC": ["card", "Visa / Mastercard (2C2P)", ["twoctwop"]],
  "BP-2C2PU": ["card", "UnionPay (2C2P)", ["twoctwop"]],
  "BP-MPGS1": ["card", "Card (MPGS)", ["mpgs"]],
  "BP-CYBS1": ["card", "Card (Secure Acceptance)", ["secureacceptance"]],
  "BP-EBPG1": ["card", "Visa / Mastercard", ["ebpgmbb"]],
  "BP-EBPG2": ["card", "American Express", ["amexmbb"]],
  "BP-PAYDE": ["card", "Card (Paydee)", ["paydee"]],
  "BP-MGATE1": ["card", "Visa / Mastercard / American Express", ["mgate"]],
  "BP-SGP01": ["card", "Card (senangPay)", ["senangpay"]],
  "BP-RHBQR": ["duitnow_qr", "DuitNow QR", ["duitnow_qr", "duitnowqr", "dnqr", "rhbqr"]],
  "BP-BST01": ["e_wallet", "Boost", ["boost"]],
  "BP-TNG01": ["e_wallet", "Touch ’n Go eWallet", ["touchngo"]],
  "BP-2C2PGRB": ["e_wallet", "GrabPay", ["twoctwopwallet"]],
  "BP-2C2PBST": ["e_wallet", "Boost", ["twoctwopwallet"]],
  "BP-2C2PTNG": ["e_wallet", "Touch ’n Go eWallet", ["twoctwopwallet"]],
  "BP-2C2PSHPE": ["e_wallet", "ShopeePay", ["twoctwopwallet"]],
  "BP-RZRGRB": ["e_wallet", "GrabPay", ["razerpaywallet"]],
  "BP-RZRBST": ["e_wallet", "Boost", ["razerpaywallet"]],
  "BP-RZRTNG": ["e_wallet", "Touch ’n Go eWallet", ["razerpaywallet"]],
  "BP-RZRSHPE": ["e_wallet", "ShopeePay", ["razerpaywallet"]],
  "BP-FKR01": ["simulator", "Billplz Simulator", ["billplz", "simulator", "faker", "fpx"]],
};
const validCode = /^[A-Za-z0-9_-]{2,48}$/;

export function billplzPaymentMethods(collection, gateways) {
  if (!Array.isArray(collection?.payment_methods)) throw Error("Collection payment methods unavailable");
  const methods = collection.payment_methods.filter(method => validCode.test(method?.code ?? "") &&
    typeof method.name === "string" && typeof method.active === "boolean").slice(0, 100)
    .map(({ code, name, active }) => ({ code, name: name.slice(0, 90), active }));
  if (!Array.isArray(gateways?.payment_gateways)) return { methods, checkout: [], gateways_verified: false };
  const active = new Set(methods.filter(method => method.active).map(method => method.code.toLowerCase()));
  const checkout = new Map();
  for (const gateway of gateways.payment_gateways) {
    const { code, category } = gateway ?? {};
    if (!validCode.test(code ?? "") || gateway.active !== true) continue;
    const bank = (Object.hasOwn(bankNames, code) ? bankNames[code] : undefined) || (/^TEST00\d{2}$/.test(code) ? "Test Bank " + code.slice(4) : undefined);
    const choice = category === "fpx" && bank ? ["fpx", bank, ["fpx"]] : Object.hasOwn(other, code) ? other[code] : undefined;
    if (!choice || !choice[2].some(method => active.has(method))) continue;
    checkout.set(code, { code, group: choice[0], label: choice[1] });
  }
  return { methods, checkout: [...checkout.values()].sort((a,b) => a.label.localeCompare(b.label)), gateways_verified: true };
}
