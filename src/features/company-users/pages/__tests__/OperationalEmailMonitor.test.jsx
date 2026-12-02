import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OperationalEmailMonitor from "../OperationalEmailMonitor.jsx";

const { health } = vi.hoisted(() => ({ health: vi.fn() }));
vi.mock("../../../../services/auditLogService.js", () => ({ auditLogService: { readOperationalEmailHealth: health } }));
afterEach(() => { cleanup(); health.mockReset(); });

it("renders diagnostics, displays the paused worker, and requests an authoritative filtered view", async () => {
  const record = {
    id: "fixture", topic: "payment_result", status: "retry", attempts: 2, audience: "agent", milestone: "verified",
    diagnostic: "provider_rate_limit", next_attempt_at: "2026-12-02T12:34:00Z", email: "never-shown@example.test",
  };
  const report = { capture_open: false, worker_configured: true, scheduler_configured: true, counts: { retry: 4 }, rows: [record] };
  health.mockResolvedValueOnce(report).mockResolvedValueOnce({ ...report, rows: [] });
  render(<OperationalEmailMonitor />);
  expect(await screen.findByText("Provider rate limit")).toBeTruthy();
  expect(screen.getByText("Capture paused")).toBeTruthy();
  expect(screen.getByText("Worker credential present")).toBeTruthy();
  expect(screen.getByText("Scheduler configured")).toBeTruthy();
  expect(screen.queryByText(record.email)).toBeNull();
  const table = screen.getByRole("table");
  expect(table.textContent).toContain("Retry scheduled");
  expect(table.textContent).toContain("2 Dec 2026");
  expect(health).toHaveBeenCalledWith(null);

  fireEvent.click(screen.getByRole("button", { name: /Delivery status/i }));
  fireEvent.click(screen.getByRole("option", { name: "Delivered" }));
  expect(await screen.findByText("No deliveries match this status")).toBeTruthy();
  expect(health).toHaveBeenLastCalledWith("delivered");
});

it("distinguishes a failed load from a clear queue and refreshes without sending", async () => {
  health.mockRejectedValueOnce(Error("Unavailable")).mockResolvedValueOnce({ counts: {}, rows: [] });
  render(<OperationalEmailMonitor />);
  expect((await screen.findByRole("alert")).textContent).toContain("Delivery records are unavailable");
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByText("No operational email activity")).toBeTruthy();
});
