import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { factoryService } from "../../../../services/factoryService.js";
import AssistedTradeDrawer from "../AssistedTradeDrawer.jsx";
import FactoryAgentshipPage from "../FactoryAgentshipPage.jsx";

const permissions = vi.hoisted(() => ({ manage: true, recorder: false }));
vi.mock("../../hooks/useFactoryPermissions.js", () => ({ default: () => ({
  can: key => permissions.manage || permissions.recorder && ["factory_agents.view","factory_agents.record"].includes(key),
}) }));

function mount(order, view = "orders") {
  vi.spyOn(factoryService, "readFactoryAgents").mockResolvedValue({ programme_id: "programme", programmes: [{ id: "programme", name: "Idamans" }] });
  const trade = vi.spyOn(factoryService, "factoryAgentshipTrade").mockImplementation(async (_, action) => {
    if (action === "trade_overview") return { month:"2026-11",as_of:"2026-12-03",period_available:true,active_agents:2,net_sales:125,completed_packs:10,
      order_queues:{ referral:{ payment_review:3 } },consignment_requests:2,overdue_statements:1,reward_drafts:1,
      channels:[{ mode:"direct",completed_packs:5,net_sales:75 },{ mode:"referral",completed_packs:5,net_sales:50 }],
      rewards:{ commission:{ estimated:5,approved:8,paid:4 },rebate:{ estimated:1,approved:0,paid:2 } } };
    if (action === "order_list") return { items: [order] };
    if (action === "order_detail") return order;
    if (action === "trade_payment_instructions") return { instructions: "Manual transfer" };
    if (action === "order_verify_payment") return { ...order, payment_status: "verified" };
    throw Error(action);
  });
  render(<FactoryAgentshipPage view={view} />);
  return trade;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); permissions.manage = true; permissions.recorder = false; window.history.replaceState(null, "", "/"); });

describe("Factory Agentship operations", () => {
  it("renders monthly performance and exact operational queue links", async () => {
    window.history.replaceState(null, "", "/?month=2026-11");
    const trade = mount(null, "overview");
    const queue = await screen.findByRole("link", { name: /Review payment/ });
    expect(queue.textContent).toContain("3");
    expect(queue.getAttribute("href")).toBe("/factory/agent-programme/orders?programme=programme&mode=referral&queue=payment_review");
    expect(screen.getByRole("link", { name: /Follow up overdue statements/ }).getAttribute("href"))
      .toBe("/factory/agent-programme/settlements?programme=programme&status=overdue");
    expect(screen.getByText("Active agents")).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Online Shop" })).toBeTruthy();
    expect(screen.getByText(/5\.00 estimated .*4\.00 paid/)).toBeTruthy();
    expect(trade).toHaveBeenCalledWith("programme", "trade_overview", { month:"2026-11" });
  });

  it("opens the exact sales channel and payment review queue from the Overview link", async () => {
    window.history.replaceState(null, "", "/?programme=programme&mode=referral&queue=payment_review");
    const trade = mount({ id: "order", number: "AFF-001", status: "approved" });
    await screen.findByText("AFF-001");
    expect(screen.getByRole("tab", { name:"Affiliate Sales" }).getAttribute("aria-selected")).toBe("true");
    expect(trade).toHaveBeenCalledWith("programme", "order_list", { mode:"referral",queue:"payment_review" });
  });

  it("uses the six server buckets as toggle filters on mixed and channel tabs", async () => {
    window.history.replaceState(null, "", "/?mode=all");
    const statuses = ["Action Required", "Pending Payment", "Pending Fulfilment", "Ready for Collection", "In Transit", "Completed"];
    vi.spyOn(factoryService, "readFactoryAgents").mockResolvedValue({ programme_id:"programme" });
    vi.spyOn(factoryService, "readAgentshipStorefront").mockResolvedValue({});
    const summary = { action_required:8, pending_payment:7, pending_fulfilment:6, ready_collection:5, in_transit:4, completed:3 };
    const trade = vi.spyOn(factoryService, "factoryAgentshipTrade").mockResolvedValue({ items:[],summary,next_cursor:null });
    render(<FactoryAgentshipPage view="orders" />);
    const cards = within(await screen.findByRole("region",{ name:"Order status summary" }));
    await cards.findByRole("button",{name:"Pending Fulfilment 6"});
    expect(cards.getAllByRole("button")).toHaveLength(6);
    statuses.forEach((label,index)=>expect(cards.getByRole("button",{name:`${label} ${8-index}`})).toBeTruthy());
    const pending = cards.getByRole("button",{name:"Pending Fulfilment 6"});
    fireEvent.click(pending);
    await waitFor(()=>expect(trade).toHaveBeenLastCalledWith("programme","order_list",{queue:"pending_fulfilment"}));
    expect(pending.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(pending);
    await waitFor(()=>expect(trade).toHaveBeenLastCalledWith("programme","order_list",{}));
    expect(pending.getAttribute("aria-pressed")).toBe("false");

    for (const [tab,mode] of [["Wholesale","wholesale"],["Dropshipping","dropshipping"],["Online Shop","direct"],["Affiliate Sales","referral"]]) {
      fireEvent.click(screen.getByRole("tab",{name:tab}));
      fireEvent.click(await cards.findByRole("button",{name:"In Transit 4"}));
      await waitFor(()=>expect(trade).toHaveBeenLastCalledWith("programme","order_list",{mode,queue:"in_transit"}));
    }
  });

  it("only links to Operations for the blocked retail channel", async () => {
    const settings = vi.spyOn(factoryService, "readAgentshipStorefront").mockResolvedValue({
      channels: { direct: { available: true }, referral: { available: false, blocker: "online_payment" } },
    });
    mount({ id: "order", number: "ID-001", status: "approved" });
    fireEvent.click(await screen.findByRole("tab", { name: "Online Shop" }));
    await waitFor(() => expect(settings).toHaveBeenCalledWith("programme"));
    expect(screen.queryByRole("link", { name: "Review Operations" })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Affiliate Sales" }));
    const link = await screen.findByRole("link", { name: "Review Operations" });
    expect(link.getAttribute("href")).toBe("/factory/agent-programme/settings?programme=programme&section=operations");
    expect(screen.queryByRole("heading", { name: /Public Shop Checkout|Marketing Materials/i })).toBeNull();
    expect(settings).toHaveBeenCalledTimes(1);
  });

  it("shows saved item previews in every tab and keeps Sales Source on All Orders", async () => {
    const order = { id: "order-items", number: "AG-W-ITEMS", mode: "wholesale", status: "approved", quantity: 7,
      items: [
        { id: "line-1", label: "Saved sambal", variant: "6 × 20 g sachets", sku_code: "S40", quantity: 6 },
        { id: "line-2", label: "Saved sauce", variant: "250 g bottle", sku_code: "B25", quantity: 1 },
      ] };
    const trade = mount(order);
    await screen.findByText("Saved sambal");
    const headers = () => screen.getAllByRole("columnheader").map(header => header.textContent);
    expect(headers().slice(0, 4)).toEqual(["Order Reference", "Agent / Customer", "Items", "Packs"]);
    expect(screen.queryByRole("columnheader", { name: "Sales Source" })).toBeNull();
    expect(screen.getByText("6 × 20 g sachets")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /\+1 more, view all items for AG-W-ITEMS/ }));
    const dialog = within(await screen.findByRole("dialog", { name: "Items for AG-W-ITEMS" }));
    expect(dialog.getByText("Saved sauce")).toBeTruthy();
    expect(dialog.getByText(/250 g bottle/)).toBeTruthy();
    expect(dialog.getByText("1 pack")).toBeTruthy();
    expect(trade.mock.calls.some(([, action]) => action === "order_detail")).toBe(false);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Items for AG-W-ITEMS" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Items for AG-W-ITEMS" })).toBeNull());
    fireEvent.click(screen.getByRole("tab", { name: "All Orders" }));
    await waitFor(() => expect(trade).toHaveBeenCalledWith("programme", "order_list", {}));
    expect(screen.getByRole("columnheader", { name: "Sales Source" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "View details" })).toBeTruthy();
  });

  it("opens Review Payment directly from the row and uses the canonical trade command", async () => {
    const trade = mount({ id: "order", number: "WS-001", status: "approved", payment_status: "submitted", amount: 140 });
    fireEvent.click(await screen.findByRole("button", { name: "Review Payment" }));
    fireEvent.click(await screen.findByRole("button", { name: /Decision/ }));
    fireEvent.click(screen.getByRole("option", { name: "Verify payment" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm review" }));
    await waitFor(() => expect(trade).toHaveBeenCalledWith("programme", "order_verify_payment", {
      id: "order", approve: true, request_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    }));
  });

  it("prefills a historical courier as Other and keeps the tracking reference required for an edit", async () => {
    vi.spyOn(factoryService, "listCouriers").mockResolvedValue([{ value: "other", label: "Other" }]);
    const order = { id: "order", number: "ID-001", mode: "direct", status: "dispatched",
      fulfilment: { method: "delivery" }, carrier: "Local Courier" };
    const trade = mount(order);
    trade.mockImplementation(async (_, action) => {
      if (action === "order_list") return { items: [order] };
      if (action === "order_detail" || action === "order_tracking_update") return order;
      throw Error(action);
    });
    fireEvent.click(await screen.findByRole("button", { name: "More row actions" }));
    fireEvent.click(await screen.findByRole("button", { name: "Update delivery tracking" }));
    const modal = within(await screen.findByRole("dialog", { name: "Update delivery tracking" }));
    expect(modal.getByRole("textbox", { name: /Custom Courier Name/ }).value).toBe("Local Courier");
    const save = modal.getByRole("button", { name: "Save tracking" });
    expect(save.disabled).toBe(true);
    fireEvent.change(modal.getByRole("textbox", { name: /Tracking reference/ }), { target: { value: "QA-1" } });
    fireEvent.click(save);
    await waitFor(() => expect(trade).toHaveBeenCalledWith("programme", "order_tracking_update", expect.objectContaining({
      id: order.id, carrier_id: "other", carrier: "Local Courier", tracking_reference: "QA-1",
    })));
  });

  it("refreshes an open Consignment drawer and prevents stale approval", async () => {
    const entry = { id:"consignment", number:"AG-C-373", mode:"consignment", status:"submitted", quantity:4, amount:100,
      delivery_method:"pickup", fulfilment:{ method:"pickup",pickup:{ name:"Factory collection",address:"Fixture address" } },
      eligibility:{ membership:"active",approval:"approved",limit_packs:20,exposure_packs:4 } };
    let status = "submitted";
    vi.spyOn(factoryService,"readFactoryAgents").mockResolvedValue({ programme_id:"programme", programmes:[{ id:"programme",name:"Idamans" }] });
    const trade = vi.spyOn(factoryService,"factoryAgentshipTrade").mockImplementation(async (_,action) => {
      if (action === "consignment_list") return { items:[{ ...entry,status }] };
      if (action === "consignment_detail") return { ...entry,status };
      throw Error(action);
    });
    render(<FactoryAgentshipPage view="consignment" />);
    fireEvent.click(await screen.findByRole("button",{ name:"View details" }));
    const drawer = within(await screen.findByRole("dialog",{ name:"AG-C-373" }));
    expect(await drawer.findByRole("button",{ name:"Approve stock request" })).toBeTruthy();
    status = "approved";
    fireEvent.click(drawer.getByRole("button",{ name:"Approve stock request" }));
    await screen.findByText(/This record changed/);
    expect(await drawer.findByText("Approved",{ exact:true, selector:"header .badge span" })).toBeTruthy();
    expect(drawer.queryByRole("button",{ name:"Approve stock request" })).toBeNull();
    expect(drawer.getByRole("button",{ name:"Prepare Shipment" })).toBeTruthy();
    expect(trade.mock.calls.some(([,action]) => action === "consignment_approve")).toBe(false);
    status = "cancelled";
    act(() => window.dispatchEvent(new Event("focus")));
    expect(await drawer.findByText("Cancelled",{ exact:true })).toBeTruthy();
    expect(drawer.queryByRole("button",{ name:"Prepare Shipment" })).toBeNull();
  });

  it("creates an assisted wholesale order with the selected agent and canonical SKU", async () => {
    const trade = mount({ id: "existing", number: "WS-001", status: "submitted" });
    trade.mockImplementation(async (_, action, data) => {
      if (action === "order_list") return { items: [] };
      if (action === "trade_fulfilment_options") return {
        delivery: null, pickup: { location_id: "warehouse", name: "Factory collection", address: "Fixture address", hours: "By appointment", contact: "Fixture contact" },
      };
      if (action === "staff_options") return data.agent_id
        ? { state: "ready", policy_version: 2, minimum_wholesale_packs: 10, rank: "Silver", products: [{ sku_id: "pack", name: "Retail pouch", code: "SKU6", unit_price: 10 }] }
        : { policy_available: true, agents: [{ id: "member", name: "QA agent" }] };
      if (action === "staff_checkout_quote") return { token: "pickup-quote", amount: 100, fulfilment: { delivery_fee: 0 } };
      if (action === "staff_create_trade" || action === "order_detail") return { id: "new", number: "WS-002", status: "submitted" };
      throw Error(action);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Create Order" }));
    const agentSelect = await screen.findByRole("button", { name: /^Agent / });
    await waitFor(() => expect(agentSelect.disabled).toBe(false));
    fireEvent.click(agentSelect);
    const search = screen.getByRole("textbox", { name: "Search Agent" });
    fireEvent.change(search, { target: { value: "QA" } });
    await waitFor(() => expect(trade).toHaveBeenCalledWith("programme", "staff_options", { search: "QA" }));
    fireEvent.click(await screen.findByRole("option", { name: "QA agent" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add Product" }).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Add Product" }));
    fireEvent.click(screen.getByRole("option", { name: /Retail pouch/ }));
    expect(screen.getByText(/9 more packs/)).toBeTruthy();
    fireEvent.change(await screen.findByRole("spinbutton", { name: "Retail pouch quantity" }), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: /Order source/ }));
    fireEvent.click(screen.getByRole("option", { name: "Phone" }));
    expect(screen.getAllByText("RM100.00").length).toBe(2);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Create Order" })).getByRole("button", { name: /^Delivery Method/ }));
    fireEvent.click(screen.getByRole("option", { name: "Self Pickup" }));
    expect(screen.getByText("Factory collection")).toBeTruthy();
    await waitFor(() => expect(within(screen.getByRole("dialog", { name: "Create Order" })).getByRole("button", { name: "Create Order" }).disabled).toBe(false));
    fireEvent.submit(document.getElementById("assisted-trade"));
    await waitFor(() => expect(trade).toHaveBeenCalledWith("programme", "staff_create_trade", expect.objectContaining({
      agent_id: "member", mode: "wholesale", source: "phone", items: [{ sku_id: "pack", quantity: 10 }], fulfilment: { method: "pickup" },
      quote_token: "pickup-quote",
    })));
    await screen.findByRole("dialog", { name: "WS-002" });
  });

  it("keeps payment actions out of view-only order details", async () => {
    permissions.manage = false;
    mount({ id: "order", number: "WS-001", status: "approved", payment_status: "submitted", amount: 140 });
    fireEvent.click(await screen.findByRole("button", { name: "View details" }));
    await screen.findByRole("dialog", { name: "WS-001" });
    expect(screen.queryByRole("button", { name: "Review Payment" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Create Order" })).toBeNull();
  });
});

describe("Staff trade catalogue states", () => {
  const directory = { policy_available: true, agents: [{ id: "member", name: "QA member" }] };
  const product = { sku_id: "pouch", code: "QA-6", name: "Retail pouch", unit_price: 15 };
  const ready = { state: "ready", rank: "Starter", policy_version: 1, minimum_wholesale_packs: 10,
    approval: "approved", limit: 20, exposure: 5, headroom: 15, products: [product] };
  function drawer(mode, load) {
    const service = vi.spyOn(factoryService, "factoryAgentshipTrade").mockImplementation(load);
    render(<AssistedTradeDrawer mode={mode} programme="programme" close={vi.fn()} completed={vi.fn()} />);
    return service;
  }
  async function chooseAgent() {
    fireEvent.click(screen.getByRole("button", { name: /^Agent / }));
    fireEvent.click(await screen.findByRole("option", { name: "QA member" }));
  }
  async function addProduct() {
    const add = screen.getByRole("button", { name: "Add Product" });
    await waitFor(() => expect(add.disabled).toBe(false));
    fireEvent.click(add);
    fireEvent.click(screen.getByRole("option", { name: /Retail pouch/ }));
  }

  it("keeps items visible when a draft is the only policy", async () => {
    drawer("wholesale", async () => ({ ...directory, policy_available: false }));
    const items = within(screen.getByRole("region", { name: "Order Items" }));
    await items.findByText(/No published policy is currently effective/);
    expect(items.getByRole("button", { name: "Add Product" }).disabled).toBe(true);
    expect(screen.getByRole("dialog", { name: "Create Order" })).toBe(document.activeElement);
  });

  it("distinguishes an agent prerequisite, a pending read, a failed read and a successful empty catalogue", async () => {
    let fail;
    let retry = false;
    drawer("wholesale", async (_, action, data) => {
      if (!data.agent_id) return directory;
      if (retry) return { ...ready, products: [] };
      return new Promise((resolve, reject) => { fail = reject; });
    });
    await screen.findByText(/Select an agent to see/);
    await chooseAgent();
    await screen.findByText(/Loading eligible products/);
    fail(new Error("Catalogue service unavailable"));
    await screen.findByText("Catalogue service unavailable");
    retry = true;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("No eligible products for this agent and channel.");
  });

  it("calculates consignment exposure and distinguishes stock value from settlement", async () => {
    drawer("consignment", async (_, action, data) => data.agent_id ? ready : directory);
    await chooseAgent();
    await addProduct();
    const input = screen.getByRole("spinbutton", { name: "Retail pouch quantity" });
    fireEvent.change(input, { target: { value: "10" } });
    expect(screen.getByText("Remaining headroom").nextSibling.textContent).toBe("5 packs");
    expect(screen.getByText("Requested stock value").nextSibling.textContent).toBe("RM150.00");
    expect(screen.getByText(/No payment is due/)).toBeTruthy();
    fireEvent.change(input, { target: { value: "16" } });
    expect(screen.getByText(/exceeds available headroom/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create Consignment" }).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "0.5" } });
    expect(screen.getByText(/Enter a whole quantity/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove Retail pouch" }));
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.getByText("Remaining headroom").nextSibling.textContent).toBe("15 packs");
  });

  it("quotes the buyer delivery address before submitting the attributed order", async () => {
    const service = drawer("referral", async (_, action, data) => {
      if (action === "trade_fulfilment_options") return { delivery: { rule: "quantity" } };
      if (action === "staff_checkout_quote") return { token: "retail-quote", product_subtotal: 20, fulfilment: { delivery_fee: 4 } };
      if (action === "staff_create_trade") return { id: "order" };
      return data.agent_id ? { ...ready, products: [{ ...product, unit_price: 20 }] } : directory;
    });
    await chooseAgent();
    await addProduct();
    expect(screen.queryByText("Minimum order")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Order source/ }));
    fireEvent.click(screen.getByRole("option", { name: "Phone" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Delivery Method/ }));
    fireEvent.click(screen.getByRole("option", { name: "Delivery", exact: true }));
    for (const [label, value] of [["Buyer-provided affiliate code","fixture-code"],["Attribution evidence","Buyer message"],
      ["Buyer name","Test buyer"],["Buyer email","buyer@example.test"],["Recipient name","Test buyer"],["Phone","0123456789"],
      ["Address line 1","Fixture address"],["Postcode","31450"]]) {
      const input = screen.getByLabelText(label, { exact: true });
      fireEvent.change(input, { target: { value } });
    }
    if (!document.querySelector('[autocomplete="shipping address-level1"]')) {
      const state = screen.getByRole("button", { name: /State or federal territory/ });
      if (!state.textContent.includes("Perak")) {
        fireEvent.click(state);
        fireEvent.click(screen.getByRole("option", { name: "Perak" }));
        fireEvent.click(screen.getByRole("button", { name: /City or town/ }));
        fireEvent.click(screen.getByRole("option", { name: "Ipoh" }));
      }
    }
    const submit = screen.getByRole("button", { name: "Create Order" });
    await waitFor(() => expect(submit.disabled).toBe(false));
    expect(screen.getByText("RM24.00")).toBeTruthy();
    fireEvent.click(submit);
    await waitFor(() => expect(service).toHaveBeenCalledWith("programme","staff_create_trade",expect.objectContaining({
      fulfilment: { method: "delivery", address: expect.objectContaining({ line1: "Fixture address", postcode: "31450" }) },
      customer: expect.objectContaining({ name: "Test buyer" }),
      quote_token:"retail-quote", referral_code:"fixture-code", attribution_evidence:"Buyer message",items:[{ sku_id:"pouch",quantity:1 }],
    })));
  });
});

it("selects and approves monthly rewards while showing per-agent results", async () => {
  vi.spyOn(factoryService, "readFactoryAgents").mockResolvedValue({
    programme_id: "programme", programmes: [{ id:"programme", name:"Idamans" }],
  });
  const draft = { id:"rebate-a", agent_id:"a", agent_name:"QA Agent", status:"draft", kind:"rebate", amount:14.80, period:"2026-11-01" };
  const api = vi.spyOn(factoryService,"factoryAgentshipSettlements").mockImplementation(async (_,action,payload) => {
    if (action === "approve") return { results:[{ ...draft,status:"exception",message:"The draft amount changed. Review it before approval." }] };
    return { summary:{ draft_count:1, awaiting_payout:45 }, agents:[],last_closed_month:"2026-11",business_month:"2026-12",
      items:action === "reward_months" ? [{ ...draft,components:[draft] }] : action === "reward_activity"
        ? [{ agent_id:"a",agent_name:"QA Agent",packs:26,commission:15,rebate:12,return_adjustments:-2 }] : [] };
  });
  render(<FactoryAgentshipPage view="settlements" />);
  expect(screen.getAllByRole("tab").map(tab => tab.textContent)).toEqual(["Consignment","Reward Payouts"]);
  fireEvent.click(screen.getByRole("tab",{ name:"Reward Payouts" }));
  expect(await screen.findByText("Qualified Affiliate Commission")).toBeTruthy();
  expect(screen.queryByRole("button",{ name:"Generate Drafts" })).toBeNull();
  fireEvent.click(screen.getByRole("tab",{ name:"Monthly Payouts" }));
  expect((await screen.findByRole("button",{ name:"Reward type" })).textContent).toContain("All");
  fireEvent.click(await screen.findByRole("checkbox",{ name:"Select rewards for QA Agent" }));
  fireEvent.click(screen.getByRole("button",{ name:"Approve Selected" }));
  fireEvent.click(within(screen.getByRole("dialog",{ name:"Approve statements" })).getByRole("button",{ name:"Approve",exact:true }));
  await screen.findByText("The draft amount changed. Review it before approval.");
  expect(api).toHaveBeenCalledWith("programme","approve",{ family:"rewards", ids:["rebate-a"], expected_amounts:{ "rebate-a":14.8 } });
});

function mountStaffSale(search) {
  window.history.replaceState(null,"","/factory/agent-programme/consignment"+search);
  vi.spyOn(factoryService,"readFactoryAgents").mockResolvedValue({ programme_id:"programme",
    programmes:[{ id:"programme",name:"Idamans" }] });
  const entry = {
    id:"request",agent_id:"agent",number:"AG-C-TEST",agent_name:"QA Agent",mode:"consignment",status:"received",
    received_at:"2026-01-01T10:00:00Z",quantity:10,amount:150,events:[],
    items:[{sku_id:"sku-id",label:"S40",quantity:10,unit_price:15,price_snapshot:{reference_price:20}}],
    stock_activity:{sellable:10},
    lots:[{ id:"lot-id",sku_id:"sku-id",batch_no:"S40-01",label:"S40",expiry_date:"2099-12-31",available_quantity:10,custody_quantity:10 }],
    consignment_balances:{ custody_packs:10,sales_to_review:0,unissued_amount:0,issued_outstanding:0,issued_overdue:0 },
  };
  const api = vi.spyOn(factoryService,"factoryAgentshipTrade").mockImplementation(async (_,action,payload) => {
    if (action === "consignment_list") return { items:[entry],agents:[{ id:"agent",name:"QA Agent" }],consignment_balances:entry.consignment_balances };
    if (action === "consignment_detail") return entry;
    if (action === "consignment_sale_record") {
      entry.consignment_balances = { ...entry.consignment_balances,unissued_amount:30 };
      return { id:entry.id,event_id:"sale" };
    }
    throw Error(action);
  });
  const notify = vi.fn();
  render(<FactoryAgentshipPage view="consignment" onNotify={notify} />);
  return { api,notify };
}

function fillStaffSale(drawer) {
  fireEvent.change(drawer.getByRole("textbox",{ name:/External receipt reference/i }),{ target:{ value:"POS-240" } });
  fireEvent.change(drawer.getByRole("spinbutton",{ name:/Packs/ }),{ target:{ value:"2" } });
}

it("records from Agent custody with the narrower recording permission", async () => {
  permissions.manage=false;
  permissions.recorder=true;
  const { api,notify } = mountStaffSale("?agent=agent");
  expect(await screen.findByRole("heading",{ name:"Agent custody" })).toBeTruthy();
  fireEvent.click(within(screen.getByRole("heading",{name:"Agent custody"}).parentElement.parentElement).getByRole("button",{ name:"Record Sales",exact:true }));
  const drawer = within(await screen.findByRole("dialog",{ name:"Record Sales" }));
  fireEvent.click(drawer.getByRole("button",{ name:"Consignment",exact:true }));
  fireEvent.click(await screen.findByRole("option",{ name:"AG-C-TEST" }));
  expect(api).toHaveBeenCalledWith("programme","consignment_list",expect.objectContaining({ agent_id:"agent",queue:"record_sales" }));
  await drawer.findByRole("spinbutton",{ name:/Packs/ });
  expect(drawer.queryByRole("button",{ name:"Record & Confirm" })).toBeNull();
  fillStaffSale(drawer);
  fireEvent.click(drawer.getByRole("button",{ name:"Record Sales",exact:true }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("programme","consignment_sale_record",expect.objectContaining({
    agent_id:"agent",id:"request",external_reference:"POS-240",products:[{sku_id:"sku-id",quantity:2}],expected_items:[{lot_id:"lot-id",quantity:2}],
  })));
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title:"Sale recorded" }));
});

it("confirms from the received consignment and refreshes its details", async () => {
  const { api,notify } = mountStaffSale("?order=request");
  const record = within(await screen.findByRole("dialog",{ name:"AG-C-TEST" }));
  fireEvent.click(record.getByRole("button",{ name:"Record Sales" }));
  const drawer = within(await screen.findByRole("dialog",{ name:"Record Sales" }));
  await drawer.findByRole("spinbutton",{ name:/Packs/ });
  fillStaffSale(drawer);
  fireEvent.click(drawer.getByRole("button",{ name:"Record Sales",exact:true }));
  await waitFor(() => expect(api).toHaveBeenCalledWith("programme","consignment_sale_record",expect.objectContaining({
    id:"request",agent_id:"agent",products:[{sku_id:"sku-id",quantity:2}],expected_items:[{lot_id:"lot-id",quantity:2}],request_id:expect.any(String),
  })));
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title:"Sale recorded" }));
  expect(await screen.findByRole("dialog",{ name:"AG-C-TEST" })).toBeTruthy();
});

it("shows return products once per SKU, filters the queue and keeps the combined receipt in More Actions", async () => {
  const returned={id:"return-1",order_id:"consignment-1",reference:"CR-101",number:"AG-C-101",agent_name:"QA Agent",status:"requested",
    method:"drop_off",reason:"Unsold Stock",created_at:"2026-12-01T08:00:00Z",receipts:[],
    items:[{lot_id:"lot-a",sku_id:"sku",label:"Dried Shrimp Sambal",batch_no:"Batch A",quantity:2,received:0,remaining:2},
      {lot_id:"lot-b",sku_id:"sku",label:"Dried Shrimp Sambal",batch_no:"Batch B",quantity:1,received:0,remaining:1}]};
  vi.spyOn(factoryService,"readFactoryAgents").mockResolvedValue({programme_id:"programme",programmes:[{id:"programme",name:"Idamans"}]});
  const trade=vi.spyOn(factoryService,"factoryAgentshipTrade").mockImplementation(async (_,action)=>{
    if(action==="consignment_returns_queue")return {items:[returned],summary:{requested:1,awaiting_return:0,partial:0,completed:0},agents:[{id:"agent",name:"QA Agent"}]};
    return {items:[]};
  });
  render(<FactoryAgentshipPage view="consignment"/>);
  fireEvent.click(screen.getByRole("tab",{name:"Returns"}));
  const button=await screen.findByRole("button",{name:"Requested 1"});
  fireEvent.click(button);
  await waitFor(()=>expect(trade).toHaveBeenLastCalledWith("programme","consignment_returns_queue",expect.objectContaining({status:"requested"})));
  expect(button.getAttribute("aria-pressed")).toBe("true");
  const row=within(await screen.findByRole("row",{name:/CR-101/}));
  expect(row.getAllByText("Dried Shrimp Sambal")).toHaveLength(1);
  fireEvent.click(row.getByRole("button",{name:"View details"}));
  const drawer=within(screen.getByRole("dialog",{name:"Consignment Return"}));
  expect(drawer.getByText("Activity History")).toBeTruthy();
  expect(drawer.getByText("Batch A")).toBeTruthy();
  expect(drawer.getByText("Batch B")).toBeTruthy();
  fireEvent.click(drawer.getByRole("button",{name:"More row actions"}));
  fireEvent.click(await screen.findByRole("button",{name:"Receive & Complete Return"}));
  expect(screen.getByText("I checked the printed batch codes against the stock received.")).toBeTruthy();
});
