const bankNames = {
  ABMB0212: "Alliance Bank", ABB0233: "Affin Bank", AMBB0209: "AmBank", AGRO01: "Agrobank",
  BCBB0235: "CIMB", BIMB0340: "Bank Islam", BKRM0602: "Bank Rakyat", BMMB0341: "Bank Muamalat",
  BSN0601: "BSN", CIT0219: "Citibank", HLB0224: "Hong Leong Bank", HSBC0223: "HSBC", KFH0346: "Kuwait Finance House",
  MB2U0227: "Maybank2u", MBU0227: "Maybank2u", MBB0228: "Maybank2E", OCBC0229: "OCBC",
  PBB0233: "Public Bank", RHB0218: "RHB", SCB0216: "Standard Chartered", UOB0226: "UOB",
  ABB0234: "Affin Sandbox", BOCM01: "Bank of China Sandbox", UOB0229: "UOB Sandbox",
};
const businessBankNames = {
  ABB0235: "AFFINMAX", ABMB0213: "Alliance BizSmart", AGRO02: "AGRONetBIZ", AMBB0208: "AmAccess Biz",
  BCBB0235: "BizChannel@CIMB", BIMB0340: "Bank Islam eBanker", BKRM0602: "i-bizRAKYAT",
  BMMB0342: "iBiz Muamalat", BNP003: "BNP Paribas", CIT0218: "CitiDirect BE", DBB0199: "Deutsche Bank Autobahn",
  HLB0224: "HLB ConnectFirst", HSBC0223: "HSBCnet", KFH0346: "KFH Online", MBB0228: "Maybank2E",
  OCBC0229: "Velocity@ocbc", PBB0233: "PBe", PBB0234: "PB enterprise", RHB0218: "RHB Reflex",
  SCB0215: "SC Straight2Bank", UOB0228: "UOB BIBPlus",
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

const groups = {
  fpx_personal: ["FPX Personal Banking", ["fpx"]],
  fpx_business: ["FPX Business Banking", ["fpxb2b1"]],
  card: ["Credit/Debit Card", ["billplz","ocbc","twoctwop","mpgs","secureacceptance","ebpgmbb","amexmbb","paydee","mgate","senangpay"]],
  duitnow_qr: ["DuitNow QR", ["duitnow_qr","duitnowqr","dnqr","rhbqr"]],
  e_wallet: ["E-Wallet", ["boost","touchngo","twoctwopwallet","razerpaywallet"]],
  simulator: ["Sandbox Simulator", ["billplz","simulator","faker","fpx"]],
};
const sandboxBanks = new Set(["ABB0234","BOCM01","UOB0229"]);

function routeDefinition(code, category, sandbox) {
  if (code === "BP-FKR01" && !sandbox) return null;
  if (Object.hasOwn(other, code)) {
    const [group, label, methodCodes] = other[code];
    return { group, category: group, label, methodCodes };
  }
  if (code.startsWith("B2B1-") && Object.hasOwn(businessBankNames, code.slice(5))) {
    return { group:"fpx", category:"fpx_business", label:businessBankNames[code.slice(5)], methodCodes:["fpxb2b1"] };
  }
  const testBank = /^TEST00\d{2}$/.test(code);
  if (!sandbox && (testBank || sandboxBanks.has(code))) return null;
  const label = (Object.hasOwn(bankNames,code) && bankNames[code]) || (testBank && "Test Bank " + code.slice(4));
  return category === "fpx" && label ? { group:"fpx", category:"fpx_personal", label, methodCodes:["fpx"] } : null;
}

export function billplzPaymentMethods(collection, gateways, environment = "staging") {
  if (!Array.isArray(collection?.payment_methods)) throw Error("Collection payment methods unavailable");
  const sandbox = environment === "staging";
  const methods = collection.payment_methods.filter(method => validCode.test(method?.code ?? "") &&
    typeof method.name === "string" && typeof method.active === "boolean" &&
    (sandbox || !/sandbox|simulator|faker|bp-fkr01/i.test(`${method.code} ${method.name}`))).slice(0, 100)
    .map(({ code, name, active }) => ({ code, name: name.slice(0, 90), active }));
  if (!Array.isArray(gateways?.payment_gateways)) return { methods, checkout: [], gateways_verified: false };

  const categories = new Map(Object.entries(groups).filter(([key]) => key !== "simulator" || sandbox)
    .map(([key,[label,codes]]) => [key,{ key,label,methods:methods.filter(item => codes.includes(item.code.toLowerCase())),routes:[] }]));
  const knownCodes = new Set([...categories.values()].flatMap(category => category.methods.map(item => item.code)));
  for (const method of methods) {
    if (!knownCodes.has(method.code)) {
      const key = "collection-" + method.code;
      categories.set(key,{ key,label:method.name,methods:[method],routes:[] });
    }
  }

  const active = new Set(methods.filter(method => method.active).map(method => method.code.toLowerCase()));
  const checkout = new Map();
  const seen = new Set();
  for (const gateway of gateways.payment_gateways) {
    const { code, category } = gateway ?? {};
    if (!validCode.test(code ?? "") || typeof gateway.active !== "boolean" || seen.has(code)) continue;
    const route = routeDefinition(code, category, sandbox);
    if (!route) continue;
    seen.add(code);
    const collectionEnabled = route.methodCodes.some(method => active.has(method));
    categories.get(route.category).routes.push({ code,label:route.label,active:gateway.active,collection_enabled:collectionEnabled });
    if (gateway.active && collectionEnabled) checkout.set(code, { code, group:route.group, label:route.label });
  }
  for (const category of categories.values()) category.routes.sort((a,b) => a.label.localeCompare(b.label));
  return { methods, checkout:[...checkout.values()].sort((a,b) => a.label.localeCompare(b.label)),
    categories:[...categories.values()], gateways_verified:true };
}
