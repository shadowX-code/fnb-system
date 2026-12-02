import { affiliateSalesRebate, salesModes } from "../utils/agentshipLabels.js";
import MultiSelectField from "../../../components/forms/MultiSelectField.jsx";
import AdminSettingsSection, { AdminSettingRow } from "../../../components/layout/AdminSettingsSection.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import ToggleField from "../../../components/forms/ToggleField.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import { FactoryDataSurface, FactoryTable } from "../components/FactoryDataDisplay.jsx";

const disabledText = <span className="text-text-secondary">Disabled</span>;
const notApplicable = <span className="text-text-secondary"><span aria-hidden="true">—</span><span className="sr-only">Not applicable</span></span>;

function NumberField({ label, value, onChange, min = 1, max, describedBy }) {
  return <input className="control w-full max-w-28" type="number" aria-label={label} aria-describedby={describedBy}
    value={value ?? ""} onChange={event => onChange(event.target.value === "" ? null : Number(event.target.value))}
    required min={min} max={max} step={1} />;
}

function MatrixSelect({ label, value, options, onChange, disabled }) {
  return <SelectField ariaLabel={label} buttonClassName="admin-select-wrap" value={value} disabled={disabled}
    options={options.map(([value, label]) => ({ value, label }))} onChange={onChange} />;
}

function EligibilityToggle({ label, checked, onChange, disabled }) {
  return <ToggleField density="compact" ariaLabel={label} label={checked ? "Included" : "Excluded"}
    checked={Boolean(checked)} disabled={disabled} onChange={onChange} />;
}

function PolicyMatrix({ columns, rows }) {
  return <FactoryDataSurface>
      <FactoryTable mobileLayout="stack" rowKey={row => row.channel} rows={rows} columns={[
        { key: "channel", label: "Sales channel", className: "font-semibold" },
        ...columns,
      ]} />
  </FactoryDataSurface>;
}

const paymentLabels = { bank_transfer: "Bank Transfer", online: "Online Payment" };

export default function ProgrammeSalesPolicy({ settings, paymentPolicy, referralActive, disabled, update }) {
  const { dropshipping } = settings;
  const consignmentDisabled = settings.consignment_eligibility === "disabled";
  const dropshippingDisabled = !dropshipping || dropshipping.eligibility === "disabled";
  const updateDropshipping = (patch) => update({ dropshipping: { ...dropshipping, ...patch } });
  const salesRows = [
    {
      mode: "wholesale", channel: "Wholesale", eligibility: "Active agents",
      minimum: <NumberField label="Minimum wholesale order (sale units)" value={settings.minimum_wholesale_packs}
        onChange={minimum_wholesale_packs => update({ minimum_wholesale_packs })} />,
      deadline: <NumberField label="Wholesale payment deadline (hours)" max={168} describedBy="programme-payment-window"
        value={settings.wholesale_payment_deadline_hours === undefined ? 24 : settings.wholesale_payment_deadline_hours}
        onChange={wholesale_payment_deadline_hours => update({ wholesale_payment_deadline_hours })} />,
    },
    {
      mode: "consignment", channel: "Consignment",
      eligibility: <MatrixSelect label="Consignment eligibility" disabled={disabled} value={settings.consignment_eligibility}
        options={[["approved_only", "Approved agents only"], ["disabled", "Disabled"]]}
        onChange={consignment_eligibility => update({ consignment_eligibility })} />,
      settlement: <MatrixSelect label="Consignment settlement cycle" disabled={disabled} value={settings.settlement_cycle}
        options={[["weekly", "Weekly"], ["fortnightly", "Fortnightly"], ["monthly", "Monthly"]]}
        onChange={settlement_cycle => update({ settlement_cycle })} />,
    },
    {
      mode: "referral", channel: salesModes.referral, eligibility: "Attributed customer orders", minimum: "1",
      deadline: <NumberField label="Affiliate Sales payment deadline (hours)" max={168} describedBy="programme-payment-window"
        value={settings.referral_payment_deadline_hours ?? 24}
        onChange={referral_payment_deadline_hours => update({ referral_payment_deadline_hours })} />,
      settlement: "Monthly rewards",
    },
    {
      mode: "dropshipping", channel: "Dropshipping",
      eligibility: dropshipping ? <MatrixSelect label="Dropshipping eligibility" disabled={disabled} value={dropshipping.eligibility}
        options={[["all_active", "All active agents"], ["disabled", "Disabled"]]}
        onChange={eligibility => updateDropshipping({ eligibility })} /> : <div className="flex flex-wrap items-center gap-2">
        {disabledText}
        {!disabled && <button className="btn-secondary btn-sm" type="button" onClick={() => update({
          defaults: { ...settings.defaults, dropshipping: { kind: "percentage", value: 15 } },
          dropshipping: { eligibility: "all_active", minimum_units: 1, payment_deadline_hours: 24, rank_qualification: true, rebate: true },
        })}>Add proposed terms</button>}
      </div>,
      minimum: dropshipping && <NumberField label="Dropshipping minimum order (retail units)" max={100000} value={dropshipping.minimum_units}
        onChange={minimum_units => updateDropshipping({ minimum_units })} />,
      deadline: dropshipping && <NumberField label="Dropshipping payment deadline (hours)" max={168}
        describedBy="programme-payment-window" value={dropshipping.payment_deadline_hours}
        onChange={payment_deadline_hours => updateDropshipping({ payment_deadline_hours })} />,
    },
  ];
  const eligibilityRows = [
    { channel: "Wholesale", rank: "Included", rebate: "Included", basis: "Delivered and paid" },
    { channel: "Consignment", rank: consignmentDisabled ? disabledText : "Included",
      rebate: consignmentDisabled ? disabledText : "Included", basis: "Confirmed sale and settled" },
    { channel: salesModes.referral,
      rank: <EligibilityToggle label="Count Affiliate Sales towards rank" disabled={disabled}
        checked={settings.referral_rank_qualification ?? settings.referral_rebate}
        onChange={referral_rank_qualification => update({ referral_rank_qualification })} />,
      rebate: <EligibilityToggle label={affiliateSalesRebate} disabled={disabled} checked={settings.referral_rebate}
        onChange={referral_rebate => update({ referral_rebate })} />,
      basis: "Delivered and paid" },
    { channel: "Dropshipping",
      rank: dropshipping ? <EligibilityToggle label="Count Dropshipping sales towards rank" disabled={disabled}
        checked={dropshipping.rank_qualification} onChange={rank_qualification => updateDropshipping({ rank_qualification })} /> : disabledText,
      rebate: dropshipping ? <EligibilityToggle label="Dropshipping Monthly Rebate" disabled={disabled}
        checked={dropshipping.rebate} onChange={rebate => updateDropshipping({ rebate })} /> : disabledText,
      basis: dropshippingDisabled ? "Channel disabled" : "Delivered and paid by the agent" },
  ];

  function paymentCell({ mode, channel }) {
    if (mode === "dropshipping" && !dropshipping) return notApplicable;
    const supported = paymentPolicy?.inherited?.[mode];
    if (!supported) return notApplicable;
    const configured = settings.payment_methods?.[mode];
    const methods = configured ?? supported;
    if (disabled) return methods.length ? methods.map(method => paymentLabels[method]).join(" + ") : "None";
    return <MultiSelectField variant="compact" ariaLabel={`${channel} payment methods`} placeholder="None"
      value={methods} options={supported.map(value => ({ value, label: paymentLabels[value] }))}
      onApply={next => {
        if (next.length === methods.length && next.every(method => methods.includes(method))) return;
        update({ payment_methods: { ...settings.payment_methods, [mode]: supported.filter(method => next.includes(method)) } });
      }} />;
  }

  return <fieldset disabled={disabled} className="min-w-0 space-y-3">
    <AdminSettingsSection title="Sales Channels" action={!disabled && paymentPolicy?.proposed &&
      <button className="btn-secondary btn-sm" type="button" onClick={() => update({ payment_methods: paymentPolicy.proposed })}>
        Use proposed payment methods
      </button>}>
      <PolicyMatrix rows={salesRows} columns={[
        { key: "eligibility", label: "Eligibility", className: "max-[700px]:basis-full" },
        { key: "minimum", label: "Minimum order (sale units)", render: row => row.minimum ?? notApplicable },
        { key: "deadline", label: "Payment deadline (hours)", render: row => row.deadline ?? notApplicable },
        { key: "settlement", label: "Settlement rule", render: row => row.settlement ?? notApplicable },
        { key: "payment", label: "Payment methods", className: "max-[700px]:basis-full", render: paymentCell },
      ]} />
      <div className="space-y-1 type-caption text-text-secondary">
        <p id="programme-payment-window">The deadline starts when payment opens. A rejected slip restarts the window.</p>
        <p>Bank Transfer requires manual evidence verification. Online Payment is verified by the provider. Checkout also requires a configured payment method.</p>
        <p>Consignment uses Bank Transfer on issued settlements. Public Shop uses Online Payment. Affiliate Sales Bank Transfer applies to supported assisted or legacy checkout.</p>
      </div>
    </AdminSettingsSection>
    <AdminSettingsSection title="Rank & Rebate Eligibility">
      <PolicyMatrix rows={eligibilityRows} columns={[
        { key: "rank", label: "Rank qualification" },
        { key: "rebate", label: "Monthly Rebate" },
        { key: "basis", label: "Qualifying event", className: "max-[700px]:basis-full" },
      ]} />
      <AdminSettingRow label="Monthly rebate rank calculation"
        helper="Rank volume uses each product’s qualifying packs per sale unit. Rebates exclude shipping, returns and cancellations.">
        <SelectField ariaLabel="Monthly rebate rank calculation" buttonClassName="admin-select-wrap" disabled={disabled}
          value={settings.rebate_tier_basis || "monthly_volume"}
          options={[
            { value: "monthly_volume", label: "Qualifying rank volume in the month" },
            { value: "transaction_tier", label: "Rank recorded on each transaction" },
          ]}
          onChange={rebate_tier_basis => update({ rebate_tier_basis })} />
      </AdminSettingRow>
    </AdminSettingsSection>
    <AdminSettingsSection title="Agent Referral" collapsible
      status={<Badge tone={referralActive ? "success" : "warning"}>{referralActive ? "Compliance clearance recorded" : "Inactive pending compliance clearance"}</Badge>}>
      {settings.agent_referral ? <>
        <AdminSettingRow label="Monthly personal sales qualification (qualifying packs)">
          <NumberField label="Monthly personal sales qualification (qualifying packs)" value={settings.agent_referral.minimum_personal_packs}
            onChange={minimum_personal_packs => update({ agent_referral: { ...settings.agent_referral, minimum_personal_packs } })} />
        </AdminSettingRow>
        {settings.agent_referral.wholesale_sell_through && <AdminSettingRow label="Wholesale qualification">
          Verified retail sales
        </AdminSettingRow>}
      </> : <p className="py-3 type-body-sm text-text-secondary">No Agent Referral terms in this version.</p>}
    </AdminSettingsSection>
  </fieldset>;
}
