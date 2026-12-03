import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { factoryService } from "../../../../services/factoryService.js";
import FactoryWorkspacePage from "../FactoryWorkspacePage.jsx";
import { fulfilmentSlipLines } from "../../components/dispatch/fulfilmentSlip.js";

const dispatch = {
  id: "dispatch-1", dispatch_no: "D-1", status: "draft", dispatch_date: "2026-08-09",
  customer_id: "customer-1", customer_name: "Outlet", items_count: 1, total_qty: 2,
  items: [{ id: "dispatch-item-1", finished_good_id: "sku-1", quantity: 2, allocations: [{ id: "allocation-1", batch_balance_id: "batch-1", quantity: 2 }] }],
};
const allDispatchPermissions = [
  "factory_finished_goods_dispatch.view", "factory_finished_goods_dispatch.create",
  "factory_finished_goods_dispatch.edit", "factory_finished_goods_dispatch.complete",
  "factory_finished_goods_dispatch.delete", "factory_finished_goods_dispatch.reverse",
];
function makeAuth(permissions = allDispatchPermissions) {
  return { permissions, hasPermission: (key) => permissions.includes(key), profile: { id: "employee-1", nickname: "Isaac" } };
}
const baseData = {
  jobOrders: [], rawMaterials: [], rawMaterialCategories: [], rawMaterialMovements: [], receivings: [], receivingBatches: [],
  factorySuppliers: [], factoryCustomers: [{ id: "customer-1", customer_name: "Outlet", status: "active" }], storageLocations: [], productions: [],
  finishedGoods: [{ id: "sku-1", product_name: "Sambal", status: "active", product_code: "SKU", current_balance: 5 }],
  finishedGoodCategories: [], productFamilies: [], productMovements: [], rawStockChecks: [], productStockChecks: [], recipes: [], sops: [],
  qcChecklistTemplates: [], auditLogs: [], accessIssues: [],
};
const batchAvailability = {
  finished_good_id: "sku-1", aggregate_balance: 5, allocatable_batch_balance: 5, unavailable_balance: 0,
  batches: [{ batch_id: "batch-1", batch_no: "B-1", available_qty: 5, location_valid: true, storage_location: "Finished Goods", storage_location_type: "Finished Goods Area", expiry_date: "", manufacturing_date: "2026-08-01" }],
  unavailable_batches: [],
};

function mount({ ui = { confirm: vi.fn().mockResolvedValue(true), notify: vi.fn() }, auth = makeAuth(), record = dispatch, dispatchView = "history" } = {}) {
  const data = { ...baseData, finishedGoodDispatches: [record] };
  const loadData = vi.spyOn(factoryService, "listFactoryData").mockResolvedValue(data);
  const listing = vi.spyOn(factoryService, "listFactoryListingPage").mockResolvedValue({ rows: [record], summary: { draft: record.status === "draft" ? 1 : 0 }, totalCount: 1, page: 1, pageSize: 20 });
  vi.spyOn(factoryService, "getFinishedGoodDispatchNoPreview").mockResolvedValue("D-NEW");
  vi.spyOn(factoryService, "getFinishedGoodBatchAvailability").mockResolvedValue(batchAvailability);
  window.history.replaceState(null, "", "/factory/warehouse/dispatch?dispatchView=" + dispatchView);
  render(<FactoryWorkspacePage initialTab="finished-goods-dispatch" auth={auth} ui={ui} />);
  return { listing, loadData };
}

function historyRow(dispatchNo = "D-1") {
  return screen.getAllByText(dispatchNo).map((node) => node.closest("tr")).find(Boolean);
}

async function prepareNew({ allocate = false } = {}) {
  fireEvent.click(await screen.findByRole("tab", { name: "Manual Dispatch" }));
  fireEvent.click(screen.getByRole("button", { name: "Customer *" }));
  fireEvent.click(await screen.findByText("Outlet"));
  fireEvent.click(screen.getByRole("button", { name: "Packaging SKU" }));
  fireEvent.click(await screen.findByText("SKU · Sambal"));
  await waitFor(() => expect(document.querySelector('[data-factory-row-field="dispatch-qty"]')).not.toBeNull());
  const quantityInput = document.querySelector('[data-factory-row-field="dispatch-qty"]');
  fireEvent.change(quantityInput, { target: { value: "2" } });
  if (!allocate) return;
  fireEvent.blur(quantityInput);
  await screen.findByRole("heading", { name: "Batch Allocation" });
  await waitFor(() => expect(screen.getByRole("button", { name: "Apply Allocation" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Apply Allocation" }));
}

function deferred() {
  let resolve;
  const promise = new Promise((complete) => { resolve = complete; });
  return { promise, resolve };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState(null, "", "/"); });

describe("Factory Finished Goods Dispatch mounted lifecycle", () => {
  it("uses the order-driven queue and moves a packed pickup to ready without dispatching", async () => {
    const order = { id: "order-1", number: "ID-1", mode: "direct", buyer: "Guest buyer", progress: "pending",
      fulfilment: { method: "pickup", pickup: { name: "Collection point", address: "Factory Road", hours: "9 am–5 pm", contact: "+60 3 1234 5678", instructions: "Use the side entrance" } },
      items: [{ sku_id: "sku-1", name: "Sambal", code: "SKU", quantity: 2, committed: 2 }] };
    const packed = { ...order, progress: "packed", dispatch: { ...dispatch, updated_at: "saved", packing_verified_at: "2026-12-02T17:50:00Z" } };
    const commands = vi.spyOn(factoryService, "factoryAgentshipFulfilment").mockImplementation(async (action) => {
      if (action === "queue") return { items: [{ ...order, method: "pickup", quantity: 2 }], has_more: false };
      if (action === "detail") return order;
      if (action === "prepare") return packed;
      if (action === "ready") return { ...packed, progress: "ready_for_collection", dispatch: { ...packed.dispatch, pickup_ready_at: "2026-12-02T18:00:00Z" } };
      throw new Error(action);
    });
    mount({ dispatchView: "pending" });
    fireEvent.click(await screen.findByRole("button", { name: "Prepare Shipment" }));
    const destination = within(await screen.findByRole("region", { name: "Fulfilment destination" }));
    expect(destination.getByRole("heading", { name: "Self Pickup" })).toBeTruthy();
    expect(destination.getByText("Factory Road")).toBeTruthy();
    expect(destination.getByText("Pickup-point contact")).toBeTruthy();
    expect(destination.getByText("Use the side entrance")).toBeTruthy();
    expect(destination.queryByText("Recipient phone")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start Preparation" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mark Ready for Collection" }));
    expect(await screen.findByRole("button", { name: "Confirm Collection" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Courier/ })).toBeNull();
    const progress = within(screen.getByRole("list", { name: "Fulfilment progress" }));
    expect(progress.getByText("Ready for Collection").getAttribute("aria-current")).toBe("step");
    expect(progress.queryByText("Dispatch")).toBeNull();
    expect(commands).toHaveBeenCalledWith("ready", order.id, { updated_at: "saved" });
    expect(commands.mock.calls.some(([action]) => action === "complete")).toBe(false);
  });

  it("sends queue filters to the server and restarts pagination when they change", async () => {
    const commands = vi.spyOn(factoryService, "factoryAgentshipFulfilment").mockResolvedValue({ items: [], has_more: true });
    mount({ dispatchView: "pending" });
    const channel = await screen.findByRole("button", { name: "Sales Channel" });
    expect(channel.textContent).toBe("All");
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await waitFor(() => expect(commands).toHaveBeenLastCalledWith("queue", null, expect.objectContaining({ offset: 25 })));
    fireEvent.click(channel);
    fireEvent.click(await screen.findByRole("option", { name: "Affiliate Sales" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), { target: { value: "ID-1" } });
    await waitFor(() => expect(commands).toHaveBeenLastCalledWith("queue", null, {
      search: "ID-1", mode: "referral", method: "", progress: "", offset: 0,
    }));
    expect(await screen.findByText("No matching orders")).toBeTruthy();
  });

  it("verifies picking from one linked product table and keeps canonical revision and batch IDs", async () => {
    vi.spyOn(factoryService, "listCouriers").mockResolvedValue([
      { value: "jt_express", label: "J&T Express" }, { value: "other", label: "Other" },
    ]);
    const prepared = { ...dispatch, updated_at: "revision-1",
      items: dispatch.items.map(item => ({ ...item, allocations: [] })) };
    const order = { id: "order-1", number: "AG-W-1", mode: "wholesale", buyer: "Fixture buyer",
      method: "delivery", quantity: 2, progress: "preparing", dispatch_id: prepared.id, dispatch: prepared,
      fulfilment: { method: "delivery", address: { recipient: "Recipient", phone: "0161234567", line1: "QA street", postcode: "50450", city: "Kuala Lumpur" } },
      items: [{ sku_id: "sku-1", name: "Sambal", code: "SKU", quantity: 2, committed: 2 }] };
    const commands = vi.spyOn(factoryService, "factoryAgentshipFulfilment").mockImplementation(async action => {
      if (action === "queue") return { items: [order], has_more: false };
      if (action === "detail") return order;
      if (action === "pack") return { ...order, progress: "packed",
        dispatch: { ...dispatch, updated_at: "revision-2", packing_verified_at: "2026-12-02T17:50:00Z" } };
      if (action === "complete") return { ...order, progress: "dispatched", dispatch: { ...dispatch, status: "completed" } };
      throw new Error(action);
    });
    mount({ dispatchView: "pending" });
    fireEvent.click(await screen.findByRole("button", { name: "Resume Fulfilment" }));
    const drawer = await screen.findByRole("dialog", { name: "AG-W-1" });
    expect(within(drawer).getAllByRole("table")).toHaveLength(1);
    expect(within(drawer).getByRole("heading", { name: "Delivery" })).toBeTruthy();
    expect(within(drawer).getByText("Planned Stock-out Date")).toBeTruthy();
    expect(within(drawer).queryByText("Actual Stock-out")).toBeNull();
    expect(within(drawer).getByRole("columnheader", { name: "Reserved" })).toBeTruthy();
    expect(within(drawer).getByRole("columnheader", { name: "Allocated" })).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: "Print Packing Slip" }).closest("section").textContent).toContain("Dispatch Items");
    const writeText = vi.fn().mockResolvedValue();
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      fireEvent.click(within(drawer).getByRole("button", { name: "Copy delivery address" }));
      expect(await within(drawer).findByText("Delivery address copied.")).toBeTruthy();
      expect(writeText).toHaveBeenCalledWith("QA street\n50450 Kuala Lumpur");
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else delete navigator.clipboard;
    }
    const verify = within(drawer).getByRole("button", { name: "Verify Packing" });
    expect(verify.disabled).toBe(true);
    expect(document.getElementById(verify.getAttribute("aria-describedby")).textContent)
      .toBe("Allocate the required quantity for every item before verifying packing.");
    fireEvent.change(within(drawer).getByRole("textbox", { name: "Picking note for SKU" }), { target: { value: "Ready at station 1" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Allocate Batches" }));
    const apply = await screen.findByRole("button", { name: "Apply Allocation" });
    await waitFor(() => expect(apply.disabled).toBe(false));
    fireEvent.click(apply);
    fireEvent.click(within(drawer).getByRole("button", { name: "Verify Packing" }));
    expect(await within(drawer).findByRole("button", { name: "Confirm Dispatch" })).toBeTruthy();
    expect(commands).toHaveBeenCalledWith("pack", order.id, {
      updated_at: "revision-1", items: [{
        finished_good_id: "sku-1", quantity: 2, remarks: "Ready at station 1", batch_no: "B-1",
        allocations: [{ batch_balance_id: "batch-1", quantity: 2 }],
      }],
    });
    const confirm = within(drawer).getByRole("button", { name: "Confirm Dispatch" });
    expect(confirm.disabled).toBe(true);
    expect(document.getElementById(confirm.getAttribute("aria-describedby")).textContent)
      .toBe("Select a courier.");
    const courier = within(drawer).getByRole("button", { name: /Courier/ });
    await waitFor(() => expect(courier.disabled).toBe(false));
    fireEvent.click(courier);
    fireEvent.click(await screen.findByRole("option", { name: "Other" }));
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(drawer).getByRole("textbox", { name: /Custom Courier Name/ }), { target: { value: "QA Courier" } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(courier);
    fireEvent.change(await screen.findByRole("textbox", { name: "Search Courier" }), { target: { value: "J&T" } });
    expect(screen.queryByRole("option", { name: "Other" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "J&T Express" }));
    expect(within(drawer).queryByRole("textbox", { name: /Custom Courier Name/ })).toBeNull();
    fireEvent.click(confirm);
    await waitFor(() => expect(commands).toHaveBeenCalledWith("complete", order.id, {
      updated_at: "revision-2", carrier_id: "jt_express", tracking_reference: "",
    }));
  });

  it("shows the History method and actual stock-out in the same read-only linked drawer", async () => {
    const completed = { ...dispatch, status: "completed", agentship_order_id: "order-1", fulfilment_method: "delivery",
      created_at: "2026-08-09T08:00:00+08:00", completed_at: "2026-08-09T10:00:00+08:00" };
    vi.spyOn(factoryService, "factoryAgentshipFulfilment").mockResolvedValue({
      id: "order-1", number: "ID-1", mode: "direct", progress: "dispatched", dispatch: completed,
      fulfilment: { method: "delivery", address: { recipient: "Guest", line1: "QA street" } },
      items: [{ sku_id: "sku-1", name: "Sambal", code: "SKU", quantity: 2, committed: 0 }],
    });
    mount({ record: completed });
    await screen.findByText("D-1");
    expect(within(historyRow()).getByText("Delivery").closest(".badge-info")).toBeTruthy();
    fireEvent.click(within(historyRow()).getByRole("button", { name: "View details" }));
    const drawer = within(await screen.findByRole("dialog", { name: "ID-1" }));
    expect(drawer.getByText("Preparation Started")).toBeTruthy();
    expect(drawer.getByText("Actual Stock-out")).toBeTruthy();
    expect(drawer.queryByText("Planned Stock-out Date")).toBeNull();
    expect(drawer.queryByRole("button", { name: "Confirm Dispatch" })).toBeNull();
    expect(drawer.getByRole("button", { name: "View Batches" })).toBeTruthy();
  });

  it("keeps buyer identity and financial fields off a recipient packing slip", () => {
    const text = fulfilmentSlipLines({ brand: "Idamans", number: "AG-D-17", buyer: "Agent buyer",
      fulfilment: { address: { recipient: "Final customer", phone: "0123456789", line1: "Test street" } },
      items: [{ name: "Sambal", quantity: 1, price: "11.12", margin: "2.78" }] }).join("\n");
    expect(text).toContain("Final customer");
    expect(text).toContain("1 × Sambal");
    expect(text).not.toMatch(/Agent buyer|11[.]12|2[.]78/);
  });

  it("completes an eligible draft once and refreshes dispatch history plus Factory data", async () => {
    const { listing, loadData } = mount();
    const complete = vi.spyOn(factoryService, "completeFinishedGoodDispatch").mockResolvedValue({ ...dispatch, status: "completed" });
    await screen.findAllByText("D-1");
    fireEvent.click(within(historyRow()).getByRole("button", { name: "Complete" }));
    await waitFor(() => expect(complete).toHaveBeenCalledWith(dispatch));
    expect(complete).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(listing).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(loadData).toHaveBeenCalledTimes(2));
  });

  it("cancels an eligible draft once and refreshes only dispatch history", async () => {
    const { listing, loadData } = mount();
    const cancel = vi.spyOn(factoryService, "cancelFinishedGoodDispatch").mockResolvedValue({ ...dispatch, status: "cancelled" });
    await screen.findAllByText("D-1");
    fireEvent.click(within(historyRow()).getByRole("button", { name: "More row actions" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith(dispatch));
    expect(cancel).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(listing).toHaveBeenCalledTimes(2));
    expect(loadData).toHaveBeenCalledTimes(1);
  });

  it("saves a new dispatch draft through the mounted form with one history refresh", async () => {
    const { listing, loadData } = mount();
    const save = vi.spyOn(factoryService, "saveFinishedGoodDispatch").mockResolvedValue({ ...dispatch, id: "new", dispatch_no: "D-NEW", status: "draft" });
    const complete = vi.spyOn(factoryService, "saveAndCompleteFinishedGoodDispatch");
    const cancel = vi.spyOn(factoryService, "cancelFinishedGoodDispatch");
    await prepareNew();
    fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      customer_id: "customer-1", customer_name: "Outlet", dispatch_date: expect.any(String), status: "draft",
      completion_request_id: expect.any(String),
      items: [expect.objectContaining({ finished_good_id: "sku-1", quantity: "2", allocations: [] })],
    }));
    await waitFor(() => expect(listing).toHaveBeenCalledTimes(2));
    expect(loadData).toHaveBeenCalledTimes(1);
    expect(complete).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("Dispatch Items")).toBeNull());
  });

  it("uses the authoritative allocatable batch balance for Dispatch availability", async () => {
    mount();
    await prepareNew();
    await waitFor(() => expect(factoryService.getFinishedGoodBatchAvailability).toHaveBeenCalledWith(expect.objectContaining({
      finishedGoodId: "sku-1",
      dispatchId: null,
    })));
    expect(screen.getAllByText("5 Packs").length).toBeGreaterThan(0);
  });

  it("shows zero when the authoritative batch projection has no allocatable stock", async () => {
    mount();
    factoryService.getFinishedGoodBatchAvailability.mockResolvedValueOnce({
      ...batchAvailability,
      allocatable_batch_balance: 0,
      batches: [],
      unavailable_balance: 5,
      unavailable_batches: [{ batch_id: "batch-1", exclusion_reason: "Storage Location Missing", unavailable_qty: 5 }],
    });
    await prepareNew();
    await waitFor(() => expect(screen.getAllByText("0 Packs").length).toBeGreaterThan(0));
    expect(screen.getAllByText("No allocation").length).toBeGreaterThan(0);
  });

  it("directly completes a new dispatch with its caller-owned request ID and batch allocation", async () => {
    const { listing, loadData } = mount();
    const complete = vi.spyOn(factoryService, "saveAndCompleteFinishedGoodDispatch").mockResolvedValue({ ...dispatch, id: "new", dispatch_no: "D-NEW", status: "completed" });
    const save = vi.spyOn(factoryService, "saveFinishedGoodDispatch");
    const cancel = vi.spyOn(factoryService, "cancelFinishedGoodDispatch");
    await prepareNew({ allocate: true });
    fireEvent.click(screen.getByRole("button", { name: "Complete Dispatch" }));
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({
      customer_id: "customer-1", customer_name: "Outlet", dispatch_date: expect.any(String),
      completion_request_id: expect.any(String),
      items: [expect.objectContaining({ finished_good_id: "sku-1", quantity: "2", allocations: [expect.objectContaining({ batch_id: "batch-1", batch_no: "B-1", quantity: 2 })] })],
    }));
    await waitFor(() => expect(listing).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(loadData).toHaveBeenCalledTimes(2));
    expect(save).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("Dispatch Items")).toBeNull());
    expect(screen.getByRole("tab", { name: "Manual Dispatch" })).not.toBeNull();
  });

  it("keeps a dirty create form open until the operator explicitly discards it", async () => {
    mount();
    await prepareNew();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Discard unsaved Dispatch changes?")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByText("Dispatch Items")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.queryByText("Dispatch Items")).toBeNull());
  });

  it("protects unsaved changes when navigating back to Dispatch History", async () => {
    mount();
    await prepareNew();
    fireEvent.click(screen.getByRole("tab", { name: "Dispatch History" }));
    expect(screen.getByText("Discard unsaved Dispatch changes?")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByText("Dispatch Items")).not.toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Dispatch History" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Manual Dispatch" })).not.toBeNull());
  });

  it("keeps a rejected new dispatch completion open and retryable without a successful refresh", async () => {
    const notify = vi.fn();
    const { listing, loadData } = mount({ ui: { confirm: vi.fn().mockResolvedValue(true), notify } });
    const complete = vi.spyOn(factoryService, "saveAndCompleteFinishedGoodDispatch")
      .mockRejectedValueOnce(new Error("reject"))
      .mockResolvedValue({ ...dispatch, id: "new", dispatch_no: "D-NEW", status: "completed" });
    await prepareNew({ allocate: true });
    fireEvent.click(screen.getByRole("button", { name: "Complete Dispatch" }));
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Dispatch Items")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Complete Dispatch" }).disabled).toBe(false);
    expect(listing).toHaveBeenCalledTimes(1);
    expect(loadData).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: "Failed to complete dispatch", tone: "error" }));
    fireEvent.click(screen.getByRole("button", { name: "Complete Dispatch" }));
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(listing).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(loadData).toHaveBeenCalledTimes(2));
  });

  it("keeps a rejected new draft open and retryable without a successful refresh", async () => {
    const notify = vi.fn();
    const { listing, loadData } = mount({ ui: { confirm: vi.fn().mockResolvedValue(true), notify } });
    const save = vi.spyOn(factoryService, "saveFinishedGoodDispatch")
      .mockRejectedValueOnce(new Error("reject"))
      .mockResolvedValue({ ...dispatch, id: "new", dispatch_no: "D-NEW", status: "draft" });
    await prepareNew();
    fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Dispatch Items")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Save Draft" }).disabled).toBe(false);
    expect(listing).toHaveBeenCalledTimes(1);
    expect(loadData).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: "Failed to save dispatch", tone: "error" }));
    fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(listing).toHaveBeenCalledTimes(2));
  });

  it("deduplicates rapid repeated Save Draft submissions while the first request is pending", async () => {
    const pending = deferred();
    const { listing } = mount();
    const save = vi.spyOn(factoryService, "saveFinishedGoodDispatch").mockReturnValue(pending.promise);
    await prepareNew();
    const saveButton = screen.getByRole("button", { name: "Save Draft" });
    fireEvent.click(saveButton);
    fireEvent.click(saveButton);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    pending.resolve({ ...dispatch, id: "new", dispatch_no: "D-NEW", status: "draft" });
    await waitFor(() => expect(listing).toHaveBeenCalledTimes(2));
  });

  it("hides or disables current dispatch actions when create, complete, and delete permissions are absent", async () => {
    mount({ auth: makeAuth(["factory_finished_goods_dispatch.view"]) });
    await screen.findAllByText("D-1");
    fireEvent.click(screen.getByRole("tab", { name: "Manual Dispatch" }));
    expect(screen.getByText("Create permission required")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save Draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Complete" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("hides draft-only edit, complete, and cancel actions after a dispatch is completed", async () => {
    mount({ record: { ...dispatch, status: "completed" } });
    await screen.findAllByText("D-1");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Complete" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("requires a reason and reverses a completed dispatch once from its immutable detail", async () => {
    const completed = { ...dispatch, status: "completed", completed_at: "2026-08-09T10:00:00+08:00" };
    mount({ record: completed });
    const reverse = vi.spyOn(factoryService, "reverseFinishedGoodDispatch").mockResolvedValue({
      ...completed,
      status: "reversed",
      reversal_reason: "Test dispatch cleanup",
      reversed_by_name: "Isaac",
      reversed_at: "2026-08-10T10:00:00+08:00",
    });
    await screen.findAllByText("D-1");
    fireEvent.click(within(historyRow()).getByRole("button", { name: "View details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reverse Dispatch" }));
    const confirm = screen.getAllByRole("button", { name: "Reverse Dispatch" }).at(-1);
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Reason *" }), { target: { value: "Test dispatch cleanup" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(reverse).toHaveBeenCalledTimes(1));
    expect(reverse).toHaveBeenCalledWith(expect.objectContaining({ id: completed.id, status: "completed" }), "Test dispatch cleanup", expect.any(String));
    await screen.findByText("Dispatch Reversal");
    expect(screen.getByText("Test dispatch cleanup")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Reverse Dispatch" })).toBeNull();
  });

  it("does not expose completed Dispatch reversal without canonical permission", async () => {
    mount({ auth: makeAuth(["factory_finished_goods_dispatch.view"]), record: { ...dispatch, status: "completed" } });
    await screen.findAllByText("D-1");
    fireEvent.click(within(historyRow()).getByRole("button", { name: "View details" }));
    expect(await screen.findByText("Completed finished goods dispatch record.")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Reverse Dispatch" })).toBeNull();
  });
});
