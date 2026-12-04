# People, Identity, And RBAC

## Purpose And Scope

This domain owns the employee master record, Admin authentication linkage, role assignment, permissions, outlet scope, and the security relationships consumed by every FeedX workspace.
It does not own Crew passcode/session lifecycle, which belongs to Crew Workforce.

## HR Workspace Composition

HR owns navigation for the existing Employee, Recruitment, Payroll, organization-master and Food Handling Compliance pages. Legal Entities remains one shared master. Contracts and Letters & Notices remain inside their existing employee/document owners. Roles & Permissions remains platform-wide, with a direct entry under HR Settings and the shared profile menu; no HR-specific RBAC authority is introduced. Existing permissions, outlet/entity scope, employee Auth links, RLS and business commands do not change; workspace switching is not an authorization grant. See [platform navigation](../architecture/platform.md#hr-navigation-and-shared-administration).

The Permission Matrix derives its workspace filter and shared permission entries from the module registry. Finance consumes the existing `reports.view` authority; HR Settings exposes the existing platform Roles authority. A shared entry edits the same grant in every workspace and does not create a new permission. Embedded business authorities also belong in this registry: Letters & Notices, Employment Contracts and Contract Templates reuse their existing view/manage grants without registering additional routes; Crew Feedback attribution, trust review and follow-up retain their canonical `crew_feedback` namespaces. Factory Production and Raw Receiving expose their existing Verify authority separately from editing/completing records. Internal resource capabilities and retained aliases are not automatically promoted to human-manageable actions.

## Canonical Ownership

Current employee, role, permission, Auth-link, role-configuration, RLS, and audit contracts are authoritative.
`employees.role_id` is the canonical employee-role assignment.
`employees.auth_user_id` is the canonical employee-to-Supabase-Auth link.
`employees.profile_photo_path` is the canonical reference for an employee profile photo; the image itself is private Crew presentation data, not a second employee profile.

Bank-only deep links open a focused Bank Details view/editor in the canonical Employee
form. The existing Employee save service accepts a bank-field scope for existing
employees only, enforcing the same Employee RLS and audit path while excluding
unrelated personal, employment and access fields. Audit retains original bank values;
incomplete bank details remain informational to Payroll.

The Employee service’s Workforce read exposes only current identity/Legal Employer/classification fields under existing Employee RLS. It preserves null classifications and paginates completely; existing form-normalized Employee reads are unchanged. HR and the canonical Employees directory share the `company` URL filter; company selection does not grant access or alter employment history.

## Core Entities

- Employee master records and employment state
- Supabase Auth users linked to employees
- Roles, permissions, module capabilities, and role configuration
- Outlet access and other explicit scope relationships
- Admin access state and security-relevant audit events
- Requirement-driven employee compliance, immutable evidence submissions, reviews, expiry state, and history
- Employee disciplinary warning drafts, immutable issued records, delivery/view/acknowledgement evidence, employee responses, and correction history
- Legal employing entities, employee legal-employer assignment, and immutable Employment Contract acknowledgement records

## Lifecycle And Business Rules

Employee identity, job position, role, Admin access, and Crew Access are distinct concepts.
Editing an employee must not silently replace role or Auth linkage.
People owns one append-only effective-dated Employment Assignment Timeline for Employment Type, Employment Status, Position, Legal Employer and Workplace. Each complete revision records `effective_from`, server-derived actor/time, reason, optional evidence reference and correction lineage. An as-of-date server resolver returns the active coherent assignment; dates before the first verified assignment are explicitly unresolved. The cutover seeded only the then-current Employee assignment on the Malaysia cutover date and did not infer earlier history from Joined Date, documents, Payroll, roster or snapshots. Create Employee defaults the initial assignment Effective Date to Joined Date and asks HR to confirm the assignment as of that date. A later confirmed date leaves earlier assignment history unresolved. Legacy inserts without confirmation retain a current-only baseline. The server records the actual recording time independently from the effective date. An authorized Admin may explicitly establish an earlier verified assignment by submitting all five fields, an effective date no earlier than Joined Date when present, and a reason through the same People command. This appends a correction linked to the previous first verified revision and records an audit event; it never copies the current projection backward, edits the cutover row, or changes Joined Date. The earliest active revision becomes the read model's `verified_from`; earlier dates stay unresolved.

When an earlier explicit correction links to a later `cutover_current` observation, that cutover row remains in the timeline and audit but is audit-only for effective-date resolution. The corrected assignment continues through the cutover date until a genuine later Admin change. Superseding the correction on the same effective date does not reactivate the cutover observation. Current Employee and dated consumers use this one People resolver; finalized historical evidence is not rewritten.

`employees` remains the current-state projection for established consumers. An authorized dated People command appends revisions; due revisions update that projection atomically. Future revisions do not change current Employee or Crew Access early. The existing Employee Workplace trigger mirrors the outlet and revokes Crew sessions when a scheduled Workplace revision actually becomes current. The server scheduler activates due revisions using the Malaysia business date; an activation failure leaves the current projection unchanged and requires investigation. Ordinary Employee profile saves may edit unrelated fields but cannot directly overwrite the five governed assignment fields or the status-derived end date. Same-date corrections append a superseding revision; prior rows remain immutable. Employee UI keeps current fields compact, asks for Effective from and Reason on a change, previews old/new state, and offers a secondary timeline.

The Employment Timeline may present Payroll pay revisions and Employment Documents as context, but those remain separate write authorities. Leave now consumes the People as-of resolver for policy eligibility and entitlement spans; it does not edit employment history or infer it from current fields. Payroll compensation/statutory calculations, finalized Payroll evidence, published Roster, Attendance, and retained Performance evidence are unchanged.
Employment-state changes must be respected by downstream Admin and Crew authorities.
The Employee Master Workplace is the canonical workforce-belonging relationship. Restaurant outlet names remain valid workplaces for Restaurant employees; `Factory` and `Management` are canonical non-outlet values. Crew Workforce may mirror a resolved Restaurant outlet for credentials, but does not own a competing employee-outlet mapping; an Employee Master workplace change is the authoritative transfer event. Factory staff/operator selectors use one shared eligibility source: active employees whose Workplace is exactly `Factory`. Management employees with Factory permissions retain their permitted Factory authority but are not Factory workforce; Factory workplace without a Factory permission likewise grants no Factory system authority. Historical actor/provenance evidence is unchanged.

Role permissions grant module/action authority. `roles.outlet_access_type` and `role_outlets` scope Restaurant data only: a role with one or more Restaurant-scoped permissions must use All or Selected Outlets, while a role with no Restaurant-scoped permission has explicit `none` Restaurant outlet scope and no `role_outlets` rows. Factory, Crew, People, System, and Guest authority never depends on Restaurant outlet scope; FeedX does not create a Factory Access, All Factories, or workspace-scope parallel model. The canonical permission catalog marks whether each permission requires Restaurant outlet scope, and the trusted role-save authority derives and validates the applicable mode server-side.
Role configuration is saved through the trusted authority so permission replacement is atomic and auditable. Every requested permission must exist in the catalog and appear in the returned persisted snapshot; a missing code rejects the whole save. The authority records the actor, request ID, and actual before/after role configuration in the same transaction. The editor reports success only after the returned permission set matches its submitted set.

Permission labels may be overridden per code in the shared module registry without
changing authority. `crew_leave_settings.manage` is presented as **Configure Leave
Policies** and `factory_petty_cash.manage` as **Configure Petty Cash Categories**.
Their IDs, grants, scope and server checks are unchanged; other Manage permissions
retain their existing labels and semantics.

The module registry defines available capabilities; roles grant permission to them but do not redefine route ownership.
The canonical Role Permission Matrix is shared by role reading and editing. Search and Workspace/Module filters affect presentation only; each workspace table exposes only applicable registered action columns. Consumer routes identify their permission owner without creating duplicate grants. Active-action counts require the complete cell dependency set. Client delegation locks mirror existing trusted authority and never replace server checks. Outlets remains Restaurant-scoped when presented under System; navigation grouping must not erase role Outlet scope.
UI gating mirrors authority for usability while RLS and trusted functions enforce access.

## Permissions And Audit

Only authorized Admins may manage employee, role, access, or scope relationships.
All affected outlet and record scopes must be validated.
Security-sensitive changes derive actor identity server-side and retain meaningful audit evidence.
Secrets, password material, passcode hashes, and tokens are never exposed in employee payloads or audit details.
Crew may update only the profile-photo object path derived for the employee resolved from its current opaque token. The private Storage object is read through the approved server boundary using a short-lived signed URL; neither employee ID nor arbitrary Storage path is accepted from Crew clients.

## Food Handling Compliance V1

People owns the user-facing Food Handling Compliance capability. V1 has exactly two seeded requirements: Food Handler Certificate (one photo, no expiry) and Typhoid Injection (one photo with required expiry). Requirements apply to every active employee; there are no exemptions, position/outlet policies, or downstream eligibility effects. Platform may deliver a normal expiring-soon or important expired notification from the server-derived effective state; this does not change Food Handling Compliance ownership, action state, or verification authority. Internal `employee_compliance` contracts retain their established identifiers.

Submissions are immutable and retain an outlet snapshot. Reviews are append-only, require the dedicated `employee_compliance.review` permission, enforce the employee's current outlet scope, and require a reason when rejected. Crew identity is always derived from the opaque Crew session token and Crew can never verify its own evidence.

Current state is a server-derived projection. A verified record is `Expiring Soon` within 30 days of expiry and `Expired` after expiry using the Malaysia business date. A pending replacement does not displace the latest verified record; it becomes effective only when verified. Rejected, superseded, and former-employee history remains private and retained.

Compliance evidence uses the private `employee-compliance-evidence` bucket with immutable versioned paths. Crew and authorized Admins receive only short-lived signed reads through the dedicated evidence authority. Compliance does not affect Performance, Reward, Attendance, Duty Roster, or Crew Special Access.

## Employee Letters & Notices

People owns formal employer-issued employment communications for an individual employee. The existing `employee_disciplinary_*` tables, RPCs, evidence bucket, and permissions remain the single trusted authority and compatibility identifiers; Admin presents the area as **Letters & Notices**. Contracts remain in the separate Employment Documents authority and contain only contractual employment documents. Food Handling Compliance remains separate.

The server type catalog defines Warning, Show Cause, Advisory / Reminder, Performance / Attendance Notice, Confirmation, Promotion / Transfer, Salary Adjustment, Suspension, Resignation Acknowledgement, Termination, and General Notice. Only **Warning**, **Advisory / Reminder**, and **General Notice** are enabled for issuance with the current draft → issue → delivery/view → receipt lifecycle. Advisory / Reminder allows an optional employee response; General Notice is receipt-only. The remaining types are unavailable until their category-specific review, employment-state, compensation, or legal workflows have trusted authority. A disabled catalog entry is an architectural classification, not an issuable form option.

Each record has a type, subject, issued date, immutable issued body, employee and outlet snapshot, issuer, optional private evidence, receipt/activity history, and controlled withdrawal or same-type supersession. Only Warning carries warning level, incident date, expected improvement, related prior warning, and `Warning #N` sequence. Other types cannot store warning-specific fields. Crew receives a chronological token-bound projection of issued records with the relevant type, date, status, content, receipt, evidence and permitted response. Existing warning notification descriptors remain warning-only; other types appear in Employment Records without a mislabeled warning alert.

### Warning lifecycle

People owns employee warnings and disciplinary records. New V1 records support Written Warning and Final Written Warning; historical First Written Warning values remain immutable and retain their exact issued label. Warning level is selected by an authorized Admin and is never escalated automatically from warning count. This is not a generic investigation, Show Cause, outcome, dismissal, or penalty engine. Draft warning content is editable by an Admin with `employee_disciplinary.manage` within the employee's current outlet scope. Issuance pins the employee, outlet snapshot, warning type, incident and issued dates, subject, details, required action, issuer, optional related previous warning, and optional private evidence. Issued content cannot be edited.

The canonical lifecycle is Draft, Issued, Delivered, Viewed, and Acknowledged, with controlled Not Acknowledged, Withdrawn, and Superseded outcomes. Crew list delivery records server-derived delivery evidence; opening detail records the first view; acknowledgement records receipt only and is not agreement, admission, or confirmation of misconduct. An optional employee response is append-only and does not alter the warning. If acknowledgement never occurs, Delivery and first View evidence remain authoritative.

The canonical Crew Letters & Notices projection returns a server-derived unread count for Delivered records without `first_viewed_at`. Crew Me may display this count, but merely loading Me or the record list does not clear it. Opening detail records the first view and removes the record from the next unread projection; acknowledgement remains a separate lifecycle action. Withdrawn and superseded history is never counted as unread.

Each issued warning receives a server-derived, employee-scoped chronological display sequence (`Warning #N`). Sequence communicates history order only, not severity. The number is assigned atomically at issue time and is never renumbered when a record is withdrawn or superseded. A draft may optionally reference one of the employee's prior issued warnings to document related or repeated conduct; this relationship does not constrain the selected warning level.

Corrections never rewrite an issued record. Admins withdraw with a reason or issue a new warning linked as a superseding record; the original content, sequence, relationships, evidence, response, and chronological activity remain private history. Dedicated `employee_disciplinary.view` and `employee_disciplinary.manage` permissions are separate from general employee edit authority. Crew identity is derived only from its opaque session token and Crew can access only its own non-draft records.

Supporting evidence uses the private `employee-disciplinary-evidence` bucket with immutable object paths and short-lived authorized reads. Issuing a warning may create an important Platform notification for an active Crew recipient; reading that notification is not delivery, view, acknowledgement, or admission evidence. Disciplinary records do not affect Performance, Reward, Attendance, Duty Roster, payroll, Tasks, or Crew Access. A future Incident / Show Cause / Response / Review / Outcome model may reference a warning as one possible outcome, but is deliberately outside V1.

## Legal Employers And Employment Documents

People owns Legal Entities as a standalone legal-employer master-data module, with separate `legal_entities.view` and `legal_entities.manage` authority. A Legal Entity records legal company name, registration number, registered address, optional display name, active state, and a read-only linked-employee count. `employees.legal_entity_id` is the canonical current assignment; it is separate from Workplace/Outlet, which remains operational location. Deactivation preserves existing employee relationships and immutable document snapshots, while preventing future assignment or contract sending. Legacy employees may remain unassigned, but an Employment Contract cannot be sent until an active Legal Entity is assigned.

V1 supports uploaded Employment Contract PDFs only, with a 10 MB limit and no template/builder. Draft metadata and PDF may be edited. Send atomically snapshots employee employment metadata, the exact legal-employer identity/address, issuer identity, consent copy/version/hash, PDF path/size, and server-calculated SHA-256. Sent content is immutable. The lifecycle is Draft, Sent, Viewed, and Completed, with reasoned Withdrawal and version-linked Supersession. Corrections create a new version; they never rewrite sent or completed evidence.

Completion is an employment-document acknowledgement, not a FeedX claim of legal electronic-signature status. Crew identity is derived only from the current opaque Crew session. Opening the exact private PDF records first view once; acknowledgement stores a retry-safe request identity and append-only event containing the pinned PDF and consent evidence. Dedicated `employee_employment_documents.view` and `.manage` permissions enforce People authority and employee outlet scope.

PDFs use the private `employee-employment-documents` bucket. Ordinary clients have no direct object authority; a dedicated server boundary validates Admin or Crew scope and returns five-minute signed view/download URLs. Completed, withdrawn, and superseded history remains immutable. V1 has no outlet-wide overview, former-employee access, payroll, Performance, Reward, Attendance, roster, or Crew Access effects.

### Employment Contract Builder V2

V2 adds Legal-Entity-owned Employment Contract templates without replacing the V1 document lifecycle. Templates are English Full-Time or Part-Time contract templates. A template may have many immutable published versions and one optional default per Legal Entity, contract type, and language. Template clauses are ordered plain text and may use only the server-approved merge-variable allowlist; they do not accept HTML, conditions, loops, AI-generated clauses, or general document-builder expressions.

Employment Agreement V1 is a reusable Malaysian Full-Time template starting point within that same authority, not a separate contract product. It provides clauses and renderer blocks for annual leave, sick and hospitalisation leave, and signatures. It uses canonical Legal Entity identity and Employee identity; `employees.residential_address` is optional People master data and is included in the immutable template render manifest when present. Contract date, notice periods, signatory details, salary and allowances remain contract-owned terms. The standard agreement's published wording must remain subject to applicable Malaysian law and mandatory minima; it is not legal advice or an electronic-signature claim.

The Legal Entity Contract Workspace owns both template authoring and generated employee-contract creation. An authorized Admin begins from an active published Legal-Entity template, selects an employee already assigned to that Legal Entity, confirms contract-owned terms, reviews the exact server-generated PDF, and then sends it through the existing Employment Documents authority. Employee Profile is a history/status consumer for resulting documents; it does not offer generated-contract creation. Existing-PDF upload remains a separate import-only path. Employee legal name/code and legal employer are prefetched from People; Legal Employer cannot be overridden. Position, workplace, employment type, and commencement date can be explicitly overridden only inside the contract context and never write back to Employee, payroll, roster, or other authorities. Salary, allowances, working arrangements, notice, effective date, and additional terms are contract-owned structured data.

The database builds a canonical render manifest from the exact template version, current employee/legal-employer values, and terms. The dedicated Employment Documents Edge Function renders that manifest to a private PDF and records its SHA-256. Send recomputes the manifest and refuses a stale preview; it snapshots the terms and template version alongside the existing V1 PDF, employee, employer, issuer, consent, and lifecycle evidence. Generated and uploaded contracts therefore share the same Draft → Sent → Viewed → Completed acknowledgement lifecycle and Crew Contracts & Letters consumer. V2 remains an acknowledgement workflow, not a claim of electronic-signature status.

The Legal Entity Contract Workspace is the only Admin authoring surface for Legal-Entity-owned templates and generated employee contracts. Template Authoring presents compact version-aware clause editing beside a responsive transient A4 preview, with narrow screens switching structurally between Editor and Preview. It uses only the server-approved token picker and preserves draft/published version semantics. Its template preview is a read-only, permission- and employee-scope-checked use of the same Employment Documents server PDF renderer: it receives only an active employee linked to the selected Legal Entity, returns in-memory PDF bytes, canonical page count, and missing-token indicators, and never publishes a template, creates an Employment Document, writes Storage, or records an audit event. The separate Create Employee Contract flow selects the scoped employee, snapshots confirmed terms into the existing generated-document draft, renders the exact server PDF, and sends through the existing lifecycle; it never mutates Employee, Payroll, Roster, or published template versions.

## Workflows And Integrations

Admins create and maintain employees, link eligible Admin identities through controlled workflows, assign roles, configure permissions, and manage scope.
Crew Workforce consumes employee eligibility and maintains a separate Crew access extension.
All Restaurant, Crew, and Factory domains consume role/permission/outlet decisions but do not own them.

## Compatibility And Deferred Scope

Employee Directory, Roles, Permissions, and audit-oriented views remain grouped here.
Legacy fields or labels must not become competing role or Auth-link authorities.
External identity providers, HRIS synchronization, and payroll identity are deferred unless explicitly introduced.
An explicit UUID employee-outlet assignment is planned as a future compatibility hardening phase. Until then, the established Employee Master workplace resolver remains the canonical relationship consumed by Crew Workforce.

### People Employment Jurisdiction

Employment-law territorial coverage belongs to the effective People employment
assignment (`employee_employment_assignment_revisions.employment_jurisdiction`).
Change Employment confirms Peninsular Malaysia / Labuan, Sabah, Sarawak or
Unresolved through the existing `employees.edit` command and workplace scope.
Existing revisions remain unconfirmed; there is no address, employer-registration
or Outlet-state inference/backfill. Historical confirmation appends a complete
assignment with reason, reference, actor/time and correction lineage; later genuine
revisions and finalized downstream evidence are preserved. Legacy callers may
retain jurisdiction only when employer/workplace context is unchanged.

Outlet State/Federal Territory remains location authority for state-specific Public
Holidays. Outlet Law Coverage has no active table, RPC, application or fallback path.
Its applied migrations remain immutable history. Retirement locks/checks the empty
coverage table and aborts if any confirmation exists; evidence is never converted.

Payroll uses independent workflow grants in the shared catalog and Role Matrix; see [Payroll workflow permissions](payroll.md#payroll-workflow-permissions). The retired `payroll.manage` catalog record is historical only and cannot be submitted in a new role configuration. Migration preserves explicit existing grants through an audited mapping without changing scope. Protected Owner/Admin semantics remain unchanged.

Google Reviews is an explicitly outlet-scoped integration under Crew Performance navigation. Its six registered action grants reuse Role Outlet scope; the shared registry marks that scope requirement so a Google-only role retains All/Selected Outlet configuration consistently with the permission catalog. Connection and mapping administration each additionally require all-outlet authority. Equivalent legacy Google grants are migrated with audit evidence; unrelated role grants, assignments and outlet scope are unchanged.

External Agent management reuses the same role and permission authority. Its navigation-module grants are independent of human Factory module grants and never create an employee/Auth identity. The canonical role-save guard permits a machine role to retain/remove an existing legacy resource scope, but rejects a newly added legacy scope or unavailable agent module. Agent navigation grants, the adapter connection prerequisite and legacy resource definitions remain recognizable for saved roles, but are excluded from ordinary Human Role Matrix reading/editing through registry `permissionEditorHidden` metadata. Full permission definitions remain registered for grant recognition and server delegation. AI Integrations uses its server capability catalog and shared BusinessCapabilitySelector; hiding human controls never removes or migrates grants. Explicit-delta role saves preserve these hidden grants during metadata and unrelated human-permission changes. See [Gateway authorization](../architecture/trusted-authorities.md#factory-navigation-authorization).

## Explicit Role Grant Changes

Role edits submit only explicit permission changes (code, observed prior value, intended value). The trusted save locks the role, compares each touched grant with its observed value, and applies changes to the current server grant set. Hidden, compatibility and outside-registry grants remain intact. Non-overlapping edits merge; conflicting touched grants fail with a reload requirement. Request intent is stored in the existing request ledger for retry-safe read-back. Scope is preserved unless explicitly changed. Legacy snapshot edit requests fail closed; creation still submits its complete initial set. The internal snapshot implementation is not executable by API roles. Audit retains actual before/after grants.

Permission presentation uses `crew_feedback` for Customer Feedback and includes the existing Factory MeSTI Record/Verify actions. HR exposes shared platform Roles without new grants or authority ownership changes. This isolated Production candidate does not introduce Recruitment, Finance or Guest AI modules.

## HR Agent execution boundary

The shared Agent Gateway supports explicitly granted, company/workplace-scoped HR
reads and the canonical Employment assignment and Legal Entity commands. Machine
principals are recorded separately from Employee/Admin actors in the same business
records and audit lineage. A machine Employment revision is `machine_change` and
passes the same active Position/Workplace, effective-date, correction, reason and
concurrency checks as `admin_change`. Ordinary Employee identity, contacts, bank
fields, Auth links, role grants and login changes are not writable through this
surface.
