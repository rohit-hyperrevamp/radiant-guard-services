import { roleQuantity } from "@/lib/role-quantity";
import { normShift } from "@/lib/shift-resources";
import { runExport } from "@/lib/export-progress";
import { saveWorkbook } from "@/lib/save-file";
import { normalizeFormulaLineBases } from "@/lib/base-components";
import { refreshBillingAddOns } from "@/lib/contract-billing-addons";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { contractBillingTotals } from "@/lib/contract-rate-display";
import { assertSingleActiveContract, type ClientContract, type ContractStatus, gstOptionLabel, persistResources } from "@/lib/contract-records";
import { type BenefitItem, type ContractResource, isStatutoryEsi, type ResourceComponent } from "@/lib/contract-lines";


function contractTotalAmount(item: { name?: unknown; amount?: unknown; formulaExpression?: string | null }): number {
  if (isStatutoryEsi(item)) return 0;
  return Number(item.amount) || 0;
}

// ============= Excel export / import =============

const CONTRACT_FIELDS = [
  "contract_code",
  "unit_id",
  "start_date",
  "end_date",
  "expiry_date",
  "description",
  "service_type_id",
  "payroll_window_id",
  "billing_type_id",
  
  "gst_option",
  "status",
] as const;

/** One contract as an Excel file, with the shared export progress card. */
export const exportContractToXlsx = (contract: ClientContract) =>
  runExport({ title: `Contract · ${contract.contractCode || contract.prospectCode || "draft"}` }, async (progress) => {
    await progress.step("Reading the rates");
    await writeContractXlsx(contract);
  });

async function writeContractXlsx(contract: ClientContract): Promise<void> {
  const XLSX = await import("xlsx");
  const { data: resData, error } = await supabase
    .from("contract_resources" as never)
    .select(
      "designation_id,service_type_id,quantity,shift_hours,payroll_day_base_id,components,benefits,deductions,employer_contributions,sort_order",
    )
    .eq("contract_id", contract.id)
    .order("sort_order");
  if (error) throw error;
  const resources = (resData as unknown as Record<string, unknown>[]) ?? [];

  // Resolve lookup labels in parallel
  const [unitsRes, desigRes, svcRes, pwRes, btRes, pdbRes, esicRes] = await Promise.all([
    supabase.from("units" as never).select("id,code,name").eq("id", contract.unitId).maybeSingle(),
    supabase.from("designations" as never).select("id,name,code"),
    supabase.from("service_types" as never).select("id,name"),
    supabase.from("payroll_windows" as never).select("id,label"),
    supabase.from("billing_types" as never).select("id,name"),
    supabase.from("payroll_day_bases" as never).select("id,name,code"),
    supabase.from("esic_branches" as never).select("id,esic_code,location"),
  ]);
  const unitRow = unitsRes.data as Record<string, unknown> | null;
  const nameMap = (rows: unknown, key = "name"): Map<string, string> => {
    const m = new Map<string, string>();
    ((rows as Record<string, unknown>[]) ?? []).forEach((r) =>
      m.set(String(r.id), String(r[key] ?? "")),
    );
    return m;
  };
  const desigMap = nameMap(desigRes.data);
  const svcMap = nameMap(svcRes.data);
  const pwMap = nameMap(pwRes.data, "label");
  const btMap = nameMap(btRes.data);
  const pdbMap = nameMap(pdbRes.data);
  const esicMap = new Map<string, string>();
  ((esicRes.data as Record<string, unknown>[]) ?? []).forEach((r) =>
    esicMap.set(String(r.id), `${String(r.esic_code ?? "")} — ${String(r.location ?? "")}`),
  );

  const sumArr = (arr: unknown): number =>
    Array.isArray(arr)
      ? (arr as { name?: unknown; amount?: unknown }[]).reduce((s, x) => s + contractTotalAmount(x), 0)
      : 0;

  // ---- Sheet 1: Summary
  const summaryRows: Array<[string, string | number]> = [];
  summaryRows.push(["Contract Code", contract.contractCode]);
  summaryRows.push([
    "Client",
    unitRow ? `${String(unitRow.code ?? "")} — ${String(unitRow.name ?? "")}` : contract.unitId,
  ]);
  summaryRows.push(["Start Date", contract.startDate]);
  summaryRows.push(["End Date", contract.endDate]);
  summaryRows.push(["Status", contract.status]);
  summaryRows.push(["Description", contract.description]);
  summaryRows.push(["Service Type", svcMap.get(contract.serviceTypeId ?? "") ?? ""]);
  summaryRows.push(["Payroll Window", pwMap.get(contract.payrollWindowId ?? "") ?? ""]);
  summaryRows.push(["Billing Type", btMap.get(contract.billingTypeId ?? "") ?? ""]);
  
  summaryRows.push(["GST Option", gstOptionLabel(contract.gstOption)]);

  let totalHeadcount = 0;
  let totalMonthlyCTC = 0;
  let totalGross = 0;
  let totalBenefits = 0;
  let totalDeductions = 0;
  let totalEmployer = 0;
  // Same totals as the resource list, the rate editor and invoices (contractBillingTotals):
  // reliever charges and management fee are billing add-ons, never employer cost or CTC.
  const billingOf = (r: (typeof resources)[number]) => {
    const asLines = (v: unknown) => (Array.isArray(v) ? (v as { name: string; amount: number }[]) : []);
    const refreshed = refreshBillingAddOns({
      components: asLines(r.components),
      benefits: asLines(r.benefits),
      employerContributions: asLines(r.employer_contributions),
    });
    return contractBillingTotals({
      components: refreshed.components ?? [],
      benefits: refreshed.benefits,
      employerContributions: refreshed.employerContributions,
      roundOffFinal: (r as { round_off_final?: boolean }).round_off_final === true,
      roundOffTotals: ((r as { round_off_totals?: Record<string, boolean> }).round_off_totals ?? {}),
    });
  };
  let totalBilling = 0;
  resources.forEach((r) => {
    const qty = roleQuantity(r.quantity);
    const t = billingOf(r);
    const ben = sumArr(r.benefits);
    const ded = sumArr(r.deductions);
    totalHeadcount += qty;
    totalGross += t.gross * qty;
    totalBenefits += ben * qty;
    totalDeductions += ded * qty;
    totalEmployer += t.employer * qty;
    totalMonthlyCTC += t.ctc * qty;
    totalBilling += t.final * qty;
  });
  summaryRows.push(["", ""]);
  summaryRows.push(["Resource Lines", resources.length]);
  summaryRows.push(["Total Headcount", totalHeadcount]);
  summaryRows.push(["Total Monthly Gross", totalGross]);
  summaryRows.push(["Total Monthly Benefits (in gross)", totalBenefits]);
  summaryRows.push(["Total Monthly Deductions", totalDeductions]);
  summaryRows.push(["Total Monthly Employer Contribution", totalEmployer]);
  summaryRows.push(["Total Monthly CTC (Gross + Employer)", totalMonthlyCTC]);
  summaryRows.push(["Total Monthly Net Payable (Gross - Deductions)", totalGross - totalDeductions]);
  summaryRows.push(["Total Monthly Billing (CTC + Reliever + Management Fee)", totalBilling]);

  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.aoa_to_sheet([["Field", "Value"], ...summaryRows]);
  wsSummary["!cols"] = [{ wch: 42 }, { wch: 50 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, "Summary");

  // ---- Sheet 2: Resources (human-readable)
  const resHeader = [
    "#",
    "Designation",
    "Service Type",
    "Quantity",
    "Payroll Day Basis",
    "Wage Components Total",
    "Benefits Total",
    "Gross (Wage + Benefits)",
    "Deductions Total",
    "Net Payable",
    "Employer Contribution Total",
    "Monthly CTC",
    "Annual CTC",
    "Line Monthly CTC (× Qty)",
    "Line Annual CTC (× Qty)",
    "Reliever Charges",
    "Management Fee",
    "Monthly Billing Rate",
    "Line Monthly Billing (× Qty)",
  ];
  const resHumanRows = resources.map((r, idx) => {
    const qty = roleQuantity(r.quantity);
    const t = billingOf(r);
    const wage = sumArr(r.components);
    const ben = sumArr(r.benefits);
    const ded = sumArr(r.deductions);
    const emp = t.employer;
    const gross = t.gross;
    const ctc = t.ctc;
    return [
      idx + 1,
      desigMap.get(String(r.designation_id ?? "")) ?? "",
      svcMap.get(String(r.service_type_id ?? "")) ?? "",
      qty,
      pdbMap.get(String(r.payroll_day_base_id ?? "")) ?? "",
      wage,
      ben,
      gross,
      ded,
      gross - ded,
      emp,
      ctc,
      ctc * 12,
      ctc * qty,
      ctc * qty * 12,
      t.reliever,
      t.mgmtFee,
      t.final,
      t.final * qty,
    ];
  });
  const wsRes = XLSX.utils.aoa_to_sheet([resHeader, ...resHumanRows]);
  wsRes["!cols"] = resHeader.map((h) => ({ wch: Math.max(14, h.length + 2) }));
  XLSX.utils.book_append_sheet(wb, wsRes, "Resources");

  // ---- Sheet 3: Salary Breakdown (long format)
  const breakdownHeader = [
    "Resource #",
    "Designation",
    "Quantity",
    "Section",
    "Component",
    "Calc Type",
    "Percentage",
    "State",
    "Monthly Amount",
    "Line Total (× Qty)",
  ];
  const breakdownRows: (string | number)[][] = [];
  resources.forEach((r, idx) => {
    const qty = roleQuantity(r.quantity);
    const desig = desigMap.get(String(r.designation_id ?? "")) ?? "";
    const pushSection = (section: string, items: unknown) => {
      if (!Array.isArray(items)) return;
      (items as Array<Record<string, unknown>>).forEach((it) => {
        const amt = contractTotalAmount(it);
        breakdownRows.push([
          idx + 1,
          desig,
          qty,
          section,
          String(it.name ?? ""),
          String(it.calcType ?? ""),
          Number(it.percentage ?? 0) || 0,
          String(it.state ?? ""),
          amt,
          amt * qty,
        ]);
      });
    };
    pushSection("Wage", r.components);
    pushSection("Benefit", r.benefits);
    pushSection("Deduction", r.deductions);
    pushSection("Employer Contribution", r.employer_contributions);
  });
  const wsBreak = XLSX.utils.aoa_to_sheet([breakdownHeader, ...breakdownRows]);
  wsBreak["!cols"] = breakdownHeader.map((h) => ({ wch: Math.max(14, h.length + 2) }));
  XLSX.utils.book_append_sheet(wb, wsBreak, "Salary Breakdown");

  // ---- Sheet 4: Contract (raw, importable)
  const contractRow: Record<string, string | number> = {
    contract_code: contract.contractCode,
    unit_id: contract.unitId,
    start_date: contract.startDate,
    end_date: contract.endDate,
    expiry_date: contract.expiryDate,
    description: contract.description,
    service_type_id: contract.serviceTypeId ?? "",
    payroll_window_id: contract.payrollWindowId ?? "",
    billing_type_id: contract.billingTypeId ?? "",
    
    gst_option: contract.gstOption,
    status: contract.status,
  };
  const wsContract = XLSX.utils.json_to_sheet([contractRow], {
    header: [...CONTRACT_FIELDS],
  });
  XLSX.utils.book_append_sheet(wb, wsContract, "Contract");

  // ---- Sheet 5: Resources_Raw (importable JSON columns)
  const resourceRawRows = resources.map((r, idx) => ({
    sort_order: Number(r.sort_order ?? idx),
    designation_id: r.designation_id ? String(r.designation_id) : "",
    service_type_id: r.service_type_id ? String(r.service_type_id) : "",
    quantity: roleQuantity(r.quantity),
    shift_hours: normShift(Number(Number(r.shift_hours ?? 8))),
    payroll_day_base_id: r.payroll_day_base_id ? String(r.payroll_day_base_id) : "",
    components_json: JSON.stringify(r.components ?? []),
    benefits_json: JSON.stringify(r.benefits ?? []),
    deductions_json: JSON.stringify(r.deductions ?? []),
    employer_contributions_json: JSON.stringify(r.employer_contributions ?? []),
  }));
  const wsRaw = XLSX.utils.json_to_sheet(resourceRawRows, {
    header: [
      "sort_order",
      "designation_id",
      "service_type_id",
      "quantity",
      "shift_hours",
      "payroll_day_base_id",
      "components_json",
      "benefits_json",
      "deductions_json",
      "employer_contributions_json",
    ],
  });
  XLSX.utils.book_append_sheet(wb, wsRaw, "Resources_Raw");

  await saveWorkbook(XLSX, wb, `${contract.contractCode || "contract"}.xlsx`);
}

type ImportedContract = {
  contractRow: Record<string, unknown>;
  resourceRows: Record<string, unknown>[];
};

async function parseContractWorkbook(buf: ArrayBuffer): Promise<ImportedContract> {
  const XLSX = await import("xlsx");
  const wb = XLSX.read(buf, { type: "array" });
  const cSheet = wb.Sheets["Contract"];
  if (!cSheet) throw new Error("Workbook is missing a 'Contract' sheet");
  const cRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(cSheet, {
    defval: "",
  });
  if (cRows.length === 0) throw new Error("'Contract' sheet has no rows");
  const contractRow = { ...cRows[0] };

  // Allow user to edit the human-readable Summary sheet (Contract Code, Status,
  // Description, GST Option). When those values diverge from the raw Contract
  // sheet, the Summary edits win — that's the sheet users actually look at.
  const sSheet = wb.Sheets["Summary"];
  if (sSheet) {
    const sRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sSheet, {
      header: 1,
      defval: "",
    }) as unknown as Array<Array<unknown>>;
    const sMap = new Map<string, string>();
    for (const row of sRows) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const k = String(row[0] ?? "").trim();
      const v = row[1];
      if (k) sMap.set(k.toLowerCase(), v == null ? "" : String(v));
    }
    const apply = (label: string, field: string) => {
      const v = sMap.get(label.toLowerCase());
      if (v != null && v !== "") contractRow[field] = v;
    };
    apply("Contract Code", "contract_code");
    apply("Status", "status");
    apply("Description", "description");
    apply("GST Option", "gst_option");
    apply("Start Date", "start_date");
    apply("End Date", "end_date");
    apply("Expiry Date", "expiry_date");
  }

  // Summary values are human-readable ("Inactive", "CSGST", "1 to 30/31"),
  // but the DB has strict lowercase checks — normalise before use.
  contractRow.status = normalizeStatus(contractRow.status);
  contractRow.gst_option = normalizeGstOption(contractRow.gst_option);

  const rSheet = wb.Sheets["Resources_Raw"] ?? wb.Sheets["Resources"];
  const rRows = rSheet
    ? XLSX.utils.sheet_to_json<Record<string, unknown>>(rSheet, { defval: "" })
    : [];
  return { contractRow, resourceRows: rRows };
}

function normalizeStatus(v: unknown): ContractStatus {
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "active" || s === "inactive" || s === "expired") return s;
  if (s === "lost" || s === "rejected" || s === "pending") return "inactive";
  return "active";
}

function normalizeGstOption(v: unknown): "csgst" | "igst" | "none" {
  const s = String(v ?? "").trim().toLowerCase().replace(/[^a-z]/g, "");
  if (s.includes("igst")) return "igst";
  if (s === "none" || s === "na" || s === "") return s === "" ? "csgst" : "none";
  return "csgst";
}


function safeJsonArray(v: unknown): unknown[] {
  if (v == null || v === "") return [];
  if (Array.isArray(v)) return v;
  try {
    const p = JSON.parse(String(v));
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

/** Read-only look at what an uploaded workbook would do, before touching the DB. */
export async function inspectContractWorkbook(buf: ArrayBuffer): Promise<{
  code: string;
  unitId: string;
  existing: { id: string; status: string; unitId: string } | null;
}> {
  const { contractRow } = await parseContractWorkbook(buf);
  const code = String(contractRow.contract_code ?? "").trim();
  if (!code) throw new Error("Missing contract_code in workbook");
  const unitId = String(contractRow.unit_id ?? "").trim();
  if (!unitId) throw new Error("Missing unit_id in workbook");

  const { data, error } = await supabase
    .from("client_contracts" as never)
    .select("id, status, unit_id")
    .eq("contract_code", code)
    .maybeSingle();
  if (error) throw error;
  const row = data as Record<string, unknown> | null;
  return {
    code,
    unitId,
    existing: row
      ? {
          id: String(row.id),
          status: String(row.status ?? ""),
          unitId: String(row.unit_id ?? ""),
        }
      : null,
  };
}

export async function importContractFromXlsx(buf: ArrayBuffer): Promise<{
  action: "created" | "updated";
  contractCode: string;
}> {
  const { contractRow, resourceRows } = await parseContractWorkbook(buf);
  const code = String(contractRow.contract_code ?? "").trim();
  if (!code) throw new Error("Missing contract_code in workbook");
  const unitId = String(contractRow.unit_id ?? "").trim();
  if (!unitId) throw new Error("Missing unit_id in workbook");

  const row = {
    contract_code: code,
    unit_id: unitId,
    start_date: contractRow.start_date ? String(contractRow.start_date) : null,
    end_date: contractRow.end_date ? String(contractRow.end_date) : null,
    expiry_date: contractRow.expiry_date ? String(contractRow.expiry_date) : null,
    description: String(contractRow.description ?? ""),
    service_type_id: contractRow.service_type_id ? String(contractRow.service_type_id) : null,
    payroll_window_id: contractRow.payroll_window_id ? String(contractRow.payroll_window_id) : null,
    billing_type_id: contractRow.billing_type_id ? String(contractRow.billing_type_id) : null,
    
    gst_option: normalizeGstOption(contractRow.gst_option),
    status: normalizeStatus(contractRow.status),
    // Imported client contracts must land in the Clients tab, not as prospects
    // (the column default is 'prospect').
    record_type: "client",
    approval_status: "approved",
    prospect_stage: "closed",
  };


  const existing = await supabase
    .from("client_contracts" as never)
    .select("id")
    .eq("contract_code", code)
    .maybeSingle();
  if (existing.error) throw existing.error;

  const existingId = existing.data
    ? String((existing.data as Record<string, unknown>).id)
    : null;

  // One active contract per unit — an import must never create a second one.
  if (row.status === "active") {
    await assertSingleActiveContract(unitId, existingId);
  }

  let contractId: string;
  let action: "created" | "updated";
  if (existingId) {
    contractId = existingId;
    const upd = await supabase
      .from("client_contracts" as never)
      .update(row as never)
      .eq("id", contractId);
    if (upd.error) throw upd.error;
    action = "updated";
  } else {
    const ins = await supabase
      .from("client_contracts" as never)
      .insert(row as never)
      .select("id")
      .single();
    if (ins.error) throw ins.error;
    contractId = String((ins.data as Record<string, unknown>).id);
    action = "created";
  }


  const resources: ContractResource[] = resourceRows.map((r) => ({
    designationId: String(r.designation_id ?? ""),
    serviceTypeId: String(r.service_type_id ?? ""),
    quantity: roleQuantity(r.quantity),
    shiftHours: normShift(Number(Number(r.shift_hours ?? 8))),
    payrollDayBaseId: r.payroll_day_base_id ? String(r.payroll_day_base_id) : null,
    billingDayBaseId: r.billing_day_base_id ? String(r.billing_day_base_id) : null,
        invoicePresentCap: r.invoice_present_cap === true,
    components: safeJsonArray(r.components_json) as ResourceComponent[],
    benefits: normalizeFormulaLineBases<BenefitItem>(safeJsonArray(r.benefits_json)),
    deductions: normalizeFormulaLineBases<BenefitItem>(safeJsonArray(r.deductions_json)),
    employerContributions: normalizeFormulaLineBases<BenefitItem>(safeJsonArray(r.employer_contributions_json)),
  }));
  await persistResources(contractId, resources);

  void logActivity({
    module: "Client Contracts",
    action: action === "created" ? "import-create" : "import-update",
    entityType: "client_contracts",
    entityId: contractId,
    entityLabel: code,
  });

  return { action, contractCode: code };
}
