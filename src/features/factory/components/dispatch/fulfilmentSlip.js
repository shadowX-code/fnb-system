export function fulfilmentSlipLines({ brand, number, fulfilment, items }) {
  const address = fulfilment?.address;
  const pickup = fulfilment?.pickup;
  return [
    brand, "Packing slip", number, "",
    ...(address ? [address.recipient, address.phone, address.line1, address.line2,
      [address.postcode, address.city].filter(Boolean).join(" "), address.state]
      : [pickup?.name, pickup?.address, pickup?.hours, pickup?.contact]),
    "", "Items",
    ...items.map(item => `${item.quantity} × ${item.name}`),
  ].filter(value => value != null);
}

export function printFulfilmentSlip(order) {
  const tab = window.open("", "_blank");
  if (!tab) throw new Error("Allow the print window to open, then try again.");
  tab.opener = null;
  const doc = tab.document;
  doc.title = order.number + " packing slip";
  const sheet = doc.createElement("pre");
  sheet.style.cssText = "white-space: pre-wrap; font: 14px/1.6 system-ui; margin: 2rem;";
  sheet.textContent = fulfilmentSlipLines(order).join("\n");
  doc.body.append(sheet);
  tab.focus();
  tab.print();
}
