import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import FactoryMestiCalibrationPage from "../FactoryMestiCalibrationPage.jsx";
import { malaysiaBusinessDateInput } from "../../utils/factoryDates.js";

const service = vi.hoisted(() => ({
  listMestiCalibrationSchedule: vi.fn(), listMestiCalibrationRecords: vi.fn(),
  previewMestiCalibration: vi.fn(), recordMestiCalibration: vi.fn(), verifyMestiCalibration: vi.fn(),
}));
const exportCsv = vi.hoisted(() => vi.fn());
vi.mock("../../../../services/factoryService.js", () => ({ factoryService: service }));
vi.mock("../../../../lib/tabularFile.js", () => ({ downloadCsv: exportCsv }));
vi.mock("../../hooks/useFactoryMasterData.js", () => ({ default: () => ({}) }));
vi.mock("../../hooks/useFactoryPermissions.js", () => ({ default: () => ({ can: () => true }) }));
vi.mock("../../components/FeedXDatePicker.jsx", () => ({
  default: ({ value, onChange, placeholder, maxDate }) => <input aria-label={placeholder} type="date" max={maxDate} value={value} onChange={(event) => onChange(event.target.value)} />,
}));

const thermometer = {
  id: "version-2", logical_requirement_id: "thermometer-temp", equipment_name: "Digital Thermometer",
  equipment_code: "thermo-01", calibration_type: "Temperature", interval_months: 12, status: "failed",
  latest_date: "2026-11-30", last_calibration: "2026-11-26", next_due: "2027-11-26",
  latest_result: "pass", latest_verification: "awaiting_verification", due_status: "not_calibrated", unresolved_failure: true,
};
const certificate = {
  id: "record-1", logical_requirement_id: "thermometer-temp", requirement_id: "version-1", requirement_version: 1,
  equipment_snapshot: { equipment_name: "Digital Thermometer", equipment_code: "thermo-01" },
  calibrated_date: "2026-11-26", scheduled_due_date: "2026-12-07", calibration_type: "Temperature",
  result: "pass", status: "verified", recorded_at: "2026-12-07T14:24:47Z", verified_at: "2026-12-07T14:25:57Z",
};
const probe = { ...certificate, id: "record-2", logical_requirement_id: "different", equipment_snapshot: { equipment_name: "Probe" } };
beforeEach(() => {
  service.listMestiCalibrationSchedule.mockResolvedValue([thermometer]);
  service.listMestiCalibrationRecords.mockResolvedValue([certificate, probe]);
  service.previewMestiCalibration.mockResolvedValue({ scheduled_due: "2026-12-07", current_due: "2027-11-26", proposed_next_due: "2027-12-01" });
  service.recordMestiCalibration.mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function choose(scope, name, option) {
  fireEvent.click(within(scope).getByRole("button", { name, exact: true }));
  fireEvent.click(await screen.findByRole("option", { name: option, exact: true }));
}

it("shows one calibration row with independent result, verification and unresolved due status", async () => {
  render(<FactoryMestiCalibrationPage />);
  expect(screen.getByRole("tab", { name: "Calibration" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Setup" })).toBeTruthy();
  expect(screen.queryByRole("tab", { name: "Records" })).toBeNull();
  const row = await screen.findByRole("row", { name: /Digital Thermometer/ });
  for (const value of ["Pass", "Awaiting Verification", "Not Calibrated", "Failure unresolved", "Last valid 26/11/2026"]) {
    expect(within(row).getByText(value)).toBeTruthy();
  }
  await choose(document.body, "Result", "Fail");
  expect(screen.queryByRole("row", { name: /Digital Thermometer/ })).toBeNull();
  expect(service.listMestiCalibrationRecords).not.toHaveBeenCalled();
});

it("keeps record history scoped to the logical requirement and exports global history with the original due date", async () => {
  render(<FactoryMestiCalibrationPage />);
  const row = await screen.findByRole("row", { name: /Digital Thermometer/ });
  fireEvent.click(within(row).getByRole("button", { name: "History" }));
  let dialog = screen.getByRole("dialog", { name: "Calibration History" });
  const historic = await within(dialog).findByRole("row", { name: /Digital Thermometer/ });
  expect(within(historic).getByText("07/12/2026")).toBeTruthy();
  expect(within(historic).getByText("Temperature")).toBeTruthy();
  expect(within(dialog).queryByRole("row", { name: /Probe/ })).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "Close", exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "Calibration History", exact: true }));
  dialog = screen.getByRole("dialog", { name: "Calibration History" });
  await within(dialog).findByRole("row", { name: /Probe/ });
  fireEvent.click(within(dialog).getByRole("button", { name: "Export CSV" }));
  const [file, rows] = exportCsv.mock.lastCall;
  expect(file).toBe("calibration-history.csv");
  expect(rows).toHaveLength(3);
  expect(rows[1]).toEqual(expect.arrayContaining(["Temperature", 1, "2026-11-26", "2026-12-07", certificate.recorded_at, certificate.verified_at]));
});

it("rejects future dates and submits a backdated record only after its authoritative preview", async () => {
  render(<FactoryMestiCalibrationPage />);
  const row = await screen.findByRole("row", { name: /Digital Thermometer/ });
  fireEvent.click(within(row).getByRole("button", { name: "Record Calibration" }));
  const dialog = screen.getByRole("dialog", { name: "Record Calibration" });
  const date = within(dialog).getByLabelText("Calibration Date");
  expect(date.max).toBe(malaysiaBusinessDateInput());
  fireEvent.change(date, { target: { value: "2099-01-01" } });
  expect(within(dialog).getByText("Enter a Calibration Date on or before today.")).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: "Submit Record" }).disabled).toBe(true);
  fireEvent.change(date, { target: { value: "2026-11-26" } });
  await within(dialog).findByText("01/12/2027");
  expect(service.previewMestiCalibration).toHaveBeenLastCalledWith("version-2", "2026-11-26");
  await choose(dialog, "Calibration Result", "Pass");
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Submit Record" })));
  expect(service.recordMestiCalibration).toHaveBeenCalledWith("version-2", expect.objectContaining({
    calibrated_date: "2026-11-26", scheduled_due_date: "2026-12-07", result: "pass",
  }));
});
