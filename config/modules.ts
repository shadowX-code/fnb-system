import hrAgentActions from './hrAgentActions.json' with { type: 'json' };
import hrAgentModules from './hrAgentModules.json' with { type: 'json' };
import factoryAgentModules from "./factoryAgentModules.json" with { type: 'json' };
import factoryAgentCoverage from "./factoryAgentCoverage.json" with { type: 'json' };
import restaurantAgentActions from "./restaurantAgentActions.json" with { type: 'json' };
import restaurantAgentModules from "./restaurantAgentModules.json" with { type: 'json' };
import factoryAgentActions from "./factoryAgentActions.json" with { type: 'json' };
export type ModuleAction =
  | "list"
  | "read"
  | "search"
  | "filter"
  | "view"
  | "setup"
  | "statutory"
  | "calculate"
  | "prepare"
  | "review_time"
  | "treat_ph"
  | "configure"
  | "configure_holidays"
  | "publish_holidays"
  | "record_payment"
  | "create"
  | "edit"
  | "confirm"
  | "return_to_draft"
  | "update"
  | "delete"
  | "deactivate"
  | "approve"
  | "export"
  | "import"
  | "upload"
  | "manage"
  | "review"
  | "adjust"
  | "finalize"
  | "publish"
  | "execute"
  | "moderate"
  | "mark_paid"
  | "assess"
  | "certify"
  | "audit"
  | "submit"
  | "post"
  | "reverse"
  | "receive"
  | "complete"
  | "perform"
  | "record"
  | "verify"
  | "correct_attribution"
  | "trust_review"
  | "record_collection"
  | "cancel"
  | "enable_login"
  | "reset_password"
  | "access"
  | "connect"
  | "developer"
  | "send"
  | "reply"
  | "sync"
  | "publish_reply"
  | "edit_reply"
  | "manage_connection"
  | "manage_mapping"
  | "ai";

export type AppModule = {
  id: string;
  section: string;
  label: string;
  route: string;
  icon?: string;
  sidebar: boolean;
  agentNavigationOwner?: string;
  // Internal modules may supply data or modal workflows without being valid hash-route destinations.
  routable?: boolean;
  // Hide from Human Role Matrix only; retain catalog and agent capability registration.
  permissionEditorHidden?: boolean;
  permissionPrefix?: string;
  // Consumer routes may reuse an existing permission without introducing a second grant.
  readPermission?: string;
  requiresRestaurantOutletScope?: boolean;
  workspace?: WorkspaceKey;
  permissions: Partial<Record<ModuleAction, boolean>>;
};

export const permissionActionOrder: ModuleAction[] = [
  "list", "read", "search", "filter",
  "view",
  "sync",
  "publish_reply",
  "edit_reply",
  "manage_connection",
  "manage_mapping",
  "setup",
  "statutory",
  "prepare", "calculate",
  "review_time",
  "treat_ph",
  "configure",
  "configure_holidays",
  "publish_holidays",
  "record_payment",

  "create",
  "edit",
  "update",
  "confirm",
  "return_to_draft",
  "delete",
  "deactivate",
  "enable_login",
  "reset_password",
  "access",
  "connect",
  "developer",
  "approve",
  "review",
  "adjust",
  "finalize",
  "publish",
  "execute",
  "moderate",
  "mark_paid",
  "assess",
  "certify",
  "audit",
  "submit",
  "post",
  "reverse",
  "receive",
  "complete",
  "perform",
  "record",
  "verify",
  "correct_attribution",
  "trust_review",
  "record_collection",
  "cancel",
  "manage",
  "send",
  "reply",
  "ai",
  "import",
  "upload",
  "export",
];

export const permissionActionLabels: Record<ModuleAction, string> = {
  update: "Update", confirm: "Confirm Supplier", return_to_draft: "Return to Draft",
  list: "List", read: "Read", search: "Search", filter: "Filter",
  view: "View",
  sync: "Sync Reviews",
  publish_reply: "Publish Reply",
  edit_reply: "Edit Reply",
  manage_connection: "Manage Connection",
  manage_mapping: "Manage Outlet Mapping",

  setup: "Set Up Payroll Pay",
  statutory: "Confirm Payroll Statutory Setup",
  prepare: "Prepare Payroll Runs",
  review_time: "Review Payroll Time",
  treat_ph: "Confirm PH Pay Treatment",
  configure: "Configure",
  configure_holidays: "Configure Payroll Holiday Calendar",
  publish_holidays: "Publish Payroll Holiday Calendar",
  record_payment: "Record Payroll Payment",

  create: "Create",
  edit: "Edit",
  delete: "Delete",
  deactivate: "Deactivate",
  enable_login: "Enable Login",
  reset_password: "Reset Password",
  access: "Access",
  connect: "Connect Accounts",
  developer: "Developer Access",
  approve: "Approve",
  review: "Review",
  adjust: "Adjust",
  finalize: "Finalize",
  publish: "Publish",
  execute: "Execute",
  moderate: "Moderate",
  mark_paid: "Mark Paid",
  assess: "Assess",
  certify: "Certify",
  audit: "Audit",
  submit: "Submit",
  post: "Post",
  reverse: "Reverse",
  receive: "Receive",
  complete: "Complete",
  perform: "Perform",
  record: "Record",
  verify: "Verify",
  correct_attribution: "Correct Attribution",
  trust_review: "Review Trust",
  record_collection: "Record Collection",
  cancel: "Cancel",
  manage: "Manage",
  send: "Send",
  reply: "Prepare Replies",
  ai: "Request AI Suggestions",
  import: "Import",
  upload: "Upload",
  export: "Export",
};

export type WorkspaceKey = "restaurant" | "factory" | "crew" | "guest_ai" | "finance" | "marketing" | "hr" | "space_station";

export const workspaceLabels: Record<WorkspaceKey, string> = {
  restaurant: "Restaurant",
  hr: "HR",
  finance: "Finance",
  marketing: "Marketing",
  factory: "Factory",
  crew: "Crew",
  guest_ai: "Guest AI",
  space_station: "Space Station",
};

// Workspace ownership stays separate from the module registry.  A workspace
// permission is only required where a domain explicitly defines one; existing
// Restaurant, Factory, and Crew visibility continues to be driven by their
// route-level permissions.
export const hrReadPermission = "employees.view OR recruitment.view OR payroll.view OR legal_entities.view OR departments.view OR job_positions.view OR employee_compliance.view";

export const workspaceSwitcherOptions: Array<{
  id: WorkspaceKey;
  label: string;
  detail: string;
  permission?: string;
}> = [
  { id: "restaurant", label: "Restaurant", detail: "Store Operations" },
  { id: "hr", label: "HR", detail: "People, recruitment & payroll", permission: hrReadPermission },
  { id: "finance", label: "Finance", detail: "Financial state & statements", permission: "reports.view" },
  { id: "marketing", label: "Marketing", detail: "Brands, content & engagement", permission: "marketing_workspace.access" },
  { id: "factory", label: "Factory", detail: "Production Operations" },
  { id: "crew", label: "Crew", detail: "People, learning & workforce" },
  { id: "guest_ai", label: "Guest AI", detail: "AI Guest Experience", permission: "guest_ai.access" },
  { id: "space_station", label: "Space Station", detail: "Virtual operations workspace" },
];

export const moduleSectionOrder = [
  "Overview",
  "Content Studio",
  "Inbox",
  "CRM",
  "Creators",
  "Analytics",
  "Settings",
  "Finance",
  "Manage",
  "Sales",
  "Purchases",
  "Operations",
  "Inventory Control",
  "Factory",
  "Warehouse",
  "Raw Material",
  "Agentship",
  "MeSTI",
  "Master Data",
  "People",
  "Organization",
  "Compliance",
  "Workforce",
  "System",
  "Learning",
  "Growth",
  "Knowledge",
  "Performance",
  "Reward",
  "Documents",
  "Guest AI",
];

export const moduleRegistry: AppModule[] = [
  // Embedded business authorities share existing pages; these are not routes.
  { id: "employee_disciplinary", section: "People", label: "Letters & Notices", route: "/people/employees", sidebar: false, routable: false, workspace: "hr", permissions: { view: true, manage: true } },
  { id: "employee_employment_documents", section: "People", label: "Employment Contracts", route: "/people/employees", sidebar: false, routable: false, workspace: "hr", permissions: { view: true, manage: true } },
  { id: "employment_contract_templates", section: "Organization", label: "Employment Contract Templates", route: "/people/legal-entities", sidebar: false, routable: false, workspace: "hr", permissions: { view: true, manage: true } },
  { id: "crew_feedback_follow_up", permissionPrefix: "crew_feedback.follow_up", section: "Performance", label: "Feedback Follow-up", route: "/crew/performance/feedback", sidebar: false, routable: false, workspace: "crew", permissions: { view: true, manage: true } },

  { id: "hr_dashboard", section: "Overview", label: "Dashboard", route: "/hr/dashboard", icon: "dashboard", sidebar: true, workspace: "hr", readPermission: hrReadPermission, permissions: {} },
  { id: "marketing_workspace", section: "Marketing", label: "Marketing Workspace", route: "/marketing", sidebar: false, routable: false, workspace: "marketing", permissions: { access: true } },
  { id: "platform_organizations", section: "System", label: "Team & Brand Access", route: "/system/organizations", sidebar: false, routable: false, workspace: "marketing", permissions: { manage: true } },
  { id: "marketing_overview", section: "Overview", label: "Overview", route: "/marketing/overview", icon: "marketing_overview", sidebar: true, workspace: "marketing", permissions: { view: true } },
  { id: "marketing_content", section: "Content Studio", label: "Content permissions", route: "/marketing/content", icon: "marketing_content", sidebar: false, workspace: "marketing", permissions: { view: true, create: true, edit: true, review: true, approve: true, publish: true, execute: true, cancel: true, upload: true } },
  { id: "marketing_planner", section: "Content Studio", label: "Content Planner", route: "/marketing/planner", icon: "marketing_calendar", sidebar: true, workspace: "marketing", permissions: { view: true, create: true, edit: true, approve: true, delete: true, configure: true, manage: true } },
  { id: "marketing_planning_insights", section: "Content Studio", label: "Planning Insights", route: "/marketing/planning-insights", readPermission: "marketing_workspace.access AND marketing_planner.view", icon: "marketing_analytics", sidebar: true, workspace: "marketing", permissions: {} },
  { id: "marketing_calendar", section: "Content Studio", label: "Content Management", route: "/marketing/calendar", readPermission: "marketing_workspace.access AND marketing_calendar.view OR marketing_workspace.access AND marketing_content.view", icon: "marketing_calendar", sidebar: true, workspace: "marketing", permissions: { view: true } },
  { id: "marketing_media", section: "Content Studio", label: "Media Library", route: "/marketing/media", icon: "marketing_content", readPermission: "marketing_workspace.access AND marketing_content.view", sidebar: true, workspace: "marketing", permissions: {} },
  { id: "marketing_inbox", section: "Inbox", label: "Conversations", route: "/marketing/inbox", icon: "marketing_inbox", sidebar: true, workspace: "marketing", permissions: { view: true, manage: true, reply: true, approve: true, configure: true, ai: true, send: true } },
  { id: "platform_customers", section: "System", label: "Shared Customers", route: "/system/customers", sidebar: false, routable: false, workspace: "marketing", permissions: { manage: true } },
  { id: "marketing_crm_legacy", section: "CRM", label: "CRM compatibility", route: "/marketing/campaigns", readPermission: "marketing_workspace.access AND marketing_campaigns.view OR marketing_workspace.access AND marketing_audience.view", sidebar: false, workspace: "marketing", permissions: {} },
  { id: "marketing_audience", section: "CRM", label: "Customers", route: "/marketing/customers", readPermission: "marketing_workspace.access AND marketing_audience.view", icon: "marketing_inbox", sidebar: true, workspace: "marketing", permissions: { view: true, manage: true } },
  { id: "marketing_whatsapp_chat", section: "CRM", label: "WhatsApp Chat", route: "/marketing/whatsapp-chat", readPermission: "marketing_workspace.access AND marketing_inbox.view", icon: "marketing_inbox", sidebar: true, workspace: "marketing", permissions: {} },
  { id: "marketing_whatsapp_templates", section: "CRM", label: "WhatsApp Templates", route: "/marketing/whatsapp-templates", readPermission: "marketing_workspace.access AND marketing_settings.view AND marketing_settings.configure", icon: "marketing_content", sidebar: true, workspace: "marketing", permissions: {} },
  { id: "marketing_campaigns", section: "CRM", label: "Campaign Message", route: "/marketing/whatsapp", readPermission: "marketing_workspace.access AND marketing_campaigns.view", icon: "marketing_inbox", sidebar: true, workspace: "marketing", permissions: { view: true, manage: true, approve: true, execute: true } },
  { id: "marketing_whatsapp_workflows", section: "CRM", label: "AI Flows", route: "/marketing/workflows", readPermission: "marketing_workspace.access AND marketing_campaigns.view", icon: "marketing_inbox", sidebar: true, workspace: "marketing", permissions: {} },
  { id: "marketing_creators", section: "Creators", label: "Creators", route: "/marketing/creators", icon: "employees", sidebar: true, workspace: "marketing", permissions: { view: true, manage: true } },
  { id: "marketing_analytics", section: "Analytics", label: "Social Analytics", route: "/marketing/analytics", icon: "marketing_analytics", sidebar: true, workspace: "marketing", permissions: { view: true } },
  { id: "marketing_ads", section: "Analytics", label: "Ads Analytics", route: "/marketing/ads", icon: "marketing_analytics", sidebar: true, workspace: "marketing", permissions: { view: true, connect: true, manage: true, review: true, approve: true, execute: true, ai: true } },
  { id: "marketing_settings", section: "Settings", label: "Settings permissions", route: "/marketing/settings", icon: "marketing_settings", sidebar: false, workspace: "marketing", permissions: { view: true, manage: true, configure: true } },
  { id: "marketing_connections", section: "Settings", label: "Connections", route: "/marketing/connections", icon: "marketing_settings", sidebar: true, workspace: "marketing", readPermission: "marketing_workspace.access AND marketing_settings.view", permissions: {} },
  { id: "marketing_knowledge", section: "Settings", label: "Brand Knowledge", route: "/marketing/brand-knowledge", icon: "marketing_content", sidebar: true, workspace: "marketing", readPermission: "marketing_workspace.access AND marketing_settings.view", permissions: {} },
  { id: "marketing_faq", section: "Settings", label: "FAQ & AI", route: "/marketing/faq-ai", icon: "marketing_inbox", sidebar: true, workspace: "marketing", readPermission: "marketing_workspace.access AND marketing_inbox.view", permissions: {} },
  { id: "marketing_brand_access", section: "Settings", label: "Team & Brand Access", route: "/marketing/brand-access", icon: "marketing_settings", sidebar: true, workspace: "marketing", readPermission: "marketing_workspace.access AND marketing_settings.view", permissions: {} },
  { id: "finance_overview", section: "Finance", label: "Overview", route: "/finance/overview", icon: "reports", sidebar: true, workspace: "finance", readPermission: "reports.view", permissions: {} },
  { id: "finance_analysis", section: "Finance", label: "Analysis", route: "/finance/analysis", icon: "reports", sidebar: true, workspace: "finance", readPermission: "reports.view", permissions: {} },
  { id: "finance_costs", section: "Finance", label: "Costs", route: "/finance/costs", icon: "reports", sidebar: true, workspace: "finance", readPermission: "reports.view", permissions: {} },
  { id: "finance_cash", section: "Finance", label: "Cash", route: "/finance/cash", icon: "reports", sidebar: true, workspace: "finance", readPermission: "reports.view", permissions: {} },
  { id: "finance_planning", section: "Finance", label: "Planning", route: "/finance/planning", icon: "reports", sidebar: true, workspace: "finance", readPermission: "reports.view", permissions: {} },
  { id: "finance_data_sources", section: "Manage", label: "Data Sources", route: "/finance/data-sources", icon: "settings", sidebar: true, workspace: "finance", readPermission: "reports.view", permissions: {} },
  { id: "finance_statements", section: "Finance", label: "Statements", route: "/finance/statements", icon: "reports", sidebar: true, workspace: "finance", readPermission: "reports.view", permissions: {} },

  {
    id: "guest_ai",
    section: "Guest AI",
    label: "Guest AI Workspace",
    route: "/guest-ai",
    sidebar: false,
    routable: false,
    workspace: "guest_ai",
    permissions: { access: true, developer: true },
  },
  {
    id: "guest_ai_overview",
    section: "Guest AI",
    label: "Overview",
    route: "/guest-ai/overview",
    icon: "guest-ai-overview",
    sidebar: true,
    workspace: "guest_ai",
    permissions: {},
  },
  {
    id: "guest_ai_devices",
    section: "Guest AI",
    label: "Devices",
    route: "/guest-ai/devices",
    icon: "guest-ai-devices",
    sidebar: true,
    workspace: "guest_ai",
    permissions: {},
  },
  {
    id: "guest_ai_interactions",
    section: "Guest AI",
    label: "Interactions",
    route: "/guest-ai/interactions",
    icon: "guest-ai-interactions",
    sidebar: true,
    workspace: "guest_ai",
    permissions: {},
  },
  {
    id: "guest_ai_studio",
    section: "Guest AI",
    label: "AI Studio",
    route: "/guest-ai/studio",
    icon: "guest-ai-studio",
    sidebar: true,
    workspace: "guest_ai",
    permissions: {},
  },
  {
    id: "guest_ai_developer",
    section: "Guest AI",
    label: "Developer",
    route: "/guest-ai/developer",
    icon: "guest-ai-developer",
    sidebar: true,
    workspace: "guest_ai",
    permissions: {},
  },
  {
    id: "guest_ai_device_console",
    section: "Guest AI",
    label: "Guest AI Device Console",
    route: "/guest-ai/device-console",
    icon: "guest-ai-device-console",
    sidebar: false,
    routable: false,
    workspace: "guest_ai",
    permissions: {},
  },
  {
    id: "dashboard",
    section: "Overview",
    label: "Dashboard",
    route: "/overview/dashboard",
    icon: "dashboard",
    sidebar: true,
    permissions: { view: true },
  },
  {
    id: "outlet-pnl",
    section: "Overview",
    label: "Outlet P&L",
    route: "/overview/outlet-pnl",
    icon: "outlet-pnl",
    sidebar: true,
    permissions: { view: true, export: true },
  },
  {
    id: "reports",
    section: "Overview",
    label: "Reports",
    route: "/reports",
    icon: "reports",
    sidebar: true,
    permissions: { view: true, export: true },
  },
  {
    id: "sp-dashboard",
    section: "Overview",
    label: "S&P Dashboard",
    route: "/sp-dashboard",
    icon: "dashboard",
    sidebar: true,
    permissions: { view: true },
  },
  {
    id: "product_analytics",
    section: "Overview",
    label: "Product Analytics",
    route: "/product-analytics",
    icon: "product-analytics",
    sidebar: true,
    permissions: { view: true, upload: true, export: true, manage: true },
  },
  {
    id: "sales-input",
    section: "Sales",
    label: "Sales Input",
    route: "/sales/input",
    icon: "sales-input",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true, import: true },
  },
  {
    id: "sales-comparison",
    section: "Overview",
    label: "Sales Comparison",
    route: "/sales/comparison",
    icon: "sales-comparison",
    sidebar: true,
    permissions: { view: true, export: true },
  },
  {
    id: "sales-channels",
    section: "Sales",
    label: "Sales Channels",
    route: "/sales/channels",
    icon: "settings",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "tax-settings",
    section: "Sales",
    label: "Tax Settings",
    route: "/sales/tax-settings",
    icon: "settings",
    sidebar: true,
    permissions: { view: true, edit: true },
  },
  {
    id: "purchase-input",
    section: "Purchases",
    label: "Purchase Input",
    route: "/purchases/input",
    icon: "purchase-input",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true, approve: true, import: true },
  },
  {
    id: "purchase-comparison",
    section: "Overview",
    label: "Purchase Comparison",
    route: "/purchases/comparison",
    icon: "purchase-comparison",
    sidebar: true,
    permissions: { view: true, export: true },
  },
  {
    id: "suppliers",
    section: "Purchases",
    label: "Suppliers",
    route: "/purchases/suppliers",
    icon: "suppliers",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "purchase-categories",
    section: "Purchases",
    label: "Supplier Categories",
    route: "/purchases/categories",
    icon: "settings",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "employees",
    section: "People",
    label: "Employees",
    route: "/people/employees",
    icon: "users",
    sidebar: true,
    workspace: "hr",
    permissions: { view: true, create: true, edit: true, deactivate: true, enable_login: true, reset_password: true },
  },
  {
    id: "recruitment",
    section: "People",
    label: "Recruitment",
    route: "/people/recruitment",
    icon: "users",
    sidebar: true,
    workspace: "hr",
    permissions: { view: true, manage: true },
  },
  {
    id: "legal-entities",
    section: "Organization",
    label: "Legal Entities",
    route: "/people/legal-entities",
    icon: "briefcase-business",
    sidebar: true,
    workspace: "hr",
    permissions: { view: true, manage: true },
  },
  {
    id: "payroll",
    section: "People",
    label: "Payroll",
    route: "/people/payroll",
    icon: "wallet",
    sidebar: true,
    workspace: "hr",
    permissions: { view: true, setup: true, statutory: true, prepare: true, review_time: true, treat_ph: true, adjust: true, configure: true, configure_holidays: true, publish_holidays: true, record_payment: true, finalize: true },
  },
  {
    id: "employee_compliance",
    section: "Compliance",
    label: "Food Handling Compliance",
    route: "/people/compliance",
    icon: "employee-compliance",
    sidebar: true,
    workspace: "hr",
    permissions: { view: true, review: true },
  },
  {
    id: "job-positions",
    section: "Organization",
    label: "Job Positions",
    route: "/people/job-positions",
    icon: "job-positions",
    sidebar: true,
    workspace: "hr",
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "departments",
    section: "Organization",
    label: "Departments",
    route: "/people/departments",
    icon: "departments",
    sidebar: true,
    workspace: "hr",
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "roles",
    section: "System",
    label: "Roles & Permissions",
    route: "/system/roles",
    icon: "roles",
    sidebar: false,
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "operating-expenses",
    section: "Operations",
    label: "Operating Expenses",
    route: "/operations/operating-expenses",
    icon: "operating-expenses",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "duty-roster",
    section: "Operations",
    label: "Duty Roster (Legacy Route)",
    route: "/operations/duty-roster",
    icon: "duty-roster",
    sidebar: false,
    permissions: {},
  },
  {
    id: "asset_tracking",
    section: "Operations",
    label: "Asset Tracking",
    route: "/operations/asset-tracking",
    icon: "asset-tracking",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true, manage: true, export: true },
  },
  {
    id: "inventory_dashboard",
    section: "Inventory Control",
    label: "Dashboard",
    route: "/inventory/dashboard",
    icon: "inventory-control",
    sidebar: true,
    permissions: { view: true },
  },
  {
    id: "inventory_master",
    section: "Inventory Control",
    label: "Master Inventory",
    route: "/inventory/master",
    icon: "inventory-master",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true, import: true, export: true },
  },
  {
    id: "inventory_categories",
    section: "Inventory Control",
    label: "Inventory Categories",
    route: "/inventory/categories",
    icon: "purchase-categories",
    sidebar: false,
    routable: false,
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "inventory_uoms",
    section: "Inventory Control",
    label: "Inventory UOMs",
    route: "/inventory/uoms",
    icon: "settings",
    sidebar: false,
    routable: false,
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "inventory_par_levels",
    section: "Inventory Control",
    label: "Par Levels",
    route: "/inventory/par-levels",
    icon: "inventory-master",
    sidebar: true,
    permissions: { view: true, edit: true, export: true },
  },
  {
    id: "inventory_groups",
    section: "Inventory Control",
    label: "Stock Check Groups",
    route: "/inventory/groups",
    icon: "inventory-groups",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "inventory_stock_check",
    section: "Inventory Control",
    label: "Stock Check",
    route: "/inventory/stock-check",
    icon: "inventory-stock-check",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, review: true, approve: true, audit: true, export: true },
  },
  {
    id: "inventory_orders",
    section: "Inventory Control",
    label: "Purchase Orders",
    route: "/inventory/purchase-orders",
    icon: "inventory-orders",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, submit: true, receive: true, complete: true, cancel: true, export: true },
  },
  {
    id: "inventory_movements",
    section: "Inventory Control",
    label: "Inventory Movements",
    route: "/inventory/movements",
    icon: "inventory-movements",
    sidebar: true,
    permissions: { view: true, create: true, export: true },
  },
  {
    id: "inventory_waste",
    section: "Inventory Control",
    label: "Wastage",
    route: "/inventory/waste",
    icon: "inventory-waste",
    sidebar: true,
    permissions: { view: true, create: true, manage: true, export: true },
  },
  {
    id: "inventory_recipes",
    section: "Inventory Control",
    label: "Recipes & Usage",
    route: "/inventory/recipes",
    icon: "inventory-recipes",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true, manage: true, export: true },
  },
  {
    id: "recipe_intelligence",
    section: "Inventory Control",
    label: "Recipe Intelligence",
    route: "/inventory/recipe-intelligence",
    icon: "recipe-intelligence",
    sidebar: true,
    permissions: { view: true, manage: true },
  },
  { id: "brands", section: "System", label: "Brands", route: "/system/brands", icon: "outlets", sidebar: true, workspace: "restaurant", readPermission: "platform_organizations.manage", permissions: {} },
  { id: "external_agents", section: "Settings", label: "AI Integrations", route: "/system/settings/ai-integrations", icon: "settings", sidebar: false, workspace: "restaurant", readPermission: "roles.view OR roles_permissions.view", permissions: {} },
  {
    id: "outlets",
    section: "System",
    label: "Outlets",
    route: "/operations/outlets",
    icon: "outlets",
    sidebar: true,
    permissions: { view: true, create: true, edit: true, delete: true },
  },
  {
    id: "alerts",
    section: "Overview",
    label: "Alerts & Insights",
    route: "/operations/alerts",
    icon: "alerts",
    sidebar: true,
    permissions: { view: true, manage: true },
  },
  {
    id: "outlet_duty_roster",
    section: "Overview",
    label: "Outlet Duty Roster (Legacy Route)",
    route: "/outlet-duty-roster",
    icon: "duty-roster",
    sidebar: false,
    permissions: {},
  },
  {
    id: "data-health",
    section: "Operations",
    label: "Data Health",
    route: "/operations/data-health",
    icon: "data-health",
    sidebar: true,
    permissions: { view: true },
  },
  {
    id: "audit-logs",
    section: "System",
    label: "Audit Logs",
    route: "/system/audit-logs",
    icon: "audit-logs",
    sidebar: true,
    permissions: { view: true, export: true },
  },
  { id: "transactional_email", section: "System", label: "Transactional Email", route: "/system/transactional-email",
    icon: "transactional-email", sidebar: true, readPermission: "audit_logs.view", permissions: {} },
  {
    id: "factory_dashboard",
    section: "Factory",
    label: "Dashboard",
    route: "/factory/dashboard",
    icon: "factory-dashboard",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, export: true },
  },
  {
    id: "factory_production_planning",
    section: "Factory",
    label: "Production Planning",
    route: "/factory/production-planning",
    icon: "factory-production-planning",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, export: true },
  },
  {
    id: "factory_job_orders",
    section: "Factory",
    label: "Production Overview",
    route: "/factory/production-overview",
    icon: "factory-production-overview",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, delete: true, cancel: true, complete: true, export: true },
  },
  {
    id: "factory_job_order_records",
    section: "Factory",
    label: "Job Order",
    route: "/factory/job-orders",
    icon: "factory-job-order-records",
    sidebar: true,
    workspace: "factory",
    permissions: {},
  },
  {
    id: "factory_production",
    section: "Factory",
    label: "Production Records",
    route: "/factory/production",
    icon: "factory-production",
    sidebar: false,
    workspace: "factory",
    permissions: { verify: true, view: true, create: true, edit: true, complete: true, export: true },
  },
  {
    id: "factory_production_reports",
    section: "Factory",
    label: "Production Reports",
    route: "/factory/reports",
    icon: "factory-reports",
    sidebar: false,
    agentNavigationOwner: "factory_job_orders",
    workspace: "factory",
    permissions: { view: true, export: true },
  },
  {
    id: "factory_batch_traceability",
    section: "Factory",
    label: "Batch Traceability",
    route: "/factory/batch-traceability",
    icon: "factory-batch-traceability",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, export: true },
  },
  {
    id: "factory_finished_goods",
    section: "Warehouse",
    label: "Finished Goods",
    route: "/factory/finished-goods",
    icon: "factory-finished-goods",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, export: true },
  },
  {
    id: "factory_finished_goods_dispatch",
    section: "Warehouse",
    label: "Finished Goods Dispatch",
    route: "/factory/finished-goods-dispatch",
    icon: "factory-finished-goods-dispatch",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, delete: true, complete: true, reverse: true, export: true },
  },
  {
    id: "factory_product_movements",
    section: "Warehouse",
    label: "Product Movements",
    route: "/factory/product-movements",
    icon: "factory-product-movements",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, export: true },
  },
  {
    id: "factory_product_stock_check",
    section: "Warehouse",
    label: "Product Stock Check",
    route: "/factory/product-stock-check",
    icon: "factory-product-stock-check",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, submit: true, approve: true, export: true },
  },
  {
    id: "factory_internal_transfer",
    section: "Warehouse",
    label: "Internal Transfer",
    route: "/factory/internal-transfer",
    icon: "factory-internal-transfer",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, export: true },
  },
  {
    id: "factory_raw_receiving",
    section: "Raw Material",
    label: "Raw Material Receiving",
    route: "/factory/raw-receiving",
    icon: "factory-raw-receiving",
    sidebar: true,
    workspace: "factory",
    permissions: { verify: true, view: true, create: true, edit: true, delete: true, export: true },
  },
  {
    id: "factory_raw_inventory",
    section: "Raw Material",
    label: "Raw Material Inventory",
    route: "/factory/raw-inventory",
    icon: "factory-raw-inventory",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, export: true },
  },
  {
    id: "factory_raw_movements",
    section: "Raw Material",
    label: "Raw Material Movements",
    route: "/factory/raw-movements",
    icon: "factory-raw-movements",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, export: true },
  },
  {
    id: "factory_raw_stock_check",
    section: "Raw Material",
    label: "Raw Material Stock Check",
    route: "/factory/raw-stock-check",
    icon: "factory-raw-stock-check",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, delete: true, submit: true, approve: true, export: true },
  },
  { id: "factory_agentship_overview", section: "Agentship", label: "Overview", route: "/factory/agent-programme/overview", icon: "gauge", sidebar: true, workspace: "factory", readPermission: "factory_agents.view", permissions: {} },
  { id: "factory_agents", section: "Agentship", label: "Agents", route: "/factory/agent-programme/agents", icon: "users", sidebar: true, workspace: "factory", permissions: { view: true, record: true, manage: true, approve: true, review: true, access: true } },
  { id: "factory_agentship_orders", section: "Agentship", label: "Orders", route: "/factory/agent-programme/orders", icon: "shopping-cart", sidebar: true, workspace: "factory", readPermission: "factory_agents.view", permissions: {} },
  { id: "factory_agentship_consignment", section: "Agentship", label: "Consignment", route: "/factory/agent-programme/consignment", icon: "boxes", sidebar: true, workspace: "factory", readPermission: "factory_agents.view", permissions: {} },
  { id: "payment_integrations", section: "Agentship", label: "Payments", route: "/factory/agent-programme/payments", icon: "wallet", sidebar: true, workspace: "factory", readPermission: "factory_agents.view OR payment_integrations.view", permissions: { view: true, manage: true, verify: true } },
  { id: "factory_agentship_settlements", section: "Agentship", label: "Settlements", route: "/factory/agent-programme/settlements", icon: "wallet", sidebar: true, workspace: "factory", readPermission: "factory_agents.view", permissions: { approve: true, mark_paid: true } },
  { id: "factory_agent_programme", section: "Agentship", label: "Programme Settings", route: "/factory/agent-programme/settings", icon: "settings", sidebar: true, workspace: "factory", readPermission: "factory_agent_programme.view OR factory_agents.view", permissions: { view: true, manage: true, publish: true } },
  {
    id: "factory_mesti_cleaning",
    section: "MeSTI",
    label: "Cleaning of Area",
    route: "/factory/mesti/cleaning-of-area",
    icon: "factory-mesti-cleaning",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, delete: true, complete: true, review: true, manage: true },
  },
  {
    id: "factory_mesti_equipment_cleaning",
    section: "MeSTI",
    label: "Cleaning of Equipment",
    route: "/factory/mesti/cleaning-of-equipment",
    icon: "factory-mesti-cleaning",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, delete: true, complete: true, review: true, manage: true },
  },
  {
    id: "factory_mesti_calibration",
    section: "MeSTI",
    label: "Calibration Schedule & Record",
    route: "/factory/mesti/calibration",
    icon: "factory-mesti-calibration",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, complete: true, review: true, manage: true },
  },
  {
    id: "factory_mesti_finished_product_storage_control",
    section: "MeSTI",
    label: "Finished Product Storage Control",
    route: "/factory/mesti/finished-product-storage-control",
    icon: "factory-mesti-finished-product-storage-control",
    sidebar: true,
    workspace: "factory",
    permissions: {},
  },
  {
    id: "factory_mesti_health_declaration",
    section: "MeSTI",
    label: "Health Declaration",
    route: "/factory/mesti/health-declaration",
    icon: "factory-mesti-health-declaration",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, manage: true },
  },
  ...hrAgentModules.map(module=>({id:`hr_agent_nav_${module.id}`,section:module.section,label:`Agent ${module.label}`,route:`/hr/agent-modules/${module.id}`,permissionEditorHidden:true,sidebar:false,routable:false,workspace:'hr' as const,permissions:{view:true}})),
  ...[...new Set(hrAgentActions.map(action=>action.key.split('.')[0]))].map(domain=>({id:`hr_agent_action_${domain}`,section:'External Agent Access',label:`Agent ${domain}`,route:`/hr/agent-actions/${domain}`,permissionEditorHidden:true,sidebar:false,routable:false,workspace:'hr' as const,permissions:Object.fromEntries(hrAgentActions.filter(action=>action.key.startsWith(`${domain}.`)).map(action=>[action.action,true])) as Partial<Record<ModuleAction,boolean>>})),
  ...restaurantAgentModules.map(module=>({id:`restaurant_agent_nav_${module.id.replaceAll('-','_')}`,section:module.section,label:`Agent ${module.label}`,route:`/restaurant/agent-modules/${module.id}`,permissionEditorHidden:true,sidebar:false,routable:false,workspace:'restaurant' as const,permissions:{view:true}})),
  ...[...new Set(restaurantAgentActions.map(action=>action.key.split('.')[0]))].map(domain=>({id:`restaurant_agent_action_${domain}`,section:'External Agent Access',label:`Agent ${domain}`,route:`/restaurant/agent-actions/${domain}`,permissionEditorHidden:true,sidebar:false,routable:false,workspace:'restaurant' as const,permissions:Object.fromEntries(restaurantAgentActions.filter(action=>action.key.startsWith(`${domain}.`)).map(action=>[action.action,true])) as Partial<Record<ModuleAction,boolean>>})),
  ...[...new Set(factoryAgentActions.map(action => action.key.split('.')[0]))].map(domain => ({id: `factory_agent_action_${domain}`, section: "External Agent Access", label: `Agent ${domain}`, route: `/factory/agent-actions/${domain}`, permissionEditorHidden: true, sidebar: false, routable: false, workspace: "factory" as const, permissions: Object.fromEntries(factoryAgentActions.filter(action => action.key.startsWith(`${domain}.`)).map(action => [action.action, true])) as Partial<Record<ModuleAction, boolean>>})),
  ...factoryAgentCoverage.map((resource) => ({ id: `factory_agent_${resource.slug}`, section: "External Agent Access", label: `Agent ${resource.label}`, route: `/factory/agent-resources/${resource.slug}`, permissionEditorHidden: true, sidebar: false, routable: false, workspace: "factory" as const, permissions: { view: true } })),
  ...factoryAgentModules.map((module) => ({ id: `factory_agent_nav_${module.id}`, section: module.section, label: `External Agent · ${module.label}`, route: `/factory/agent-modules/${module.id}`, permissionEditorHidden: true, sidebar: false, routable: false, workspace: "factory" as const, permissions: module.coverage === "unavailable" ? {} : { view: true } })),
  { id: "factory_mesti_inspection", section: "MeSTI", label: "External MeSTI Inspection", route: "/factory/mesti/inspection", permissionEditorHidden: true, sidebar: false, routable: false, workspace: "factory", permissions: { view: true } },
  { id: "factory_mesti_operator_hygiene", section: "MeSTI", label: "Operator Hygiene Inspection", route: "/factory/mesti/operator-hygiene-inspection", icon: "factory-mesti-operator-hygiene", sidebar: true, workspace: "factory", permissions: { view: true, manage: true, submit: true, verify: true } },
  { id: "factory_mesti_waste_disposal", section: "MeSTI", label: "Waste Disposal Record", route: "/factory/mesti/waste-disposal-record", icon: "factory-mesti-waste-disposal", sidebar: true, workspace: "factory", permissions: { view: true, manage: true, record: true, submit: true, verify: true } },
  { id: "factory_mesti_raw_material_control", section: "MeSTI", label: "Raw Material Control", route: "/factory/mesti/raw-material-control", icon: "factory-mesti-raw-material-control", sidebar: true, workspace: "factory", permissions: {} },
  { id: "factory_mesti_food_processing_control", section: "MeSTI", label: "Food Processing Control", route: "/factory/mesti/food-processing-control", icon: "factory-mesti-food-processing-control", sidebar: true, workspace: "factory", permissions: {} },
  { id: "factory_product_feedback", section: "Factory", label: "Product Feedback", route: "/factory/product-feedback", icon: "factory-product-feedback", sidebar: true, workspace: "factory", permissions: { view: true, create: true, edit: true, manage: true } },
  {
    id: "factory_petty_cash",
    section: "Factory",
    label: "Petty Cash",
    route: "/factory/petty-cash",
    icon: "factory-petty-cash",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, post: true, adjust: true, reverse: true, manage: true, export: true },
  },
  {
    id: "factory_product_recipes",
    section: "Master Data",
    label: "Product Recipes",
    route: "/factory/product-recipes",
    icon: "factory-product-recipes",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, delete: true, manage: true, export: true },
  },
  {
    id: "factory_production_sop",
    section: "Master Data",
    label: "Production SOP",
    route: "/factory/production-sop",
    icon: "factory-sop",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, delete: true, manage: true, export: true },
  },
  {
    id: "factory_equipment",
    section: "Master Data",
    label: "Equipment",
    route: "/factory/equipment",
    icon: "factory-equipment",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, manage: true },
  },
  { id: "factory_label_management", section: "Settings", label: "Label Management", route: "/factory/settings/labels", icon: "settings", sidebar: true, workspace: "factory", readPermission: "factory_finished_goods.view", permissions: {} },
  {
    id: "factory_audit_logs",
    section: "System",
    label: "Audit Trail",
    route: "/factory/audit-logs",
    icon: "factory-audit-logs",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, export: true },
  },
  {
    id: "factory_storage_locations",
    section: "System",
    label: "Locations",
    route: "/factory/storage-locations",
    icon: "factory-storage-locations",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, delete: true, manage: true },
  },
  {
    id: "factory_suppliers",
    section: "System",
    label: "Suppliers",
    route: "/factory/suppliers",
    icon: "factory-suppliers",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, delete: true, manage: true, export: true },
  },
  {
    id: "factory_customers",
    section: "System",
    label: "Customers",
    route: "/factory/customers",
    icon: "factory-customers",
    sidebar: true,
    workspace: "factory",
    permissions: { view: true, create: true, edit: true, delete: true, export: true },
  },
  {
    id: "crew_dashboard",
    section: "Overview",
    label: "Dashboard",
    route: "/crew/dashboard",
    icon: "crew-dashboard",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true },
  },
  {
    id: "crew_employees",
    section: "Workforce",
    label: "Employees",
    route: "/crew/employees",
    icon: "crew-employees",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, manage: true },
  },
  {
    id: "crew_attendance",
    section: "Workforce",
    label: "Attendance",
    route: "/crew/attendance",
    icon: "crew-attendance",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, manage: true },
  },
  {
    id: "crew_roster",
    section: "Workforce",
    label: "Duty Roster",
    route: "/crew/roster",
    icon: "crew-roster",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, manage: true, publish: true },
  },
  {
    id: "crew_leave",
    section: "Workforce",
    label: "Leave Requests",
    route: "/crew/leave",
    icon: "crew-leave",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, review: true, manage: true },
  },
  {
    id: "crew_leave_balance",
    section: "Workforce",
    label: "Leave Balance",
    route: "/crew/leave/balances",
    sidebar: false,
    routable: false,
    workspace: "crew",
    permissions: { view: true, manage: true, adjust: true },
  },
  {
    id: "crew_leave_settings",
    section: "Workforce",
    label: "Leave Settings",
    route: "/crew/leave/settings",
    sidebar: false,
    routable: false,
    workspace: "crew",
    permissions: { manage: true },
  },
  {
    id: "crew_operations",
    section: "Operations",
    label: "Tasks",
    route: "/crew/operations",
    icon: "crew-operations",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, manage: true, review: true },
  },
  {
    id: "crew_cash_checkout",
    section: "Operations",
    label: "Cash Checkout",
    route: "/crew/operations/cash-checkout",
    icon: "crew-cash-checkout",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, perform: true, review: true, manage: true },
  },
  {
    id: "crew_cash_deposit",
    section: "Operations",
    label: "Cash Deposit",
    route: "/crew/operations/cash-deposit",
    sidebar: false,
    routable: false,
    workspace: "crew",
    permissions: { view: true, record_collection: true },
  },
  {
    id: "crew_operation_templates",
    section: "Operations",
    label: "Tasks",
    route: "/crew/operations/templates",
    icon: "crew-operation-templates",
    sidebar: false,
    workspace: "crew",
    permissions: {},
  },
  {
    id: "crew_learning",
    section: "Learning",
    label: "Onboarding",
    route: "/crew/learning",
    icon: "crew-learning",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, create: true, edit: true, manage: true },
  },
  {
    id: "crew_progress",
    section: "Learning",
    label: "Onboarding Progress",
    route: "/crew/progress",
    icon: "crew-learning",
    sidebar: false,
    workspace: "crew",
    permissions: { view: true },
  },
  {
    id: "crew_sop_library",
    section: "Learning",
    label: "SOP Library",
    route: "/crew/sops",
    icon: "crew-sops",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, create: true, edit: true, manage: true },
  },
  {
    id: "crew_growth",
    section: "Growth",
    label: "Growth Overview",
    route: "/crew/growth",
    icon: "crew-growth",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, manage: true, assess: true, certify: true },
  },
  {
    id: "crew_growth_skills",
    section: "Growth",
    label: "Skills",
    route: "/crew/growth/skills",
    icon: "crew-growth-skills",
    sidebar: true,
    workspace: "crew",
    permissions: {},
  },
  {
    id: "crew_growth_people",
    section: "Growth",
    label: "Crew Growth",
    route: "/crew/growth/crew",
    icon: "crew-growth-people",
    sidebar: false,
    workspace: "crew",
    permissions: {},
  },
  {
    id: "crew_growth_reviews",
    section: "Growth",
    label: "Certification Review",
    route: "/crew/growth/reviews",
    icon: "crew-growth-reviews",
    sidebar: false,
    workspace: "crew",
    permissions: {},
  },
  {
    id: "crew_performance",
    section: "Performance",
    label: "Performance Overview",
    route: "/crew/performance",
    icon: "crew-performance",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, review: true, finalize: true },
  },
  {
    id: "crew_performance_reviews",
    section: "Performance",
    label: "Reviews",
    route: "/crew/performance/reviews",
    icon: "crew-performance-reviews",
    sidebar: false,
    workspace: "crew",
    permissions: {},
  },
  {
    id: "crew_customer_feedback",
    permissionPrefix: "crew_feedback",
    section: "Performance",
    label: "Customer Feedback",
    route: "/crew/performance/feedback",
    icon: "crew-feedback",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, moderate: true, correct_attribution: true, trust_review: true },
  },
  {
    id: "crew_google_reviews",
    section: "Performance",
    label: "Google Reviews",
    route: "/crew/performance/google-reviews",
    icon: "crew-google-reviews",
    sidebar: true,
    workspace: "crew",
    requiresRestaurantOutletScope: true,
    permissions: { view: true, sync: true, publish_reply: true, edit_reply: true, manage_connection: true, manage_mapping: true },
  },
  {
    id: "crew_team_review",
    section: "Performance",
    label: "Team Review",
    route: "/crew/performance/team-review",
    icon: "crew-performance-reviews",
    sidebar: true,
    workspace: "crew",
    permissions: {},
  },
  {
    id: "crew_reward",
    section: "Reward",
    label: "Reward Overview",
    route: "/crew/reward",
    icon: "crew-reward",
    sidebar: true,
    workspace: "crew",
    permissions: { view: true, manage: true, finalize: true, mark_paid: true },
  },
  {
    id: "crew_reward_cycles",
    section: "Reward",
    label: "Reward Cycles",
    route: "/crew/reward/cycles",
    icon: "crew-reward-cycles",
    sidebar: false,
    workspace: "crew",
    permissions: {},
  },
  { id: "ai_assistant", section: "System", label: "AI Assistant", route: "/system/ai-assistant", sidebar: false, permissions: {}, readPermission: "" },
  { id: "space_station", section: "Overview", label: "Space Station", route: "/space-station", sidebar: true, workspace: "space_station", readPermission: "", permissions: {} },
  { id: "operations_network", section: "System", label: "Smart Operations Network", route: "/system/operations-network", sidebar: false, permissions: {}, readPermission: "" },
];

export function moduleWorkspace(module: AppModule): WorkspaceKey {
  return module.workspace ?? "restaurant";
}

export function permissionPrefix(moduleId: string) {
  return moduleRegistry.find(module=>module.id===moduleId)?.permissionPrefix ?? moduleId.replace(/-/g, "_");
}

export function permissionCode(moduleId: string, action: ModuleAction) {
  return `${permissionPrefix(moduleId)}.${action}`;
}

export function viewPermission(moduleId: string) {
  return permissionCode(moduleId, "view");
}

export function enabledActions(module: AppModule) {
  return permissionActionOrder.filter((action) => module.permissions[action]);
}

export function getModuleById(moduleId: string) {
  return moduleRegistry.find((module) => module.id === moduleId);
}

export function getModuleLabel(moduleId: string) {
  return getModuleById(moduleId)?.label ?? moduleId;
}

// Canonical permission presentation; authority is owned by each corresponding server command.
export const permissionPresentationOverrides: Record<string, { label: string; description: string }> = {
  "marketing_inbox.configure": { label: "Configure Inbox FAQ & AI", description: "Configure brand FAQ preview plans and explicit AI consent; no external sending authority." },
  "marketing_inbox.approve": { label: "Approve Inbox Evidence", description: "Approve exact reply, knowledge, FAQ and AI proposal revisions; messages remain unsent." },
  "marketing_settings.configure": { label: "Configure Marketing Access & Integrations", description: "Configure Marketing brand scope and authorized integrations." },
  "marketing_settings.manage": { label: "Manage Brand Knowledge", description: "Manage brand knowledge with provenance." },
  "platform_organizations.manage": { label: "Manage Brands & Team Access", description: "Manage authorized Brands, team access and Outlet mappings." },
  "marketing_content.publish": { label: "Schedule Marketing Content", description: "Plan publishing of approved revisions." },
  "marketing_content.execute": { label: "Authorize External Publishing", description: "Approve execution of an exact revision to enabled brand accounts." },
  "payroll.setup": { label: "Set Up Payroll Pay", description: "Create and correct effective compensation and recurring employee components." },
  "payroll.statutory": { label: "Confirm Payroll Statutory Setup", description: "Confirm effective statutory setup, PCB and reusable PH statutory evidence." },
  "payroll.prepare": { label: "Prepare Payroll Runs", description: "Create and prepare open Payroll Runs, including governed correction Runs." },
  "payroll.review_time": { label: "Review Payroll Time", description: "Review, correct and reconcile open payable-time evidence." },
  "payroll.treat_ph": { label: "Confirm PH Pay Treatment", description: "Confirm and correct open Public Holiday occurrence treatments." },
  "payroll.adjust": { label: "Adjust Payroll", description: "Append and reverse open Run component adjustments." },
  "payroll.configure": { label: "Configure Payroll", description: "Configure components, wage classifications, pricing rules and default PH treatment." },
  "payroll.configure_holidays": { label: "Configure Payroll Holiday Calendar", description: "Capture and review official sources, proposed dates and calendar/policy drafts." },
  "payroll.publish_holidays": { label: "Publish Payroll Holiday Calendar", description: "Publish/retire paid-holiday authority and confirm additional gazetted entitlement; calendar configuration is also required." },
  "payroll.record_payment": { label: "Record Payroll Payment", description: "Record and reverse settlement evidence for current finalized Payroll." },

  "crew_google_reviews.view": { label: "View Reviews", description: "View Reviews for authorized outlets." },
  "crew_google_reviews.sync": { label: "Sync Reviews", description: "Sync Reviews for authorized outlets." },
  "crew_google_reviews.publish_reply": { label: "Publish Reply", description: "Publish Reply for authorized outlets." },
  "crew_google_reviews.edit_reply": { label: "Edit Reply", description: "Edit Reply for authorized outlets." },
  "crew_google_reviews.manage_connection": { label: "Manage Connection", description: "Manage Connection across all outlets." },
  "crew_google_reviews.manage_mapping": { label: "Manage Outlet Mapping", description: "Manage Outlet Mapping across all outlets." },
  "crew_leave_settings.manage": {
    label: "Configure Leave Policies",
    description: "Configure outlet-scoped leave policies and their effective history.",
  },
  "factory_petty_cash.manage": {
    label: "Configure Petty Cash Categories",
    description: "Configure Factory Petty Cash categories.",
  },
  "factory_agents.record": {
    label: "Record Consignment Sales",
    description: "Record and confirm routine consignment sales on behalf of an Agent.",
  },
  "factory_agents.manage": { label: "Manage Trade Operations", description: "Manage routine Orders, Consignment and trade operations." },
  "factory_agents.approve": { label: "Decide Membership & Identity", description: "Review applications, membership status, consignment eligibility and Agent identity changes." },
  "factory_agents.review": { label: "Review Payout Bank Changes", description: "Review Agent payout bank changes and their supporting evidence." },
  "factory_agents.access": { label: "View Full Payout Bank Details", description: "Reveal full Agent payout bank details through an audited action." },
  "factory_agent_programme.manage": { label: "Edit Drafts & Operations", description: "Create programmes and edit policy drafts and operational settings." },
  "factory_agent_programme.publish": { label: "Publish Policy & Agreements", description: "Publish saved policy versions and issue Agent agreements." },
  "factory_agentship_settlements.approve": { label: "Issue Statements & Approve Rewards", description: "Issue Consignment statements and approve or adjust Agent rewards. Requires Agents View." },
  "factory_agentship_settlements.mark_paid": { label: "Record Reward Payouts", description: "Record external Agent reward transfers and zero-balance reconciliations. Requires Agents View and full payout bank access for transfers." },
  "payment_integrations.view": { label: "View Provider Settings", description: "View legal-entity payment connections and online transactions." },
  "payment_integrations.manage": { label: "Manage Provider Settings", description: "Configure legal-entity payment connections, payment methods and bank transfer instructions." },
  "payment_integrations.verify": { label: "Verify & Reconcile Payments", description: "Review submitted evidence with Agents View and reconcile provider payment attempts." },
};

export function getPermissionLabel(moduleId: string, action: ModuleAction) {
  if (moduleId.startsWith("factory_agent_nav_") && action === "view") return "View Records";
  return permissionPresentationOverrides[permissionCode(moduleId, action)]?.label
    ?? `${permissionActionLabels[action]} ${getModuleLabel(moduleId)}`;
}

export function getPermissionDefinitions() {
  return moduleRegistry.flatMap((module) =>
    enabledActions(module).map((action) => ({
      code: permissionCode(module.id, action),
      module: module.label,
      section: module.section,
      action,
      description: permissionPresentationOverrides[permissionCode(module.id, action)]?.description
        ?? `${permissionActionLabels[action]} ${module.label}.`,
    })),
  );
}

export function getPermissionGroups() {
  const groups = moduleRegistry.filter((module) => !module.permissionEditorHidden && enabledActions(module).length).reduce((groups, module) => {
    const actions = Object.fromEntries(
      enabledActions(module).map((action) => [
        action,
        {
          label: getPermissionLabel(module.id, action),
          codes: action !== "view" && module.permissions.view ? [permissionCode(module.id, "view"), permissionCode(module.id, action)] : [permissionCode(module.id, action)],
        },
      ]),
    );
    const group = groups.find((item) => item.label === module.section);
    const row = { key: module.id, label: module.label, actions };
    if (group) group.modules.push(row);
    else groups.push({ label: module.section, modules: [row] });
    return groups;
  }, [] as Array<{ label: string; modules: Array<{ key: string; label: string; actions: Record<string, { label: string; codes: string[] }> }> }>);

  return groups.sort((a, b) => moduleSectionOrder.indexOf(a.label) - moduleSectionOrder.indexOf(b.label));
}

export function getSidebarSections(workspace: WorkspaceKey = "restaurant") {
  const sections = moduleRegistry
    .filter((module) => (module.sidebar && moduleWorkspace(module) === workspace) || (workspace === "hr" && ["roles", "external_agents"].includes(module.id)))
    .reduce((sections, module) => {
      const sectionLabel = workspace === "hr" && ["roles", "external_agents"].includes(module.id) ? "Settings" : module.section;
      const section = sections.find((item) => item.label === sectionLabel);
      const item = { id: module.id, label: module.label };
      if (section) section.items.push(item);
      else sections.push({ label: sectionLabel, items: [item] });
      return sections;
    }, [] as Array<{ label: string; items: Array<{ id: string; label: string }> }>);

  const order = workspace === "hr" ? ["Overview", "People", "Organization", "Compliance", "Settings"] : workspace === "factory" ? ["Factory", "Warehouse", "Raw Material", "Agentship", "MeSTI", "Master Data", "Settings", "System"] : moduleSectionOrder;
  if (workspace === "hr") {
    const organization = sections.find(section => section.label === "Organization");
    organization?.items.sort((a,b) => ["legal-entities", "departments", "job-positions"].indexOf(a.id) - ["legal-entities", "departments", "job-positions"].indexOf(b.id));
  }
  return sections.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
}

export function getAuditScopes() {
  return moduleRegistry.map((module) => ({
    id: module.id,
    label: module.label,
    section: module.section,
  }));
}
