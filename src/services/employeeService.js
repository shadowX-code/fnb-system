import {readEmployeeDirectory,employmentStatus,employmentType} from '../../supabase/functions/_shared/people/employeeDirectory.js';
export const EMPLOYEE_BANK_CHANGE_KEY = "feedx:employee-bank-change";
import { supabase } from "../lib/supabase";
import { auditLogService } from "./auditLogService";
import { throwSupabaseError } from "./supabaseError";
import { isSupabaseUuid } from "./idUtils";
import { EMPLOYEE_ACCESS_STATE, normalizeEmployeeAccessState } from "../constants/employeeAccessStates";
import { hasSameEmployeeLoginEmail, normalizeEmployeeLoginEmail } from "./employeeIdentity";

function mapEmployee(row) {
  const enableSystemLogin = Boolean(row.enable_system_login);
  return {
    id: row.id,
    auth_user_id: row.auth_user_id ?? "",
    full_name: row.full_name ?? "",
    nickname: row.nickname ?? "",
    nationality: row.nationality ?? "Malaysia",
    email: row.email ?? "",
    contact: row.contact ?? "",
    ic_no: row.ic_no ?? "",
    residential_address: row.residential_address ?? "",
    gender: row.gender ?? "",
    birthday: row.birthday ?? "",
    role: row.role?.name ?? row.role_name ?? "",
    role_id: row.role_id ?? "",
    position: row.position ?? "",
    workplace: row.workplace ?? "",
    department: row.department ?? "",
    outlet_access: [],
    employment_type: employmentType(row.employment_type),
    employment_status: employmentStatus(row.employment_status),
    legal_entity_id: row.legal_entity_id ?? "",
    access_state: normalizeEmployeeAccessState(row.access_state, enableSystemLogin),
    enable_system_login: enableSystemLogin,
    is_active: row.is_active !== false,
    email_verified: Boolean(row.email_verified),
    last_login_at: row.last_login_at,
    crew_access: Array.isArray(row.crew_access) ? row.crew_access[0] ?? null : row.crew_access ?? null,
    role_outlet_access: row.role_outlet_access ?? null,
    joined_date: row.joined_date ?? "",
    resigned_date: row.resigned_date ?? "",
    employee_code: row.employee_code ?? "",
    bank_name: row.bank_name ?? "",
    bank_account_number: row.bank_account_number ?? "",
    bank_account_name: row.bank_account_name ?? "",
    audit_summary: row.audit_summary ?? "",
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export const employeeService = {
  async readDirectory(args) {
    const {data,error}=await readEmployeeDirectory(supabase,args);
    throwSupabaseError("employees.directory",error);
    return data;
  },
  // Raw classifications and one row per employee; form defaults are not workforce evidence.
  async readWorkforce() {
    const rows = [];
    let total;
    do {
      const { data, count, error } = await supabase.from("employees")
        .select("id,legal_entity_id,employment_type,employment_status", { count: "exact" })
        .order("id").range(rows.length, rows.length + 499);
      throwSupabaseError("employees.workforce", error);
      if (!Number.isInteger(count) || (!data?.length && rows.length < count)) {
        throw new Error("Complete workforce records are unavailable. Retry the employee summary.");
      }
      rows.push(...(data || []));
      total = count;
    } while (rows.length < total);
    return rows;
  },
  async readBankInfo(employeeIds) {
    const ids = [...new Set(employeeIds)].filter(isSupabaseUuid);
    if (!ids.length) return [];
    // Employee RLS remains the visibility owner; do not widen Payroll permissions.
    const { data, error } = await supabase.from("employees")
      .select("id,bank_name,bank_account_name,bank_account_number").in("id", ids);
    throwSupabaseError("employeeService.readBankInfo", error);
    return data || [];
  },
  async listEmployees() {
    const { data, error } = await supabase
      .from("employees")
      .select("*,role:roles(id,name,description),crew_access:crew_access(employee_id,mobile_number,access_state,activated_at,disabled_at,locked_until,last_login_at,primary_outlet_id,can_initiate_handover,can_add_assets,can_manage_asset_details,can_adjust_assets,can_perform_asset_inspections)")
      .order("full_name", { ascending: true });

    throwSupabaseError("employees.list", error);
    return (data ?? []).map(mapEmployee);
  },

  async listCrewAccessEmployees(outletId) {
    if (!outletId) return [];
    const { data, error } = await supabase.rpc("crew_access_admin_list", {
      p_outlet_id: outletId,
    });
    throwSupabaseError("crewAccess.list", error);
    return (data ?? []).map(mapEmployee);
  },

  async crewAccessAdminPage({ outletId, filters = {}, page = 1, pageSize = 20 }) {
    const { data, error } = await supabase.rpc("crew_access_admin_page", {
      p_outlet_id: outletId,
      p_filters: filters,
      p_page: page,
      p_page_size: pageSize,
    });
    throwSupabaseError("crewAccess.page", error);
    return {
      rows: (data?.rows ?? []).map(mapEmployee),
      totalCount: data?.total_count ?? 0,
      page: data?.page ?? page,
      pageSize: data?.page_size ?? pageSize,
      summary: data?.summary ?? {},
    };
  },

  async saveEmployee(employee, { section } = {}) {
    if (section && section !== "bank") throw new Error("Unsupported Employee edit section.");
    if (section === "bank" && !isSupabaseUuid(employee.id)) throw new Error("Bank Details requires an existing employee.");
    let roleId = employee.role_id || null;
    if (section !== "bank" && !roleId && employee.role) {
      const { data: role } = await supabase.from("roles").select("id").eq("name", employee.role).maybeSingle();
      roleId = role?.id ?? null;
    }

    const isUpdate = isSupabaseUuid(employee.id);
    let existingEmployee = null;
    if (isUpdate) {
      const { data, error } = await supabase
        .from("employees")
        .select(section === "bank" ? "id,auth_user_id,email,bank_name,bank_account_name,bank_account_number" : "id,auth_user_id,email")
        .eq("id", employee.id)
        .maybeSingle();
      throwSupabaseError("employees.identity", error);
      existingEmployee = data;
      if (!existingEmployee) throw new Error("Employee was not found.");
      if (existingEmployee.auth_user_id && employee.auth_user_id && existingEmployee.auth_user_id !== employee.auth_user_id) {
        throw new Error("Employee auth identity cannot be reassigned through employee profile editing.");
      }
      if (existingEmployee.auth_user_id && !hasSameEmployeeLoginEmail(existingEmployee.email, employee.email)) {
        throw new Error("Login email changes require the dedicated employee identity change flow.");
      }
    }

    const enableSystemLogin = Boolean(employee.enable_system_login);
    if (section !== "bank" && enableSystemLogin && !roleId) {
      throw new Error("Role is required when system login is enabled.");
    }
    if (import.meta.env.DEV) {
      console.info("Saving employee role_id:", roleId);
    }
    const accessState = normalizeEmployeeAccessState(
      employee.access_state ?? (enableSystemLogin ? EMPLOYEE_ACCESS_STATE.NOT_SENT : EMPLOYEE_ACCESS_STATE.NO_ACCESS),
      enableSystemLogin,
    );

    const payload = {
      full_name: employee.full_name,
      nickname: employee.nickname ?? "",
      nationality: employee.nationality ?? "Malaysia",
      email: existingEmployee?.auth_user_id ? existingEmployee.email : enableSystemLogin ? normalizeEmployeeLoginEmail(employee.email) || null : null,
      auth_user_id: existingEmployee?.auth_user_id || null,
      contact: employee.contact ?? "",
      ic_no: employee.ic_no ?? "",
      residential_address: employee.residential_address?.trim() || null,
      gender: employee.gender ?? "",
      birthday: employee.birthday || null,
      employment_type: employee.employment_type ?? "probation",
      employment_status: employee.employment_status ?? "active",
      legal_entity_id: employee.legal_entity_id || null,
      department: employee.department || null,
      position: employee.position || null,
      workplace: employee.workplace || null,
      employee_code: employee.employee_code || null,
      joined_date: employee.joined_date || null,
      ...(!isUpdate && employee.initial_employment_effective_from && {
        initial_employment_effective_from: employee.initial_employment_effective_from,
      }),
      resigned_date: employee.resigned_date || null,
      bank_name: employee.bank_name || null,
      bank_account_number: employee.bank_account_number || null,
      bank_account_name: employee.bank_account_name || employee.full_name,
      enable_system_login: enableSystemLogin,
      role_id: enableSystemLogin ? roleId : null,
      access_state: accessState,
      is_active: employee.is_active === false && accessState === EMPLOYEE_ACCESS_STATE.DISABLED ? false : true,
      email_verified: enableSystemLogin ? Boolean(employee.email_verified) : false,
      verification_sent_at: accessState === EMPLOYEE_ACCESS_STATE.INVITED ? new Date().toISOString() : employee.verification_sent_at ?? null,
      access_disabled_at: accessState === EMPLOYEE_ACCESS_STATE.DISABLED ? new Date().toISOString() : employee.access_disabled_at ?? null,
      last_login_at: employee.last_login_at ?? null,
      audit_summary: employee.audit_summary ?? "",
      updated_at: new Date().toISOString(),
    };

    // Existing employment assignments are written only by the effective-dated
    // People command. Ordinary Employee saves may change unrelated profile data.
    if (isUpdate) {
      for (const key of ["employment_type", "employment_status", "legal_entity_id", "position", "workplace", "resigned_date", "department"]) {
        delete payload[key];
      }
    }

    if (section === "bank") {
      // Bank-only editing uses the same Employee RLS/save/audit authority without
      // resubmitting unrelated identity, employment or personal profile fields.
      for (const key of Object.keys(payload)) {
        if (!["bank_name", "bank_account_number", "bank_account_name", "updated_at"].includes(key)) delete payload[key];
      }
      payload.bank_account_name = employee.bank_account_name?.trim() || null;
    }

    const query = isUpdate
      ? supabase.from("employees").update(payload).eq("id", employee.id)
      : supabase.from("employees").insert(payload);

    const { data, error } = await query
      .select("*,role:roles(id,name,description)")
      .single();

    throwSupabaseError("employees.save", error);
    await auditLogService.createAuditLog({
      action: isUpdate ? "employee_updated" : "employee_created",
      module: "people",
      target: data.full_name,
      description: section === "bank" ? "Employee bank details updated." : isUpdate ? "Employee profile updated." : "Employee profile created.",
      ...(section === "bank" ? { before: { bank_name: existingEmployee.bank_name, bank_account_name: existingEmployee.bank_account_name, bank_account_number: existingEmployee.bank_account_number } } : {}),
      after: data,
    }).catch(() => {});
    return mapEmployee(data);
  },
};
