import { useEffect, useMemo, useRef, useState } from "react";
import { BriefcaseBusiness, Cake, CreditCard, Edit3, Eye, Gift, KeyRound, MoreHorizontal, Plus, Power, Search, ShieldCheck, UserRound } from "lucide-react";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import ActionMenu from "../../../components/ui/ActionMenu.jsx";
import Card from "../../../components/ui/Card.jsx";
import MetricCard from "../../../components/ui/MetricCard.jsx";
import Badge from "../../../components/ui/Badge.jsx";
import DataTable from "../../../components/tables/DataTable.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import AdminFilterToolbar from "../../../components/layout/AdminFilterToolbar.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import FilterPopover from "../../../components/forms/FilterPopover.jsx";
import MultiSelectField from "../../../components/forms/MultiSelectField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { malaysiaBankOptions, MALAYSIA_BANKS } from "../../../constants/malaysiaBanks.js";
import { FieldLabel } from "../../../components/forms/Selectors.jsx";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import { EMPLOYEE_ACCESS_STATE, EMPLOYEE_ACCESS_STATE_LABEL, normalizeEmployeeAccessState } from "../../../constants/employeeAccessStates.js";
import { employeeService, EMPLOYEE_BANK_CHANGE_KEY } from "../../../services/employeeService.js";
import { employeeComplianceService } from "../../../services/employeeComplianceService.js";
import EmployeeDisciplinaryPanel from "../components/EmployeeDisciplinaryPanel.jsx";
import EmployeeEmploymentDocumentsPanel from "../components/EmployeeEmploymentDocumentsPanel.jsx";
import EmployeeEmploymentTimelinePanel from "../components/EmployeeEmploymentTimelinePanel.jsx";
import { legalEntityService } from "../../../services/legalEntityService.js";
import { employeeAuthOnboardingService } from "../../../services/employeeAuthOnboardingService.js";
import { normalizeEmployeeLoginEmail } from "../../../services/employeeIdentity.js";
import { jobPositionService } from "../../../services/jobPositionService.js";
import { roleService } from "../../../services/roleService.js";
import { formatDateTime, operationalDateKey } from "../../../lib/dateTime.js";
import { normalizeRoleOutletAccess } from "../utils/roleAccess.js";
import { canCreate, canEdit, getAccessibleOutlets, hasAllOutletAccess, hasPermission, notifyPermissionDenied } from "../../../utils/accessControl.js";
import { crewAccessState, CREW_ACCESS_STATE_LABEL } from "../../../services/crewService.js";
import useAdminLocation from "../../../app/useAdminLocation.js";
import { navigateAdminRoute } from "../../../app/routeOwnership.js";
import { employmentStatusOptions } from "../employmentStatus.js";

const fallbackRoleOptions = ["owner", "admin", "manager", "supervisor", "cashier", "kitchen", "purchaser", "finance", "hr", "staff"];
const fallbackWorkplaceOptions = ["Hola Ipoh Bangsar", "Hola TTDI", "Hola Mont Kiara", "Hola Subang"];
const FACTORY_WORKPLACE = "Factory";
const MANAGEMENT_WORKPLACE = "Management";
const employmentTypeOptions = [
  { value: "probation", label: "Probation" },
  { value: "full_time", label: "Full-Time" },
  { value: "part_time", label: "Part-Time" },
  { value: "intern", label: "Intern" },
  { value: "contract", label: "Contract" },
];

function createEmptyUser() {
  return {
    id: "",
    full_name: "",
    nickname: "",
    nationality: "Malaysia",
    email: "",
    contact: "",
    ic_no: "",
    residential_address: "",
    gender: "",
    birthday: "",
    role: "",
    role_id: "",
    position: "",
    workplace: "",
    outlet_access: [],
    employment_type: "probation",
    employment_status: "active",
    legal_entity_id: "",
    access_state: EMPLOYEE_ACCESS_STATE.NO_ACCESS,
    enable_system_login: false,
    is_active: false,
    email_verified: false,
    last_login_at: null,
    joined_date: "",
    initial_employment_effective_from: "",
    resigned_date: "",
    employee_code: "",
    bank_name: "",
    bank_account_number: "",
    bank_account_name: "",
    audit_summary: "New employee profile created locally.",
  };
}

function titleCase(value) {
  return String(value || "-")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function normalizeNamePart(part) {
  if (!part) return part;
  const lower = part.toLowerCase();
  const titled = lower.charAt(0).toUpperCase() + lower.slice(1);
  if (/^mc[a-z]/i.test(part) && titled.length > 2) {
    return `Mc${titled.charAt(2).toUpperCase()}${titled.slice(3)}`;
  }
  return titled;
}

function normalizeOfficialName(name) {
  return String(name || "")
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .map((word) => word
      .split("-")
      .map((hyphenPart) => hyphenPart
        .split("'")
        .map(normalizeNamePart)
        .join("'"))
      .join("-"))
    .join(" ");
}

function getDisplayName(user) {
  return user.nickname || user.full_name;
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      if (import.meta.env.DEV) {
        console.warn("Clipboard API copy failed; falling back to textarea copy.", error);
      }
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand("copy");
  } finally {
    document.body.removeChild(textarea);
  }
}

function hasSystemLogin(employee) {
  return Boolean(employee.enable_system_login ?? employee.email ?? employee.role ?? employee.email_verified ?? employee.last_login_at);
}

function isMalaysiaNationality(value) {
  return ["malaysia", "malaysian"].includes(String(value || "").trim().toLowerCase());
}

function getAccessState(employee) {
  if (!hasSystemLogin(employee)) return EMPLOYEE_ACCESS_STATE.NO_ACCESS;
  const state = employee.access_state ?? employee.account_status;
  return normalizeEmployeeAccessState(state, true);
}

function getAccessStateCopy(employee) {
  const state = getAccessState(employee);
  if (state === EMPLOYEE_ACCESS_STATE.NO_ACCESS) return "System login is not enabled for this employee.";
  if (state === EMPLOYEE_ACCESS_STATE.NOT_SENT) return "Send a login setup link before this employee can sign in.";
  if (state === EMPLOYEE_ACCESS_STATE.INVITED) return "Account setup is pending.";
  if (state === EMPLOYEE_ACCESS_STATE.ACTIVE) return "Employee can sign in. Role permissions and outlet scope apply.";
  return "System access is disabled. Historical records remain available.";
}

function formatDateForView(value) {
  if (!value) return "-";
  const [year, month, day] = String(value).split("-");
  if (!year || !month || !day) return "-";
  return `${day}/${month}/${year}`;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function toDateInputValue(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function todayDate() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function formatShortDate(dateString) {
  if (!dateString) return "-";
  const date = new Date(`${dateString}T00:00:00`);
  return date.toLocaleDateString("en-MY", { day: "numeric", month: "short" });
}

function employeeBirthday(employee) {
  return employee?.birthday || employee?.birth_date || employee?.date_of_birth || employee?.dob || "";
}

function validBirthdayParts(month, day) {
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1) return null;
  const validationYear = 2000;
  const date = new Date(validationYear, month - 1, day);
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return { monthIndex: month - 1, day };
}

function parseBirthdayParts(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return { monthIndex: value.getMonth(), day: value.getDate() };
  const text = String(value).trim();
  if (!text) return null;
  const isoMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) return validBirthdayParts(Number(isoMatch[2]), Number(isoMatch[3]));
  const separatedMatch = text.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (separatedMatch) {
    const first = Number(separatedMatch[1]);
    const second = Number(separatedMatch[2]);
    const day = first > 12 ? first : second > 12 ? second : first;
    const month = first > 12 ? second : second > 12 ? first : second;
    return validBirthdayParts(month, day);
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : { monthIndex: parsed.getMonth(), day: parsed.getDate() };
}

function birthdayOccurrence(birthday, referenceDate = todayDate()) {
  const parts = parseBirthdayParts(birthday);
  if (!parts) return null;
  let next = new Date(referenceDate.getFullYear(), parts.monthIndex, parts.day);
  if (next < referenceDate) next = new Date(referenceDate.getFullYear() + 1, parts.monthIndex, parts.day);
  const days = Math.round((next - referenceDate) / 86400000);
  return { date: next, days };
}

function normalizeLookupValue(value) {
  return String(value || "").trim().toLowerCase();
}

function resolveEmployeeOutletName(employee, outlets = []) {
  const workplace = normalizeLookupValue(employee?.workplace);
  if (!workplace) return employee?.workplace || "Outlet team";
  const outlet = outlets.find((entry) => [entry.id, entry.name, entry.code].some((value) => normalizeLookupValue(value) === workplace));
  return outlet?.name || employee?.workplace || "Outlet team";
}

function isValidDateInput(value) {
  if (!value) return false;
  const [year, month, day] = String(value).split("-").map(Number);
  if (!year || !month || !day) return false;
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function formatMalaysiaIc(value) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 12);
  if (digits.length <= 6) return digits;
  if (digits.length <= 8) return `${digits.slice(0, 6)}-${digits.slice(6)}${digits.length === 8 ? "-" : ""}`;
  return `${digits.slice(0, 6)}-${digits.slice(6, 8)}-${digits.slice(8)}`;
}

function extractMalaysiaIcBirthday(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length < 6) return null;
  const yy = Number(digits.slice(0, 2));
  const month = Number(digits.slice(2, 4));
  const day = Number(digits.slice(4, 6));
  if (!Number.isInteger(yy) || !month || !day) return null;
  const year = yy <= 9 ? 2000 + yy : 1900 + yy;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatBirthdayHelper(value) {
  if (!value) return "";
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-MY", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatMalaysiaContact(value) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 13);
  if (!digits) return "";
  if (digits.startsWith("60")) {
    const rest = digits.slice(2);
    return rest ? `60-${rest}` : "60";
  }
  return digits;
}

function getRequiredUserFields(values) {
  const isMalaysia = isMalaysiaNationality(values.nationality);
  const required = {
    full_name: "Full Name is required.",
    nickname: "Nickname is required.",
    nationality: "Nationality is required.",
    gender: "Gender is required.",
    ic_no: isMalaysia ? "IC No. is required." : "Passport / ID No. is required.",
    contact: "Contact is required.",
    birthday: "Birthday is required.",
    employment_type: "Employment Type is required.",
    employment_status: "Employment Status is required.",
    position: "Position is required.",
    workplace: "Workplace is required.",
  };
  if (values.enable_system_login) {
    required.email = "Email is required.";
    required.role = "Role is required.";
  }
  return required;
}

function validateUserForm(values) {
  const errors = {};
  const isMalaysia = isMalaysiaNationality(values.nationality);
  const requiredFields = getRequiredUserFields(values);

  Object.entries(requiredFields).forEach(([key, message]) => {
    if (!String(values[key] ?? "").trim()) errors[key] = message;
  });

  if (values.enable_system_login && values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(values.email).trim())) {
    errors.email = "Enter a valid email address.";
  }

  if (isMalaysia && values.ic_no && !/^\d{6}-\d{2}-\d{4}$/.test(values.ic_no.trim())) {
    errors.ic_no = "Use format: 123456-08-1234";
  }

  if (isMalaysia && values.contact && !/^(60-\d{8,11}|60\d{8,11})$/.test(values.contact.trim())) {
    errors.contact = "Use Malaysia format, e.g. 60-123456789";
  }

  if (values.birthday && !isValidDateInput(values.birthday)) {
    errors.birthday = "Enter a valid date.";
  }

  return errors;
}

function employmentTone(status) {
  if (status === "active") return "success";
  if (status === "resigned") return "warning";
  if (status === "terminated") return "danger";
  return "neutral";
}

function employmentTypeTone(type) {
  if (type === "full_time") return "success";
  if (type === "part_time") return "info";
  if (type === "probation") return "warning";
  if (type === "intern") return "neutral";
  if (type === "contract") return "info";
  return "neutral";
}

function employmentTypeLabel(type) {
  return employmentTypeOptions.find((option) => option.value === type)?.label || titleCase(type);
}

function employmentStatusLabel(status) {
  return employmentStatusOptions.find((option) => option.value === status)?.label || titleCase(status);
}

function accountTone(status) {
  if (status === EMPLOYEE_ACCESS_STATE.ACTIVE) return "success";
  if (status === EMPLOYEE_ACCESS_STATE.INVITED) return "warning";
  if (status === EMPLOYEE_ACCESS_STATE.DISABLED) return "neutral";
  if (status === EMPLOYEE_ACCESS_STATE.NOT_SENT) return "info";
  return "neutral";
}

function accountLabel(status) {
  return EMPLOYEE_ACCESS_STATE_LABEL[normalizeEmployeeAccessState(status, true)] ?? titleCase(status);
}

function findJobPosition(jobPositions, positionName) {
  return jobPositions.find((position) => position.name === positionName);
}

function StatCard({ label, value, helper, tone = "neutral", icon }) {
  return <MetricCard label={label} value={value} helper={helper} tone={tone} icon={icon} size="compact" />;
}

function UpcomingCelebrationsCard({ celebrations, outlets }) {
  const thisWeek = celebrations.upcoming.filter((item) => item.birthday.days <= 7);
  const nextItems = celebrations.upcoming.filter((item) => item.birthday.days > 7);
  return (
    <Card title="Upcoming Celebrations" description="Team birthdays in the next 30 days. Work anniversaries can join this view later.">
      <div className="space-y-4 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl bg-primary/5 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-primary"><Cake size={14} /><span>Next 30 Days</span></div>
            <div className="mt-2 text-primary-type-kpi-value text-text-primary">{celebrations.upcoming.length}</div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-secondary"><Gift size={14} /><span>This Week</span></div>
            <div className="mt-2 text-primary-type-kpi-value text-text-primary">{thisWeek.length}</div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-secondary"><Gift size={14} /><span>Future-ready</span></div>
            <div className="mt-2 text-sm font-bold text-text-primary">Birthdays + anniversaries</div>
            <div className="mt-1 text-xs text-text-muted">Anniversary reminders can use the same card later.</div>
          </div>
        </div>
        {celebrations.upcoming.length ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-2">
                <div className="text-sm font-black text-text-primary">This Week</div>
                <div className="text-xs text-text-secondary">Birthdays due within 7 days.</div>
              </div>
              <div className="space-y-2">
                {(thisWeek.length ? thisWeek : []).slice(0, 4).map(({ employee, birthday }) => (
                  <div key={employee.id} className="rounded-2xl border border-border bg-white p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-bold text-text-primary">🎂 {employee.nickname || employee.full_name}</div>
                        <div className="mt-1 text-xs font-semibold text-text-secondary">{employee.position || "Team member"} · {resolveEmployeeOutletName(employee, outlets)}</div>
                      </div>
                      <div className="text-right text-xs font-bold text-primary">{formatShortDate(toDateInputValue(birthday.date))}<br />in {birthday.days}d</div>
                    </div>
                  </div>
                ))}
                {!thisWeek.length ? <div className="rounded-2xl bg-slate-50 p-3 text-sm font-semibold text-text-secondary">No birthdays this week.</div> : null}
              </div>
            </div>
            <div>
              <div className="mb-2">
                <div className="text-sm font-black text-text-primary">Upcoming Birthdays</div>
                <div className="text-xs text-text-secondary">Next birthdays within 30 days.</div>
              </div>
              <div className="space-y-2">
                {(nextItems.length ? nextItems : celebrations.upcoming).slice(0, 5).map(({ employee, birthday }) => (
                  <div key={employee.id} className="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate font-semibold text-text-secondary">{employee.nickname || employee.full_name}</span>
                    <span className="shrink-0 text-xs font-bold text-text-muted">{formatShortDate(toDateInputValue(birthday.date))} · in {birthday.days}d</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-slate-50 p-4 text-center">
            <div className="font-bold text-text-primary">No upcoming birthdays in the next 30 days.</div>
            <div className="mt-1 text-sm text-text-secondary">
              {celebrations.next ? `Next celebration: ${celebrations.next.employee.nickname || celebrations.next.employee.full_name} · ${formatShortDate(toDateInputValue(celebrations.next.birthday.date))}` : "Employee birthday reminders will appear after birthdays are saved."}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function FormField({ label, required = false, error, helper, children }) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-xs font-semibold text-text-secondary">
        {label} {required ? <span className="text-rose-500">*</span> : null}
      </span>
      {children}
      {error ? <span className="text-[11px] font-medium text-rose-600">{error}</span> : null}
      {!error && helper ? <span className="text-[11px] text-text-muted">{helper}</span> : null}
    </label>
  );
}

function FormSection({ title, icon: Icon, children }) {
  return (
    <section className="rounded-2xl border border-border bg-slate-50/60 p-3.5">
      <div className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-wide text-[#94A3B8]">
        <span className="flex h-7 w-7 items-center justify-center rounded-xl border border-border bg-white text-text-secondary">
          <Icon size={14} />
        </span>
        {title}
      </div>
      {children}
    </section>
  );
}

function ReadOnlyField({ label, children }) {
  return (
    <div>
      <div className="text-xs font-semibold text-text-secondary">{label}</div>
      <div className="mt-1 min-h-10 rounded-xl border border-transparent bg-white/70 px-3 py-2 text-sm font-semibold text-text-primary">
        {children || "-"}
      </div>
    </div>
  );
}

function RoleOutletAccessSummary({ roleName, roleRecords = [], outlets = [] }) {
  const role = roleRecords.find((item) => item.name === roleName);
  const access = normalizeRoleOutletAccess(role, outlets);

  if (!roleName || !role || access.mode === "none") {
    return (
      <div className="flex flex-col gap-1">
        <Badge tone="warning">No outlet access configured</Badge>
        <span className="text-xs font-medium text-text-muted">This role has no outlet access configured.</span>
      </div>
    );
  }
  if (access.mode === "all") {
    return (
      <div className="flex flex-col gap-1">
        <Badge tone="success">All Outlets</Badge>
        <span className="text-xs font-medium text-text-muted">This role can access all current and future outlets.</span>
      </div>
    );
  }
  const visible = access.outlets.slice(0, 3);
  const remaining = access.outlets.length - visible.length;
  if (!access.outlets.length) {
    return (
      <div className="flex flex-col gap-1">
        <Badge tone="warning">No outlet access configured</Badge>
        <span className="text-xs font-medium text-text-muted">This role has no outlet access configured.</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {visible.map((outlet) => <Badge key={outlet.id} tone="neutral">{outlet.name}</Badge>)}
      {remaining > 0 ? <Badge tone="info">+{remaining} more</Badge> : null}
    </div>
  );
}

function EmailStatusBadge({ status }) {
  const config = {
    not_checked: { tone: "neutral", label: "Not checked" },
    checking: { tone: "neutral", label: "Checking..." },
    valid: { tone: "success", label: "Available" },
    invalid: { tone: "danger", label: "Invalid" },
    used: { tone: "warning", label: "Already Exists" },
  }[status] ?? { tone: "neutral", label: "Not checked" };

  return <Badge tone={config.tone}>{config.label}</Badge>;
}

const complianceStatusCopy = { missing: "Missing", pending_verification: "Pending Verification", verified: "Verified", expiring_soon: "Expiring Soon", expired: "Expired", rejected: "Rejected" };
const complianceStatusTone = { missing: "neutral", pending_verification: "warning", verified: "success", expiring_soon: "warning", expired: "danger", rejected: "danger" };

function EmployeeCompliancePanel({ employeeId, canView, canReview, ui }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reviewing, setReviewing] = useState(null);
  const [reason, setReason] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    if (!employeeId || !canView) return;
    setLoading(true); setError("");
    try { setData(await employeeComplianceService.adminDetail(employeeId)); }
    catch (cause) { setError(cause.message || "Unable to load compliance records."); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, [employeeId, canView]);
  async function openEvidence(submissionId) {
    setEvidenceUrl("");
    try { setEvidenceUrl(await employeeComplianceService.adminEvidenceUrl(submissionId)); }
    catch (cause) { ui?.notify?.({ title: "Unable to open evidence", message: cause.message, tone: "error" }); }
  }
  async function decide(decision) {
    if (decision === "rejected" && !reason.trim()) { setError("Rejection reason is required."); return; }
    setBusy(true); setError("");
    try { await employeeComplianceService.review({ submissionId: reviewing.pending_submission_id, decision, rejectionReason: reason }); setReviewing(null); setReason(""); await load(); }
    catch (cause) { setError(cause.message || "Unable to review submission."); }
    finally { setBusy(false); }
  }
  if (!canView || !employeeId) return null;
  return <>
    <FormSection title="Food Handling Compliance" icon={ShieldCheck}>
      {loading ? <p className="text-sm font-semibold text-text-muted">Loading food handling records…</p> : error && !data ? <div className="flex items-center justify-between gap-3 text-sm text-rose-700"><span>{error}</span><button className="btn-secondary px-3 py-2 text-xs" type="button" onClick={load}>Retry</button></div> : <div className="space-y-3">
        {(data?.current ?? []).map((item) => <div className="rounded-xl border border-border bg-surface px-4 py-3" key={item.requirement_code}>
          <div className="flex flex-wrap items-start justify-between gap-2"><div><strong className="text-sm text-text-primary">{item.requirement_name}</strong>{item.effective_expiry_date ? <p className="mt-0.5 text-xs text-text-muted">Expires {formatDateForView(item.effective_expiry_date)}</p> : null}</div><Badge tone={complianceStatusTone[item.status]}>{complianceStatusCopy[item.status] || item.status}</Badge></div>
          {item.rejection_reason ? <p className="mt-2 text-xs font-semibold text-rose-700">Rejected: {item.rejection_reason}</p> : null}
          {item.replacement_pending ? <p className="mt-2 text-xs font-semibold text-emerald-700">Existing verified evidence remains effective while this replacement is pending.</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {item.pending_submission_id ? <button className="btn-secondary px-3 py-2 text-xs" type="button" onClick={() => openEvidence(item.pending_submission_id)}><Eye size={14} /> Evidence</button> : item.effective_submission_id ? <button className="btn-secondary px-3 py-2 text-xs" type="button" onClick={() => openEvidence(item.effective_submission_id)}><Eye size={14} /> Evidence</button> : null}
            {item.pending_submission_id && canReview ? <button className="btn-primary px-3 py-2 text-xs" type="button" onClick={() => { setReviewing(item); setReason(""); setError(""); }}>Review</button> : null}
          </div>
        </div>)}
        {(data?.history ?? []).length ? <details className="rounded-xl border border-border bg-slate-50 px-4 py-3"><summary className="cursor-pointer text-sm font-bold text-text-primary">Food handling history ({data.history.length})</summary><div className="mt-3 divide-y divide-border">{data.history.map((event) => <div className="py-2 text-xs" key={event.submission_id}><div className="flex justify-between gap-3"><strong>{event.requirement_name}</strong><span className="text-text-muted">{formatDateTime(event.submitted_at)}</span></div><p className="mt-1 text-text-secondary">{event.decision ? titleCase(event.decision) : "Pending Verification"}{event.reviewer_name ? ` · by ${event.reviewer_name}` : ""}</p>{event.rejection_reason ? <p className="mt-1 text-rose-700">{event.rejection_reason}</p> : null}</div>)}</div></details> : null}
      </div>}
    </FormSection>
    {evidenceUrl ? <Modal title="Private food handling evidence" onClose={() => setEvidenceUrl("")} footer={<button className="btn-secondary" type="button" onClick={() => setEvidenceUrl("")}>Close</button>}><img className="max-h-[64vh] w-full rounded-xl bg-slate-50 object-contain" src={evidenceUrl} alt="Food handling evidence" /></Modal> : null}
    {reviewing ? <Modal title={`Review ${reviewing.requirement_name}`} description="Verify valid evidence or reject it with a clear reason." onClose={() => setReviewing(null)} footer={<><button className="btn-secondary text-rose-700" type="button" disabled={busy} onClick={() => decide("rejected")}>Reject</button><button className="btn-primary" type="button" disabled={busy} onClick={() => decide("verified")}>Verify</button></>}><label className="block"><span className="mb-1.5 block text-sm font-semibold">Rejection reason</span><textarea className="control min-h-24 w-full py-2" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Required when rejecting" /></label>{error ? <p className="mt-2 text-sm font-semibold text-rose-700">{error}</p> : null}</Modal> : null}
  </>;
}

function UserFormModal({
  mode,
  initialUser,
  jobPositions,
  roleOptions = fallbackRoleOptions,
  roleRecords = [],
  workplaceOptions = fallbackWorkplaceOptions,
  outlets = [],
  users = [],
  ui,
  onClose,
  onSubmit,
  onSendLoginSetup,
  onSwitchToEdit,
  canEditEmployee = false,
  canConfirmTransferPay = false,
  canEnableLogin = false,
  canDeactivateEmployee = false,
  canResetPassword = false,
  canViewCompliance = false,
  canReviewCompliance = false,
  canViewLettersNotices = false,
  canManageLettersNotices = false,
  canViewEmploymentDocuments = false,
  canManageEmploymentDocuments = false,
  legalEntities = [],
  onEmploymentChanged,
  initialSection,
}) {
  const bankOnly = initialSection === "bank" && Boolean(initialUser?.id);
  const bankSection = useRef(null);
  const employmentSection = useRef(null);
  useEffect(() => {
    const section = initialSection === "bank" ? bankSection : initialSection === "employment" ? employmentSection : null;
    section?.current?.scrollIntoView?.({block:"start"});
  }, [initialSection, mode]);
  const [values, setValues] = useState(() => {
    const merged = { ...createEmptyUser(), ...initialUser };
    return {
      ...merged,
      enable_system_login: Boolean(merged.enable_system_login ?? merged.email ?? merged.role ?? merged.email_verified ?? merged.last_login_at),
    };
  });
  const [errors, setErrors] = useState({});
  const [touchedFields, setTouchedFields] = useState({});
  const [isSaving, setIsSaving] = useState(false);
  const [emailStatus, setEmailStatus] = useState("not_checked");
  const [showAccessSetup, setShowAccessSetup] = useState(false);
  const [showChangeEmail, setShowChangeEmail] = useState(false);
  const [nextLoginEmail, setNextLoginEmail] = useState("");
  const [setupAction, setSetupAction] = useState(null);
  const isViewMode = mode === "view";
  const isEndedEmployment = ["resigned", "terminated"].includes(values.employment_status);
  const today = operationalDateKey(new Date());
  const initialEffectiveFrom = values.initial_employment_effective_from || (isEndedEmployment ? values.resigned_date : values.joined_date || today);
  const accessState = getAccessState(values);
  const savedAccessEnabled = Boolean(initialUser.enable_system_login ?? initialUser.email ?? initialUser.role ?? initialUser.email_verified ?? initialUser.last_login_at);
  const savedAccessState = normalizeEmployeeAccessState(
    initialUser.access_state ?? (savedAccessEnabled ? EMPLOYEE_ACCESS_STATE.NOT_SENT : EMPLOYEE_ACCESS_STATE.NO_ACCESS),
    savedAccessEnabled,
  );
  const savedLoginEmail = normalizeEmployeeLoginEmail(initialUser.email);
  const currentLoginEmail = normalizeEmployeeLoginEmail(values.email);
  const savedRoleId = String(initialUser.role_id || "").trim();
  const currentRoleId = String(values.role_id || "").trim();
  const accessSetupHasUnsavedChanges = (
    Boolean(values.enable_system_login) !== savedAccessEnabled ||
    currentLoginEmail !== savedLoginEmail ||
    currentRoleId !== savedRoleId ||
    accessState !== savedAccessState
  );
  const savedAccessCanGenerateSetup = mode === "edit" && Boolean(initialUser.id && savedAccessEnabled && savedLoginEmail && savedRoleId);
  const requiresResetPassword = accessState === EMPLOYEE_ACCESS_STATE.ACTIVE;
  const canManageCurrentLoginSetup = requiresResetPassword ? canResetPassword : canEnableLogin;
  const setupActionDisabled = !canManageCurrentLoginSetup || setupAction === "manual_link" || accessSetupHasUnsavedChanges || !savedAccessCanGenerateSetup;
  const accessHasLoginMetadata = Boolean(values.email || values.role || values.role_id || values.auth_user_id || values.last_login_at);
  const shouldShowAccessSetup = showAccessSetup || (values.enable_system_login && accessState !== EMPLOYEE_ACCESS_STATE.ACTIVE && accessState !== EMPLOYEE_ACCESS_STATE.DISABLED);
  const isMalaysia = isMalaysiaNationality(values.nationality);
  const activeJobPositions = jobPositions.filter((position) => position.status === "active");
  const selectedPosition = findJobPosition(jobPositions, values.position);
  const selectedLegalEntity = legalEntities.find((entity) => entity.id === values.legal_entity_id);
  const hasBankInfo = Boolean(values.bank_name || values.bank_account_number || values.bank_account_name);
  const detectedIcBirthday = isMalaysia ? extractMalaysiaIcBirthday(values.ic_no) : null;
  const birthdayHelper = detectedIcBirthday
    ? (
      <span className="flex items-start gap-2 rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-emerald-700">
        <span className="mt-0.5 font-black">✓</span>
        <span>
          <span className="block font-bold">Birthday detected from Malaysian IC</span>
          <span className="block text-emerald-800">{formatBirthdayHelper(detectedIcBirthday)}</span>
        </span>
      </span>
    )
    : isMalaysia && values.ic_no
      ? "Use Malaysian IC format, e.g. 920416-08-5573"
      : undefined;

  useEffect(() => {
    if (isViewMode) return undefined;
    const email = normalizeEmployeeLoginEmail(values.email);
    if (!email) {
      setEmailStatus("not_checked");
      return undefined;
    }
    setEmailStatus("checking");
    const timer = window.setTimeout(() => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setEmailStatus("invalid");
        return;
      }
      const alreadyUsed = users.some((user) => user.id !== values.id && normalizeEmployeeLoginEmail(user.email) === email);
      setEmailStatus(alreadyUsed ? "used" : "valid");
    }, 500);
    return () => window.clearTimeout(timer);
  }, [isViewMode, users, values.email, values.id]);

  function visibleError(key) {
    return touchedFields[key] || Object.keys(errors).length ? errors[key] : undefined;
  }

  function markTouched(key) {
    setTouchedFields((current) => ({ ...current, [key]: true }));
    setErrors((current) => {
      const next = { ...current };
      const fieldError = validateUserForm(values, "full")[key];
      if (fieldError) next[key] = fieldError;
      else delete next[key];
      return next;
    });
  }

  function inputClass(error) {
    return `control ${error ? "border-rose-200 focus:border-rose-300 focus:ring-rose-50" : ""}`;
  }

  function updateValue(key, value) {
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    setValues((current) => {
      const nextNationality = key === "nationality" ? value : current.nationality;
      const nextIc = key === "ic_no"
        ? (nextNationality === "Malaysia" ? formatMalaysiaIc(value) : value)
        : key === "nationality" && value === "Malaysia"
          ? formatMalaysiaIc(current.ic_no)
          : current.ic_no;
      const nextDetectedBirthday = isMalaysiaNationality(nextNationality) ? extractMalaysiaIcBirthday(nextIc) : null;
      const nextPosition = key === "position" ? value : current.position;
      const matchedPosition = key === "position" ? activeJobPositions.find((position) => position.name === value) : null;
      return {
        ...current,
        [key]:
          key === "ic_no" && isMalaysiaNationality(current.nationality)
            ? nextIc
            : key === "contact" && isMalaysiaNationality(current.nationality)
              ? formatMalaysiaContact(value)
              : value,
        ...(key === "nationality" && isMalaysiaNationality(value) ? { ic_no: nextIc, contact: formatMalaysiaContact(current.contact) } : {}),
        ...((key === "ic_no" || key === "nationality") && nextDetectedBirthday && !current.birthday ? { birthday: nextDetectedBirthday } : {}),
        ...(key === "full_name" && !current.bank_account_name ? { bank_account_name: value } : {}),
        ...(key === "position" ? { department: matchedPosition?.department || (nextPosition ? current.department : "") } : {}),
        ...(key === "employment_status" && value === "active" ? { resigned_date: "" } : {}),
        ...(key === "enable_system_login" && !value ? { access_state: EMPLOYEE_ACCESS_STATE.NO_ACCESS, is_active: false } : {}),
        ...(key === "enable_system_login" && value ? { access_state: hasSystemLogin(current) ? getAccessState(current) : EMPLOYEE_ACCESS_STATE.NOT_SENT, is_active: getAccessState(current) === EMPLOYEE_ACCESS_STATE.ACTIVE } : {}),
      };
    });
    setTouchedFields((current) => (current[key] ? current : { ...current, [key]: true }));
  }

  async function refreshEmployment() {
    const updated = await onEmploymentChanged?.(values.id);
    if (updated) {
      setValues((current) => ({ ...current,
        employment_type: updated.employment_type,
        employment_status: updated.employment_status,
        position: updated.position,
        department: updated.department,
        legal_entity_id: updated.legal_entity_id,
        workplace: updated.workplace,
        resigned_date: updated.resigned_date,
      }));
    }
  }

  function enableAccessSetup() {
    setShowAccessSetup(true);
    setValues((current) => ({
      ...current,
      enable_system_login: true,
      access_state: EMPLOYEE_ACCESS_STATE.NOT_SENT,
      is_active: false,
      email_verified: false,
    }));
  }

  async function disableAccessInModal() {
    if (!canDeactivateEmployee) {
      notifyPermissionDenied(ui, "disable employee access");
      return;
    }
    const confirmed = await ui.confirm({
      title: "Disable system access?",
      message: "This employee will no longer be able to sign in. Login email, role, auth link, last login, and historical records will be preserved.",
      confirmLabel: "Disable Access",
      danger: true,
    });
    if (!confirmed) return;
    const nextValues = {
      ...values,
      enable_system_login: true,
      access_state: EMPLOYEE_ACCESS_STATE.DISABLED,
      is_active: false,
      audit_summary: "System access disabled. Login metadata and historical records were preserved.",
    };
    setValues(nextValues);
    setShowAccessSetup(false);
    onSubmit(nextValues);
  }

  function openChangeEmailPanel() {
    if (values.auth_user_id) {
      ui.notify({
        title: "Login email is managed separately",
        message: "A linked employee login email cannot be changed from the employee profile. Use the future dedicated identity change flow.",
        tone: "error",
      });
      return;
    }
    setNextLoginEmail(values.email || "");
    setShowChangeEmail(true);
  }

  function applyLoginEmailChange() {
    const email = normalizeEmployeeLoginEmail(nextLoginEmail);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      ui.notify({ title: "Enter a valid login email", tone: "error" });
      return;
    }
    const alreadyUsed = users.some((user) => user.id !== values.id && normalizeEmployeeLoginEmail(user.email) === email);
    if (alreadyUsed) {
      ui.notify({ title: "Login email already used", message: "Choose a different employee login email.", tone: "error" });
      return;
    }
    const nextValues = {
      ...values,
      email,
      enable_system_login: true,
      access_state: EMPLOYEE_ACCESS_STATE.NOT_SENT,
      is_active: false,
      email_verified: false,
      verification_sent_at: null,
      audit_summary: "Login email changed. Employee must complete setup again.",
    };
    setValues(nextValues);
    setShowChangeEmail(false);
    setShowAccessSetup(true);
    onSubmit(nextValues);
  }

  function updateRole(nextRoleName) {
    const selectedRole = roleRecords.find((role) => role.name === nextRoleName);
    setErrors((current) => {
      if (!current.role) return current;
      const next = { ...current };
      delete next.role;
      return next;
    });
    setValues((current) => ({
      ...current,
      role: nextRoleName,
      role_id: selectedRole?.id ?? "",
    }));
    setTouchedFields((current) => (current.role ? current : { ...current, role: true }));
  }

  function resolveSavedAccessStatus() {
    if (!values.enable_system_login) return EMPLOYEE_ACCESS_STATE.NO_ACCESS;
    return normalizeEmployeeAccessState(values.access_state ?? EMPLOYEE_ACCESS_STATE.NOT_SENT, true);
  }

  async function handleSubmit({ sendLoginSetup = false } = {}) {
    if (!canEditEmployee) {
      notifyPermissionDenied(ui, "save employee profiles");
      return;
    }
    if (sendLoginSetup && !canManageCurrentLoginSetup) {
      notifyPermissionDenied(ui, requiresResetPassword ? "send reset password emails" : "send password setup links");
      return;
    }
    const nextErrors = bankOnly ? {} : validateUserForm(values);
    if (!values.id && !bankOnly) {
      if (!isValidDateInput(initialEffectiveFrom) || (values.joined_date && initialEffectiveFrom < values.joined_date)
        || initialEffectiveFrom > (values.joined_date > today ? values.joined_date : today)) {
        nextErrors.initial_employment_effective_from = "Choose a valid date from Joined Date through today, or the future Joined Date.";
      } else if (isEndedEmployment && initialEffectiveFrom !== values.resigned_date) {
        nextErrors.initial_employment_effective_from = "Use the date employment ended.";
      }
    }
    if (!bankOnly && values.enable_system_login && values.email && ["invalid", "used"].includes(emailStatus)) {
      nextErrors.email = emailStatus === "used" ? "Email is already used." : "Enter a valid email address.";
    }
    setErrors(nextErrors);
    setTouchedFields((current) => ({ ...current, ...Object.fromEntries(Object.keys(nextErrors).map((key) => [key, true])) }));
    if (Object.keys(nextErrors).length) {
      ui.notify({ title: "Please complete required fields.", tone: "danger" });
      return;
    }

    setIsSaving(true);
    const normalizedFullName = normalizeOfficialName(values.full_name);
    const nextAccessStatus = resolveSavedAccessStatus();
    try {
      if (!values.id && !await ui.confirm({
        title: "Confirm initial employment",
        message: `Confirm the employment details shown for ${normalizedFullName} apply from ${formatDateForView(initialEffectiveFrom)}. Any earlier assignment will need its own verified timeline entry.`,
        confirmLabel: "Confirm and Create",
      })) return;
      await new Promise((resolve) => window.setTimeout(resolve, 450));
      await onSubmit({
        ...values,
        ...(!values.id && { initial_employment_effective_from: initialEffectiveFrom }),
        edit_section: bankOnly ? "bank" : undefined,
        full_name: normalizedFullName,
        nickname: values.nickname.trim(),
        bank_account_name: bankOnly ? values.bank_account_name?.trim() || null : values.bank_account_name?.trim() || normalizedFullName,
        access_state: normalizeEmployeeAccessState(nextAccessStatus, values.enable_system_login),
        is_active: values.enable_system_login && nextAccessStatus === EMPLOYEE_ACCESS_STATE.ACTIVE,
        enable_system_login: Boolean(values.enable_system_login),
        email_verified: values.enable_system_login ? (values.email_verified ?? false) : false,
        send_login_setup: sendLoginSetup,
        audit_summary: values.enable_system_login
          ? "Employee profile saved with system login enabled. Send a login setup link before the employee signs in."
          : "Employee profile saved without system login.",
      });
    } catch {
      // The parent already reports mutation errors; leave this modal open for retry.
    } finally {
      setIsSaving(false);
    }
  }

  async function sendLoginSetupForExistingEmployee() {
    if (!canManageCurrentLoginSetup) {
      notifyPermissionDenied(ui, requiresResetPassword ? "send reset password emails" : "send password setup links");
      return;
    }
    if (accessSetupHasUnsavedChanges || !savedAccessCanGenerateSetup) {
      ui.notify({ title: "Save employee first before generating setup link.", message: "Save this employee before sending login setup.", tone: "error" });
      return;
    }
    if (!values.email) {
      ui.notify({ title: "Email required", message: "Add an email before sending login setup.", tone: "error" });
      return;
    }
    if (!values.id) {
      ui.notify({ title: "Save employee first", message: "Save the employee profile before sending login setup email.", tone: "error" });
      return;
    }
    const confirmed = await ui.confirm({
      title: "Send login setup email?",
      message: "A secure email will let the employee set their own password. Admins cannot view or create passwords.",
      confirmLabel: "Send Login Setup",
    });
    if (!confirmed) return;
    await onSendLoginSetup?.(values);
  }

  async function generateSetupLinkForExistingEmployee() {
    if (!canManageCurrentLoginSetup) {
      notifyPermissionDenied(ui, requiresResetPassword ? "generate reset password links" : "generate password setup links");
      return;
    }
    if (accessSetupHasUnsavedChanges || !savedAccessCanGenerateSetup) {
      ui.notify({ title: "Save employee first before generating setup link.", message: "Save this employee before generating a setup link.", tone: "error" });
      return;
    }
    if (!values.email) {
      ui.notify({ title: "Email required", message: "Add an email before generating a setup link.", tone: "error" });
      return;
    }
    if (!values.id) {
      ui.notify({ title: "Save employee first", message: "Save the employee profile before generating a setup link.", tone: "error" });
      return;
    }
    setSetupAction("manual_link");
    if (import.meta.env.DEV) {
      console.log("[GenerateSetupLinkDebug]", {
        source: "edit_employee_modal",
        employeeId: values.id,
        email: values.email,
        accessState,
        mode: "manual_link",
        phase: "start",
      });
    }
    try {
      const result = await onSendLoginSetup?.(values, { mode: "manual_link" });
      if (import.meta.env.DEV) {
        console.log("[GenerateSetupLinkDebug]", {
          source: "edit_employee_modal",
          employeeId: values.id,
          email: values.email,
          hasSetupUrl: Boolean(result?.setupUrl),
          phase: "success",
        });
      }
      if (!result?.setupUrl) {
        ui.notify({
          title: "Setup link generated",
          message: result?.message || values.email,
        });
      }
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error("[GenerateSetupLinkDebug]", {
          source: "edit_employee_modal",
          employeeId: values.id,
          email: values.email,
          phase: "failed",
          error,
        });
      }
      ui.notify({
        title: "Failed to generate setup link",
        message: error.message || "Please try again.",
        tone: "error",
      });
    } finally {
      setSetupAction(null);
    }
  }

  return (
    <Modal
      title={bankOnly ? "Bank Details" : isViewMode ? "Employee Profile" : mode === "add" ? "Add Employee" : "Edit Employee"}
      description={isViewMode ? `${values.full_name || "-"} · ${getDisplayName(values)} · ${values.position || "No position"} · ${values.workplace || "No work place"}` : values.full_name || "Enable system login only for employees who need app access. Admins cannot create, view, or recover passwords."}
      onClose={onClose}
      size="xl"
      bodyClassName="px-6"
      footer={
        isViewMode ? (
          <>
            <button className="btn-secondary" type="button" onClick={onClose}>Close</button>
            {canEditEmployee ? <button className="btn-primary" type="button" onClick={onSwitchToEdit}>{bankOnly ? "Edit Bank Details" : "Edit Employee"}</button> : <Badge tone="neutral">Read-only access</Badge>}
          </>
        ) : (
          <>
            <button className="btn-secondary" type="button" disabled={isSaving} onClick={onClose}>Cancel</button>
              {!bankOnly && shouldShowAccessSetup && canManageCurrentLoginSetup ? (
                <button
                  className="btn-primary"
                  type="button"
                  disabled={isSaving || emailStatus !== "valid"}
                  onClick={() => handleSubmit({ sendLoginSetup: true })}
                >
                  {isSaving ? "Saving..." : "Save & Send Login Setup"}
                </button>
              ) : null}
              <button className="btn-primary" type="button" disabled={isSaving || !canEditEmployee} onClick={() => handleSubmit()}>{isSaving ? "Saving..." : bankOnly ? "Save Bank Details" : "Save Employee"}</button>
          </>
        )
      }
    >
      <div className="space-y-4">
        {!bankOnly && <>
        <FormSection title="Personal Info" icon={UserRound}>
          {isViewMode ? (
            <div className="grid gap-3 md:grid-cols-2">
              <ReadOnlyField label="Full Name">{values.full_name}</ReadOnlyField>
              <ReadOnlyField label="Nickname">{values.nickname}</ReadOnlyField>
              <ReadOnlyField label="Gender">{values.gender}</ReadOnlyField>
              <ReadOnlyField label="Nationality">{values.nationality || "Malaysia"}</ReadOnlyField>
              <ReadOnlyField label={isMalaysia ? "IC No." : "Passport / ID No."}>{values.ic_no}</ReadOnlyField>
              <ReadOnlyField label="Residential Address">{values.residential_address || "-"}</ReadOnlyField>
              <ReadOnlyField label="Birthday">{formatDateForView(values.birthday)}</ReadOnlyField>
              <ReadOnlyField label="Contact">{values.contact}</ReadOnlyField>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
            <FormField label="Full Name" required error={visibleError("full_name")}>
              <input className={inputClass(visibleError("full_name"))} value={values.full_name} onBlur={() => markTouched("full_name")} onChange={(event) => updateValue("full_name", event.target.value)} placeholder="Full name" />
            </FormField>
            <FormField label="Nickname" required error={visibleError("nickname")}>
              <input className={inputClass(visibleError("nickname"))} value={values.nickname || ""} onBlur={() => markTouched("nickname")} onChange={(event) => updateValue("nickname", event.target.value)} placeholder="Jason, Ah Boy, Aina" />
            </FormField>
            <FormField label="Gender" required error={visibleError("gender")}>
              <SelectField
                value={values.gender}
                placeholder="Select gender"
                buttonClassName={visibleError("gender") ? "border-rose-200" : ""}
                options={["Male", "Female", "Other"].map((item) => ({ value: item, label: item }))}
                onChange={(nextValue) => updateValue("gender", nextValue)}
              />
            </FormField>
            <FormField label="Nationality" required error={visibleError("nationality")}>
              <SelectField
                value={values.nationality}
                buttonClassName={visibleError("nationality") ? "border-rose-200" : ""}
                options={[
                  { value: "Malaysia", label: "Malaysia" },
                  { value: "Myanmar", label: "Myanmar" },
                ]}
                onChange={(nextValue) => updateValue("nationality", nextValue)}
              />
            </FormField>
            <FormField label={isMalaysia ? "IC No." : "Passport / ID No."} required error={visibleError("ic_no")} helper={isMalaysia ? "Use Malaysian IC format, e.g. 920416-08-5573" : undefined}>
              <input
                className={inputClass(visibleError("ic_no"))}
                value={values.ic_no}
                onBlur={() => markTouched("ic_no")}
                onChange={(event) => updateValue("ic_no", event.target.value)}
                placeholder={isMalaysia ? "123456-08-1234" : "Passport or foreign ID number"}
              />
            </FormField>
            <FormField label="Residential Address" helper="Used for employment-document identity details when available.">
              <textarea className={inputClass(visibleError("residential_address"))} value={values.residential_address || ""} onBlur={() => markTouched("residential_address")} onChange={(event) => updateValue("residential_address", event.target.value)} />
            </FormField>
            <div>
              <DatePickerField label="Birthday" value={values.birthday} onChange={(value) => updateValue("birthday", value)} onBlur={() => markTouched("birthday")} error={visibleError("birthday")} helper={birthdayHelper} required yearFirst />
              {detectedIcBirthday && values.birthday && values.birthday !== detectedIcBirthday ? (
                <button className="mt-1 text-[11px] font-bold text-primary hover:text-primary-dark" type="button" onClick={() => updateValue("birthday", detectedIcBirthday)}>
                  Use IC birthday
                </button>
              ) : null}
            </div>
            <FormField label="Contact" required error={visibleError("contact")} helper={isMalaysia ? "Use Malaysia format, e.g. 60-123456789" : undefined}>
              <input
                className={inputClass(visibleError("contact"))}
                value={values.contact}
                onBlur={() => markTouched("contact")}
                onChange={(event) => updateValue("contact", event.target.value)}
                placeholder={isMalaysia ? "60-123456789" : "Foreign contact number"}
              />
            </FormField>
            </div>
          )}
        </FormSection>

        <div ref={employmentSection}><FormSection title="Current Employment" icon={BriefcaseBusiness}>
          {isViewMode || (mode === "edit" && Boolean(values.id)) ? (
            <div className="grid gap-3 md:grid-cols-2">
              <ReadOnlyField label="Employment Type">{employmentTypeLabel(values.employment_type)}</ReadOnlyField>
              <ReadOnlyField label="Employment Status">{employmentStatusLabel(values.employment_status)}</ReadOnlyField>
              <ReadOnlyField label="Legal Employer">{selectedLegalEntity ? (selectedLegalEntity.display_name || selectedLegalEntity.legal_company_name) : "Not assigned"}</ReadOnlyField>
              <ReadOnlyField label="Position">
                <span>{values.position || "-"}</span>
                {selectedPosition?.status === "inactive" ? <span className="ml-2"><Badge tone="warning">Disabled</Badge></span> : null}
              </ReadOnlyField>
              <ReadOnlyField label="Workplace">{values.workplace || "Missing"}</ReadOnlyField>
              {isViewMode ? <ReadOnlyField label="Employee Code">{values.employee_code || "-"}</ReadOnlyField>
                : <FormField label="Employee Code"><input className="control" value={values.employee_code || ""} onChange={(event) => updateValue("employee_code", event.target.value)} /></FormField>}
              {isViewMode ? <ReadOnlyField label="Joined Date">{formatDateForView(values.joined_date)}</ReadOnlyField>
                : <DatePickerField label="Joined Date" value={values.joined_date} onChange={(value) => updateValue("joined_date", value)} />}
              {isEndedEmployment ? <ReadOnlyField label={values.employment_status === "terminated" ? "Terminated Date" : "Resigned Date"}>{formatDateForView(values.resigned_date)}</ReadOnlyField> : null}
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label="Employment Type" required error={visibleError("employment_type")}>
                <SelectField
                  value={values.employment_type}
                  buttonClassName={visibleError("employment_type") ? "border-rose-200" : ""}
                  options={employmentTypeOptions}
                  onChange={(nextValue) => updateValue("employment_type", nextValue)}
                />
              </FormField>
              <FormField label="Employment Status" required error={visibleError("employment_status")}>
                <SelectField
                  value={values.employment_status}
                  buttonClassName={visibleError("employment_status") ? "border-rose-200" : ""}
                  helper={values.employment_status !== "active" ? "Ended employees should normally have disabled system access." : undefined}
                  options={employmentStatusOptions}
                  onChange={(nextValue) => updateValue("employment_status", nextValue)}
                />
              </FormField>
              <FormField label="Legal Employer" helper="The employing company is distinct from the employee's workplace.">
                <SelectField value={values.legal_entity_id || ""} placeholder="Not assigned" searchable options={[{ value: "", label: "Not assigned" }, ...legalEntities.filter((entity) => entity.is_active || entity.id === values.legal_entity_id).map((entity) => ({ value: entity.id, label: `${entity.display_name || entity.legal_company_name} · ${entity.company_registration_no}${entity.is_active ? "" : " (inactive)"}` }))]} onChange={(nextValue) => updateValue("legal_entity_id", nextValue)} />
              </FormField>
            <FormField label="Position" required error={visibleError("position")} helper="Position is the employee HR title. Role controls system permissions.">
              <SelectField
                value={values.position}
                placeholder="Select job position"
                buttonClassName={visibleError("position") ? "border-rose-200" : ""}
                searchable
                options={[
                  ...activeJobPositions.map((position) => ({ value: position.name, label: position.name })),
                  ...(values.position && selectedPosition?.status === "inactive" ? [{ value: values.position, label: `${values.position} (disabled)` }] : []),
                ]}
                onChange={(nextValue) => updateValue("position", nextValue)}
              />
            </FormField>
            <FormField label="Workplace" required error={visibleError("workplace")}>
              <SelectField
                value={values.workplace}
                placeholder="Select workplace"
                buttonClassName={visibleError("workplace") ? "border-rose-200" : ""}
                searchable
                options={workplaceOptions.map((workplace) => ({ value: workplace, label: workplace }))}
                onChange={(nextValue) => updateValue("workplace", nextValue)}
              />
            </FormField>
            <FormField label="Employee Code">
              <input className="control" value={values.employee_code || ""} onBlur={() => markTouched("employee_code")} onChange={(event) => updateValue("employee_code", event.target.value)} placeholder="EMP-001" />
            </FormField>
            <DatePickerField label="Joined Date" value={values.joined_date} onBlur={() => markTouched("joined_date")} onChange={(value) => updateValue("joined_date", value)} />
            <DatePickerField label="Employment Effective Date" value={initialEffectiveFrom} required
              helper="Defaults to Joined Date when known. If these employment details began later, enter that date."
              error={visibleError("initial_employment_effective_from")}
              onChange={(value) => updateValue("initial_employment_effective_from", value)} />
            {isEndedEmployment ? (
              <DatePickerField label={values.employment_status === "terminated" ? "Terminated Date" : "Resigned Date"} value={values.resigned_date} onBlur={() => markTouched("resigned_date")} onChange={(value) => updateValue("resigned_date", value)} />
            ) : null}
            </div>
          )}
          {values.id && <EmployeeEmploymentTimelinePanel employeeId={values.id} joinedDate={initialUser?.joined_date} canEdit={canEditEmployee} canConfirmPay={canConfirmTransferPay}
            positions={jobPositions} workplaces={workplaceOptions} legalEntities={legalEntities}
            onSaved={refreshEmployment} />}
        </FormSection></div>

        </>}
        <div ref={bankSection}><FormSection title="Bank Info" icon={CreditCard}>
          {isViewMode ? (
            hasBankInfo ? (
              <div className="grid gap-3 md:grid-cols-2">
                <ReadOnlyField label="Bank Name">{values.bank_name || "-"}</ReadOnlyField>
                <ReadOnlyField label="Account Number">{values.bank_account_number || "-"}</ReadOnlyField>
                <ReadOnlyField label="Account Name">{values.bank_account_name || values.full_name || "-"}</ReadOnlyField>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border bg-white/70 px-4 py-3 text-sm font-semibold text-text-secondary">Not provided</div>
            )
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
            <FormField label="Bank Name">
              <SelectField ariaLabel="Bank Name" searchable value={values.bank_name || ""}
                options={malaysiaBankOptions(values.bank_name)} placeholder="Select bank"
                onChange={(value) => { markTouched("bank_name"); updateValue("bank_name", value); }}
                helper={values.bank_name && !MALAYSIA_BANKS.includes(values.bank_name) ? "Existing bank value is preserved. Select a bank only to replace it." : undefined} />
            </FormField>
            <FormField label="Account Number">
              <input className="control" value={values.bank_account_number || ""} onBlur={() => markTouched("bank_account_number")} onChange={(event) => updateValue("bank_account_number", event.target.value)} placeholder="Account number" />
            </FormField>
            <FormField label="Account Name">
              <input className="control" value={values.bank_account_name || ""} onBlur={() => markTouched("bank_account_name")} onChange={(event) => updateValue("bank_account_name", event.target.value)} placeholder={values.full_name || "Account holder name"} />
            </FormField>
            </div>
          )}
        </FormSection></div>

        {!bankOnly && <>
        <FormSection title="System Access" icon={ShieldCheck}>
          {isViewMode ? (
            values.enable_system_login ? (
              <div className="grid gap-3 md:grid-cols-2">
                <ReadOnlyField label="System Login"><Badge tone="success">Enabled</Badge></ReadOnlyField>
                <ReadOnlyField label="Email">{values.email || "-"}</ReadOnlyField>
                <ReadOnlyField label="Role"><Badge tone={values.role ? "info" : "warning"}>{values.role || "No Role"}</Badge></ReadOnlyField>
                <ReadOnlyField label="Access State">
                  <div className="flex flex-col gap-1">
                    <Badge tone={accountTone(getAccessState(values))}>{accountLabel(getAccessState(values))}</Badge>
                    <span className="text-xs font-medium text-text-muted">{getAccessStateCopy(values)}</span>
                  </div>
                </ReadOnlyField>
                <ReadOnlyField label="Password Setup">
                  {getAccessState(values) === EMPLOYEE_ACCESS_STATE.INVITED ? (
                    <Badge tone="warning">Reset Required</Badge>
                  ) : getAccessState(values) === EMPLOYEE_ACCESS_STATE.ACTIVE ? (
                    <Badge tone="success">Completed</Badge>
                  ) : getAccessState(values) === EMPLOYEE_ACCESS_STATE.NOT_SENT ? (
                    <Badge tone="info">Not Generated</Badge>
                  ) : (
                    <Badge tone="neutral">Disabled</Badge>
                  )}
                </ReadOnlyField>
                <ReadOnlyField label="Last Login">{formatDateTime(values.last_login_at)}</ReadOnlyField>
                <ReadOnlyField label="Outlet Access">
                  <RoleOutletAccessSummary roleName={values.role} roleRecords={roleRecords} outlets={outlets} />
                </ReadOnlyField>
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-slate-50 px-4 py-3 text-sm text-text-secondary">
                <Badge tone={accountTone(EMPLOYEE_ACCESS_STATE.NO_ACCESS)}>{accountLabel(EMPLOYEE_ACCESS_STATE.NO_ACCESS)}</Badge>
                <p className="mt-2">This employee profile has no system login account. HR data remains available for operations.</p>
              </div>
            )
          ) : (
            <>
              <div className="rounded-xl border border-border bg-surface px-4 py-3">
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-text-secondary">Access State</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <Badge tone={accountTone(accessState)}>{accountLabel(accessState)}</Badge>
                      <span className="text-xs font-medium text-text-muted">{getAccessStateCopy(values)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {accessState === EMPLOYEE_ACCESS_STATE.ACTIVE ? (
                      <>
                        <button className="btn-secondary h-9 px-3 text-xs" type="button" disabled={!canDeactivateEmployee} onClick={disableAccessInModal}>
                          <Power size={14} /> Disable Access
                        </button>
                        <button className="btn-secondary h-9 px-3 text-xs" type="button" disabled={!canResetPassword} onClick={openChangeEmailPanel}>
                          <KeyRound size={14} /> Change Login Email
                        </button>
                      </>
                    ) : shouldShowAccessSetup ? null : (
                      <button className="btn-secondary h-9 px-3 text-xs" type="button" disabled={!canEnableLogin} onClick={enableAccessSetup}>
                        <ShieldCheck size={14} /> Enable Access
                      </button>
                    )}
                  </div>
                </div>

                {accessState === EMPLOYEE_ACCESS_STATE.ACTIVE ? (
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <ReadOnlyField label="Login Email">{values.email || "-"}</ReadOnlyField>
                    {canEditEmployee ? (
                      <FormField label="Role" required error={visibleError("role")} helper="Role controls permissions and outlet scope. Outlet access updates from the selected role.">
                        <SelectField
                          value={values.role}
                          placeholder="No Role"
                          buttonClassName={visibleError("role") ? "border-rose-200" : ""}
                          searchable
                          options={roleOptions.map((role) => ({ value: role, label: role }))}
                          onChange={updateRole}
                        />
                      </FormField>
                    ) : (
                      <ReadOnlyField label="Role"><Badge tone={values.role ? "info" : "warning"}>{values.role || "No Role"}</Badge></ReadOnlyField>
                    )}
                    <ReadOnlyField label="Outlet Access">
                      <RoleOutletAccessSummary roleName={values.role} roleRecords={roleRecords} outlets={outlets} />
                    </ReadOnlyField>
                    <ReadOnlyField label="Last Login">{formatDateTime(values.last_login_at)}</ReadOnlyField>
                  </div>
                ) : accessState === EMPLOYEE_ACCESS_STATE.DISABLED && accessHasLoginMetadata && !shouldShowAccessSetup ? (
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <ReadOnlyField label="Login Email">{values.email || "-"}</ReadOnlyField>
                    <ReadOnlyField label="Role"><Badge tone={values.role ? "info" : "warning"}>{values.role || "No Role"}</Badge></ReadOnlyField>
                    <ReadOnlyField label="Last Login">{formatDateTime(values.last_login_at)}</ReadOnlyField>
                    <ReadOnlyField label="Outlet Access">
                      <RoleOutletAccessSummary roleName={values.role} roleRecords={roleRecords} outlets={outlets} />
                    </ReadOnlyField>
                  </div>
                ) : null}

                {showChangeEmail ? (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3">
                    <div className="text-sm font-bold text-amber-900">Change Login Email</div>
                    <p className="mt-1 text-xs font-medium text-amber-800">Changing login email requires the employee to complete setup again.</p>
                    <div className="mt-3 flex flex-col gap-2 md:flex-row">
                      <input className="control md:flex-1" type="email" value={nextLoginEmail} onChange={(event) => setNextLoginEmail(event.target.value)} placeholder="new.email@company.com" />
                      <button className="btn-primary h-10 px-3 text-xs" type="button" onClick={applyLoginEmailChange}>Apply Email</button>
                      <button className="btn-secondary h-10 px-3 text-xs" type="button" onClick={() => setShowChangeEmail(false)}>Cancel</button>
                    </div>
                  </div>
                ) : null}

                {shouldShowAccessSetup ? (
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <FormField label="Login Email" required error={visibleError("email")}>
                      <div>
                        <input className={`${inputClass(visibleError("email"))} w-full`} type="email" value={values.email} onBlur={() => markTouched("email")} onChange={(event) => updateValue("email", event.target.value)} placeholder="user@company.com" />
                        {values.email || emailStatus !== "not_checked" ? (
                          <div className="mt-1.5 flex items-center gap-2 text-xs">
                            {emailStatus !== "not_checked" ? <EmailStatusBadge status={emailStatus} /> : null}
                            <span className={`font-medium ${
                              emailStatus === "valid"
                                ? "text-emerald-700"
                                : emailStatus === "used"
                                  ? "text-amber-700"
                                  : emailStatus === "invalid"
                                    ? "text-rose-700"
                                    : "text-text-muted"
                            }`}>
                              {emailStatus === "valid"
                                ? "Email format is valid."
                                : emailStatus === "used"
                                  ? "Employee profile or auth account may already exist."
                                  : emailStatus === "invalid"
                                    ? "Enter a valid email address."
                                    : emailStatus === "checking"
                                      ? "Checking employee profile..."
                                      : "Validation runs automatically."}
                            </span>
                          </div>
                        ) : null}
                      </div>
                    </FormField>
                    <FormField label="Role" required error={visibleError("role")} helper="Role controls permissions and outlet scope. Outlet access is not assigned on the employee form.">
                      <SelectField
                        value={values.role}
                        placeholder="No Role"
                        buttonClassName={visibleError("role") ? "border-rose-200" : ""}
                        searchable
                        options={roleOptions.map((role) => ({ value: role, label: role }))}
                        onChange={updateRole}
                      />
                    </FormField>
                    <div className="rounded-xl border border-border bg-surface px-3 py-2.5">
                      <div className="text-xs font-semibold text-text-secondary">Outlet Access</div>
                      <div className="mt-1">
                        <RoleOutletAccessSummary roleName={values.role} roleRecords={roleRecords} outlets={outlets} />
                      </div>
                    </div>
                    {mode === "edit" ? (
                      <div className="rounded-xl border border-border bg-surface px-3 py-2.5">
                        <div className="text-xs font-semibold text-text-secondary">Setup Link</div>
                        {accessSetupHasUnsavedChanges || !savedAccessCanGenerateSetup ? (
                          <p className="mt-1 text-xs font-semibold text-amber-700">Save this employee before generating a setup link.</p>
                        ) : null}
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button className="btn-secondary h-9 px-3 text-xs" type="button" disabled={setupActionDisabled} onClick={sendLoginSetupForExistingEmployee}>
                            <KeyRound size={14} /> Send Login Setup Email
                          </button>
                          <button
                            className="btn-secondary h-9 px-3 text-xs"
                            type="button"
                            disabled={setupActionDisabled}
                            onClick={generateSetupLinkForExistingEmployee}
                          >
                            <KeyRound size={14} /> {setupAction === "manual_link" ? "Generating..." : "Generate Setup Link"}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </>
          )}
        </FormSection>

        <EmployeeCompliancePanel employeeId={values.id} canView={canViewCompliance} canReview={canReviewCompliance} ui={ui} />
        <EmployeeEmploymentDocumentsPanel employeeId={values.id} employeeName={values.full_name || "Employee"} canView={canViewEmploymentDocuments} canManage={canManageEmploymentDocuments} ui={ui} />
        <EmployeeDisciplinaryPanel employeeId={values.id} employeeName={values.full_name || "Employee"} canView={canViewLettersNotices} canManage={canManageLettersNotices} ui={ui} />
        </>}
      </div>
    </Modal>
  );
}

export default function UsersPage({ ui, store, auth }) {
  const companyFilter = useAdminLocation()?.query.company || "all";
  const [users, setUsers] = useState([]);
  const [jobPositions, setJobPositions] = useState([]);
  const [roleRecords, setRoleRecords] = useState([]);
  const [legalEntities, setLegalEntities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [workplaceFilter, setWorkplaceFilter] = useState("all");
  const [employmentTypeFilter, setEmploymentTypeFilter] = useState([]);
  const [employmentStatusFilter, setEmploymentStatusFilter] = useState([]);
  const [accountFilter, setAccountFilter] = useState("");
  const [selectedUser, setSelectedUser] = useState(null);
  const [recruitmentHandoff] = useState(() => new URLSearchParams(window.location.search).get("employee"));
  const [profileMode, setProfileMode] = useState("view");
  const [formState, setFormState] = useState(null);
  const [actionMenuUserId, setActionMenuUserId] = useState(null);
  const [setupLink, setSetupLink] = useState(null);
  const [setupFallback, setSetupFallback] = useState(null);
  const [setupFallbackGenerating, setSetupFallbackGenerating] = useState(false);
  const canCreateEmployee = canCreate(auth, "employees");
  const canEditEmployee = canEdit(auth, "employees");
  const canDeactivateEmployee = hasPermission(auth, "employees.deactivate");
  const canEnableLogin = hasPermission(auth, "employees.enable_login");
  const canResetPassword = hasPermission(auth, "employees.reset_password");
  const canViewCompliance = hasPermission(auth, "employee_compliance.view");
  const canReviewCompliance = hasPermission(auth, "employee_compliance.review");
  const canViewLettersNotices = hasPermission(auth, "employee_disciplinary.view");
  const canManageLettersNotices = hasPermission(auth, "employee_disciplinary.manage");
  const canViewLegalEntities = hasPermission(auth, "legal_entities.view");
  const canViewEmploymentDocuments = hasPermission(auth, "employee_employment_documents.view");
  const canManageEmploymentDocuments = hasPermission(auth, "employee_employment_documents.manage");
  const roleOptions = useMemo(() => (roleRecords.length ? roleRecords.map((role) => role.name) : fallbackRoleOptions), [roleRecords]);
  const workplaceOptions = useMemo(
    () => {
      const accessibleOutlets = getAccessibleOutlets(auth, store?.outlets ?? []);
      const outletNames = accessibleOutlets.map((outlet) => outlet.name).filter(Boolean);
      const baseOptions = outletNames.length ? outletNames : fallbackWorkplaceOptions;
      const sharedWorkplaceOptions = hasAllOutletAccess(auth) ? [FACTORY_WORKPLACE, MANAGEMENT_WORKPLACE] : [];
      return [...new Set([...sharedWorkplaceOptions, ...baseOptions])];
    },
    [auth, store?.outlets],
  );

  useEffect(() => {
    let ignore = false;
    async function loadEmployees() {
      setLoading(true);
      setLoadError("");
      try {
        const [employeeRows, positionRows, roleRows, legalEntityRows] = await Promise.all([
          employeeService.listEmployees(),
          jobPositionService.listJobPositions(),
          roleService.listRoleOptions(),
          canViewLegalEntities ? legalEntityService.list() : Promise.resolve([]),
        ]);
        if (!ignore) {
          setUsers(employeeRows);
          if (recruitmentHandoff) {
            const employee = employeeRows.find(row => row.id === recruitmentHandoff);
            if (employee) { setSelectedUser(employee); setProfileMode("view"); }
          }
          setJobPositions(positionRows);
          setRoleRecords(roleRows);
          setLegalEntities(legalEntityRows);
        }
      } catch (error) {
        console.error("Unable to load employees", error);
        if (!ignore) setLoadError(error.message || "Unable to load employees.");
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    loadEmployees();
    return () => {
      ignore = true;
    };
  }, [canViewLegalEntities]);

  const roles = useMemo(() => [...new Set(users.map((user) => user.role).filter(Boolean))].sort(), [users]);
  const workplaces = useMemo(() => [...new Set(users.map((user) => user.workplace).filter(Boolean))].sort(), [users]);

  const filteredUsers = useMemo(() => {
    const search = query.trim().toLowerCase();
    return users.filter((user) => {
      const matchesSearch =
        !search ||
        [user.full_name, user.email, user.ic_no, user.contact].some((value) => String(value || "").toLowerCase().includes(search));
      const matchesRole = roleFilter === "all" || user.role === roleFilter;
      const matchesWorkplace = workplaceFilter === "all" || user.workplace === workplaceFilter;
      const matchesEmploymentType = !employmentTypeFilter.length || employmentTypeFilter.includes(user.employment_type);
      const matchesEmploymentStatus = !employmentStatusFilter.length || employmentStatusFilter.includes(user.employment_status);
      const matchesAccount = !accountFilter || getAccessState(user) === accountFilter;
      return (companyFilter === "all" || (user.legal_entity_id || "unassigned") === companyFilter) && matchesSearch && matchesRole && matchesWorkplace && matchesEmploymentType && matchesEmploymentStatus && matchesAccount;
    });
  }, [accountFilter, companyFilter, employmentStatusFilter, employmentTypeFilter, query, roleFilter, users, workplaceFilter]);

  const stats = {
    active: users.filter((user) => getAccessState(user) === EMPLOYEE_ACCESS_STATE.ACTIVE).length,
    disabled: users.filter((user) => getAccessState(user) === EMPLOYEE_ACCESS_STATE.DISABLED).length,
    loginEnabled: users.filter(hasSystemLogin).length,
    fullTime: users.filter((user) => user.employment_type === "full_time").length,
    partTime: users.filter((user) => user.employment_type === "part_time").length,
    probation: users.filter((user) => user.employment_type === "probation").length,
    activeEmployment: users.filter((user) => user.employment_status === "active").length,
    resigned: users.filter((user) => user.employment_status === "resigned").length,
    terminated: users.filter((user) => user.employment_status === "terminated").length,
  };
  const celebrations = useMemo(() => {
    const today = todayDate();
    const mapped = users
      .filter((user) => user && user.is_active !== false && user.employment_status === "active")
      .map((employee) => ({ employee, birthday: birthdayOccurrence(employeeBirthday(employee), today) }))
      .filter((item) => item.birthday)
      .sort((a, b) => a.birthday.days - b.birthday.days);
    return {
      upcoming: mapped.filter((item) => item.birthday.days <= 30),
      next: mapped[0] ?? null,
    };
  }, [users]);

  async function updateUserAccount(userId, updates) {
    const current = users.find((user) => user.id === userId);
    if (!current) return null;
    try {
      const saved = await employeeService.saveEmployee({ ...current, ...updates });
      setUsers((list) => list.map((user) => (user.id === userId ? saved : user)));
      setSelectedUser((selected) => (selected?.id === userId ? saved : selected));
      return saved;
    } catch (error) {
      console.error("Unable to update employee", error);
      ui.notify({ title: "Unable to update employee", message: error.message || "Please try again.", tone: "error" });
      throw error;
    }
  }

  function closeActionMenu() {
    setActionMenuUserId(null);
  }

  async function sendLoginSetupForUser(user, { mode = "email" } = {}) {
    const isResetPassword = getAccessState(user) === EMPLOYEE_ACCESS_STATE.ACTIVE;
    if (isResetPassword ? !canResetPassword : !canEnableLogin) {
      notifyPermissionDenied(ui, isResetPassword ? "send reset password emails" : "send password setup links");
      return;
    }
    if (!user.email) {
      ui.notify({ title: "Email required", message: "Add an email before sending login setup.", tone: "error" });
      return;
    }
    if (import.meta.env.DEV) {
      console.log("[GenerateSetupLinkDebug]", {
        source: "employees_page",
        employeeId: user.id,
        email: user.email,
        mode,
        phase: "start",
      });
    }
    try {
      const result = await employeeAuthOnboardingService.sendLoginSetupEmail(user.id, { mode });
      const updatedUser = {
        ...user,
        auth_user_id: result.auth_user_id,
        access_state: EMPLOYEE_ACCESS_STATE.INVITED,
        enable_system_login: true,
        is_active: true,
        email_verified: false,
        verification_sent_at: new Date().toISOString(),
        audit_summary: result.warning || "Login setup email sent.",
      };
      setUsers((list) => list.map((item) => (item.id === user.id ? updatedUser : item)));
      setSelectedUser((selected) => (selected?.id === user.id ? updatedUser : selected));
      try {
        const refreshedUsers = await employeeService.listEmployees();
        setUsers(refreshedUsers);
        setSelectedUser((selected) => refreshedUsers.find((item) => item.id === selected?.id) ?? selected);
      } catch (refreshError) {
        console.warn("Login setup succeeded, but employee refresh failed", refreshError);
      }
      if (result.setupUrl) {
        setSetupLink({ email: result.email, link: result.setupUrl });
        setSetupFallback(null);
      }
      if (import.meta.env.DEV) {
        console.log("[GenerateSetupLinkDebug]", {
          source: "employees_page",
          employeeId: user.id,
          email: result.email || user.email,
          mode,
          hasSetupUrl: Boolean(result.setupUrl),
          phase: "success",
        });
      }
      ui.notify({
        title: result.setupUrl ? "Setup link generated." : isResetPassword ? "Reset password email sent." : "Login setup email sent.",
        message: result.warning || result.message || result.email || user.email,
        tone: result.warning ? "warning" : undefined,
      });
      closeActionMenu();
      return result;
    } catch (error) {
      console.error("Unable to send login setup", error);
      if (import.meta.env.DEV) {
        console.error("[GenerateSetupLinkDebug]", {
          source: "employees_page",
          employeeId: user.id,
          email: user.email,
          mode,
          phase: "failed",
          error,
        });
      }
      if (error.canGenerateManualLink && mode !== "manual_link") {
        setSetupFallback({
          user,
          code: error.code,
          title: error.code === "SMTP_NOT_CONFIGURED" ? "Email sending is not configured." : "Login setup email was not sent.",
          message: error.message || "Generate a secure setup link to copy manually.",
        });
        ui.notify({
          title: error.code === "SMTP_NOT_CONFIGURED" ? "Email sending is not configured." : "Login setup email was not sent.",
          message: "Generate a secure setup link to copy manually.",
          tone: "warning",
        });
        closeActionMenu();
        return null;
      }
      ui.notify({ title: "Unable to send login setup", message: error.message || "Please configure email delivery.", tone: "error" });
      throw error;
    }
  }

  async function generateFallbackSetupLink() {
    if (!setupFallback?.user) return;
    setSetupFallbackGenerating(true);
    try {
      await sendLoginSetupForUser(setupFallback.user, { mode: "manual_link" });
    } finally {
      setSetupFallbackGenerating(false);
    }
  }

  function openManualSetupFallback(user, message = "Generate a secure setup link to copy manually.") {
    setSetupFallback({
      user,
      code: "MANUAL_LINK_AVAILABLE",
      title: "Generate Setup Link",
      message,
    });
    closeActionMenu();
  }

  async function disableUserAccess(user) {
    if (!canDeactivateEmployee) {
      notifyPermissionDenied(ui, "disable employee access");
      return;
    }
    // TODO: support scheduled deactivation windows once account policy rules are added.
    const confirmed = await ui.confirm({
      title: "Disable system access?",
      message: "This user will no longer be able to access the system. Historical records will remain.",
      confirmLabel: "Disable Access",
      danger: true,
    });
    if (!confirmed) return;
    const saved = await updateUserAccount(user.id, {
      enable_system_login: true,
      access_state: EMPLOYEE_ACCESS_STATE.DISABLED,
      is_active: false,
      audit_summary: "System access disabled. Login metadata and historical records remain available.",
    });
    if (saved) {
      ui.notify({ title: "System access disabled.", message: "Historical records remain available." });
    }
    closeActionMenu();
  }

  function openUserProfile(user, mode = "view") {
    setSelectedUser(user);
    setProfileMode(mode);
  }

  async function saveUser(user) {
    const isNew = !user.id;
    if ((isNew && !canCreateEmployee) || (!isNew && !canEditEmployee)) {
      notifyPermissionDenied(ui, isNew ? "create employees" : "edit employees");
      return;
    }
    try {
      const shouldSendLoginSetup = Boolean(user.send_login_setup);
      const payload = { ...user };
      delete payload.send_login_setup;
      const section = payload.edit_section;
      delete payload.edit_section;
      const selectedPosition = jobPositions.find((position) => position.name === payload.position);
      payload.department = selectedPosition?.department || payload.department || null;
      let saved = await employeeService.saveEmployee(payload, section === "bank" ? { section: "bank" } : undefined);
      if (isNew) {
        setFormState((current) => current ? { mode: "edit", user: saved } : current);
      }
      if (shouldSendLoginSetup) {
        const setupResult = await sendLoginSetupForUser(saved);
        if (setupResult?.auth_user_id) {
          saved = {
            ...saved,
            auth_user_id: setupResult.auth_user_id,
            access_state: EMPLOYEE_ACCESS_STATE.INVITED,
            enable_system_login: true,
            email_verified: false,
            is_active: true,
          };
        }
      }
      try {
        const refreshedUsers = await employeeService.listEmployees();
        saved = refreshedUsers.find((item) => item.id === saved.id) ?? saved;
        setUsers(refreshedUsers);
      } catch (refreshError) {
        console.warn("Employee saved, but refresh failed", refreshError);
        setUsers((current) => {
          const exists = current.some((item) => item.id === saved.id);
          return exists ? current.map((item) => (item.id === saved.id ? saved : item)) : [saved, ...current];
        });
      }
      if (saved.auth_user_id && saved.auth_user_id === auth?.user?.id) {
        await auth?.refreshContext?.();
      }
      if (section === "bank") {
        try { window.localStorage.setItem(EMPLOYEE_BANK_CHANGE_KEY, JSON.stringify({ id: saved.id, at: Date.now() })); } catch { /* Focus/visibility revalidation remains available. */ }
      }
      setSelectedUser(null);
      setFormState(null);
      ui.notify({ title: "Employee saved successfully.", message: saved.email || saved.full_name });
    } catch (error) {
      console.error("Unable to save employee", error);
      ui.notify({ title: "Unable to save employee", message: error.message || "Please try again.", tone: "error" });
      throw error;
    }
  }

  async function refreshEmploymentEmployee(employeeId) {
    const refreshed = await employeeService.listEmployees();
    const updated = refreshed.find((entry) => entry.id === employeeId);
    setUsers(refreshed);
    if (updated) {
      setSelectedUser((current) => current?.id === employeeId ? updated : current);
      setFormState((current) => current?.user?.id === employeeId ? { ...current, user: updated } : current);
    }
    return updated;
  }

  function renderAccountActions(row) {
    const buttonClass = "flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold hover:bg-slate-50";
    const dangerClass = "flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold text-rose-700 hover:bg-rose-50";
    const accessState = getAccessState(row);

    if (accessState === EMPLOYEE_ACCESS_STATE.NO_ACCESS) {
      return canEnableLogin ? (
        <button className={buttonClass} type="button" onClick={() => { openUserProfile({ ...row, enable_system_login: true, access_state: EMPLOYEE_ACCESS_STATE.NOT_SENT }, "edit"); setActionMenuUserId(null); }}>
          <ShieldCheck size={14} /> Enable Access
        </button>
      ) : null;
    }

    if (accessState === EMPLOYEE_ACCESS_STATE.ACTIVE) {
      return (
        <>
          {canResetPassword ? <button className={buttonClass} type="button" onClick={() => sendLoginSetupForUser(row)}>
            <KeyRound size={14} /> Send Reset Password Email
          </button> : null}
          {canDeactivateEmployee ? <button className={dangerClass} type="button" onClick={() => disableUserAccess(row)}>
            <Power size={14} /> Disable Access
          </button> : null}
        </>
      );
    }

    if (accessState === EMPLOYEE_ACCESS_STATE.NOT_SENT || accessState === EMPLOYEE_ACCESS_STATE.INVITED) {
      return (
        <>
          {canEnableLogin ? <button className={buttonClass} type="button" onClick={() => sendLoginSetupForUser(row)}>
            <KeyRound size={14} /> Send Login Setup
          </button> : null}
          {canEnableLogin ? <button className={buttonClass} type="button" onClick={() => openManualSetupFallback(row)}>
            <KeyRound size={14} /> Generate Setup Link
          </button> : null}
          {canDeactivateEmployee ? <button className={dangerClass} type="button" onClick={() => disableUserAccess(row)}>
            <Power size={14} /> Disable Access
          </button> : null}
        </>
      );
    }

    if (accessState === EMPLOYEE_ACCESS_STATE.DISABLED) {
      return (
        <>
          {canEnableLogin ? <button className={buttonClass} type="button" onClick={() => { openUserProfile(row, "edit"); setActionMenuUserId(null); }}>
            <ShieldCheck size={14} /> Enable Access
          </button> : null}
        </>
      );
    }

    return (
      canEnableLogin ? <button className={buttonClass} type="button" onClick={() => { openUserProfile(row, "edit"); setActionMenuUserId(null); }}>
        <ShieldCheck size={14} /> Enable Access
      </button> : null
    );
  }

  function renderCrewAccessAction(row) {
    if (!hasPermission(auth, "crew_employees.view")) return null;
    return <button className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold hover:bg-slate-50" type="button" onClick={() => { setActionMenuUserId(null); navigateAdminRoute("crew_employees"); }}><ShieldCheck size={14} /> Manage Crew Access</button>;
  }

  const columns = [
    {
      key: "employee",
      header: "Employee",
      sticky: true,
      width: "260px",
      render: (row) => (
        <button className="max-w-[240px] text-left" type="button" onClick={(event) => { event.stopPropagation(); openUserProfile(row); }}>
          <div className="truncate text-sm font-bold text-text-primary">{getDisplayName(row)}</div>
          <div className="truncate text-xs font-medium text-text-secondary">{hasSystemLogin(row) ? row.email : "No system login"}</div>
          <div className="hidden truncate text-xs text-text-muted md:block">{row.contact}</div>
        </button>
      ),
    },
    { key: "role", header: "Role", render: (row) => (hasSystemLogin(row) ? (row.role ? <Badge tone={row.role === "owner" ? "info" : "neutral"}>{row.role}</Badge> : <Badge tone="warning">No Role</Badge>) : <Badge tone="neutral">Login Off</Badge>) },
    {
      key: "position",
      header: "Position",
      render: (row) => {
        const position = findJobPosition(jobPositions, row.position);
        return (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-semibold text-text-primary">{row.position || "-"}</span>
            {position?.status === "inactive" ? <Badge tone="warning">Disabled position</Badge> : null}
          </div>
        );
      },
    },
    { key: "workplace", header: "Workplace", render: (row) => row.workplace || <Badge tone="warning">Missing</Badge> },
    { key: "employment_type", header: "Employment Type", render: (row) => <Badge tone={employmentTypeTone(row.employment_type)}>{employmentTypeLabel(row.employment_type)}</Badge> },
    { key: "employment_status", header: "Employment Status", render: (row) => <Badge tone={employmentTone(row.employment_status)}>{employmentStatusLabel(row.employment_status)}</Badge> },
    { key: "account", header: "Admin Access", render: (row) => {
      const accessState = getAccessState(row);
      return <div className="space-y-1"><Badge tone={accountTone(accessState)}>{accountLabel(accessState)}</Badge><div className="text-xs text-text-muted">{row.role || "No role"} · {formatDateTime(row.last_login_at)}</div></div>;
    } },
    { key: "crew_access", header: "Crew Access", className: "hidden xl:table-cell", headerClassName: "hidden xl:table-cell", render: (row) => {
      const access = row.crew_access;
      const state = crewAccessState(access);
      const tone = state === "active" ? "success" : state === "locked" ? "warning" : "neutral";
      return <div className="space-y-1"><Badge tone={tone}>{CREW_ACCESS_STATE_LABEL[state]}</Badge><div className="text-xs text-text-muted">{access?.last_login_at ? `Last: ${formatDateTime(access.last_login_at)}` : access?.mobile_number || "—"}</div></div>;
    } },
    {
      key: "action",
      header: "Actions",
      align: "right",
      width: "76px",
      render: (row) => (
        <div className="flex justify-end" onClick={(event) => event.stopPropagation()}>
          <ActionMenu
            open={actionMenuUserId === row.id}
            onOpenChange={(nextOpen) => setActionMenuUserId(nextOpen ? row.id : null)}
            width={192}
            ariaLabel="User actions"
            trigger={({ toggle, ariaLabel }) => (
              <button className="icon-btn" type="button" aria-label={ariaLabel} onClick={toggle}>
                <MoreHorizontal size={15} />
              </button>
            )}
          >
              <button className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold hover:bg-slate-50" type="button" onClick={() => { openUserProfile(row); setActionMenuUserId(null); }}>
                <Eye size={14} /> View
              </button>
              {canEditEmployee ? <button className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-semibold hover:bg-slate-50" type="button" onClick={() => { openUserProfile(row, "edit"); setActionMenuUserId(null); }}>
                <Edit3 size={14} /> Edit
              </button> : null}
              {renderAccountActions(row)}
              {renderCrewAccessAction(row)}
          </ActionMenu>
        </div>
      ),
    },
  ];
  const pageCopy = {
    section: "People",
    title: "Employees",
    description: "Manage employee HR profiles, employment data, bank information, and optional system login access.",
    action: "Add Employee",
  };

  return (
    <div className="space-y-4">
      <PageHeader
        section={pageCopy.section}
        title={pageCopy.title}
        description={pageCopy.description}
        actions={
          <div className="flex flex-wrap gap-2">
            {canCreateEmployee ? <button className="btn-primary" type="button" onClick={() => setFormState({ mode: "add", user: createEmptyUser() })}><Plus size={16} /> {pageCopy.action}</button> : <Badge tone="neutral">Read-only access</Badge>}
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="System Access" value={stats.loginEnabled} helper="Employees with system access configured" tone="success" icon={KeyRound} />
        <StatCard label="Access Active" value={stats.active} helper="Can access the system" tone="success" icon={ShieldCheck} />
        <StatCard label="Active Employees" value={stats.activeEmployment} helper="Currently employed" icon={UserRound} />
      </div>

      <UpcomingCelebrationsCard celebrations={celebrations} outlets={store?.outlets ?? []} />

      <AdminFilterToolbar compact>
        <SelectField label="Company" value={companyFilter} onChange={value=>navigateAdminRoute('employees',{},value==='all'?{}:{company:value},{replace:true})} options={[
          {value:'all',label:'All'},
          ...[...new Set(users.map(user=>user.legal_entity_id||'unassigned'))].map(id=>({value:id,label:id==='unassigned'?'Unassigned':legalEntities.find(entity=>entity.id===id)?.display_name||legalEntities.find(entity=>entity.id===id)?.legal_company_name||'Company name unavailable'})),
          ...(companyFilter!=='all'&&!users.some(user=>(user.legal_entity_id||'unassigned')===companyFilter)?[{value:companyFilter,label:loading?'Loading company…':'Selected company · no accessible records'}]:[]),
        ]}/>
        <AdminSearchField label="Search" value={query} onChange={setQuery} placeholder="Search name, email, IC, contact..." />
        <FieldLabel label="Role">
          <FilterPopover
            value={roleFilter === "all" ? "" : roleFilter}
            placeholder="All"
            options={roles.map((role) => ({ value: role, label: role }))}
            onApply={(nextValue) => setRoleFilter(nextValue || "all")}
          />
        </FieldLabel>
        <FieldLabel label="Workplace">
          <FilterPopover
            value={workplaceFilter === "all" ? "" : workplaceFilter}
            placeholder="All"
            className="min-w-44"
            options={workplaces.map((workplace) => ({ value: workplace, label: workplace }))}
            onApply={(nextValue) => setWorkplaceFilter(nextValue || "all")}
          />
        </FieldLabel>
        <FieldLabel label="Employment Type">
          <MultiSelectField
            value={employmentTypeFilter}
            placeholder="All"
            options={employmentTypeOptions}
            onApply={setEmploymentTypeFilter}
          />
        </FieldLabel>
        <FieldLabel label="Employment Status">
          <MultiSelectField
            value={employmentStatusFilter}
            placeholder="All"
            options={employmentStatusOptions}
            onApply={setEmploymentStatusFilter}
          />
        </FieldLabel>
        <FieldLabel label="Access State">
          <FilterPopover
            value={accountFilter}
            placeholder="All"
            options={[
              { value: EMPLOYEE_ACCESS_STATE.NO_ACCESS, label: EMPLOYEE_ACCESS_STATE_LABEL[EMPLOYEE_ACCESS_STATE.NO_ACCESS] },
              { value: EMPLOYEE_ACCESS_STATE.NOT_SENT, label: EMPLOYEE_ACCESS_STATE_LABEL[EMPLOYEE_ACCESS_STATE.NOT_SENT] },
              { value: EMPLOYEE_ACCESS_STATE.INVITED, label: EMPLOYEE_ACCESS_STATE_LABEL[EMPLOYEE_ACCESS_STATE.INVITED] },
              { value: EMPLOYEE_ACCESS_STATE.ACTIVE, label: EMPLOYEE_ACCESS_STATE_LABEL[EMPLOYEE_ACCESS_STATE.ACTIVE] },
              { value: EMPLOYEE_ACCESS_STATE.DISABLED, label: EMPLOYEE_ACCESS_STATE_LABEL[EMPLOYEE_ACCESS_STATE.DISABLED] },
            ]}
            onApply={setAccountFilter}
          />
        </FieldLabel>
      </AdminFilterToolbar>

      <div className="rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
        <div className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 shrink-0 text-blue-700" size={16} />
          <p>
            <strong>Security note:</strong> FeedX uses secure employee login. Admins can send password setup links, but cannot create, view, or recover passwords.
          </p>
        </div>
      </div>

      <Card>
        {loading ? (
          <div className="p-8 text-center text-sm font-semibold text-text-secondary">Loading employees...</div>
        ) : loadError ? (
          <div className="p-8 text-center text-sm font-semibold text-rose-700">{loadError}</div>
        ) : filteredUsers.length ? (
          <DataTable columns={columns} rows={filteredUsers} getRowKey={(row) => row.id} onRowClick={(row) => openUserProfile(row)} tableClassName="min-w-[980px]" />
        ) : (
          <div className="p-8 text-center">
            <div className="text-sm font-bold text-text-primary">No employees found. Add your first team member.</div>
            <p className="mt-1 text-sm text-text-secondary">Adjust filters or create a new employee profile.</p>
          </div>
        )}
      </Card>

      {selectedUser ? (
        <UserFormModal
          mode={profileMode}
          initialUser={selectedUser}
          initialSection={new URLSearchParams(window.location.search).get("section")}
          jobPositions={jobPositions}
          roleOptions={roleOptions}
          roleRecords={roleRecords}
          workplaceOptions={workplaceOptions}
          outlets={store?.outlets ?? []}
          users={users}
          ui={ui}
          canEditEmployee={canEditEmployee}
          canConfirmTransferPay={hasPermission(auth, "payroll.setup")}
          canEnableLogin={canEnableLogin}
          canDeactivateEmployee={canDeactivateEmployee}
          canResetPassword={canResetPassword}
          canViewCompliance={canViewCompliance}
          canReviewCompliance={canReviewCompliance}
          canViewLettersNotices={canViewLettersNotices}
          canManageLettersNotices={canManageLettersNotices}
          canViewEmploymentDocuments={canViewEmploymentDocuments}
          canManageEmploymentDocuments={canManageEmploymentDocuments}
          legalEntities={legalEntities}
          onEmploymentChanged={refreshEmploymentEmployee}
          onClose={() => setSelectedUser(null)}
          onSendLoginSetup={sendLoginSetupForUser}
          onSwitchToEdit={() => setProfileMode("edit")}
          onSubmit={async (user) => {
            await saveUser(user);
            setSelectedUser(null);
          }}
        />
      ) : null}
      {formState ? (
        <UserFormModal
          key={formState.user?.id || "new-employee"}
          mode={formState.mode}
          initialUser={formState.user}
          jobPositions={jobPositions}
          roleOptions={roleOptions}
          roleRecords={roleRecords}
          workplaceOptions={workplaceOptions}
          outlets={store?.outlets ?? []}
          users={users}
          ui={ui}
          canEditEmployee={formState.mode === "add" ? canCreateEmployee : canEditEmployee}
          canConfirmTransferPay={hasPermission(auth, "payroll.setup")}
          canEnableLogin={canEnableLogin}
          canDeactivateEmployee={canDeactivateEmployee}
          canResetPassword={canResetPassword}
          canViewCompliance={canViewCompliance}
          canReviewCompliance={canReviewCompliance}
          canViewLettersNotices={canViewLettersNotices}
          canManageLettersNotices={canManageLettersNotices}
          canViewEmploymentDocuments={canViewEmploymentDocuments}
          canManageEmploymentDocuments={canManageEmploymentDocuments}
          legalEntities={legalEntities}
          onEmploymentChanged={refreshEmploymentEmployee}
          onClose={() => setFormState(null)}
          onSendLoginSetup={sendLoginSetupForUser}
          onSubmit={saveUser}
        />
      ) : null}
      {setupLink ? (
        <Modal
          title="Login Setup Link Generated"
          description="Email sending is not configured, so this secure setup link was generated manually."
          onClose={() => setSetupLink(null)}
          footer={<button className="btn-primary" type="button" onClick={() => setSetupLink(null)}>Done</button>}
        >
          <div className="space-y-3">
            <div className="rounded-2xl border border-border bg-slate-50 p-4">
              <div className="text-xs font-bold uppercase text-text-muted">Email</div>
              <div className="mt-1 font-semibold text-text-primary">{setupLink.email}</div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <div className="text-xs font-bold uppercase text-amber-700">Setup Link</div>
              <div className="mt-2 break-all rounded-xl bg-white p-3 text-xs font-semibold text-text-primary">{setupLink.link}</div>
              <button
                className="btn-secondary mt-3 h-9 text-xs"
                type="button"
                onClick={async () => {
                  try {
                    const copied = await copyTextToClipboard(setupLink.link);
                    if (!copied) throw new Error("Clipboard copy was not accepted.");
                    ui.notify({ title: "Setup link copied." });
                  } catch (error) {
                    ui.notify({ title: "Unable to copy setup link", message: error.message || "Copy the link manually.", tone: "error" });
                  }
                }}
              >
                Copy Link
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
      {setupFallback ? (
        <Modal
          title={setupFallback.title}
          description={setupFallback.message}
          onClose={() => setSetupFallback(null)}
          footer={(
            <>
              <button className="btn-secondary" type="button" onClick={() => setSetupFallback(null)}>Cancel</button>
              <button
                className="btn-primary"
                type="button"
                disabled={setupFallbackGenerating}
                onClick={generateFallbackSetupLink}
              >
                {setupFallbackGenerating ? "Generating..." : "Generate Setup Link"}
              </button>
            </>
          )}
        >
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <div className="font-bold">Email sending is unavailable for this login setup.</div>
            <p className="mt-1 font-medium">
              Generate a secure setup link for {setupFallback.user?.email || "this employee"} and share it manually. Admins cannot create, view, or recover passwords.
            </p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
