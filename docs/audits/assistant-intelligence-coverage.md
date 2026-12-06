# FeedX Assistant intelligence coverage

Canonical Staging AI Access snapshot at 2026-12-06T13:21:39.564Z. The source is the current module registry, existing Assistant READ contracts, reviewed coverage boundaries and policy flags. Regenerate with `node scripts/assistantIntelligenceCoverage.mjs policy.json` using only `as_of` and an array of enabled READ identifiers in `enabled`.

The inventory contains 137 modules and 110 READs. 86 READs are enabled and 24 are disabled or unset. 105 modules own a read, 11 consume shared reads, 15 have no applicable read connected to their surface and 6 are out of scope. 95 modules have an enabled path, 63 have an enabled metric declaration and 40 participate in an enabled relationship across modules.

Each enabled operation passed exact discovery against the supplied policy with its required human permissions assumed. Operation names omit the `read_` prefix. Every route still requires current permission, source authorization, scope and available data. An enabled path is not a live-answer certification. Disabled and unset routes grant no access. Guest AI stays isolated. Measured means at least one owner-defined field with units and meaning. Analysis means a declared analytical relationship or metric with specific prerequisites. The linked-module column shows available paths in either direction. A link permits investigating a relationship subject to its declared join conditions. It cannot establish causation or complete coverage. Workflow indicates release guidance, distinct from a published source or live record.

| Workspace | Module | Binding | Discoverable READs with data path | Semantic coverage | Linked modules | Required permissions by operation | Disabled or unset | Boundary where no READ exists |
|---|---|---|---|---|---|---|---|---|
| hr | employee_disciplinary | owner | employee_notice_status | 1 measured, workflow | — | employee_disciplinary.view | — |  |
| hr | employee_employment_documents | owner | employment_document_status | 1 measured, workflow | — | employee_employment_documents.view | — |  |
| hr | employment_contract_templates | owner | published_contract_templates | published source, workflow | — | employment_contract_templates.view | — |  |
| hr | hr_dashboard | owner | — | — | — | — | workforce_distribution, payroll_run_status |  |
| platform | platform_organizations | owner | — | — | — | — | platform_team_access |  |
| marketing | marketing_overview | owner | marketing_overview | workflow | — | marketing_overview.view | — |  |
| marketing | marketing_planner | owner | marketing_plan | 1 measured, workflow | — | marketing_planner.view | — |  |
| marketing | marketing_planning_insights | shared | marketing_plan | 1 measured, workflow | — | marketing_planner.view | — |  |
| marketing | marketing_calendar | owner | marketing_calendar | workflow | — | marketing_calendar.view | — |  |
| marketing | marketing_media | owner | marketing_media | workflow | — | marketing_content.view | — |  |
| marketing | marketing_inbox | owner | marketing_inbox_metrics | workflow | marketing_analytics | marketing_inbox.view | — |  |
| platform | platform_customers | owner | — | — | — | — | brand_customer_directory |  |
| marketing | marketing_audience | owner | marketing_audiences | 1 measured, workflow | — | marketing_audience.view | — |  |
| marketing | marketing_whatsapp_chat | owner | marketing_whatsapp_metrics | workflow | — | marketing_inbox.view | — |  |
| marketing | marketing_whatsapp_templates | unavailable | — | — | — | — | — | The actual canonical template read decrypts provider credentials, verifies current WABA/generation and is limited to explicit Staging test/configuration authority. A general persisted template read does not exist. Reusing unrelated provider credentials or implying general template access is not authorized. |
| marketing | marketing_campaigns | owner | marketing_campaigns | 1 measured, workflow | marketing_analytics | marketing_campaigns.view | — |  |
| marketing | marketing_whatsapp_workflows | owner | marketing_workflows | 1 measured, workflow | — | marketing_campaigns.view | — |  |
| marketing | marketing_creators | owner | marketing_creator_posts | 1 measured, workflow | — | marketing_creators.view | — |  |
| marketing | marketing_analytics | owner | marketing_social_performance | 1 measured, workflow, analysis | marketing_campaigns, marketing_connections, marketing_inbox | marketing_analytics.view | — |  |
| marketing | marketing_ads | owner | — | — | — | — | marketing_ads_evidence |  |
| marketing | marketing_connections | owner | marketing_connection_health | 1 measured, workflow | marketing_analytics | marketing_settings.view | — |  |
| marketing | marketing_knowledge | owner | marketing_knowledge_sources | published source, workflow | — | marketing_settings.view, marketing_inbox.view | — |  |
| marketing | marketing_faq | owner | marketing_usable_faq | published source, workflow | — | marketing_inbox.view | — |  |
| finance | finance_overview | owner | operational_financials | 1 measured, workflow, analysis | inventory_stock_check, operating-expenses, purchase-input, sales-input | reports.view | — |  |
| finance | finance_analysis | shared | operational_financials | 1 measured, workflow, analysis | inventory_stock_check, operating-expenses, purchase-input, sales-input | reports.view | — |  |
| finance | finance_costs | shared | operational_financials | 1 measured, workflow, analysis | inventory_stock_check, operating-expenses, purchase-input, sales-input | reports.view | — |  |
| finance | finance_cash | unavailable | — | — | — | — | — | Operational revenue and expenses do not establish liquidity, commitments or cash balances. Validated accounting evidence and its authorized AI read are required. |
| finance | finance_planning | unavailable | — | — | — | — | — | Forecasting, scenarios and capital allocation require a validated baseline, assumptions and approved model; monthly historical figures are not forecasts. |
| finance | finance_data_sources | owner | — | — | — | — | accounting_source_health |  |
| finance | finance_statements | shared | operational_financials | 1 measured, workflow, analysis | inventory_stock_check, operating-expenses, purchase-input, sales-input | reports.view | — |  |
| guest_ai | guest_ai_overview | unavailable | — | — | — | — | — | No approved Native Assistant cross-boundary read exists. Local serial snapshots and prototype interactions are not FeedX business evidence. |
| guest_ai | guest_ai_devices | unavailable | — | — | — | — | — | No approved Native Assistant cross-boundary read exists. Local serial snapshots and prototype interactions are not FeedX business evidence. |
| guest_ai | guest_ai_interactions | unavailable | — | — | — | — | — | No approved Native Assistant cross-boundary read exists. Local serial snapshots and prototype interactions are not FeedX business evidence. |
| guest_ai | guest_ai_studio | unavailable | — | — | — | — | — | No approved Native Assistant cross-boundary read exists. Local serial snapshots and prototype interactions are not FeedX business evidence. |
| guest_ai | guest_ai_developer | unavailable | — | — | — | — | — | No approved Native Assistant cross-boundary read exists. Local serial snapshots and prototype interactions are not FeedX business evidence. |
| restaurant | dashboard | shared | operational_financials | 1 measured, workflow, analysis | inventory_stock_check, operating-expenses, purchase-input, sales-input | reports.view | — |  |
| restaurant | outlet-pnl | shared | operational_financials | 1 measured, workflow, analysis | inventory_stock_check, operating-expenses, purchase-input, sales-input | reports.view | — |  |
| restaurant | reports | owner | reporting_product_sales | workflow | — | reports.view | — |  |
| restaurant | sp-dashboard | shared | operational_financials | 1 measured, workflow, analysis | inventory_stock_check, operating-expenses, purchase-input, sales-input | reports.view | — |  |
| restaurant | product_analytics | shared | reporting_product_sales | workflow | — | reports.view | — |  |
| restaurant | sales-input | owner | sales_records | 1 measured, workflow, analysis | finance_overview | sales_input.view | — |  |
| restaurant | sales-comparison | owner | — | — | — | — | sales_comparison |  |
| restaurant | sales-channels | owner | sales_channels | 1 measured, workflow | — | sales_channels.view | — |  |
| restaurant | tax-settings | owner | outlet_tax_policy | workflow | — | tax_settings.view | — |  |
| restaurant | purchase-input | owner | purchase_records | 1 measured, workflow, analysis | finance_overview, purchase-comparison | purchase_input.view | — |  |
| restaurant | purchase-comparison | owner | purchase_comparison | 1 measured, workflow | purchase-input | purchase_comparison.view, sales_input.view, purchase_input.view, sales_channels.view, suppliers.view, tax_settings.view, operating_expenses.view | — |  |
| restaurant | suppliers | owner | supplier_directory | 1 measured, workflow | — | suppliers.view | — |  |
| restaurant | purchase-categories | owner | purchase_categories | 1 measured, workflow | — | purchase_categories.view | — |  |
| hr | employees | owner | employee_directory, employee_assignment | 1 measured, workflow, analysis | crew_attendance, crew_leave, crew_roster, recruitment | employees.view | workforce_distribution |  |
| hr | recruitment | owner | recruitment_openings | 1 measured, workflow | employees | recruitment.view | — |  |
| hr | legal-entities | owner | legal_entities | 1 measured, workflow | — | legal_entities.view | — |  |
| hr | payroll | owner | payroll_holiday_policy | published source, workflow | — | payroll.view | — |  |
| hr | employee_compliance | owner | employee_compliance | workflow | crew_operations | employee_compliance.view | — |  |
| hr | job-positions | owner | job_positions | workflow | — | job_positions.view | — |  |
| hr | departments | owner | departments | workflow | — | departments.view | — |  |
| platform | roles | owner | — | — | — | — | role_directory |  |
| restaurant | operating-expenses | owner | operating_expenses | 1 measured, workflow | finance_overview | operating_expenses.view | — |  |
| restaurant | asset_tracking | owner | asset_catalogue | 1 measured, workflow | inventory_dashboard | asset_tracking.view | — |  |
| restaurant | inventory_dashboard | owner | inventory_stock_evidence | 1 measured, workflow, analysis | asset_tracking, inventory_movements, inventory_orders, inventory_waste | inventory_dashboard.view | — |  |
| restaurant | inventory_master | owner | inventory_items | 1 measured, workflow | — | inventory_master.view | — |  |
| restaurant | inventory_par_levels | owner | inventory_par_levels | 1 measured, workflow | — | inventory_par_levels.view | — |  |
| restaurant | inventory_groups | owner | inventory_check_groups | 1 measured, workflow | — | inventory_groups.view | — |  |
| restaurant | inventory_stock_check | owner | inventory_checks | 1 measured, workflow, analysis | finance_overview | inventory_stock_check.view | — |  |
| restaurant | inventory_orders | owner | inventory_orders | 1 measured, workflow | inventory_dashboard | inventory_orders.view | — |  |
| restaurant | inventory_movements | owner | inventory_movements | 1 measured, workflow | inventory_dashboard | inventory_movements.view | — |  |
| restaurant | inventory_waste | owner | inventory_waste | 1 measured, workflow | inventory_dashboard | inventory_waste.view | — |  |
| restaurant | inventory_recipes | owner | inventory_recipe_catalogue | 1 measured, workflow | — | inventory_recipes.view | — |  |
| restaurant | recipe_intelligence | owner | — | — | — | — | recipe_ingredients |  |
| platform | brands | owner | — | — | — | — | platform_brands |  |
| platform | external_agents | out of scope | — | — | — | — | — | It is not an independent business-data read. External Agent identities, grants and MCP operations never become Native Assistant access. |
| restaurant | outlets | owner | outlet_directory | 1 measured, workflow | — | outlets.view | — |  |
| restaurant | alerts | owner | — | — | — | — | restaurant_alerts |  |
| restaurant | data-health | owner | — | — | — | — | restaurant_data_health |  |
| platform | audit-logs | owner | — | — | — | — | audit_event_metadata |  |
| platform | transactional_email | out of scope | — | — | — | — | — | Operational mail monitoring grants no Assistant access to account diagnostics or delivery records. |
| factory | factory_dashboard | shared | factory_operational_pipeline | workflow | factory_product_recipes, factory_raw_inventory | factory_job_orders.view | — |  |
| factory | factory_production_planning | shared | factory_operational_pipeline | workflow | factory_product_recipes, factory_raw_inventory | factory_job_orders.view | — |  |
| factory | factory_job_orders | owner | factory_operational_pipeline | workflow | factory_product_recipes, factory_raw_inventory | factory_job_orders.view | — |  |
| factory | factory_job_order_records | owner | factory_job_summary | 1 measured, workflow | factory_product_recipes, factory_production, factory_raw_inventory | factory_job_orders.view | — |  |
| factory | factory_production | owner | factory_production_records | 1 measured, workflow, analysis | factory_job_order_records, factory_mesti_finished_product_storage_control, factory_mesti_food_processing_control | factory_production.view | — |  |
| factory | factory_production_reports | owner | factory_production_summary | workflow | — | factory_production_reports.view | — |  |
| factory | factory_batch_traceability | owner | — | — | — | — | factory_batch_lineage |  |
| factory | factory_finished_goods | owner | factory_finished_goods | 1 measured, workflow | — | factory_finished_goods.view | — |  |
| factory | factory_finished_goods_dispatch | owner | factory_dispatch_summary | 1 measured, workflow | — | factory_finished_goods_dispatch.view | — |  |
| factory | factory_product_movements | owner | factory_product_movements | 1 measured, workflow | — | factory_product_movements.view | — |  |
| factory | factory_product_stock_check | owner | factory_product_checks | 1 measured, workflow | — | factory_product_stock_check.view | — |  |
| factory | factory_internal_transfer | owner | factory_transfers | workflow | — | factory_internal_transfer.view | — |  |
| factory | factory_raw_receiving | owner | factory_receiving_summary | workflow | — | factory_raw_receiving.view | — |  |
| factory | factory_raw_inventory | owner | factory_raw_catalogue | 1 measured, workflow, analysis | factory_job_order_records, factory_job_orders, factory_product_recipes, factory_raw_movements | factory_raw_inventory.view | — |  |
| factory | factory_raw_movements | owner | factory_raw_movements | 1 measured, workflow, analysis | factory_product_recipes, factory_raw_inventory | factory_raw_movements.view | — |  |
| factory | factory_raw_stock_check | owner | factory_raw_checks | 1 measured, workflow | — | factory_raw_stock_check.view | — |  |
| factory | factory_agentship_overview | unavailable | — | — | — | — | — | Programme activity, revenue and outstanding balances use the permission-checked Factory Agentship overview. |
| factory | factory_agents | unavailable | — | — | — | — | — | Agent applications, private profiles, agreements and lifecycle decisions are reserved for the permission-checked Agents workflow. |
| factory | factory_agentship_orders | unavailable | — | — | — | — | — | Agent orders, customer details, payments and fulfilment use the permission-checked Factory Agentship Orders workflow. |
| factory | factory_agentship_consignment | unavailable | — | — | — | — | — | Agent stock custody, sales confirmation and adjustments use the permission-checked Factory Agentship Consignment workflow. |
| platform | payment_integrations | out of scope | — | — | — | — | — | Payments monitoring, merchant configuration, credentials and provider reconciliation are outside Native Assistant access. |
| factory | factory_agentship_settlements | unavailable | — | — | — | — | — | Consignment settlements, rebates, commissions and payment evidence use the permission-checked Factory Agentship Settlements workflow. |
| factory | factory_agent_programme | unavailable | — | — | — | — | — | Agent Programme settings and price previews use the permission-checked Factory Admin interface. Phase 1 exposes no Assistant read or action. |
| factory | factory_mesti_cleaning | owner | factory_cleaning_methods | published source, workflow | — | factory_mesti_cleaning.view | — |  |
| factory | factory_mesti_equipment_cleaning | owner | factory_equipment_cleaning_requirements | 1 measured, workflow | — | factory_mesti_equipment_cleaning.view | — |  |
| factory | factory_mesti_calibration | owner | factory_calibration | 1 measured, workflow | — | factory_mesti_calibration.view | — |  |
| factory | factory_mesti_finished_product_storage_control | owner | factory_storage_control | 1 measured, workflow | factory_production | factory_mesti_cleaning.view | — |  |
| factory | factory_mesti_health_declaration | owner | — | — | — | — | factory_health_register |  |
| factory | factory_mesti_operator_hygiene | owner | — | — | — | — | factory_hygiene_register |  |
| factory | factory_mesti_waste_disposal | owner | — | — | — | — | factory_waste_disposal |  |
| factory | factory_mesti_raw_material_control | owner | — | — | — | — | factory_raw_control_standards, factory_raw_control_evidence |  |
| factory | factory_mesti_food_processing_control | owner | factory_processing_control | 1 measured, workflow | factory_production | factory_production.view | — |  |
| factory | factory_product_feedback | owner | factory_feedback_campaigns | 1 measured, workflow | — | factory_product_feedback.view | — |  |
| factory | factory_petty_cash | owner | factory_cash | workflow | — | factory_petty_cash.view | — |  |
| factory | factory_product_recipes | owner | factory_recipe_versions | 1 measured, workflow, analysis | factory_job_order_records, factory_job_orders, factory_raw_inventory, factory_raw_movements | factory_product_recipes.view | — |  |
| factory | factory_production_sop | owner | factory_sop_versions | published source, workflow | — | factory_production_sop.view | — |  |
| factory | factory_equipment | owner | factory_equipment | 1 measured, workflow | — | factory_equipment.view | — |  |
| factory | factory_label_management | owner | factory_label_configuration | workflow | — | factory_finished_goods.view | — |  |
| factory | factory_audit_logs | owner | — | — | — | — | factory_audit_events |  |
| factory | factory_storage_locations | owner | factory_locations | 1 measured, workflow | — | factory_storage_locations.view | — |  |
| factory | factory_suppliers | owner | factory_suppliers | 1 measured, workflow | — | factory_suppliers.view | — |  |
| factory | factory_customers | owner | factory_customers | 1 measured, workflow | — | factory_customers.view | — |  |
| crew | crew_dashboard | owner | — | — | — | — | crew_daily_brief |  |
| crew | crew_employees | owner | crew_access_status | workflow | — | crew_employees.view | — |  |
| crew | crew_attendance | owner | crew_attendance | workflow | employees | crew_attendance.view | — |  |
| crew | crew_roster | owner | crew_roster | 1 measured, workflow | employees | crew_roster.view | — |  |
| crew | crew_leave | owner | crew_leave | 1 measured, workflow | employees | crew_leave.view | — |  |
| crew | crew_operations | owner | crew_task_snapshot | 1 measured, workflow, analysis | crew_customer_feedback, crew_sop_library, employee_compliance | crew_operations.view | — |  |
| crew | crew_cash_checkout | owner | crew_cash_checkouts | workflow | — | crew_cash_checkout.view | — |  |
| crew | crew_cash_deposit | owner | crew_cash_ledger | workflow | — | crew_cash_deposit.view | — |  |
| crew | crew_learning | owner | — | — | — | — | crew_onboarding_progress, crew_onboarding_catalogue |  |
| crew | crew_sop_library | owner | crew_sop_catalogue, crew_published_sop | 1 measured, published source, workflow | crew_operations | crew_sop_library.view | — |  |
| crew | crew_growth | owner | crew_skill_requirements | 1 measured, workflow | — | crew_growth.view | — |  |
| crew | crew_growth_skills | shared | crew_skill_requirements | 1 measured, workflow | — | crew_growth.view | — |  |
| crew | crew_performance | owner | — | — | — | — | crew_performance_snapshot |  |
| crew | crew_customer_feedback | owner | crew_feedback_summary | workflow | crew_operations | crew_feedback.view | — |  |
| crew | crew_google_reviews | unavailable | — | — | — | — | — | Native Assistant has no approved projection that preserves the provider cache expiry, outlet scope and reviewer-data restrictions. Customer feedback cannot substitute for Google review metrics. |
| crew | crew_team_review | owner | crew_team_review_summary | workflow | — | crew_performance.review | — |  |
| crew | crew_reward | owner | crew_reward_cycles | workflow | — | crew_reward.view | — |  |
| platform | ai_assistant | out of scope | — | — | — | — | — | Do not add an Assistant tool that recursively reads all conversations. Existing owner-scoped history and explicit recall remain the authority. |
| space_station | space_station | out of scope | — | — | — | — | — | Virtual workspace navigation and simulation have no independent business records. The linked business modules keep their own access controls. |
| platform | operations_network | out of scope | — | — | — | — | — | A visual relationship is not business READ authority. Use each registered domain operation; no independent network-to-business access is implied. |
