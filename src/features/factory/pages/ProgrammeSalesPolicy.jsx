import { ChevronRight } from "lucide-react";
import Field from "../../../components/forms/AdminFormField.jsx";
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

function PolicyMatrix({ title, columns, rows }) {
  return <section className="space-y-2" aria-label={title}>
    <h2 className="type-section-title font-bold">{title}</h2>
    <FactoryDataSurface>
      <FactoryTable mobileLayout="stack" rowKey={row => row.channel} rows={rows} columns={[
        { key: "channel", label: "Sales channel", className: "font-semibold" },
        ...columns,
      ]} />
    </FactoryDataSurface>
  </section>;
}

export default function ProgrammeSalesPolicy({ settings, referralActive, disabled, update }) {
  const { dropshipping } = settings;
  const consignmentDisabled = settings.consignment_eligibility === "disabled";
  const dropshippingDisabled = !dropshipping || dropshipping.eligibility === "disabled";
  const updateDropshipping = (patch) => update({ dropshipping: { ...dropshipping, ...patch } });
  const salesRows = [
    {
      channel: "Wholesale", eligibility: "Active agents",
      minimum: <NumberField label="Minimum wholesale order (sale units)" value={settings.minimum_wholesale_packs}
        onChange={minimum_wholesale_packs => update({ minimum_wholesale_packs })} />,
      deadline: <NumberField label="Wholesale payment deadline (hours)" max={168} describedBy="programme-payment-window"
        value={settings.wholesale_payment_deadline_hours === undefined ? 24 : settings.wholesale_payment_deadline_hours}
        onChange={wholesale_payment_deadline_hours => update({ wholesale_payment_deadline_hours })} />,
    },
    {
      channel: "Consignment",
      eligibility: <MatrixSelect label="Consignment eligibility" disabled={disabled} value={settings.consignment_eligibility}
        options={[["approved_only", "Approved agents only"], ["disabled", "Disabled"]]}
        onChange={consignment_eligibility => update({ consignment_eligibility })} />,
      settlement: <MatrixSelect label="Consignment settlement cycle" disabled={disabled} value={settings.settlement_cycle}
        options={[["weekly", "Weekly"], ["fortnightly", "Fortnightly"], ["monthly", "Monthly"]]}
        onChange={settlement_cycle => update({ settlement_cycle })} />,
    },
    {
      channel: "Customer Referral", eligibility: "Attributed customer orders", minimum: "1",
      deadline: <NumberField label="Customer Referral payment deadline (hours)" max={168} describedBy="programme-payment-window"
        value={settings.referral_payment_deadline_hours ?? 24}
        onChange={referral_payment_deadline_hours => update({ referral_payment_deadline_hours })} />,
      settlement: "Monthly rewards",
    },
    {
      channel: "Dropshipping",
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
    { channel: "Customer Referral",
      rank: <EligibilityToggle label="Count referral sales towards rank" disabled={disabled}
        checked={settings.referral_rank_qualification ?? settings.referral_rebate}
        onChange={referral_rank_qualification => update({ referral_rank_qualification })} />,
      rebate: <EligibilityToggle label="Customer Referral rebate" disabled={disabled} checked={settings.referral_rebate}
        onChange={referral_rebate => update({ referral_rebate })} />,
      basis: "Delivered and paid" },
    { channel: "Dropshipping",
      rank: dropshipping ? <EligibilityToggle label="Count Dropshipping sales towards rank" disabled={disabled}
        checked={dropshipping.rank_qualification} onChange={rank_qualification => updateDropshipping({ rank_qualification })} /> : disabledText,
      rebate: dropshipping ? <EligibilityToggle label="Dropshipping Monthly Rebate" disabled={disabled}
        checked={dropshipping.rebate} onChange={rebate => updateDropshipping({ rebate })} /> : disabledText,
      basis: dropshippingDisabled ? "Channel disabled" : "Delivered and paid by the agent" },
  ];

  return <fieldset disabled={disabled} className="min-w-0 space-y-4">
    <div className="space-y-2">
      <PolicyMatrix title="Sales Channels" rows={salesRows} columns={[
        { key: "eligibility", label: "Eligibility", className: "max-[700px]:basis-full" },
        { key: "minimum", label: "Minimum order (sale units)", render: row => row.minimum ?? notApplicable },
        { key: "deadline", label: "Payment deadline (hours)", render: row => row.deadline ?? notApplicable },
        { key: "settlement", label: "Settlement rule", render: row => row.settlement ?? notApplicable },
      ]} />
      <p id="programme-payment-window" className="type-caption text-text-secondary">The deadline starts when payment opens. A rejected slip restarts the window.</p>
    </div>
    <div className="space-y-2">
      <PolicyMatrix title="Rank & Rebate Eligibility" rows={eligibilityRows} columns={[
        { key: "rank", label: "Rank qualification" },
        { key: "rebate", label: "Monthly Rebate" },
        { key: "basis", label: "Qualifying event", className: "max-[700px]:basis-full" },
      ]} />
      <p className="type-caption text-text-secondary">Rank volume uses each product’s qualifying packs per sale unit. Rebates use eligible net product amounts after returns and cancellations, excluding shipping.</p>
      <div className="max-w-sm">
        <SelectField label="Monthly rebate rank calculation" buttonClassName="admin-select-wrap" disabled={disabled} value={settings.rebate_tier_basis || "monthly_volume"}
          options={[
            { value: "monthly_volume", label: "Qualifying rank volume in the month" },
            { value: "transaction_tier", label: "Rank recorded on each transaction" },
          ]}
          onChange={rebate_tier_basis => update({ rebate_tier_basis })} />
      </div>
    </div>
    <details className="group rounded-control border border-border bg-surface" open={referralActive || undefined}>
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 rounded-control px-3 py-2 type-body-sm font-semibold focus-visible:outline-2 focus-visible:outline-primary-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight size={16} aria-hidden="true" className="shrink-0 group-open:rotate-90" />
        <span>Agent Referral</span>
        <Badge tone={referralActive ? "success" : "warning"}>{referralActive ? "Compliance clearance recorded" : "Inactive pending compliance clearance"}</Badge>
      </summary>
      <div className="space-y-2 border-t border-border p-3">
        {settings.agent_referral ? <Field label="Monthly personal sales qualification (qualifying packs)" className="max-w-sm">
          <NumberField label="Monthly personal sales qualification (qualifying packs)" value={settings.agent_referral.minimum_personal_packs}
            onChange={minimum_personal_packs => update({ agent_referral: { ...settings.agent_referral, minimum_personal_packs } })} />
        </Field> : <p className="type-body-sm text-text-secondary">No Agent Referral terms in this version.</p>}
        {settings.agent_referral?.wholesale_sell_through && <p className="type-caption text-text-secondary">Wholesale purchases qualify only through verified retail sales.</p>}
      </div>
    </details>
  </fieldset>;
}
