import { useState } from "react";
import Field from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import ToggleField from "../../../components/forms/ToggleField.jsx";
import AdminSettingsSection, { AdminDetailGrid } from "../../../components/layout/AdminSettingsSection.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import { factoryService } from "../../../services/factoryService.js";
import { money } from "../utils/factoryFormatters.js";
import useResource from "../hooks/useAgentshipResource.js";

const profiles = [
  ["retail", "Retail", "Online Shop and Affiliate Sales"],
  ["wholesale", "Wholesale"], ["consignment", "Consignment"], ["dropshipping", "Dropshipping"],
];
const regions = [
  ["west_malaysia", "West Malaysia"], ["sabah", "Sabah"], ["sarawak", "Sarawak"], ["labuan", "Labuan"],
];
const rules = [
  ["unavailable", "Unavailable"], ["free", "Free"], ["fixed", "Fixed"], ["quantity", "Quantity-based"],
  ["weight", "Weight-based"], ["manual", "Manual Quotation"],
];
const labels = Object.fromEntries(rules);
const options = pairs => pairs.map(([value, label]) => ({ value, label }));
const rateLabel = { fixed: "Rate per shipment (RM)", quantity: "Rate per pack (RM)", weight: "Rate per started kg (RM)" };
const offerRules = ["fixed", "quantity", "weight", "manual"];
const editableOffer = { basis: "subtotal", threshold: "", max_subsidy: "", regions: [] };
const previewDefaults = { region: "west_malaysia", subtotal: "", packs: "1", grams: "" };

function asProfile(draft) {
  return {
    rule: draft.rule,
    regions: Object.fromEntries(regions.map(([key]) => {
      const { enabled, rate } = draft.regions[key];
      return [key, { enabled: draft.rule !== "unavailable" && enabled,
        ...(rateLabel[draft.rule] && enabled && rate !== "" && rate != null ? { rate: Number(rate) } : {}) }];
    })),
    ...(offerRules.includes(draft.rule) && draft.free_shipping && {
      free_shipping: { ...draft.free_shipping, threshold: Number(draft.free_shipping.threshold),
        ...(draft.free_shipping.max_subsidy != null && draft.free_shipping.max_subsidy !== ""
          ? { max_subsidy: Number(draft.free_shipping.max_subsidy) } : { max_subsidy: null }) },
    }),
  };
}

function NumericField({ label, value, onChange, whole, optional, max }) {
  return <Field label={label} required={!optional}><input className="control w-full" type="number"
    required={!optional} step={whole ? 1 : 0.01} min={whole ? 1 : 0} max={max ?? 99999999}
    value={value ?? ""} onChange={event => onChange(event.target.value)} /></Field>;
}

function ProfileFields({ draft, update, previewQuote, quote, previewError, previewBusy }) {
  const [example, setExample] = useState(previewDefaults);
  const offer = draft.free_shipping;
  const editOffer = (change) => update("free_shipping", { ...offer, ...change });
  const enabledRegions = regions.filter(([key]) => draft.regions[key].enabled);
  return <>
    <SelectField label="Shipping method" options={options(rules)} value={draft.rule} onChange={value => {
      if (value === draft.rule) return;
      update("rule", value);
      update("regions", Object.fromEntries(regions.map(([key]) => [key, { enabled: draft.regions[key].enabled }])));
    }} />
    {draft.rule === "weight" && <p className="type-caption text-text-secondary">
      Set measured shipment weights per sales pack under Shipping Weights. Quotes round the combined weight up to the next kilogram.
    </p>}
    {draft.rule === "manual" && <p className="type-caption text-text-secondary">
      Confirm the base fee for each transaction before payment or dispatch. FeedX applies any shipping subsidy from the order quote.
    </p>}
    {draft.rule !== "unavailable" && <fieldset className="space-y-2"><legend className="type-body-sm font-semibold">Regional availability and rates</legend>
      {regions.map(([key,label]) => {
        const region = draft.regions[key];
        const editRegion = change => update("regions", { ...draft.regions, [key]: { ...region, ...change } });
        return <div className="grid min-h-11 items-center gap-2 border-b border-border pb-2 sm:grid-cols-2" key={key}>
          <ToggleField label={label} density="compact" checked={region.enabled} onChange={enabled => {
            update("regions", { ...draft.regions, [key]: { ...region, enabled } });
            if (!enabled && offer?.regions.includes(key)) editOffer({ regions: offer.regions.filter(value => value !== key) });
          }} />
          {rateLabel[draft.rule] && region.enabled && <NumericField label={rateLabel[draft.rule]} value={region.rate}
            max={999999} onChange={rate => editRegion({ rate })} />}
        </div>;
      })}
    </fieldset>}
    {offerRules.includes(draft.rule) && <fieldset className="space-y-3 border-t border-border pt-3">
      <ToggleField label="Free-shipping threshold" density="compact" checked={Boolean(offer)}
        onChange={enabled => update("free_shipping", enabled ? { ...editableOffer } : null)} />
      {offer && <>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Threshold based on" options={options([["subtotal","Discounted product subtotal"],["packs","Pack quantity"]])}
            value={offer.basis} onChange={basis => editOffer({ basis, threshold: "" })} />
          <NumericField label={offer.basis === "packs" ? "Threshold (packs)" : "Threshold (RM)"} value={offer.threshold}
            whole={offer.basis === "packs"} onChange={threshold => editOffer({ threshold })} />
          <NumericField label="Maximum subsidy (RM)" optional value={offer.max_subsidy} max={999999}
            onChange={max_subsidy => editOffer({ max_subsidy })} />
        </div>
        <p className="type-caption text-text-secondary">Leave the cap blank to cover the full fee. A capped offer can leave a remaining shipping charge.</p>
        <fieldset className="grid gap-2 sm:grid-cols-2"><legend className="type-body-sm font-semibold">Offer regions</legend>
          {enabledRegions.map(([key,label]) => <label key={key} className="flex min-h-8 items-center gap-2 text-sm">
            <input type="checkbox" checked={offer.regions.includes(key)} onChange={event =>
              editOffer({ regions: event.target.checked ? [...offer.regions,key] : offer.regions.filter(value => value !== key) })} />{label}
          </label>)}
          {!enabledRegions.length && <p className="type-caption text-text-secondary">Enable a shipping region first.</p>}
        </fieldset>
      </>}
    </fieldset>}
    <AdminSettingsSection title="Shipping Quote Preview" collapsible>
      <div className="space-y-3 py-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Destination region" options={options(regions)} value={example.region}
            onChange={region => setExample({ ...example, region })} />
          <NumericField label="Discounted product subtotal (RM)" value={example.subtotal}
            onChange={subtotal => setExample({ ...example, subtotal })} optional />
          <NumericField label="Quantity (packs)" whole value={example.packs} optional
            onChange={packs => setExample({ ...example, packs })} />
          {draft.rule === "weight" && <NumericField label="Total packed weight (g)" value={example.grams} whole optional
            onChange={grams => setExample({ ...example, grams })} />}
        </div>
        <button type="button" className="btn-secondary btn-sm" disabled={previewBusy || !example.packs || example.subtotal === ""
          || (draft.rule === "weight" && !example.grams)}
          onClick={() => previewQuote({ region: example.region, subtotal: Number(example.subtotal),
            packs: Number(example.packs), grams: example.grams ? Number(example.grams) : null }, JSON.stringify([asProfile(draft), example]))}>
          {previewBusy ? "Calculating…" : "Preview quote"}
        </button>
        {previewError && <p role="alert" className="type-body-sm text-danger">{previewError}</p>}
        {quote?.key === JSON.stringify([asProfile(draft),example]) && <div role="status"><AdminDetailGrid items={[
          ["Base shipping", quote.value.shipping_base == null ? "To be quoted" : money(quote.value.shipping_base)],
          ["Offer", quote.value.free_shipping?.qualified ? "Threshold met" : quote.value.free_shipping ? "Below threshold" : "None"],
          ["Confirmed shipping fee", quote.value.delivery_fee == null ? "To be quoted" : money(quote.value.delivery_fee)],
        ]} /></div>}
      </div>
    </AdminSettingsSection>
  </>;
}

function PickupFields({ draft, update }) {
  return <>
    <ToggleField label="Enable Self Pickup" density="compact" checked={draft.pickup_enabled} onChange={value => update("pickup_enabled", value)} />
    {draft.pickup_enabled && <>
      <Field label="Pickup point name"><input className="control w-full" required maxLength={160} value={draft.pickup_name || ""}
        onChange={event => update("pickup_name", event.target.value)} /></Field>
      <Field label="Full collection address"><textarea className="control w-full" required maxLength={500} rows={3} value={draft.pickup_address || ""}
        onChange={event => update("pickup_address", event.target.value)} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">{[["pickup_hours", "Collection hours", 200], ["pickup_contact", "Collection contact", 160]].map(([key, label, max]) =>
        <Field key={key} label={label}><input className="control w-full" required maxLength={max} value={draft[key] || ""}
          onChange={event => update(key, event.target.value)} /></Field>)}</div>
      <Field label="Pickup instructions (optional)"><textarea className="control w-full" maxLength={500} rows={2} value={draft.pickup_instructions || ""}
        onChange={event => update("pickup_instructions", event.target.value)} /></Field>
    </>}
  </>;
}

export default function ProgrammeFulfilmentSettings({ programme, manage }) {
  const [refresh, reload] = useState(0);
  const read = useResource(() => factoryService.agentFulfilmentSettings(programme), JSON.stringify([programme, refresh]));
  const [editor, setEditor] = useState(null);
  const [draft, edit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState({});
  const saved = read.data;
  const update = (key, value) => edit(previous => ({ ...previous, [key]: value }));
  const open = (key, values) => { setEditor(key); edit(values); setError(""); setPreview({}); };
  const close = () => setEditor(null);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const revision = saved.revision;
    const { pickup_enabled, pickup_name, pickup_address, pickup_hours, pickup_contact, pickup_instructions, delivery_rule, fixed_fee } = draft;
    const changes = editor === "pickup" ? { revision, pickup_enabled, pickup_name, pickup_address, pickup_hours,
      pickup_contact, pickup_instructions, delivery_rule, fixed_fee: fixed_fee == null ? null : Number(fixed_fee) }
      : editor === "weights" ? { revision, profile_key: editor, shipping_weights: Object.fromEntries(Object.entries(draft)
        .filter(([, weight]) => weight !== "" && weight != null).map(([sku, weight]) => [sku, Number(weight)])) }
      : { revision, profile_key: editor, profile: asProfile(draft) };
    try {
      await factoryService.agentFulfilmentSettings(programme, changes);
      close();
      reload(n => n + 1);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  async function previewQuote(values, key) {
    setPreview({ busy: true });
    try {
      const value = await factoryService.agentFulfilmentSettings(programme, { preview: true, profile: asProfile(draft), ...values });
      setPreview({ quote: { key, value } });
    } catch (cause) { setPreview({ error: cause.message }); }
  }

  const title = editor === "pickup" ? "Pickup Settings" : editor === "weights" ? "Shipping Weights"
    : profiles.find(([key]) => key === editor)?.[1] + " Shipping Profile";
  const settings = saved?.shipping_profiles;
  return <AdminSettingsSection title="Shipping & Delivery" action={manage && saved &&
    <button type="button" className="btn-secondary btn-sm" onClick={() => open("weights", { ...saved.shipping_weights })}>Shipping Weights</button>}>
    {read.loading && <p role="status" className="type-body-sm">Loading shipping and delivery settings…</p>}
    {read.error && <p role="alert" className="type-body-sm">{read.error} <button type="button" className="btn-secondary btn-sm"
      onClick={() => reload(n => n + 1)}>Retry</button></p>}
    {settings && <div className="grid gap-3 sm:grid-cols-2">{profiles.map(([key,label,channels]) => {
      const profile = settings[key];
      const available = profile.rule === "unavailable" ? [] : regions.filter(([area]) => profile.regions[area]?.enabled);
      return <AdminSettingsSection key={key} title={label} status={<Badge tone={available.length ? "success" : "neutral"}>
        {available.length ? labels[profile.rule] : "Unavailable"}
      </Badge>} action={manage && <button type="button" className="btn-secondary btn-sm"
        aria-label={"Edit " + label + " shipping profile"} onClick={() => open(key, profile)}>Edit</button>}>
        {channels && <p className="type-caption text-text-secondary">{channels}</p>}
        <AdminDetailGrid items={[
          ["Regions", available.length ? available.map(([area,name]) => name +
            (profile.regions[area].rate != null ? " · " + money(profile.regions[area].rate) : "")).join("\n") : "None"],
          ["Threshold", profile.free_shipping ? (profile.free_shipping.basis === "packs"
            ? profile.free_shipping.threshold + " packs" : money(profile.free_shipping.threshold)) : "None"],
        ]} />
      </AdminSettingsSection>;
    })}</div>}
    {saved && <AdminSettingsSection title="Pickup Settings" status={<Badge tone={saved.pickup_enabled ? "success" : "neutral"}>
      {saved.pickup_enabled ? "Enabled" : "Unavailable"}
    </Badge>} action={manage && <button type="button" className="btn-secondary btn-sm" aria-label="Edit pickup settings"
      onClick={() => open("pickup", saved)}>Edit</button>}>
      {saved.pickup_enabled && <AdminDetailGrid items={[
        ["Pickup point", saved.pickup_name], ["Collection address", saved.pickup_address], ["Collection hours", saved.pickup_hours],
        ["Collection contact", saved.pickup_contact], ...(saved.pickup_instructions ? [["Pickup instructions", saved.pickup_instructions]] : []),
      ]} />}
    </AdminSettingsSection>}
    {editor && <Drawer width="lg" title={title} onClose={busy ? undefined : close}
      footer={<button type="submit" form="programme-fulfilment" className="btn-primary" disabled={busy || preview.busy}>Save</button>}>
      <form className="space-y-4" id="programme-fulfilment" onSubmit={save}><fieldset disabled={busy} className="space-y-4">
        {editor === "pickup" ? <PickupFields draft={draft} update={update} />
          : editor === "weights" ? <>
            <p className="type-body-sm text-text-secondary">Enter the measured packed shipping weight of one sale unit in grams. Leave unknown weights blank.</p>
            {(saved.shipping_products ?? []).map(product => <NumericField key={product.id}
              label={product.name + " · " + product.code + " (g per pack)"} value={draft[product.id]} max={1000000000}
              whole optional onChange={weight => update(product.id, weight)} />)}
            {!saved.shipping_products?.length && <p>Enrol Finished Goods in Programme Settings first.</p>}
          </> : <ProfileFields draft={draft} update={update} previewQuote={previewQuote} quote={preview.quote}
            previewBusy={preview.busy} previewError={preview.error} />}
        {error && <div role="alert" className="space-y-2 text-danger"><p>{error}</p>
          {error.includes("changed") && <button className="btn-secondary" type="button"
            onClick={() => { close(); reload(n => n + 1); }}>Reload latest settings</button>}</div>}
      </fieldset></form>
    </Drawer>}
  </AdminSettingsSection>;
}
