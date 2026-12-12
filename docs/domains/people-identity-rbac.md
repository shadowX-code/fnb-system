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
Employee bank details remain owned by `employees.bank_name`,
`bank_account_name` and `bank_account_number`. New bank selections use the shared
controlled Malaysia bank-name catalog; unmatched historical names remain
unchanged until explicitly replaced. Payroll Review reads only these fields
through Employee visibility/RLS, with compact read-only details. Incomplete bank
information is not a Payroll calculation, readiness or Finalize blocker; this is
not a payment workflow or finalized payment snapshot.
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
People owns one append-only effective-dated Employment Assignment Timeline for Employment Type, Employment Status, Position, Legal Employer and Workplace. Each complete revision records `effective_from`, server-derived actor/time, reason, optional evidence reference and correction lineage. An as-of-date server resolver returns the active coherent assignment; dates before the first verified assignment are explicitly unresolved. The cutover seeded only the then-current Employee assignment on the Malaysia cutover date and did not infer earlier history from Joined Date, documents, Payroll, roster or snapshots. Create Employee defaults the initial assignment Effective Date to Joined Date and asks HR to confirm the assignment as of that date. A later confirmed date leaves earlier assignment history unresolved. Recruitment Hire submits its confirmed start date or a later date through the same Employee insert authority. Legacy inserts without confirmation retain a current-only baseline. The server records the actual recording time independently from the effective date. An authorized Admin may explicitly establish an earlier verified assignment by submitting all five fields, an effective date no earlier than Joined Date when present, and a reason through the same People command. This appends a correction linked to the previous first verified revision and records an audit event; it never copies the current projection backward, edits the cutover row, or changes Joined Date. The earliest active revision becomes the read model's `verified_from`; earlier dates stay unresolved.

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

The module registry defines available capabilities; roles grant permission to them but do not redefine route ownership. The canonical Role Permission Matrix is shared by role reading and editing. Workspace and Module filters control presentation only; each workspace table includes only registered actions of its visible modules. Consumer routes that reuse permissions identify their owning module instead of creating another grant. A cell implies View only when that module actually defines View; standalone Access/Manage modules never submit invented View codes. Active-action counts require the complete cell dependency set, not merely a shared View grant. Non-protected editors cannot select actions they cannot delegate under the existing permission/legacy role-management alias contract. The existing Ads Connect action is registered so unrelated role edits retain that stored grant. Role snapshots, protected-role semantics and trusted saves are unchanged.
UI gating mirrors authority for usability while RLS and trusted functions enforce access.

Platform permission, direct-permission, protected-role and Outlet-scope helpers resolve one canonical role: an exact Employee Auth link first, then the legacy Employee-ID link, then an unlinked Employee email compatibility match. A matched Employee with disabled/inactive/unenabled access grants no role and cannot fall back to `user_profiles`. Only an identity without a matching Employee may use its existing active legacy profile role; profile and Employee permissions are never unioned. Browser email compatibility lookup likewise excludes records linked to another Auth identity.

The Platform identity-access trigger protects role, login identity and access-state changes on both Employee and legacy Profile writes. Ordinary profile fields remain editable under existing RLS. A member cannot edit their own role/access, including through an Employee editor grant. Authorized administrators retain changes to other members; non-protected delegators cannot assign protected roles, permissions or Outlet scope outside their authority. Auth-link reassignment and linked login-email changes require trusted onboarding/identity authorities, not direct table edits. Trusted server commands retain responsibility for caller validation; the guard does not accept a client-set bypass flag. The hardening migration changes no existing role assignments, grants, memberships or Brand scopes. Ordinary Employee saves retain an existing Auth link and login email when login is disabled; new links belong to trusted onboarding. Before another environment rollout, run the read-only `qa/staging/platformRoleAuthorityPreflight.sql` inventory and review conflicting legacy roles or missing/ambiguous Auth links instead of copying Profile grants or guessing identity.

Platform member Brand scope is separate from Role action grants and Restaurant Role Outlet scope. `platform_member_brand_scopes`/`platform_member_brands` attach to canonical membership/employee identity. Effective Marketing access intersects Role, member Brand scope and workflow authority; assigning a Brand grants no action. Owner/Admin keeps tenant-bound inherited scope. Scope administration requires existing Platform team management and Marketing configuration permissions, rejects self-escalation and out-of-scope replacement, and changes only the intended member. Role assignments, permission grants and memberships are unchanged by the legacy-scope migration. Team & Brand Access contains no Role editor. Revocation takes effect in database/helper checks and worker guards without erasing employee or historical evidence.

## Permissions And Audit

Only authorized Admins may manage employee, role, access, or scope relationships.
All affected outlet and record scopes must be validated.
Security-sensitive changes derive actor identity server-side and retain meaningful audit evidence.
Secrets, password material, passcode hashes, and tokens are never exposed in employee payloads or audit details.
Crew may update only the profile-photo object path derived for the employee resolved from its current opaque token. The private Storage object is read through the approved server boundary using a short-lived signed URL; neither employee ID nor arbitrary Storage path is accepted from Crew clients.

## Food Handling Compliance V1

The Admin compliance list is employee-centric. `employee_compliance_admin_employee_page` groups all active canonical requirements before pagination. Requirement and Status filters match the same underlying requirement, while the row retains both certificate and typhoid states. Its filtered summary counts each employee once in mutually exclusive overall-state buckets: expired/missing/rejected first, then pending verification, expiring soon, verified. The list never calculates expiry or creates exemptions; each requirement still resolves through `employee_compliance_current`. The legacy requirement-paged RPC remains compatible for existing consumers. Employee scope, private evidence access and review commands are unchanged.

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

The database builds a canonical render manifest from the exact template version, current employee/legal-employer values, and terms. The dedicated Employment Documents Edge Function renders that manifest to a private PDF and records its SHA-256. Send recomputes the manifest and refuses a stale preview; it snapshots the terms and template version alongside the existing V1 PDF, employee, employer, issuer, consent, and lifecycle evidence. Generated and uploaded contracts therefore share the same Draft → Sent → Viewed → Completed acknowledgement lifecycle and Crew Contracts consumer. V2 remains an acknowledgement workflow, not a claim of electronic-signature status.

The Legal Entity Contract Workspace is the only Admin authoring surface for Legal-Entity-owned templates and generated employee contracts. Template Authoring presents compact version-aware clause editing beside a responsive transient A4 preview, with narrow screens switching structurally between Editor and Preview. It uses only the server-approved token picker and preserves draft/published version semantics. Its template preview is a read-only, permission- and employee-scope-checked use of the same Employment Documents server PDF renderer: it receives only an active employee linked to the selected Legal Entity, returns in-memory PDF bytes, canonical page count, and missing-token indicators, and never publishes a template, creates an Employment Document, writes Storage, or records an audit event. The separate Create Employee Contract flow selects the scoped employee, snapshots confirmed terms into the existing generated-document draft, renders the exact server PDF, and sends through the existing lifecycle; it never mutates Employee, Payroll, Roster, or published template versions.

## Workflows And Integrations

Admins create and maintain employees, link eligible Admin identities through controlled workflows, assign roles, configure permissions, and manage scope.
Crew Workforce consumes employee eligibility and maintains a separate Crew access extension.
All Restaurant, Crew, and Factory domains consume role/permission/outlet decisions but do not own them.

## Compatibility And Deferred Scope

Employee Directory, Roles, Permissions, and audit-oriented views remain grouped here.
Legacy fields or labels must not become competing role or Auth-link authorities.
External identity providers and HRIS synchronization remain deferred. Payroll now owns its separate effective-dated profile and foundation run authority in [Payroll](payroll.md); Employee Master remains its identity and legal-employer source, not its rate table.
An explicit UUID employee-outlet assignment is planned as a future compatibility hardening phase. Until then, the established Employee Master workplace resolver remains the canonical relationship consumed by Crew Workforce.

## Recruitment Hire handoff

Recruitment's trusted manager Hire command creates an ordinary canonical Employee using the established Employee insert/auth-derived actor and initial employment-assignment triggers. It additionally requires Employee creation/view authority and the same workplace access boundary, validates active Position and Legal Employer, rejects duplicate person risks, and records exactly one applicant conversion. No login, role or Crew Access is created. The initial timeline remains current-only; Joined Date is not historical assignment evidence. Recruitment retains an immutable Employee link and hands off to the existing scoped People profile via the `employee` query parameter. People owns all remaining identity, employment history, access, compliance, document and onboarding commands. Recruitment report/decision rules are owned by [Recruitment](recruitment.md).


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

### Retained employment migration evidence

People owns `employee_employment_structure_migration_report`. It is immutable legacy migration evidence, not an anonymous reporting API. Browser SELECT requires `employees.view` and a visible canonical Employee row under existing Employee RLS; anonymous access and browser mutations are denied. Existing rows and administrative reporting remain intact. Trusted migration/service administration retains its existing access.

Google Reviews is an explicitly outlet-scoped integration under Crew Performance navigation. Its six registered action grants reuse Role Outlet scope; the shared registry marks that scope requirement so a Google-only role retains All/Selected Outlet configuration consistently with the permission catalog. Connection and mapping administration each additionally require all-outlet authority. Equivalent legacy Google grants are migrated with audit evidence; unrelated role grants, assignments and outlet scope are unchanged.

The authorized Team & Brand Access projection displays the canonical Employee nickname when nonblank, falling back to full name. This presentation choice does not change Employee identity keys, Role authority, Brand scope, assignment permissions or member visibility.

External Agent management reuses the same role and permission authority. Its navigation-module grants are independent of human Factory module grants and never create an employee/Auth identity. The canonical role-save guard permits a machine role to retain/remove an existing legacy resource scope, but rejects a newly added legacy scope or unavailable agent module. Agent navigation grants, the adapter connection prerequisite and legacy resource definitions remain recognizable for saved roles, but are excluded from ordinary Human Role Matrix reading/editing through registry `permissionEditorHidden` metadata. Full permission definitions remain registered for grant recognition and server delegation. AI Integrations uses its server capability catalog and shared BusinessCapabilitySelector; hiding human controls never removes or migrates grants. Explicit-delta role saves preserve these hidden grants during metadata and unrelated human-permission changes. See [Gateway authorization](../architecture/trusted-authorities.md#factory-navigation-authorization).

## Explicit Role Grant Changes

Role edits submit only explicit permission changes (code, observed prior value, intended value). The trusted save locks the role, compares each touched grant with its observed value, and applies changes to the current server grant set. Hidden, compatibility and outside-registry grants remain intact. Non-overlapping edits merge; conflicting touched grants fail with a reload requirement. Request intent is stored in the existing request ledger for retry-safe read-back. Scope is preserved unless explicitly changed. Legacy snapshot edit requests fail closed; creation still submits its complete initial set. The internal snapshot implementation is not executable by API roles. Audit retains actual before/after grants.

Permission presentation uses `crew_feedback` for Customer Feedback and includes the existing Factory MeSTI Record/Verify actions. Finance shares Reports View and HR exposes shared platform Roles, without new grants or authority ownership changes.

## HR Agent execution boundary

The shared Agent Gateway supports explicitly granted, company/workplace-scoped HR
reads and the canonical Employment assignment and Legal Entity commands. Machine
principals are recorded separately from Employee/Admin actors in the same business
records and audit lineage. A machine Employment revision is `machine_change` and
passes the same active Position/Workplace, effective-date, correction, reason and
concurrency checks as `admin_change`. Ordinary Employee identity, contacts, bank
fields, Auth links, role grants and login changes are not writable through this
surface. Departments and Job Positions are read-only for Agents until their
browser-orchestrated mutation paths have a shared atomic command. Food Handling
Compliance supports the existing review decisions with typed machine attribution;
private document URLs and fabricated evidence are never supplied by MCP.

`employee_workforce_summary_read` aggregates the same employee employment-type/status/legal-entity fields used by the HR workforce view. It is a stable security-invoker read requiring `employees.view`, preserving employee RLS and returning only counts by group. It does not enumerate employee identity or grant all-company scope.

### Module-owned Employees AI read interface

`employee_directory_read` is a stable security-invoker Employees read requiring `employees.view` and preserving employee RLS. Summary does not require an employee ID. List/detail expose only identity labels and employment/assignment metadata, never contacts, Auth IDs, identity documents, compensation, bank or disciplinary data. List pages contain at most 20 unique employee IDs; summary/total count cover all matching authorized rows in one database statement. Filters are employment status, Legal Entity, exact workplace and name/code substring. Unknown or hidden detail has the same denied outcome.

`employeeDirectory.js` owns the fixed RPC arguments, exposed fields and Employees status defaults; the Admin service and Assistant reference it. Employees active/inactive refer to employment, not system-login state. Inactive means resigned or terminated; other statuses are separate. Null status/type follow the existing Employees form projection (`active`/`probation`). HR workforce distributions deliberately preserve raw unspecified classifications; `hrWorkforceModel.js` now supplies the same weighted status-count calculation for HR and Assistant. Neither path counts assignment revisions as extra employees. Effective-dated assignment detail remains `employee_employment_assignment_read`.

The new directory capability defaults Disabled. Existing workforce READ enablement is preserved and may answer no-ID headcount questions without enabling directory disclosure. No company-wide visibility is implied by a complete count: completeness is relative to current human RLS and requested filters.

The Employees domain query v2 (employee_directory_query) adds optional outlet and employment-type filters plus complete employment-type breakdowns to summary/list/detail. It retains SECURITY INVOKER employee RLS, employees.view, explicit outlet authorization and the canonical workplace-to-outlet resolver. No assignment join multiplies headcount. The Assistant validates Employment Type against the shared Employees choices and normalizes spelling separators before exact filtering. Probation is its own type and conveys neither a work schedule nor employment status. A verified zero requires complete, consistent type and status counts for the requested scope. Unsupported type filters are rejected before the RPC. Seven-argument employee_directory_read delegates to v2 for compatibility. Missing detail is unavailable, not evidence of absence outside scope; private fields remain excluded. Existing directory/assignment AI policies are unchanged on migration.

Named employee assignment, notice-status and employment-document-status reads require both the destination capability and the authorized Employees directory. A unique match in the visible directory resolves the identity. Ambiguous, truncated or contradictory matches stop the read. The original domain rechecks permission and employee scope for the detail itself. The assignment read supports its effective date and preserves unresolved history before the first verified revision. Notice bodies, contact details, signatures and compensation remain outside these projections.
