import Field from "../../../components/forms/AdminFormField.jsx";
import FeedXDatePicker from "./FeedXDatePicker.jsx";

export default function BatchDateEvidenceFields({ value, onChange, missingManufacturing = true, missingExpiry = true, disabled = false }) {
  const needsEvidence = Boolean(value.manufacturing || value.expiry);
  return <div className="space-y-3">
    <p className="type-caption text-text-secondary">Use dates shown on the physical batch or its records. Leave an unverified date unknown.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {missingManufacturing && <Field label="Manufacturing Date">
        <FeedXDatePicker value={value.manufacturing} placeholder="Unknown" disabled={disabled} onChange={manufacturing => onChange({ ...value, manufacturing })} />
      </Field>}
      {missingExpiry && <Field label="Expiry Date">
        <FeedXDatePicker value={value.expiry} placeholder="Unknown" disabled={disabled} onChange={expiry => onChange({ ...value, expiry })} />
      </Field>}
    </div>
    {needsEvidence && <Field label="Physical Evidence Reference" required>
      <input className="control w-full" maxLength={500} value={value.evidence} disabled={disabled}
        placeholder="Batch label, photo or record reference" onChange={event => onChange({ ...value, evidence: event.target.value })} />
    </Field>}
  </div>;
}
