import { useEffect, useRef, useState } from "react";
import { Banknote, Building2, ChevronRight, CreditCard, Ellipsis, FlaskConical, Landmark, QrCode, RefreshCw, Wallet } from "lucide-react";
import ConfirmDialog from "../../components/feedback/ConfirmDialog.jsx";
import Modal from "../../components/feedback/Modal.jsx";
import AdminFormField from "../../components/forms/AdminFormField.jsx";
import ToggleField from "../../components/forms/ToggleField.jsx";
import AdminSettingsSection, { AdminDetailGrid } from "../../components/layout/AdminSettingsSection.jsx";
import ActionMenu from "../../components/ui/ActionMenu.jsx";
import Badge from "../../components/ui/Badge.jsx";
import { formatOperationalMoment } from "../../lib/dateTime.js";
import { readPaymentIntegrationSettings, runPaymentProviderAction } from "../../services/paymentIntegrationService.js";
import { FactoryDataSurface, FactoryTable } from "../factory/components/FactoryDataDisplay.jsx";

const refreshAfter = 6 * 60 * 60 * 1000;
const expiresAfter = 24 * 60 * 60 * 1000;
const categoryLabels = {
  fpx_personal:"FPX Personal Banking", fpx_business:"FPX Business Banking",
  card:"Credit/Debit Card", duitnow_qr:"DuitNow QR", e_wallet:"E-Wallet", simulator:"Sandbox Simulator",
};
const categoryIcons = {
  fpx_personal: Landmark,
  fpx_business: Building2,
  card: CreditCard,
  duitnow_qr: QrCode,
  e_wallet: Wallet,
  simulator: FlaskConical,
};

function capabilityAge(configured) {
  const syncedAt = Date.parse(configured.methods_discovered_at);
  return Number.isFinite(syncedAt) ? Math.max(0,Date.now() - syncedAt) : Infinity;
}

function methodCategories(catalog, sandbox) {
  if (catalog?.categories) return catalog.categories.filter(row => sandbox || row.key !== "simulator");
  return Object.entries(categoryLabels).filter(([key]) => sandbox || key !== "simulator").map(([key,label]) => {
    const routes = (catalog?.checkout ?? []).filter(item => item.group === (key === "fpx_personal" ? "fpx" : key))
      .map(item => ({ ...item, active:true, collection_enabled:true }));
    return { key,label,methods:[],routes };
  });
}

function PaymentMethods({ configured, environment, canManage, busy, perform }) {
  const catalog = configured.method_catalog;
  const explicitCodes = configured.checkout_gateway_codes ?? [];
  const [selected, setSelected] = useState(explicitCodes);
  const [expanded, setExpanded] = useState([]);
  const age = capabilityAge(configured);
  const expired = age >= expiresAfter;
  const verified = catalog?.gateways_verified === true && !expired;
  const choices = new Set(catalog?.checkout?.map(item => item.code));
  const categories = methodCategories(catalog, environment === "staging");
  const rows = categories.flatMap(category => [
    category,
    ...(expanded.includes(category.key) ? category.routes.map(route => ({ ...route, key:route.code, route:true })) : []),
  ]);
  const changed = selected.length !== explicitCodes.length || selected.some(code => !explicitCodes.includes(code));

  function routingAvailable(route) { return verified && choices.has(route.code); }
  function availability(row) {
    if (!catalog) return { label:"Awaiting sync", available:false };
    if (row.route) {
      if (!row.collection_enabled) return { label:"Collection disabled", available:false };
      if (!row.active) return { label:"Gateway inactive", available:false };
    } else if (!row.methods.some(item => item.active) && !row.routes.some(item => item.collection_enabled)) {
      return { label:row.methods.length ? "Collection disabled" : "Not offered for this collection", available:false };
    }
    return { label:row.route ? "Available" : "Collection enabled", available:true };
  }
  function routing(row) {
    if (!availability(row).available) return "—";
    if (expired) return <Badge tone="warning">Snapshot expired</Badge>;
    if (!verified) return <Badge tone="neutral">Routing unconfirmed</Badge>;
    const count = (row.route ? [row] : row.routes).filter(routingAvailable).length;
    if (!count) return "Unavailable";
    const label = row.route || row.routes.length === 1 ? "Route confirmed"
      : `${count} ${count === 1 ? "route" : "routes"} confirmed`;
    return <Badge tone="success">{label}</Badge>;
  }
  function preference(route) {
    const checked = selected.includes(route.code);
    return <ToggleField density="compact" ariaLabel={`Enable ${route.label}`} checked={checked}
      disabled={Boolean(busy) || !canManage || expired || (!checked && !routingAvailable(route))}
      onChange={enable => setSelected(current => enable ? [...current,route.code] : current.filter(code => code !== route.code))} />;
  }
  function methodName(row) {
    if (row.route) return <span className="flex min-h-9 items-center pl-6 type-body-sm text-text-secondary">{row.label}</span>;
    const Icon = categoryIcons[row.key] ?? Banknote;
    const isOpen = expanded.includes(row.key);
    const canExpand = row.routes.length > 1;
    const name = <span className="flex min-h-9 w-fit items-center gap-2 text-left type-body-sm font-semibold">
      <Icon size={16} className="shrink-0 text-text-secondary" aria-hidden="true" />
      <span>{row.label}</span>
      {canExpand && <ChevronRight size={15} className={`shrink-0 text-text-secondary ${isOpen ? "rotate-90" : ""}`} aria-hidden="true" />}
    </span>;
    if (!canExpand) return name;
    return <button type="button" className="btn-ghost flex items-center p-0" aria-expanded={isOpen}
      onClick={() => setExpanded(current => current.includes(row.key)
        ? current.filter(key => key !== row.key) : [...current,row.key])}>
      {name}
    </button>;
  }

  return <AdminSettingsSection title="Payment Methods" action={canManage && configured.integration_id &&
    <button className="btn-secondary" type="button" disabled={Boolean(busy) || !configured.verified_at || !configured.active}
      onClick={() => void perform("methods")}>
      <RefreshCw size={15} aria-hidden="true" />{busy === "methods" || busy === "test" ? "Syncing Billplz…" : "Sync Billplz"}
    </button>}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 type-caption text-text-secondary">
      <span>{configured.methods_discovered_at ? `Last provider sync ${formatOperationalMoment(configured.methods_discovered_at)}` : "No successful provider sync yet"}</span>
      {catalog && age >= refreshAfter && <Badge tone="warning">{expired ? "Capabilities expired" : "Refresh due"}</Badge>}
      {configured.methods_sync_failed_at && <Badge tone="danger">Last sync failed</Badge>}
    </div>
    {configured.methods_sync_failed_at && <p className="type-body-sm text-text-secondary">
      {catalog ? "Showing the last successful snapshot. Sync Billplz to retry." : "Sync Billplz to retry capability discovery."}
    </p>}
    {!configured.verified_at && <p className="type-body-sm text-text-secondary">Verify the merchant connection to sync payment methods.</p>}
    <FactoryDataSurface>
      <FactoryTable rowKey={row => row.key} rows={rows} mobileLayout="stack" columns={[
        { key:"method", label:"Payment Method", render:methodName },
        { key:"availability", label:"Provider Availability", render:row => <span className="type-body-sm">{availability(row).label}</span> },
        { key:"routing", label:"Direct Routing", render:routing },
        { key:"preference", label:"Enabled", render:row => {
          if (row.route) return preference(row);
          if (row.routes.length === 1) return preference(row.routes[0]);
          const count = row.routes.filter(route => selected.includes(route.code)).length;
          return count ? <span className="type-body-sm">{count} selected</span> : "—";
        } },
      ]} />
    </FactoryDataSurface>
    <div className="space-y-1 type-body-sm text-text-secondary">
      <p>Provider availability shows the methods Billplz reports for this collection. Direct routing shows which gateways FeedX can route to. Payment UAT requires a completed test payment.</p>
      <p>Enabled preferences apply to FeedX direct routing. Billplz hosted checkout uses the settings on the collection.</p>
    </div>
    {canManage && changed && <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-primary" disabled={Boolean(busy) || expired}
        onClick={() => void perform("save_methods", { codes:selected })}>Save preferences</button>
      <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => setSelected(explicitCodes)}>Discard changes</button>
    </div>}
  </AdminSettingsSection>;
}

export default function PaymentIntegrationSettings({ configured, environment, canManage, onChange, onNotify }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const live = useRef(false);
  const checkedOnOpen = useRef(false);
  const lock = useRef(false);
  const scope = { legal_entity_id:configured.id, revision:configured.revision ?? null };

  async function perform(action, input = {}, silent = false) {
    if (lock.current) return;
    lock.current = true;
    setBusy(action);
    setError("");
    try {
      const providerAction = action === "test" || action === "methods";
      const outcome = providerAction ? await runPaymentProviderAction(action, { ...scope,...input })
        : await readPaymentIntegrationSettings(action, { ...scope,...input });
      const updated = providerAction ? await readPaymentIntegrationSettings("list", { legal_entity_id:scope.legal_entity_id }) : outcome;
      if (!live.current) return;
      onChange(updated);
      if (action === "save") setEditing(false);
      if (!silent && outcome?.methods_sync !== "skipped") {
        const failed = outcome?.methods_sync === "failed";
        onNotify?.({ tone:failed ? "error" : "success", title:failed ? "Billplz capability sync failed"
          : action === "test" ? "Connection verified and methods synced"
            : action === "methods" ? "Billplz methods synced" : "Payment settings saved" });
      } else if (!silent && action === "test" && outcome?.verified) {
        onNotify?.({ tone:"success", title:"Billplz connection verified" });
      }
    } catch (cause) {
      if (live.current) setError(cause.message);
    } finally {
      lock.current = false;
      if (live.current) setBusy("");
    }
  }

  useEffect(() => {
    live.current = true;
    if (!checkedOnOpen.current && canManage && configured.active && configured.verified_at && capabilityAge(configured) >= refreshAfter) {
      checkedOnOpen.current = true;
      void perform("methods", { only_if_due:true }, true);
    }
    return () => { live.current = false; };
    // Evaluate when the Settings card opens. The server also enforces the sync interval.
  }, []);

  const configuredLabel = configured.integration_id ? "Configured" : "Not configured";
  const checkoutAction = configured.enabled ? "disable" : "enable";
  const livePreparation = environment === "production";
  return <>
    {error && !editing && <p role="alert" className="type-body-sm text-danger">{error}</p>}
    <AdminSettingsSection title="Provider Connection" action={canManage && <>
      <button className="btn-secondary" type="button" disabled={Boolean(busy) || !configured.integration_id}
        onClick={() => void perform("test")}>{busy === "test" ? "Testing connection…" : "Test Connection"}</button>
      <button className="btn-secondary" type="button" disabled={Boolean(busy) || !configured.active} onClick={() => setEditing(true)}>Edit Credentials</button>
      <ActionMenu open={moreOpen} onOpenChange={setMoreOpen} ariaLabel="More Actions" width={230}
        trigger={({ toggle, ariaLabel }) => <button type="button" className="icon-btn" title={ariaLabel} aria-label={ariaLabel}
          aria-haspopup="menu" aria-expanded={moreOpen} onClick={toggle}><Ellipsis size={18} aria-hidden="true" /></button>}>
        <div role="menu" aria-label="Provider actions">
          <button type="button" role="menuitem" disabled={Boolean(busy) || (!configured.enabled && (livePreparation || !configured.verified_at || !configured.active))}
            onClick={() => { setMoreOpen(false); setConfirmation(checkoutAction); }}>
            {configured.enabled ? "Disable Online Checkout" : "Enable Online Checkout"}
          </button>
        </div>
      </ActionMenu>
    </>}>
      <div className="grid gap-3 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:gap-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-control bg-primary/10 text-primary-ink">
            <Banknote size={21} aria-hidden="true" />
          </span>
          <div>
            <p className="type-section-title font-bold">Billplz</p>
            <Badge tone={configured.verified_at ? "success" : "neutral"}>
              {configured.verified_at ? "Connection verified" : configured.integration_id ? "Connection unverified" : "Setup required"}
            </Badge>
          </div>
        </div>
        <div className="min-w-0 border-t border-border pt-3 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
          <AdminDetailGrid items={[
            ["Environment",livePreparation ? "Production · Live" : environment === "staging" ? "Staging · Sandbox" : null],
            ["Collection ID",configured.merchant_reference],["Credentials",configuredLabel],
            ["Last verified",configured.verified_at && formatOperationalMoment(configured.verified_at)],
            ["Online checkout",<Badge tone={configured.enabled ? "success" : "neutral"}>
              {configured.enabled ? "Enabled" : livePreparation ? "Awaiting activation approval" : "Disabled"}</Badge>],
          ]} />
        </div>
      </div>
    </AdminSettingsSection>
    <PaymentMethods key={configured.revision} configured={configured} environment={environment} canManage={canManage} busy={busy} perform={perform} />
    {editing && <Modal title="Edit Credentials" onClose={busy ? undefined : () => { setEditing(false); setError(""); }}
      footer={<><button type="button" className="btn-secondary" disabled={Boolean(busy)}
        onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
        <button type="submit" form="billplz-credentials" className="btn-primary" disabled={Boolean(busy)}>Save credentials</button></>}>
      <form id="billplz-credentials" className="space-y-3" autoComplete="off" onSubmit={event => {
        event.preventDefault();
        void perform("save",Object.fromEntries(new FormData(event.currentTarget)));
      }}>
        <fieldset className="grid gap-3" disabled={Boolean(busy)}>
          <AdminFormField label="Collection ID" required><input className="control w-full" name="merchant_reference" required maxLength={64}
            defaultValue={configured.merchant_reference || ""} /></AdminFormField>
          <AdminFormField label={livePreparation ? "Live API key" : "Sandbox API key"} required><input className="control w-full" name="api_key" type="password"
            autoComplete="new-password" required minLength={16} maxLength={160} /></AdminFormField>
          <AdminFormField label="X Signature key" required><input className="control w-full" name="signing_key" type="password"
            autoComplete="new-password" required minLength={16} maxLength={160} /></AdminFormField>
        </fieldset>
        <p className="type-caption text-text-secondary">{livePreparation
          ? "Save the Live keys, then test the connection to verify the collection and discover its payment methods."
          : "Saving credentials requires a new connection test before checkout can be enabled."}</p>
        {error && <p role="alert" className="type-body-sm text-danger">{error}</p>}
      </form>
    </Modal>}
    <ConfirmDialog request={confirmation && {
      title: confirmation === "enable" ? "Enable sandbox online checkout?" : "Disable online checkout?",
      message: confirmation === "enable" ? "New eligible orders for this Legal Entity will use the Billplz sandbox."
        : "Existing hosted bills remain reconcilable. New orders follow the available payment settings.",
      confirmLabel: confirmation === "enable" ? "Enable checkout" : "Disable checkout",
    }} onCancel={() => setConfirmation(null)} onConfirm={() => {
      const action = confirmation;
      setConfirmation(null);
      void perform(action);
    }} />
  </>;
}
