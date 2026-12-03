import { useState } from "react";
import { Copy } from "lucide-react";
import { fulfilmentMethod } from "./fulfilmentPresentation.jsx";

function DestinationValue({ label, value, copyable = false, onCopy, emphasized = false }) {
  return <div className="min-w-0">
    <dt className="type-caption text-text-secondary">{label}</dt>
    <dd className="mt-0.5 flex flex-wrap items-start gap-2">
      <span className={`min-w-0 whitespace-pre-line break-words ${emphasized ? "type-body font-semibold" : "type-body-sm"}`}>{value || "—"}</span>
      {copyable && value && <button type="button" className="icon-btn shrink-0"
        onClick={() => void onCopy(value, label)} aria-label={`Copy ${label.toLowerCase()}`} title={`Copy ${label.toLowerCase()}`}>
        <Copy size={14} aria-hidden="true" />
      </button>}
    </dd>
  </div>;
}

export default function FulfilmentDestinationCard({ shipment }) {
  const [feedback, setFeedback] = useState("");
  const method = fulfilmentMethod(shipment?.method);
  if (!method) return <p className="type-body-sm text-text-secondary">No delivery or collection method recorded.</p>;
  const { Icon } = method;
  const collecting = shipment.method === "pickup";
  const pickup = shipment.pickup;
  const address = shipment.address;
  const formattedAddress = address && [address.line1, address.line2,
    [address.postcode, address.city].filter(Boolean).join(" "), address.state].filter(Boolean).join("\n");

  async function copy(value, label) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(`${label} copied.`);
    } catch {
      setFeedback("Couldn’t copy automatically. Select the text to copy it.");
    }
  }

  return <section className={`rounded-control border p-3 sm:p-4 ${method.surface}`} aria-label="Fulfilment destination">
    <h3 className="mb-2 flex items-center gap-2 type-section-title font-bold"><Icon size={20} aria-hidden="true" />{method.label}</h3>
    <dl className="grid min-w-0 gap-3 text-text-primary sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="grid min-w-0 content-start gap-2">
        <DestinationValue label={collecting ? "Pickup point" : "Recipient"} value={collecting ? pickup?.name : address?.recipient} emphasized />
        <DestinationValue label={collecting ? "Collection address" : "Delivery address"} value={collecting ? pickup?.address : formattedAddress} copyable onCopy={copy} />
      </div>
      <div className="grid min-w-0 content-start gap-2">
        <DestinationValue label={collecting ? "Pickup-point contact" : "Recipient phone"} value={collecting ? pickup?.contact : address?.phone}
          copyable onCopy={copy} />
        {collecting && <DestinationValue label="Collection hours" value={pickup?.hours} />}
      </div>
      {collecting && pickup?.instructions && <div className="sm:col-span-2">
        <DestinationValue label="Collection instructions" value={pickup.instructions} />
      </div>}
    </dl>
    <p role="status" className={feedback ? "mt-2 type-caption text-text-primary" : "sr-only"}>{feedback}</p>
  </section>;
}
