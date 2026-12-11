import { readCompleteInventoryRows } from "./inventoryCompleteRead.js";
import { supabase } from "../lib/supabase";
import { applyAdminAssetCreateContract, validateAssetCreateValues } from "../features/sales-purchase/utils/assetCreationContract.js";
import { auditLogService } from "./auditLogService";
import { throwSupabaseError } from "./supabaseError";
import { isImageDataUrl, removeStorageObjectFromPublicUrl, uploadAssetMasterPhotoBundle, uploadOptimizedDataUrl } from "../utils/imageUpload.js";
import { isAssetMaintenanceEligible, normalizeAssetCondition, sortInspectionsNewestFirst } from "../features/sales-purchase/utils/assetReadModel.js";

const categoryBaseFields = "id,name,description,sort_order,is_active,created_at,updated_at";
const categoryFields = "id,name,description,sort_order,is_active,maintenance_enabled,created_at,updated_at";
const assetBaseFields = "id,outlet_id,category_id,name,description,unit,current_quantity,minimum_quantity,status,remark,created_by,updated_by,created_at,updated_at,category:asset_categories(id,name)";
const assetBaseConditionFields = "id,outlet_id,category_id,name,description,condition,unit,current_quantity,minimum_quantity,status,remark,created_by,updated_by,created_at,updated_at,category:asset_categories(id,name)";
const assetFields = "id,outlet_id,category_id,name,description,asset_code,location,purchase_date,warranty_expiry,notes,original_image_url,image_url,thumbnail_url,health_status,last_inspection_at,maintenance_override,condition,unit,current_quantity,minimum_quantity,status,remark,created_by,created_by_employee_id,updated_by,created_at,updated_at,category:asset_categories(id,name,maintenance_enabled)";
const movementFields = "id,asset_id,outlet_id,movement_type,quantity_change,quantity_before,quantity_after,reason,remark,movement_date,created_by,created_by_employee_id,created_at";
const maintenanceFields = "id,asset_id,outlet_id,date,maintenance_type,priority,issue,action_taken,vendor,cost,status,scheduled_date,completed_date,next_service_date,remark,photo_url,created_by,created_at,updated_at";
const inspectionFields = "id,outlet_id,inspection_date,checked_by,checked_by_employee_id,category_scope,status,summary,notes,remark,created_by,current_step,completion_percentage,last_edited_at,last_edited_by,draft_data,auto_saved,created_at,updated_at";
const inspectionItemFields = "id,inspection_id,asset_id,expected_quantity,counted_quantity,expected_qty,counted_qty,difference,condition,condition_status,condition_template_id,evidence_required,evidence_status,remark,created_at,asset:asset_items(id,name,category:asset_categories(id,name))";
const evidenceFields = "id,inspection_item_id,image_url,caption,created_at";
function isDataUrl(value) {
  return isImageDataUrl(value);
}

async function uploadAssetMasterPhotoIfNeeded(asset, userId) {
  if (!asset.master_photo_file) return null;
  const assetKey = asset.id || crypto.randomUUID();
  const version = crypto.randomUUID();
  const pathPrefix = `asset_master/${asset.outlet_id || "outlet"}/${assetKey}/${version}`;
  try {
    return await uploadAssetMasterPhotoBundle(asset.master_photo_file, {
      bucket: "asset-photos",
      pathPrefix,
      crop: asset.master_photo_crop || {},
      metadata: { uploaded_by: userId || "", asset_id: asset.id || "" },
    });
  } catch (error) {
    console.error("[AssetTracking] Asset photo upload failed", error);
    throw new Error(error.message || "Unable to upload asset photo. Please try again.");
  }
}

function masterPhotoUrls(asset = {}) {
  return [...new Set([
    asset.original_image_url,
    asset.image_url,
    asset.thumbnail_url,
    asset.previous_original_image_url,
    asset.previous_image_url,
    asset.previous_thumbnail_url,
  ].filter(Boolean))];
}

async function uploadMaintenancePhotoIfNeeded(record, userId, previousPublicUrl = "") {
  if (!isDataUrl(record.photo_url)) return record.photo_url ?? "";
  const path = `maintenance/${record.outlet_id || "outlet"}/${record.asset_id || "asset"}-${Date.now()}.webp`;
  try {
    const upload = await uploadOptimizedDataUrl(record.photo_url, {
      bucket: "asset-photos",
      path,
      previousPublicUrl,
      metadata: { uploaded_by: userId || "" },
    });
    return upload.publicUrl;
  } catch (error) {
    console.error("[AssetTracking] Maintenance photo upload failed", error);
    throw new Error(error.message || "Unable to upload maintenance photo. Please try again.");
  }
}

async function uploadInspectionEvidenceIfNeeded(evidence, context = {}, userId) {
  if (!isDataUrl(evidence?.image_url)) return evidence?.image_url ?? "";
  const path = `inspection_evidence/${context.outletId || "outlet"}/${context.inspectionId || "inspection"}/${context.assetId || "asset"}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`;
  try {
    const upload = await uploadOptimizedDataUrl(evidence.image_url, {
      bucket: "asset-photos",
      path,
      metadata: { uploaded_by: userId || "" },
    });
    return upload.publicUrl;
  } catch (error) {
    console.error("[AssetTracking] Inspection evidence upload failed", error);
    throw new Error(error.message || "Unable to upload inspection evidence. Please try again.");
  }
}

function mapCategory(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? "",
    sort_order: Number(row.sort_order ?? 0),
    is_active: row.is_active !== false,
    maintenance_enabled: row.maintenance_enabled === true,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function mapAsset(row) {
  const maintenanceOverride = ["inherit", "enabled", "disabled"].includes(row.maintenance_override) ? row.maintenance_override : "inherit";
  const categoryMaintenanceEnabled = row.category?.maintenance_enabled === true;
  return {
    id: row.id,
    outlet_id: row.outlet_id,
    category_id: row.category_id,
    category_name: row.category?.name ?? "",
    maintenance_enabled: categoryMaintenanceEnabled,
    maintenance_override: maintenanceOverride,
    maintenance_allowed: isAssetMaintenanceEligible({ maintenance_override: maintenanceOverride, maintenance_enabled: categoryMaintenanceEnabled }),
    name: row.name,
    description: row.description ?? "",
    asset_code: row.asset_code ?? "",
    location: row.location ?? "",
    purchase_date: row.purchase_date ?? null,
    warranty_expiry: row.warranty_expiry ?? null,
    notes: row.notes ?? "",
    original_image_url: row.original_image_url ?? row.image_url ?? "",
    image_url: row.image_url ?? "",
    thumbnail_url: row.thumbnail_url ?? row.image_url ?? "",
    health_status: row.health_status ?? "healthy",
    last_inspection_at: row.last_inspection_at ?? null,
    condition: normalizeAssetCondition(row.condition ?? (["damaged", "missing", "disposed"].includes(row.status) ? row.status : "healthy")),
    unit: row.unit ?? "unit",
    current_quantity: Number(row.current_quantity ?? 0),
    minimum_quantity: Number(row.minimum_quantity ?? 0),
    status: row.status === "archived" || row.status === "inactive" ? "archived" : "active",
    remark: row.remark ?? "",
    created_by: row.created_by ?? null,
    created_by_employee_id: row.created_by_employee_id ?? null,
    updated_by: row.updated_by ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function isMissingOptionalAssetField(error) {
  const message = String(error?.message || error?.details || "");
  return error?.code === "42703" ||
    error?.code === "PGRST204" ||
    /asset_items\.(original_image_url|image_url|thumbnail_url|health_status|last_inspection_at|condition|maintenance_override|asset_code|location|purchase_date|warranty_expiry|notes|created_by_employee_id)|asset_categories\.maintenance_enabled|'(original_image_url|image_url|thumbnail_url|health_status|last_inspection_at|condition|maintenance_enabled|maintenance_override|asset_code|location|purchase_date|warranty_expiry|notes|created_by_employee_id)' column|column .* does not exist|relationship .*maintenance_enabled/i.test(message);
}

function withoutOptionalAssetFields(payload) {
  const { original_image_url, image_url, thumbnail_url, health_status, last_inspection_at, condition, maintenance_override, asset_code, location, purchase_date, warranty_expiry, notes, created_by_employee_id, ...rest } = payload;
  return rest;
}

function isMissingCategoryMaintenanceField(error) {
  const message = String(error?.message || error?.details || "");
  return error?.code === "42703" ||
    error?.code === "PGRST204" ||
    /asset_categories\.maintenance_enabled|'maintenance_enabled' column|column .*maintenance_enabled.* does not exist/i.test(message);
}

function mapMovement(row) {
  return {
    id: row.id,
    asset_id: row.asset_id,
    outlet_id: row.outlet_id,
    movement_type: row.movement_type,
    quantity_change: Number(row.quantity_change ?? 0),
    quantity_before: Number(row.quantity_before ?? 0),
    quantity_after: Number(row.quantity_after ?? 0),
    reason: row.reason ?? "",
    remark: row.remark ?? "",
    movement_date: row.movement_date,
    created_by: row.created_by ?? null,
    created_by_employee_id: row.created_by_employee_id ?? null,
    created_at: row.created_at,
  };
}

function mapMaintenanceRecord(row) {
  const normalizedStatus = ["scheduled", "in_progress", "completed"].includes(row.status) ? row.status : "scheduled";
  return {
    id: row.id,
    asset_id: row.asset_id,
    outlet_id: row.outlet_id,
    date: row.scheduled_date ?? row.completed_date ?? row.date,
    maintenance_type: row.maintenance_type ?? "repair",
    priority: row.priority ?? "medium",
    issue: row.issue ?? "",
    action_taken: row.action_taken ?? "",
    vendor: row.vendor ?? "",
    cost: Number(row.cost ?? 0),
    status: normalizedStatus,
    scheduled_date: row.scheduled_date ?? row.date ?? null,
    completed_date: row.completed_date ?? null,
    next_service_date: row.next_service_date ?? null,
    remark: row.remark ?? "",
    photo_url: row.photo_url ?? "",
    created_by: row.created_by ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function isMissingMaintenanceTable(error) {
  const message = String(error?.message || error?.details || "");
  return error?.code === "42P01" ||
    error?.code === "PGRST205" ||
    /asset_maintenance_records|maintenance_type|priority|scheduled_date|completed_date|next_service_date/i.test(message);
}

function mapInspection(row, items = []) {
  const fallbackAssetForItem = (item) => ({
    id: item.asset_id ?? "",
    name: "Unknown Asset",
    category: { id: null, name: "Uncategorized" },
    category_name: "Uncategorized",
  });
  const normalizedItems = (items ?? []).map((item) => ({
    ...item,
    asset: item.asset ?? fallbackAssetForItem(item),
    evidence: item.evidence ?? [],
    condition: normalizeAssetCondition(item.condition ?? item.condition_status),
    condition_status: normalizeAssetCondition(item.condition_status ?? item.condition),
  }));
  return {
    id: row.id,
    outlet_id: row.outlet_id,
    inspection_date: row.inspection_date,
    checked_by: row.checked_by ?? "",
    checked_by_employee_id: row.checked_by_employee_id ?? null,
    category_scope: row.category_scope ?? {},
    summary: row.summary ?? {},
    notes: row.notes ?? row.remark ?? "",
    status: row.status ?? "completed",
    current_step: Number(row.current_step ?? 1),
    completion_percentage: Number(row.completion_percentage ?? row.summary?.completion_percentage ?? 0),
    created_by: row.created_by ?? null,
    last_edited_at: row.last_edited_at ?? row.updated_at,
    last_edited_by: row.last_edited_by ?? row.created_by ?? null,
    draft_data: row.draft_data ?? {},
    auto_saved: row.auto_saved === true,
    remark: row.remark ?? "",
    created_at: row.created_at,
    updated_at: row.updated_at,
    items: normalizedItems,
  };
}

function isMissingInspectionV2Field(error) {
  const message = String(error?.message || error?.details || "");
  return error?.code === "42703" ||
    error?.code === "PGRST204" ||
    /asset_condition_templates|asset_inspection_evidence|condition_template_id|evidence_required|evidence_status|expected_qty|counted_qty|summary|notes|current_step|completion_percentage|last_edited_at|last_edited_by|draft_data|auto_saved|checked_by_employee_id|asset_inspection_items\.condition|'condition' column/i.test(message);
}

async function currentUserId() {
  const { data } = await supabase.auth.getUser();
  return data?.user?.id ?? null;
}

function lifecycleRequestId(value) {
  if (value) return value;
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function callAssetLifecycleRpc(scope, name, payload) {
  const { data, error } = await supabase.rpc(name, payload);
  throwSupabaseError(scope, error);
  return data || {};
}

async function logAssetAudit(action, outletId, target, after = {}) {
  await auditLogService.createAuditLog({
    action,
    module: "asset_tracking",
    target,
    description: target,
    outlet: outletId,
    after,
  }).catch(() => {});
}

export const assetTrackingService = {
  // The page's list, summary and activity projections share this exact read set.
  // Keep the concurrent collection reads behind one public boundary instead of
  // allowing route-level callers to rebuild a subtly different dashboard load.
  async loadOutletTrackingData(outletId) {
    const [categories, assets, movements, inspections, maintenanceRecords] = await Promise.all([
      this.listCategories(),
      this.listAssets(outletId),
      this.listMovementLogs("", outletId),
      this.listInspections("", outletId),
      this.listMaintenanceRecords("", outletId),
    ]);
    return { categories, assets, movements, inspections, maintenanceRecords };
  },

  async listCategories({ includeInactive = true } = {}) {
    let query = supabase
      .from("asset_categories")
      .select(categoryFields)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (!includeInactive) query = query.eq("is_active", true);
    const { data, error } = await query;
    if (error && isMissingCategoryMaintenanceField(error)) {
      console.warn("Asset category maintenance flag is not available yet. Loading categories without maintenance workflow metadata.", error);
      let fallbackQuery = supabase
        .from("asset_categories")
        .select(categoryBaseFields)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true });
      if (!includeInactive) fallbackQuery = fallbackQuery.eq("is_active", true);
      const { data: fallbackData, error: fallbackError } = await fallbackQuery;
      throwSupabaseError("asset_categories.list", fallbackError);
      return (fallbackData ?? []).map(mapCategory);
    }
    throwSupabaseError("asset_categories.list", error);
    return (data ?? []).map(mapCategory);
  },

  async saveCategory(category) {
    const payload = {
      name: category.name,
      description: category.description ?? "",
      sort_order: Number(category.sort_order ?? 0),
      is_active: category.is_active !== false,
      maintenance_enabled: category.maintenance_enabled === true,
      updated_at: new Date().toISOString(),
    };
    const query = category.id
      ? supabase.from("asset_categories").update(payload).eq("id", category.id)
      : supabase.from("asset_categories").insert(payload);
    let { data, error } = await query.select(categoryFields).single();
    if (error && isMissingCategoryMaintenanceField(error)) {
      const { maintenance_enabled, ...fallbackPayload } = payload;
      const fallbackQuery = category.id
        ? supabase.from("asset_categories").update(fallbackPayload).eq("id", category.id)
        : supabase.from("asset_categories").insert(fallbackPayload);
      const fallbackResult = await fallbackQuery.select(categoryBaseFields).single();
      data = fallbackResult.data;
      error = fallbackResult.error;
    }
    throwSupabaseError("asset_categories.save", error);
    await logAssetAudit(category.id ? "asset_category_edited" : "asset_category_created", "-", data.name, data);
    return mapCategory(data);
  },

  async reorderCategories(categories) {
    const updates = categories.map((category, index) => ({
      id: category.id,
      sort_order: index + 1,
      updated_at: new Date().toISOString(),
    }));
    const results = await Promise.all(updates.map((update) => supabase
      .from("asset_categories")
      .update({ sort_order: update.sort_order, updated_at: update.updated_at })
      .eq("id", update.id)
      .select(categoryFields)
      .single()));
    const failed = results.find((result) => result.error);
    if (failed?.error) throwSupabaseError("asset_categories.reorder", failed.error);
    await logAssetAudit("asset_category_order_updated", "-", "Asset category order updated", { count: updates.length });
    return results.map((result) => mapCategory(result.data));
  },

  async archiveCategory(category) {
    const { count, error: countError } = await supabase
      .from("asset_items")
      .select("id", { count: "exact", head: true })
      .eq("category_id", category.id);
    throwSupabaseError("asset_categories.archive_count", countError);
    let { data, error } = await supabase
      .from("asset_categories")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq("id", category.id)
      .select(categoryFields)
      .single();
    if (error && isMissingCategoryMaintenanceField(error)) {
      const fallbackResult = await supabase
        .from("asset_categories")
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq("id", category.id)
        .select(categoryBaseFields)
        .single();
      data = fallbackResult.data;
      error = fallbackResult.error;
    }
    throwSupabaseError("asset_categories.archive", error);
    await logAssetAudit("asset_category_deactivated", "-", data.name, { linked_assets: count ?? 0 });
    return mapCategory(data);
  },

  // Deliberately limited employee projection for Asset activity attribution.
  // RLS still decides which employee rows the current Admin can read.
  async listActivityActors(actorIds = []) {
    const ids = [...new Set(actorIds.map(String).filter(Boolean))];
    if (!ids.length) return [];
    const { data, error } = await supabase
      .from("employees")
      .select("id,auth_user_id,nickname,full_name")
      .or(`id.in.(${ids.join(",")}),auth_user_id.in.(${ids.join(",")})`);
    throwSupabaseError("asset_activity_actors.list", error);
    return data ?? [];
  },

  async readOperationalEvidence(outletIds) {
    if (!outletIds.length) return { assets: [], inspections: [], maintenance: [] };
    const scope = { in: { outlet_id: outletIds } };
    const [assets, inspections, maintenance] = await Promise.all([
      readCompleteInventoryRows("asset_items", {
        ...scope,
        select: "id,outlet_id,status,condition,current_quantity,minimum_quantity,maintenance_override,category:asset_categories(maintenance_enabled)",
      }),
      readCompleteInventoryRows("asset_inspections", { ...scope, select: "id,outlet_id,status,inspection_date" }),
      readCompleteInventoryRows("asset_maintenance_records", {
        ...scope, select: "id,outlet_id,asset_id,status,date,scheduled_date,next_service_date",
      }),
    ]);
    return { assets: assets.data.map(mapAsset), inspections: inspections.data, maintenance: maintenance.data };
  },

  async listAssets(outletId = "") {
    let query = supabase
      .from("asset_items")
      .select(assetFields)
      .order("name", { ascending: true });
    if (outletId && outletId !== "all") query = query.eq("outlet_id", outletId);
    const { data, error } = await query;
    if (error && isMissingOptionalAssetField(error)) {
      console.warn("Asset image fields are not available yet. Loading assets without optional image metadata.", error);
      let fallbackQuery = supabase
        .from("asset_items")
        .select(assetBaseFields)
        .order("name", { ascending: true });
      if (outletId && outletId !== "all") fallbackQuery = fallbackQuery.eq("outlet_id", outletId);
      const { data: fallbackData, error: fallbackError } = await fallbackQuery;
      throwSupabaseError("asset_items.list", fallbackError);
      return (fallbackData ?? []).map(mapAsset).filter((asset) => asset.status !== "archived");
    }
    throwSupabaseError("asset_items.list", error);
    return (data ?? []).map(mapAsset).filter((asset) => asset.status !== "archived");
  },

  async saveAsset(asset) {
    if (!asset.id) {
      const validationError = validateAssetCreateValues({ ...asset, initial_quantity: asset.current_quantity });
      if (validationError) throw new Error(validationError);
      asset = applyAdminAssetCreateContract({ ...asset, initial_quantity: asset.current_quantity });
    }
    const userId = await currentUserId();
    const previousMasterPhotoUrls = masterPhotoUrls(asset);
    // Stage master-photo variants first; the original remains untouched and the
    // current bundle remains referenced until the record update succeeds.
    const generatedAssetId = !asset.id && asset.master_photo_file ? crypto.randomUUID() : null;
    const uploadedBundle = await uploadAssetMasterPhotoIfNeeded({ ...asset, id: asset.id || generatedAssetId }, userId);
    const photoWasRemoved = asset.remove_master_photo === true;
    const photo = uploadedBundle || (photoWasRemoved ? {
      original_image_url: "",
      image_url: "",
      thumbnail_url: "",
    } : {
      original_image_url: asset.original_image_url ?? asset.image_url ?? "",
      image_url: asset.image_url ?? "",
      thumbnail_url: asset.thumbnail_url ?? asset.image_url ?? "",
    });
    const condition = normalizeAssetCondition(asset.condition);
    console.info("[AssetTracking] Saving asset", { assetId: asset.id || "new", name: asset.name, condition, hasImage: Boolean(photo.image_url) });
    const payload = {
      outlet_id: asset.outlet_id,
      category_id: asset.category_id,
      name: asset.name,
      description: asset.description ?? "",
      asset_code: asset.asset_code ? String(asset.asset_code).trim() : null,
      location: asset.location ?? "",
      purchase_date: asset.purchase_date || null,
      warranty_expiry: asset.warranty_expiry || null,
      notes: asset.notes ?? "",
      original_image_url: photo.original_image_url,
      image_url: photo.image_url,
      thumbnail_url: photo.thumbnail_url,
      health_status: asset.health_status ?? "healthy",
      maintenance_override: ["inherit", "enabled", "disabled"].includes(asset.maintenance_override) ? asset.maintenance_override : "inherit",
      condition,
      unit: asset.unit || "unit",
      current_quantity: Number(asset.current_quantity ?? 0),
      minimum_quantity: Number(asset.minimum_quantity ?? 0),
      status: ["archived", "inactive", "disposed"].includes(asset.status) ? "archived" : "active",
      remark: asset.remark ?? "",
      updated_by: userId,
      updated_at: new Date().toISOString(),
    };
    if (!asset.id) {
      if (generatedAssetId) payload.id = generatedAssetId;
      payload.created_by = userId;
    }
    const query = asset.id
      ? supabase.from("asset_items").update(payload).eq("id", asset.id)
      : supabase.from("asset_items").insert(payload);
    let { data, error } = await query.select(assetFields).single();
    if (error && isMissingOptionalAssetField(error)) {
      const fallbackPayload = withoutOptionalAssetFields(payload);
      const fallbackQuery = asset.id
        ? supabase.from("asset_items").update(fallbackPayload).eq("id", asset.id)
        : supabase.from("asset_items").insert(fallbackPayload);
      const fallbackResult = await fallbackQuery.select(assetBaseFields).single();
      data = fallbackResult.data;
      error = fallbackResult.error;
    }
    if (error && uploadedBundle) {
      await Promise.allSettled(Object.values(uploadedBundle.paths).map((path) => supabase.storage.from("asset-photos").remove([path])));
    }
    throwSupabaseError("asset_items.save", error);
    const retainedUrls = new Set([photo.original_image_url, photo.image_url, photo.thumbnail_url].filter(Boolean));
    await Promise.allSettled(previousMasterPhotoUrls
      .filter((url) => !retainedUrls.has(url))
      .map((url) => removeStorageObjectFromPublicUrl("asset-photos", url)));
    await logAssetAudit(asset.id ? "asset_edited" : "asset_created", data.outlet_id, data.name, data);
    return mapAsset(data);
  },

  async updateAssetCondition(asset, conditionValue) {
    const userId = await currentUserId();
    const condition = normalizeAssetCondition(conditionValue);
    let { data, error } = await supabase
      .from("asset_items")
      .update({ condition, updated_by: userId, updated_at: new Date().toISOString() })
      .eq("id", asset.id)
      .select(assetFields)
      .single();
    if (error && isMissingOptionalAssetField(error)) {
      const fallbackResult = await supabase
        .from("asset_items")
        .update({ condition, updated_by: userId, updated_at: new Date().toISOString() })
        .eq("id", asset.id)
        .select(assetBaseConditionFields)
        .single();
      data = fallbackResult.data;
      error = fallbackResult.error;
    }
    throwSupabaseError("asset_items.condition_update", error);
    await logAssetAudit("asset_condition_updated", data.outlet_id, data.name, { condition });
    return mapAsset(data);
  },

  async archiveAsset(asset) {
    const userId = await currentUserId();
    let { data, error } = await supabase
      .from("asset_items")
      .update({ status: "archived", updated_by: userId, updated_at: new Date().toISOString() })
      .eq("id", asset.id)
      .select(assetFields)
      .single();
    if (error && isMissingOptionalAssetField(error)) {
      const fallbackResult = await supabase
        .from("asset_items")
        .update({ status: "archived", updated_by: userId, updated_at: new Date().toISOString() })
        .eq("id", asset.id)
        .select(assetBaseFields)
        .single();
      data = fallbackResult.data;
      error = fallbackResult.error;
    }
    throwSupabaseError("asset_items.archive", error);
    await logAssetAudit("asset_edited", data.outlet_id, `${data.name} archived`, data);
    return mapAsset(data);
  },

  async listMovementLogs(assetId = "", outletId = "") {
    let query = supabase
      .from("asset_movement_logs")
      .select(movementFields)
      .order("movement_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (assetId) query = query.eq("asset_id", assetId);
    if (outletId && outletId !== "all") query = query.eq("outlet_id", outletId);
    const { data, error } = await query;
    throwSupabaseError("asset_movement_logs.list", error);
    return (data ?? []).map(mapMovement);
  },

  async listMaintenanceRecords(assetId = "", outletId = "") {
    let query = supabase
      .from("asset_maintenance_records")
      .select(maintenanceFields)
      .order("date", { ascending: false })
      .order("created_at", { ascending: false });
    if (assetId) query = query.eq("asset_id", assetId);
    if (outletId && outletId !== "all") query = query.eq("outlet_id", outletId);
    const { data, error } = await query;
    if (error && isMissingMaintenanceTable(error)) {
      console.warn("Asset maintenance records table is not available yet.", error);
      return [];
    }
    throwSupabaseError("asset_maintenance_records.list", error);
    return (data ?? []).map(mapMaintenanceRecord);
  },

  async saveMaintenanceRecord(asset, record) {
    const userId = await currentUserId();
    const photoUrl = await uploadMaintenancePhotoIfNeeded({ ...record, asset_id: asset.id, outlet_id: asset.outlet_id }, userId, record.previous_photo_url || "");
    if (!photoUrl && record.previous_photo_url) {
      try {
        await removeStorageObjectFromPublicUrl("asset-photos", record.previous_photo_url);
      } catch (removeError) {
        console.warn("[AssetTracking] Unable to remove maintenance photo", removeError);
      }
    }
    const status = ["scheduled", "in_progress", "completed"].includes(record.status) ? record.status : "scheduled";
    const today = new Date().toISOString().slice(0, 10);
    const payload = {
      asset_id: asset.id,
      outlet_id: asset.outlet_id,
      date: status === "completed"
        ? (record.completed_date || record.date || today)
        : (record.scheduled_date || record.date || today),
      maintenance_type: record.maintenance_type || "repair",
      priority: record.priority || "medium",
      issue: record.issue ?? "",
      action_taken: record.action_taken ?? "",
      vendor: record.vendor ?? "",
      cost: Number(record.cost || 0),
      status,
      scheduled_date: status === "completed" ? null : (record.scheduled_date || record.date || today),
      completed_date: status === "completed" ? (record.completed_date || today) : null,
      next_service_date: status === "completed" ? (record.next_service_date || null) : null,
      remark: record.remark ?? "",
      photo_url: photoUrl,
    };
    let updatedCondition = null;
    if (payload.status === "in_progress") updatedCondition = "under_maintenance";
    if (payload.status === "completed" && record.set_condition_good === true) updatedCondition = "healthy";
    const request_id = lifecycleRequestId(record.requestId || record.request_id);
    const result = await callAssetLifecycleRpc("asset.maintenance.save", "asset_save_maintenance", {
      p_request_id: request_id,
      p_payload: { id: record.id || null, asset_id: asset.id, outlet_id: asset.outlet_id, ...payload, condition_intent: updatedCondition },
    });
    return result;
  },

  async importAssetRow(asset, { requestId: suppliedRequestId, action = "create" } = {}) {
    const request_id = lifecycleRequestId(suppliedRequestId);
    const result = await callAssetLifecycleRpc("asset.import.row", "asset_import_row", {
      p_request_id: request_id,
      p_asset: {
        id: asset.id || null,
        outlet_id: asset.outlet_id,
        category_id: asset.category_id,
        name: asset.name,
        description: asset.description ?? "",
        asset_code: asset.asset_code ? String(asset.asset_code).trim() : null,
        location: asset.location ?? "",
        purchase_date: asset.purchase_date || null,
        warranty_expiry: asset.warranty_expiry || null,
        notes: asset.notes ?? "",
        image_url: asset.image_url ?? "",
        thumbnail_url: asset.thumbnail_url ?? asset.image_url ?? "",
        health_status: asset.health_status ?? "healthy",
        maintenance_override: ["inherit", "enabled", "disabled"].includes(asset.maintenance_override) ? asset.maintenance_override : "inherit",
        condition: normalizeAssetCondition(asset.condition),
        unit: asset.unit || "unit",
        current_quantity: Number(asset.current_quantity ?? 0),
        minimum_quantity: Number(asset.minimum_quantity ?? 0),
        status: ["archived", "inactive", "disposed"].includes(asset.status) ? "archived" : "active",
        remark: asset.remark ?? "",
      },
      p_action: action,
    });
    return result;
  },

  async adjustQuantity(asset, adjustment) {
    const quantity = Number(adjustment.quantity || 0);
    if (quantity <= 0) throw new Error("Enter a quantity greater than 0.");
    if (adjustment.type === "reduce" && !adjustment.reason) throw new Error("Select a reduce reason.");
    if (adjustment.reason === "other" && !String(adjustment.remark || "").trim()) throw new Error("Remark is required when reason is Other.");

    const request_id = lifecycleRequestId(adjustment.requestId || adjustment.request_id);
    const result = await callAssetLifecycleRpc("asset.quantity_adjust", "asset_adjust_quantity", {
      p_request_id: request_id,
      p_asset_id: asset?.id,
      p_adjustment_type: adjustment.type,
      p_quantity: quantity,
      p_reason: adjustment.reason || adjustment.type,
      p_remark: adjustment.remark ?? "",
      p_movement_date: adjustment.date || new Date().toISOString().slice(0, 10),
    });
    return result;
  },

  async listInspections(assetId = "", outletId = "") {
    let inspectionQuery = supabase
      .from("asset_inspections")
      .select(inspectionFields)
      .order("inspection_date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("updated_at", { ascending: false });
    if (outletId && outletId !== "all") inspectionQuery = inspectionQuery.eq("outlet_id", outletId);
    const { data: inspections, error } = await inspectionQuery;
    if (error && isMissingInspectionV2Field(error)) {
      let fallbackInspectionQuery = supabase
        .from("asset_inspections")
        .select("id,outlet_id,inspection_date,checked_by,category_scope,status,remark,created_at,updated_at")
        .order("inspection_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("updated_at", { ascending: false });
      if (outletId && outletId !== "all") fallbackInspectionQuery = fallbackInspectionQuery.eq("outlet_id", outletId);
      const { data: fallbackInspections, error: fallbackError } = await fallbackInspectionQuery;
      throwSupabaseError("asset_inspections.list", fallbackError);
      const headerInspectionIds = (fallbackInspections ?? []).map((inspection) => inspection.id).filter(Boolean);
      if (!headerInspectionIds.length) return [];
      let fallbackItemsQuery = supabase
        .from("asset_inspection_items")
        .select("id,inspection_id,asset_id,expected_quantity,counted_quantity,difference,condition_status,remark,created_at,asset:asset_items(id,name,category:asset_categories(id,name))")
        .in("inspection_id", headerInspectionIds)
        .order("created_at", { ascending: false });
      if (assetId) fallbackItemsQuery = fallbackItemsQuery.eq("asset_id", assetId);
      const { data: fallbackItems, error: fallbackItemError } = await fallbackItemsQuery;
      throwSupabaseError("asset_inspection_items.list", fallbackItemError);
      const filteredItems = assetId ? (fallbackItems ?? []).filter((item) => item.asset_id === assetId) : (fallbackItems ?? []);
      const itemIds = filteredItems.map((item) => item.id).filter(Boolean);
      if (itemIds.length) {
        const { data: evidenceRows, error: evidenceError } = await supabase
          .from("asset_inspection_evidence")
          .select(evidenceFields)
          .in("inspection_item_id", itemIds);
        if (evidenceError && !isMissingInspectionV2Field(evidenceError)) throwSupabaseError("asset_inspection_evidence.list", evidenceError);
        const evidenceByItem = new Map();
        (evidenceRows ?? []).forEach((evidence) => {
          evidenceByItem.set(evidence.inspection_item_id, [...(evidenceByItem.get(evidence.inspection_item_id) ?? []), evidence]);
        });
        filteredItems.forEach((item) => {
          item.evidence = evidenceByItem.get(item.id) ?? [];
        });
      }
      const inspectionIds = new Set(filteredItems.map((item) => item.inspection_id));
      return (fallbackInspections ?? [])
        .filter((inspection) => !assetId || inspectionIds.has(inspection.id))
        .map((inspection) => mapInspection(inspection, filteredItems.filter((item) => item.inspection_id === inspection.id)))
        .sort(sortInspectionsNewestFirst);
    }
    throwSupabaseError("asset_inspections.list", error);

    const inspectionIds = (inspections ?? []).map((inspection) => inspection.id).filter(Boolean);
    if (!inspectionIds.length) return [];
    let itemQuery = supabase
      .from("asset_inspection_items")
      .select(inspectionItemFields)
      .in("inspection_id", inspectionIds)
      .order("created_at", { ascending: false });
    if (assetId) itemQuery = itemQuery.eq("asset_id", assetId);
    let { data: items, error: itemError } = await itemQuery;
    if (itemError && isMissingInspectionV2Field(itemError)) {
      let fallbackItemQuery = supabase
        .from("asset_inspection_items")
        .select("id,inspection_id,asset_id,expected_quantity,counted_quantity,difference,condition_status,remark,created_at,asset:asset_items(id,name,category:asset_categories(id,name))")
        .in("inspection_id", inspectionIds)
        .order("created_at", { ascending: false });
      if (assetId) fallbackItemQuery = fallbackItemQuery.eq("asset_id", assetId);
      const fallbackResult = await fallbackItemQuery;
      items = fallbackResult.data;
      itemError = fallbackResult.error;
    }
    throwSupabaseError("asset_inspection_items.list", itemError);
    const filteredItems = assetId ? (items ?? []).filter((item) => item.asset_id === assetId) : (items ?? []);
    const itemIds = filteredItems.map((item) => item.id).filter(Boolean);
    if (itemIds.length) {
      const { data: evidenceRows, error: evidenceError } = await supabase
        .from("asset_inspection_evidence")
        .select(evidenceFields)
        .in("inspection_item_id", itemIds);
      if (evidenceError && !isMissingInspectionV2Field(evidenceError)) throwSupabaseError("asset_inspection_evidence.list", evidenceError);
      const evidenceByItem = new Map();
      (evidenceRows ?? []).forEach((evidence) => {
        evidenceByItem.set(evidence.inspection_item_id, [...(evidenceByItem.get(evidence.inspection_item_id) ?? []), evidence]);
      });
      filteredItems.forEach((item) => {
        item.evidence = evidenceByItem.get(item.id) ?? [];
      });
    }
    const itemInspectionIds = new Set(filteredItems.map((item) => item.inspection_id));
    return (inspections ?? [])
      .filter((inspection) => !assetId || itemInspectionIds.has(inspection.id))
      .map((inspection) => mapInspection(inspection, filteredItems.filter((item) => item.inspection_id === inspection.id)))
      .sort(sortInspectionsNewestFirst);
  },

  async submitInspection({ requestId: suppliedRequestId, draftId = "", outletId, inspectionDate, categoryScope, remark, notes, rows, summary = {}, status = "completed", currentStep = 3, draftData = {}, autoSaved = false, applyCorrections = true }) {
    const userId = await currentUserId();
    console.info("[AssetTracking] Submit inspection payload", {
      draftId,
      outletId,
      inspectionDate,
      status,
      rowCount: rows.length,
      conditions: rows.map((row) => normalizeAssetCondition(row.condition_status || row.condition)),
      summary,
    });
    const submissionRows = (rows ?? []).filter((row) => row?.asset?.id || row?.asset_id);
    const uploadedRows = [];
    for (const row of submissionRows) {
      const assetId = row.asset?.id ?? row.asset_id;
      const evidence = [];
      for (const entry of row.evidence || []) {
        evidence.push({ image_url: await uploadInspectionEvidenceIfNeeded(entry, { outletId, inspectionId: draftId || "pending", assetId }, userId), caption: entry.caption ?? "" });
      }
      uploadedRows.push({ ...row, evidence });
    }
    const itemPayload = uploadedRows.map((row) => {
      const assetId = row.asset?.id ?? row.asset_id;
      const expectedQuantity = Number(row.asset?.current_quantity ?? row.expected_quantity ?? row.expected_qty ?? 0);
      const countedQuantity = Number(row.counted_quantity || 0);
      return {
        asset_id: assetId,
        expected_quantity: expectedQuantity,
        counted_quantity: countedQuantity,
        expected_qty: expectedQuantity,
        counted_qty: countedQuantity,
        difference: countedQuantity - expectedQuantity,
        condition: normalizeAssetCondition(row.condition_status || row.condition || "healthy"),
        condition_status: normalizeAssetCondition(row.condition_status || row.condition || "healthy"),
        condition_template_id: row.condition_template_id && !String(row.condition_template_id).startsWith("fallback-") ? row.condition_template_id : null,
        evidence_required: row.evidence_required === true,
        evidence_status: row.evidence_required ? ((row.evidence || []).length ? "complete" : "pending") : "not_required",
        remark: row.remark ?? "",
      };
    });
    const request_id = lifecycleRequestId(suppliedRequestId);
    const result = await callAssetLifecycleRpc("asset.inspection.submit", "asset_submit_inspection", {
      p_request_id: request_id,
      p_payload: {
        draft_id: draftId || null,
        outlet_id: outletId,
        inspection_date: inspectionDate,
        category_scope: categoryScope,
        status,
        summary,
        current_step: currentStep,
        draft_data: draftData,
        auto_saved: autoSaved,
        notes: notes ?? remark ?? "",
        remark: remark ?? "",
        apply_corrections: applyCorrections !== false,
        rows: itemPayload.map((item, index) => ({ ...item, evidence: uploadedRows[index]?.evidence || [] })),
      },
    });
    return result;
  },

  async updateInspectionStatus(inspectionId, status, { requestId } = {}) {
    if (status !== "archived") throw new Error("Only resumable inspection drafts can be archived.");
    return callAssetLifecycleRpc("asset.inspection.archive", "asset_archive_inspection_draft", {
      p_request_id: lifecycleRequestId(requestId),
      p_inspection_id: inspectionId,
    });
  },

};
