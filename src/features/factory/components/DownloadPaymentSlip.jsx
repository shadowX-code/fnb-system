import { useState } from "react";
import { factoryService } from "../../../services/factoryService.js";

export default function DownloadPaymentSlip({ programme, payment }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function download() {
    setBusy(true);
    setError("");
    try {
      const file = await factoryService.factoryAgentshipTrade(programme, "trade_payment_slip", { id: payment.id });
      const extension = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" }[file.mime];
      if (!extension) throw Error("The payment slip format is unavailable.");
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.content), value => value.charCodeAt(0))], { type: file.mime }));
      const link = Object.assign(document.createElement("a"), { href: url, download: "payment-slip." + extension });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <><button type="button" className="btn-secondary" disabled={busy} onClick={download}>Download payment slip</button>
    {error && <p className="type-body-sm font-semibold text-danger" role="alert">{error}</p>}</>;
}
