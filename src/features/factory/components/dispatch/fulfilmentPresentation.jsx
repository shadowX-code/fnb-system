import { Store, Truck } from "lucide-react";
import StatusBadge from "../../../../components/ui/StatusBadge.jsx";
import { salesModes } from "../../utils/agentshipLabels.js";

export const dispatchScope = "factory_finished_goods_dispatch.";
export const modeLabel = mode => mode === "direct" ? "Direct Sales" : salesModes[mode] || mode;
const deliveryMethod = { label: "Delivery", tone: "blue", surface: "badge-info", Icon: Truck };
const pickupMethod = { label: "Self Pickup", tone: "amber", surface: "badge-warning", Icon: Store };
export const fulfilmentMethod = method => method === "delivery" ? deliveryMethod : method === "pickup" ? pickupMethod : null;
export const methodLabel = (method, fallback = "—") => fulfilmentMethod(method)?.label ?? fallback;

export function FulfilmentMethodBadge({ method, fallback = "—" }) {
  const info = fulfilmentMethod(method);
  return info ? <StatusBadge tone={info.tone} icon={info.Icon} className="whitespace-nowrap">{info.label}</StatusBadge> : fallback;
}
export const stageLabel = {
  pending: "Pending Preparation", preparing: "Preparing", packed: "Packed",
  ready_for_collection: "Ready for Collection", collected: "Collected",
  dispatched: "Dispatched", delivered: "Delivered", received: "Received", cancelled: "Cancelled", closed: "Closed",
};

export function fulfilmentActionLabel(stage) {
  return stage && stage !== "pending" ? "Resume Fulfilment" : "Prepare Shipment";
}

export function FulfilmentStatus({ value }) {
  const status = ["collected", "delivered", "received", "closed"].includes(value) ? "completed"
    : ["pending", "cancelled"].includes(value) ? value : "in_progress";
  return <StatusBadge status={status}>{stageLabel[value] || value}</StatusBadge>;
}
