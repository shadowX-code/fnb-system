import { lazy } from "react";
const AiAssistantPage = lazy(() => import("../features/ai-assistant/AiAssistantPage.jsx"));
const OperationsNetworkPage = lazy(() => import("../features/operations-network/OperationsNetworkPage.jsx"));
const CreatorsPage = lazy(() => import("../features/marketing/CreatorsPage.jsx"));
const PlanningInsightsPage = lazy(() => import("../features/marketing/PlanningInsightsPage.jsx"));
const ContentPlannerPage = lazy(() => import("../features/marketing/ContentPlannerPage.jsx"));
import DashboardOverviewPage from "../features/sales-purchase/pages/DashboardOverviewPage.jsx";
import SPDashboardPage from "../features/sales-purchase/pages/SPDashboardPage.jsx";
import AlertsInsightsPage from "../features/sales-purchase/pages/AlertsInsightsPage.jsx";
import DataHealthPage from "../features/sales-purchase/pages/DataHealthPage.jsx";
import BrandsPage from "../features/brands/BrandsPage.jsx";
import OutletManagementPage from "../features/sales-purchase/pages/OutletManagementPage.jsx";
import PurchaseInputPage from "../features/sales-purchase/pages/PurchaseInputPage.jsx";
import PurchaseComparisonPage from "../features/sales-purchase/pages/PurchaseComparisonPage.jsx";
import SalesInputPage from "../features/sales-purchase/pages/SalesInputPage.jsx";
import SalesComparisonPage from "../features/sales-purchase/pages/SalesComparisonPage.jsx";
import OutletPnlPage from "../features/sales-purchase/pages/OutletPnlPage.jsx";
import ProductAnalyticsPage from "../features/sales-purchase/pages/ProductAnalyticsPage.jsx";
import ReportsPage from "../features/reports/pages/ReportsPage.jsx";
import OperatingExpensesPage from "../features/sales-purchase/pages/OperatingExpensesPage.jsx";
import SharedDutyRosterPage from "../features/roster/pages/SharedDutyRosterPage.jsx";
import SettingsPage from "../features/sales-purchase/pages/SettingsPage.jsx";
import SupplierManagementPage from "../features/sales-purchase/pages/SupplierManagementPage.jsx";
import UsersPage from "../features/company-users/pages/UsersPage.jsx";
import LegalEntitiesPage from "../features/company-users/pages/LegalEntitiesPage.jsx";
import PayrollPage from "../features/company-users/pages/PayrollPage.jsx";
import EmployeeCompliancePage from "../features/company-users/pages/EmployeeCompliancePage.jsx";
import JobPositionsPage from "../features/company-users/pages/JobPositionsPage.jsx";
import DepartmentsPage from "../features/company-users/pages/DepartmentsPage.jsx";
import RolesPage from "../features/company-users/pages/RolesPage.jsx";
import AuditLogsPage from "../features/company-users/pages/AuditLogsPage.jsx";
const TransactionalEmailPage = lazy(() => import("../features/company-users/pages/TransactionalEmailPage.jsx"));
import CrewWorkspacePage from "../features/crew/pages/CrewWorkspacePage.jsx";
import CrewAttendanceAdminPage from "../features/crew/pages/CrewAttendanceAdminPage.jsx";
import CrewLearningAdminResetPage from "../features/crew/pages/CrewLearningAdminResetPage.jsx";
import CrewSopLibraryPage from "../features/crew/pages/CrewSopLibraryPage.jsx";
import CrewGrowthAdminPage from "../features/crew/pages/CrewGrowthAdminPage.jsx";
import CrewPerformanceAdminPage from "../features/crew/pages/CrewPerformanceAdminPage.jsx";
import CrewTeamReviewAdminPage from "../features/crew/pages/CrewTeamReviewAdminPage.jsx";
import CrewGoogleReviewsAdminPage from "../features/crew/pages/CrewGoogleReviewsAdminPage.jsx";
import CrewRewardAdminPage from "../features/crew/pages/CrewRewardAdminPage.jsx";
import CrewOperationsAdminPage from "../features/crew/pages/CrewOperationsAdminPage.jsx";
import CrewLeaveAdminPage from "../features/crew/pages/CrewLeaveAdminPage.jsx";
import CrewCashCheckoutAdminPage from "../features/crew/pages/CrewCashCheckoutAdminPage.jsx";
import { GuestAiDeveloperPage, GuestAiDevicesPage, GuestAiInteractionsPage, GuestAiOverviewPage, GuestAiStudioPage } from "../features/guest-ai/pages/GuestAiWorkspacePages.jsx";
import { getSidebarSections, moduleRegistry, viewPermission } from "../../config/modules.ts";

// Keep one component identity per feature, including all of its route aliases.
const SpaceStationPage = lazy(() => import("../features/space-station/SpaceStationPage.jsx"));
const FinanceCashPage = lazy(() => import("../features/finance/FinanceCashPage.jsx"));
const FinanceCostsPage = lazy(() => import("../features/finance/FinanceCostsPage.jsx"));
const FinanceAnalysisPage = lazy(() => import("../features/finance/FinanceAnalysisPage.jsx"));
const FinanceDataSourcesPage = lazy(() => import("../features/finance/FinanceDataSourcesPage.jsx"));
const FinanceWorkspacePage = lazy(() => import("../features/finance/FinanceWorkspacePage.jsx"));
const FactoryWorkspacePage = lazy(() => import("../features/factory/pages/FactoryWorkspacePage.jsx"));
const InventoryControlPage = lazy(() => import("../features/sales-purchase/pages/InventoryControlPage.jsx"));
const AssetTrackingPage = lazy(() => import("../features/sales-purchase/pages/AssetTrackingPage.jsx"));
const MarketingAdsPage = lazy(() => import("../features/marketing/MarketingAdsPage.jsx"));
const AIFlowsPage = lazy(() => import("../features/marketing/AIFlowsPage.jsx"));
const MarketingOutreachPage = lazy(() => import("../features/marketing/MarketingOutreachPage.jsx"));
const MarketingInboxPage = lazy(() => import("../features/marketing/MarketingInboxPage.jsx"));
const WhatsAppTemplatesPage = lazy(() => import("../features/marketing/WhatsAppTemplatesPage.jsx"));
const MarketingFAQPage = lazy(() => import("../features/marketing/MarketingFAQPage.jsx"));
const MarketingSettingsPage = lazy(() => import("../features/marketing/MarketingSettingsPage.jsx"));
const MarketingWorkspacePage = lazy(() => import("../features/marketing/MarketingWorkspacePage.jsx"));
const RecruitmentPage = lazy(() => import("../features/recruitment/RecruitmentPage.jsx"));
const HrDashboardPage = lazy(() => import("../features/hr/HrDashboardPage.jsx"));
const ExternalAgentsPage = lazy(() => import("../features/integrations/ExternalAgentsPage.jsx"));
const PaymentIntegrationsPage = lazy(() => import("../features/integrations/PaymentIntegrationsPage.jsx"));

function ModulePlaceholderPage({ moduleId = "", moduleLabel = "Module", moduleSection = "Workspace" }) {
  const isFactoryModule = String(moduleId).startsWith("factory_");
  return (
    <div className="card p-6">
      <div className="text-xs font-bold uppercase tracking-wide text-text-muted">{moduleSection}</div>
      <h2 className="mt-2 text-xl font-semibold text-text-primary">{moduleLabel}</h2>
      <p className="mt-2 text-sm text-text-secondary">
        {isFactoryModule
          ? "This Factory module is registered for navigation, permissions and audit scope, but it is not part of the current functional Factory 1A-1E workflow yet."
          : "This module is registered for navigation, permissions, route protection and audit scope, but its working page has not been implemented yet."}
      </p>
    </div>
  );
}

export const routeDetails = {
  ai_assistant: { component: AiAssistantPage, permission: "", description: "Isolated Staging AI conversation interface with explicit service availability." },
  operations_network: { component: OperationsNetworkPage, permission: "", description: "Read-only network of accessible FeedX modules and recorded operational evidence." },
  hr_dashboard: { analysisOverview: true, component: HrDashboardPage, description: "Scoped People, recruitment and Payroll preparation overview." },
  external_agents: { component: ExternalAgentsPage, permission: "roles.view OR roles_permissions.view", description: "External Agent Gateway connections, credentials and safe access history." },
  payment_integrations: { component: PaymentIntegrationsPage, permission: "factory_agents.view OR payment_integrations.view", description: "Agentship collections, transactions and provider settings by Legal Entity." },
  marketing_creators: { component: CreatorsPage, permission: "marketing_workspace.access AND marketing_creators.view", description: "Creator relationships, collaborations, post records and performance evidence." },
  marketing_ads: { analysisOverview: true, component: MarketingAdsPage, permission: "marketing_workspace.access AND marketing_ads.view", description: "Brand Ad Accounts and verified Meta advertising performance." },
  marketing_crm_legacy: { component: MarketingOutreachPage, props: { section: "legacy" }, permission: "marketing_workspace.access AND marketing_campaigns.view OR marketing_workspace.access AND marketing_audience.view", description: "Compatibility entry for existing CRM bookmarks." },
  marketing_audience: { analysisOverview: true, component: MarketingOutreachPage, props: { section: "customers" }, permission: "marketing_workspace.access AND marketing_audience.view", description: "Brand customer relationships, consent and segments." },
  marketing_campaigns: { analysisOverview: true, component: MarketingOutreachPage, props: { section: "whatsapp" }, permission: "marketing_workspace.access AND marketing_campaigns.view", description: "Approved campaigns and manual WhatsApp handling." },
  marketing_whatsapp_workflows: { component: AIFlowsPage, permission: "marketing_workspace.access AND marketing_campaigns.view", description: "Brand conversation flow configuration and rehearsal." },
  marketing_whatsapp_chat: { analysisOverview: true, component: MarketingInboxPage, props: { whatsApp: true }, permission: "marketing_workspace.access AND marketing_inbox.view", description: "Brand WhatsApp conversations and customer context." },
  marketing_whatsapp_templates: { component: WhatsAppTemplatesPage, permission: "marketing_workspace.access AND marketing_settings.view AND marketing_settings.configure", description: "Brand WhatsApp template catalog and Meta review submissions." },
  marketing_inbox: { analysisOverview: true, component: MarketingInboxPage, permission: "marketing_workspace.access AND marketing_inbox.view", description: "Brand conversations, human handling and approved AI reply proposals." },
  marketing_overview: { analysisOverview: true, component: MarketingWorkspacePage, props: { section: "overview" }, permission: "marketing_workspace.access AND marketing_overview.view", description: "Brand publishing activity and action center." },
  marketing_planning_insights: { analysisOverview: true, component: PlanningInsightsPage, permission: "marketing_workspace.access AND marketing_planner.view", description: "Monthly production, publishing and published Brand targets." },
  marketing_planner: { component: ContentPlannerPage, permission: "marketing_workspace.access AND marketing_planner.view", description: "Creative production, monthly targets and recurring plans." },
  marketing_media: { component: MarketingWorkspacePage, props: { section: "media" }, permission: "marketing_workspace.access AND marketing_content.view", description: "Brand-scoped read-only Google Drive media." },
  marketing_content: { component: MarketingWorkspacePage, props: { section: "content" }, permission: "marketing_workspace.access AND marketing_content.view", description: "Versioned creative content, review and publishing." },
  marketing_calendar: { analysisOverview: true, component: MarketingWorkspacePage, props: { section: "calendar" }, permission: "marketing_workspace.access AND marketing_calendar.view OR marketing_workspace.access AND marketing_content.view", description: "Versioned posts, approvals and publishing analytics." },
  marketing_analytics: { analysisOverview: true, component: MarketingWorkspacePage, props: { section: "analytics" }, permission: "marketing_workspace.access AND marketing_analytics.view", description: "Publishing outcomes and available evidence." },
  marketing_settings: { component: MarketingSettingsPage, props: { section: "legacy" }, permission: "marketing_workspace.access AND marketing_settings.view", description: "Compatibility entry for saved Settings and OAuth callbacks." },
  marketing_connections: { component: MarketingSettingsPage, props: { section: "connections" }, permission: "marketing_workspace.access AND marketing_settings.view", description: "Brand social and Google Drive connections." },
  marketing_faq: { component: MarketingFAQPage, permission: "marketing_workspace.access AND marketing_inbox.view", description: "Brand FAQ management, factual support and grounded reply settings." },
  marketing_knowledge: { component: MarketingSettingsPage, props: { section: "knowledge" }, permission: "marketing_workspace.access AND marketing_settings.view", description: "Brand identity, guidance and evidence." },
  marketing_brand_access: { component: MarketingSettingsPage, props: { section: "access" }, permission: "marketing_workspace.access AND marketing_settings.view", description: "Authorized Brand access and team role scopes." },
  finance_data_sources: { description: "Financial source connection, authority, mapping, reconciliation and readiness.", component: FinanceDataSourcesPage },
  space_station: { description: "Explore the virtual operations workspace.", component: SpaceStationPage },
  finance_overview: { analysisOverview: true, description: "Finance overview foundation.", component: FinanceWorkspacePage, props: { section: "overview" } },
  finance_analysis: { analysisOverview: true, description: "Business performance and evidence-backed profit drivers.", component: FinanceAnalysisPage },
  finance_costs: { analysisOverview: true, description: "Cost flow, margin pressure and evidence-backed cost drivers.", component: FinanceCostsPage },
  finance_cash: { description: "Liquidity, working capital and validated dated cash commitments.", component: FinanceCashPage },
  finance_planning: { description: "Finance planning foundation.", component: FinanceWorkspacePage, props: { section: "planning" } },
  finance_statements: { analysisOverview: true, description: "Finance statements foundation.", component: FinanceWorkspacePage, props: { section: "statements" } },

  guest_ai_overview: {
    description: "Guest AI device, voice runtime, and foundation status overview.",
    component: GuestAiOverviewPage,
    permission: "guest_ai.access",
  },
  guest_ai_devices: {
    description: "Canonical ownership view for Guest AI devices and local device health.",
    component: GuestAiDevicesPage,
    permission: "guest_ai.access",
  },
  guest_ai_interactions: {
    description: "Privacy-first interaction domain with no persisted guest conversation history.",
    component: GuestAiInteractionsPage,
    permission: "guest_ai.access",
  },
  guest_ai_studio: {
    description: "Current bounded Guest AI runtime configuration and provider status.",
    component: GuestAiStudioPage,
    permission: "guest_ai.access",
  },
  guest_ai_developer: {
    description: "Developer-only Guest AI device, voice, and protocol diagnostics console.",
    component: GuestAiDeveloperPage,
    permission: "guest_ai.developer",
  },
  dashboard: { analysisOverview: true,
    description: "Monthly HQ management overview for outlet health, alerts, operations and team moments.",
    component: DashboardOverviewPage,
  },
  "sp-dashboard": { analysisOverview: true,
    description: "Detailed sales and purchase operational analytics dashboard.",
    component: SPDashboardPage,
    permission: "dashboard.view",
  },
  "sales-input": {
    description: "Manual monthly sales entry by outlet and structured channel.",
    component: SalesInputPage,
  },
  "sales-comparison": {
    description: "Modern Jan-Dec sales comparison with totals and previous-period variance.",
    component: SalesComparisonPage,
  },
  "sales-channels": {
    description: "Manage structured sales channels used by sales input and analytics.",
    component: SettingsPage,
    props: { initialTab: "channels", settingsMode: "sales-channels" },
  },
  "tax-settings": {
    description: "Manage outlet-level tax configuration history with effective dates.",
    component: SettingsPage,
    props: { initialTab: "tax", settingsMode: "tax" },
  },
  "purchase-input": {
    description: "Record monthly supplier purchases by outlet.",
    component: PurchaseInputPage,
  },
  "purchase-comparison": {
    description: "Supplier and category purchase comparison with abnormal cell highlighting.",
    component: PurchaseComparisonPage,
  },
  suppliers: {
    description: "Supplier master data used by purchase records through supplier_id.",
    component: SupplierManagementPage,
  },
  "purchase-categories": {
    description: "Manage structured supplier categories used by suppliers and imports.",
    component: SettingsPage,
    props: { initialTab: "categories", settingsMode: "purchase-categories" },
  },
  employees: {
    description: "Manage employee profiles, employment data, bank information and optional system login.",
    component: UsersPage,
    props: { peopleMode: "employees" },
  },
  recruitment: { analysisOverview: true,
    description: "Manage openings, applications and interview invitations.",
    component: RecruitmentPage,
    permission: "recruitment.view OR recruitment.manage",
  },
  "legal-entities": {
    description: "Manage legal employing entities referenced by employee records and employment documents.",
    component: LegalEntitiesPage,
    permission: "legal_entities.view",
  },
  payroll: { analysisOverview: true,
    description: "Legal Entity Payroll Profiles, foundation Runs and settings.",
    component: PayrollPage,
    permission: "payroll.view",
  },
  "job-positions": {
    description: "Manage HR job titles used in employee profiles.",
    component: JobPositionsPage,
  },
  departments: {
    description: "Manage company departments for employee grouping.",
    component: DepartmentsPage,
  },
  roles: {
    description: "Manage company roles.",
    component: RolesPage,
  },
  brands: { description: "Shared Platform Brand and Outlet relationships.", component: BrandsPage, permission: "platform_organizations.manage" },
  outlets: {
    description: "Outlet master data used by sales and purchase records through outlet_id.",
    component: OutletManagementPage,
  },
  alerts: { analysisOverview: true,
    description: "Rule-based insight center for abnormal sales and supplier purchase patterns.",
    component: AlertsInsightsPage,
  },
  "outlet-pnl": { analysisOverview: true,
    description: "Yearly management P&L performance by outlet.",
    component: OutletPnlPage,
  },
  reports: {
    description: "Generate outlet-scoped Monthly P&L and Yearly P&L poster previews from the canonical Reporting read contract.",
    component: ReportsPage,
  },
  product_analytics: { analysisOverview: true,
    description: "Monthly POS product sales report upload and product performance analytics.",
    component: ProductAnalyticsPage,
  },
  outlet_duty_roster: {
    description: "Legacy Restaurant roster link resolved to the Crew-owned Duty Roster.",
    component: SharedDutyRosterPage,
    permission: "crew_roster.view",
    props: { ownership: "crew" },
  },
  "operating-expenses": { analysisOverview: true,
    description: "Monthly operating expense input for management P&L.",
    component: OperatingExpensesPage,
  },
  "duty-roster": {
    description: "Legacy Restaurant roster link resolved to the Crew-owned Duty Roster.",
    component: SharedDutyRosterPage,
    permission: "crew_roster.view",
    props: { ownership: "crew" },
  },
  asset_tracking: { analysisOverview: true,
    description: "Track outlet assets, quantities, inspections and movement logs.",
    component: AssetTrackingPage,
  },
  inventory_control: {
    description: "Inventory dashboard for stock health, ordering activity and inventory risks.",
    component: InventoryControlPage,
    permission: "inventory_dashboard.view",
    props: { initialTab: "dashboard" },
  },
  inventory_dashboard: { analysisOverview: true,
    description: "Monitor stock health, ordering activity and inventory risks.",
    component: InventoryControlPage,
    permission: "inventory_dashboard.view",
    props: { initialTab: "dashboard" },
  },
  inventory_master: {
    description: "Create and manage all inventory items used across outlets.",
    component: InventoryControlPage,
    permission: "inventory_master.view",
    props: { initialTab: "master" },
  },
  inventory_par_levels: { analysisOverview: true,
    description: "Bulk manage outlet-specific minimum stock levels.",
    component: InventoryControlPage,
    permission: "inventory_par_levels.view OR inventory_master.view",
    props: { initialTab: "par-levels" },
  },
  inventory_groups: {
    description: "Manage outlet-level stock check groups and frequencies.",
    component: InventoryControlPage,
    permission: "inventory_groups.view",
    props: { initialTab: "groups" },
  },
  inventory_stock_check: { analysisOverview: true,
    description: "Complete scheduled inventory checks by outlet and group.",
    component: InventoryControlPage,
    permission: "inventory_stock_check.view",
    props: { initialTab: "stock-check" },
  },
  inventory_orders: { analysisOverview: true,
    description: "Create draft POs from reviewed stock check suggestions or manual purchase planning.",
    component: InventoryControlPage,
    permission: "inventory_orders.view",
    props: { initialTab: "orders" },
  },
  inventory_movements: { analysisOverview: true,
    description: "Track purchases, transfers, waste, usage and adjustments.",
    component: InventoryControlPage,
    permission: "inventory_movements.view",
    props: { initialTab: "movements" },
  },
  inventory_waste: { analysisOverview: true,
    description: "Record spoilage, expiry, damaged inventory and kitchen wastage.",
    component: InventoryControlPage,
    permission: "inventory_waste.view",
    props: { initialTab: "waste" },
  },
  inventory_recipes: {
    description: "Link menu items to ingredients and estimate consumption.",
    component: InventoryControlPage,
    permission: "inventory_recipes.view",
    props: { initialTab: "recipes" },
  },
  recipe_intelligence: { analysisOverview: true,
    description: "Analyze recipe profit, mapped product performance, and ingredient demand.",
    component: InventoryControlPage,
    permission: "recipe_intelligence.view",
    props: { initialTab: "recipe-intelligence" },
  },
  "data-health": { analysisOverview: true,
    description: "Month lock, completeness checks and data freshness controls.",
    component: DataHealthPage,
  },
  transactional_email: { component: TransactionalEmailPage, permission: "audit_logs.view", description: "Operational email and Auth delivery monitoring." },
  "audit-logs": {
    description: "Review authentication, access, employee and operational audit events.",
    component: AuditLogsPage,
  },
  factory_label_management: { component: FactoryWorkspacePage, permission: "factory_finished_goods.view", props: { initialTab: "label-management" }, description: "Factory label content, templates and print bridges." },
  factory_dashboard: { analysisOverview: true,
    description: "Factory operations dashboard for production, warehouse and raw material readiness.",
    component: FactoryWorkspacePage,
    permission: "factory_dashboard.view",
    props: { initialTab: "dashboard" },
  },
  factory_job_orders: { analysisOverview: true,
    description: "Monitor released, in-progress and completed Factory production work.",
    component: FactoryWorkspacePage,
    permission: "factory_job_orders.view",
    props: { initialTab: "production-overview" },
  },
  factory_job_order_records: { analysisOverview: true,
    description: "Create, manage and review Factory production job orders.",
    component: FactoryWorkspacePage,
    permission: "factory_job_orders.view",
    props: { initialTab: "job-orders" },
  },
  factory_raw_receiving: { analysisOverview: true,
    description: "Record supplier deliveries into factory raw material stock.",
    component: FactoryWorkspacePage,
    permission: "factory_raw_receiving.view",
    props: { initialTab: "raw-receiving" },
  },
  factory_raw_inventory: { analysisOverview: true,
    description: "Manage raw material master data and monitor factory raw material balances.",
    component: FactoryWorkspacePage,
    permission: "factory_raw_inventory.view",
    props: { initialTab: "raw-inventory" },
  },
  factory_raw_movements: { analysisOverview: true,
    description: "View raw material stock movement history from receiving, production and stock checks.",
    component: FactoryWorkspacePage,
    permission: "factory_raw_movements.view",
    props: { initialTab: "raw-movements" },
  },
  factory_raw_stock_check: { analysisOverview: true,
    description: "Count factory raw material stock, review variance and approve controlled adjustments.",
    component: FactoryWorkspacePage,
    permission: "factory_raw_stock_check.view",
    props: { initialTab: "raw-stock-check" },
  },
  factory_production: { analysisOverview: true,
    description: "Execute production jobs, capture actual material usage and stock in finished goods.",
    component: FactoryWorkspacePage,
    permission: "factory_production.view",
    props: { initialTab: "production" },
  },
  factory_production_reports: { analysisOverview: true,
    description: "Review read-only factory production, material usage, yield, costing and stock movement reports.",
    component: FactoryWorkspacePage,
    permission: "factory_production_reports.view",
    props: { initialTab: "reports" },
  },
  factory_batch_traceability: { analysisOverview: true,
    description: "Trace production batches across job order, raw material usage, QC and finished goods stock-in.",
    component: FactoryWorkspacePage,
    permission: "factory_batch_traceability.view",
    props: { initialTab: "batch-traceability" },
  },
  factory_finished_goods: { analysisOverview: true,
    description: "Review finished goods SKU balances, production history, batches and movement activity.",
    component: FactoryWorkspacePage,
    permission: "factory_finished_goods.view",
    props: { initialTab: "finished-goods" },
  },
  factory_production_planning: { analysisOverview: true,
    description: "Monitor finished goods stock against par levels and create production job orders.",
    component: FactoryWorkspacePage,
    permission: "factory_production_planning.view",
    props: { initialTab: "production-planning" },
  },
  factory_finished_goods_dispatch: { analysisOverview: true,
    description: "Record outbound finished goods dispatches and finished goods stock-out movement.",
    component: FactoryWorkspacePage,
    permission: "factory_finished_goods_dispatch.view",
    props: { initialTab: "finished-goods-dispatch" },
  },
  factory_product_movements: { analysisOverview: true,
    description: "Review read-only finished goods stock movement history.",
    component: FactoryWorkspacePage,
    permission: "factory_product_movements.view",
    props: { initialTab: "product-movements" },
  },
  factory_product_stock_check: { analysisOverview: true,
    description: "Count finished goods stock, review variance and approve controlled adjustments.",
    component: FactoryWorkspacePage,
    permission: "factory_product_stock_check.view",
    props: { initialTab: "product-stock-check" },
  },
  factory_internal_transfer: { analysisOverview: true,
    description: "Move exact Factory Raw Material or Finished Good batches between storage Locations.",
    component: FactoryWorkspacePage,
    permission: "factory_internal_transfer.view",
    props: { initialTab: "internal-transfer" },
  },
  factory_mesti_cleaning: { analysisOverview: true,
    description: "Complete and verify MeSTI Cleaning of Area requirements with monthly compliance history.",
    component: FactoryWorkspacePage,
    permission: "factory_mesti_cleaning.view",
    props: { initialTab: "mesti-cleaning" },
  },
  factory_mesti_equipment_cleaning: { analysisOverview: true,
    description: "Complete and verify scheduled and after-operation MeSTI equipment cleaning.",
    component: FactoryWorkspacePage,
    permission: "factory_mesti_equipment_cleaning.view",
    props: { initialTab: "mesti-equipment-cleaning" },
  },
  factory_mesti_calibration: { analysisOverview: true,
    description: "Schedule, record and verify Factory equipment calibration.",
    component: FactoryWorkspacePage,
    permission: "factory_mesti_calibration.view",
    props: { initialTab: "mesti-calibration" },
  },
  factory_mesti_finished_product_storage_control: { analysisOverview: true,
    description: "Read-only MeSTI projection of completed Production Finished Goods storage evidence.",
    component: FactoryWorkspacePage,
    permission: "factory_mesti_cleaning.view",
    props: { initialTab: "mesti-finished-product-storage-control" },
  },
  factory_mesti_health_declaration: {
    component: FactoryWorkspacePage,
    permission: "factory_mesti_health_declaration.view",
    props: { initialTab: "mesti-health-declaration" },
  },
  factory_mesti_operator_hygiene: { component: FactoryWorkspacePage, permission: "factory_mesti_operator_hygiene.view", props: { initialTab: "mesti-operator-hygiene" } },
  factory_mesti_waste_disposal: { analysisOverview: true, component: FactoryWorkspacePage, permission: "factory_mesti_waste_disposal.view", props: { initialTab: "mesti-waste-disposal" } },
  factory_mesti_raw_material_control: { analysisOverview: true, component: FactoryWorkspacePage, permission: "factory_raw_receiving.view", props: { initialTab: "mesti-raw-material-control" } },
  factory_mesti_food_processing_control: { analysisOverview: true, component: FactoryWorkspacePage, permission: "factory_production.view", props: { initialTab: "mesti-food-processing-control" } },
  factory_agentship_overview: { analysisOverview: true, component: FactoryWorkspacePage, permission: "factory_agents.view", props: { initialTab: "agentship-overview" } },
  factory_agents: { component: FactoryWorkspacePage, permission: "factory_agents.view", props: { initialTab: "agents" } },
  factory_agentship_orders: { analysisOverview: true, component: FactoryWorkspacePage, permission: "factory_agents.view", props: { initialTab: "agentship-orders" } },
  factory_agentship_consignment: { analysisOverview: true, component: FactoryWorkspacePage, permission: "factory_agents.view", props: { initialTab: "agentship-consignment" } },
  factory_agentship_settlements: { analysisOverview: true, component: FactoryWorkspacePage, permission: "factory_agents.view", props: { initialTab: "agentship-settlements" } },
  factory_agent_programme: { component: FactoryWorkspacePage, permission: "factory_agent_programme.view OR factory_agents.view", props: { initialTab: "agent-programme" } },
  factory_product_feedback: { component: FactoryWorkspacePage, permission: "factory_product_feedback.view", props: { initialTab: "product-feedback" } },
  factory_petty_cash: {
    description: "Manage the Factory physical-cash ledger, draft transactions and posted corrections.",
    component: FactoryWorkspacePage,
    permission: "factory_petty_cash.view",
    props: { initialTab: "petty-cash" },
  },
  factory_product_recipes: {
    description: "Manage standard raw material BOMs for Finished Goods production defaults.",
    component: FactoryWorkspacePage,
    permission: "factory_product_recipes.view",
    props: { initialTab: "product-recipes" },
  },
  factory_production_sop: { analysisOverview: true,
    description: "Manage standard production SOP steps and QC checkpoint references by product.",
    component: FactoryWorkspacePage,
    permission: "factory_production_sop.view OR factory_production_sop.create OR factory_production_sop.edit OR factory_production_sop.manage",
    props: { initialTab: "production-sop" },
  },
  factory_equipment: { analysisOverview: true,
    description: "Manage canonical Factory equipment and actual production-use evidence.",
    component: FactoryWorkspacePage,
    permission: "factory_equipment.view OR factory_equipment.create OR factory_equipment.edit OR factory_equipment.manage",
    props: { initialTab: "equipment" },
  },
  factory_audit_logs: {
    description: "Review read-only Factory module audit events and document changes.",
    component: FactoryWorkspacePage,
    permission: "factory_audit_logs.view",
    props: { initialTab: "audit-logs" },
  },
  factory_storage_locations: {
    description: "Manage Factory Locations and storage eligibility for stock workflows.",
    component: FactoryWorkspacePage,
    permission: "factory_storage_locations.view",
    props: { initialTab: "storage-locations" },
  },
  factory_suppliers: {
    description: "Manage Factory supplier master data used by raw material receiving.",
    component: FactoryWorkspacePage,
    permission: "factory_suppliers.view",
    props: { initialTab: "suppliers" },
  },
  factory_customers: {
    description: "Manage Factory customer and destination master data used by finished goods dispatch.",
    component: FactoryWorkspacePage,
    permission: "factory_customers.view",
    props: { initialTab: "customers" },
  },
  crew_dashboard: { analysisOverview: true,
    description: "Crew mobile access and workforce foundation overview.",
    component: CrewWorkspacePage,
    permission: "crew_dashboard.view",
  },
  crew_employees: {
    description: "Manage employee Crew mobile access and one-time passcodes.",
    component: CrewWorkspacePage,
    permission: "crew_employees.view",
    props: { initialTab: "employees" },
  },
  employee_compliance: { analysisOverview: true,
    description: "Review Food Handler Certificate and Typhoid Injection records, verification and expiry state.",
    component: EmployeeCompliancePage,
    permission: "employee_compliance.view",
  },
  crew_attendance: { analysisOverview: true,
    description: "Review Crew mobile attendance history.",
    component: CrewAttendanceAdminPage,
    permission: "crew_attendance.view",
  },
  crew_roster: { analysisOverview: true,
    description: "Plan and publish the shared outlet Duty Roster from Crew Workforce.",
    component: SharedDutyRosterPage,
    permission: "crew_roster.view",
    props: { ownership: "crew" },
  },
  crew_leave: { analysisOverview: true,
    description: "Review employee leave requests with roster context and controlled approval projections.",
    component: CrewLeaveAdminPage,
    permission: "crew_leave.view",
  },
  crew_operations: { analysisOverview: true,
    description: "Create, schedule, assign and review unified outlet Tasks.",
    component: CrewOperationsAdminPage,
    permission: "crew_operations.view",
    props: {},
  },
  crew_cash_checkout: { analysisOverview: true,
    description: "Reconcile outlet cash and review the linked Cash Deposit ledger.",
    component: CrewCashCheckoutAdminPage,
    permission: "crew_cash_checkout.view OR crew_cash_deposit.view",
  },
  crew_operation_templates: {
    description: "Compatibility route for the unified Crew Tasks workspace.",
    component: CrewOperationsAdminPage,
    permission: "crew_operations.view",
    props: {},
  },
  crew_learning: {
    description: "Configure mandatory outlet onboarding and review Crew progress.",
    component: CrewLearningAdminResetPage,
    permission: "crew_learning.view OR crew_learning.manage",
    props: { initialTab: "onboarding" },
  },
  crew_progress: {
    description: "Compatibility route for outlet onboarding progress.",
    component: CrewLearningAdminResetPage,
    permission: "crew_learning.view OR crew_learning.manage",
    props: { initialTab: "onboarding" },
  },
  crew_sop_library: { analysisOverview: true,
    description: "Maintain versioned Crew SOPs and acknowledgement content.",
    component: CrewSopLibraryPage,
    permission: "crew_sop_library.view",
  },
  crew_growth: { analysisOverview: true,
    description: "Monitor outlet skill coverage and Crew certification readiness.",
    component: CrewGrowthAdminPage,
    permission: "crew_growth.view",
    props: { initialTab: "overview" },
  },
  crew_growth_skills: {
    description: "Maintain outlet-scoped Crew skills and certification requirements.",
    component: CrewGrowthAdminPage,
    permission: "crew_growth.view",
    props: { initialTab: "skills" },
  },
  crew_growth_people: {
    description: "Compatibility route for the unified Growth Overview.",
    component: CrewGrowthAdminPage,
    permission: "crew_growth.view",
    props: { initialTab: "overview" },
  },
  crew_growth_reviews: {
    description: "Compatibility route for integrated Growth Overview certification review.",
    component: CrewGrowthAdminPage,
    permission: "crew_growth.view",
    props: { initialTab: "overview" },
  },
  crew_performance: { analysisOverview: true,
    description: "Review explainable monthly Crew performance and evidence.",
    component: CrewPerformanceAdminPage,
    permission: "crew_performance.view",
    props: { initialTab: "overview" },
  },
  crew_performance_reviews: {
    description: "Compatibility route for the unified Performance Overview Review Queue.",
    component: CrewPerformanceAdminPage,
    permission: "crew_performance.review",
    props: { initialTab: "overview" },
  },
  crew_customer_feedback: { analysisOverview: true,
    description: "Review outlet-bound guest feedback and audited scoring exclusions.",
    component: CrewPerformanceAdminPage,
    permission: "crew_feedback.view",
    props: { initialTab: "feedback" },
  },
  crew_google_reviews: {
    description: "Read and synchronize outlet Google Reviews and manage confirmed owner replies.",
    component: CrewGoogleReviewsAdminPage,
    permission: "crew_google_reviews.view",
  },
  crew_team_review: { analysisOverview: true,
    description: "Review monthly teammate evidence and Admin fallback decisions.",
    component: CrewTeamReviewAdminPage,
    permission: "crew_performance.review",
  },
  crew_reward: {
    description: "Manage transparent outlet monthly Reward Pools and Crew payouts.",
    component: CrewRewardAdminPage,
    permission: "crew_reward.view",
    props: { initialTab: "overview" },
  },
  crew_reward_cycles: {
    description: "Compatibility route for unified Reward Overview Campaign history.",
    component: CrewRewardAdminPage,
    permission: "crew_reward.view",
    props: {},
  },
};

export const salesPurchaseRoutes = moduleRegistry.filter((module) => module.routable !== false).map((module) => {
  const details = routeDetails[module.id] ?? {};
  return {
    id: module.id,
    label: module.label,
    eyebrow: module.section,
    analysisOverview: details.analysisOverview === true,
    description: details.description ?? `${module.label} workspace.`,
    component: details.component ?? ModulePlaceholderPage,
    permission: details.permission ?? module.readPermission ?? viewPermission(module.id),
    props: {
      moduleId: module.id,
      moduleLabel: module.label,
      moduleSection: module.section,
      ...(details.props ?? {}),
    },
  };
});

export const sidebarSections = getSidebarSections();
