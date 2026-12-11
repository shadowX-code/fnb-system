import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import TrendChart from "./TrendChart.jsx";

it("breaks line and area paths at missing months and plots recorded zero", () => {
  const { container } = render(<TrendChart preserveGaps type="area" labels={["Jan", "Feb", "Mar", "Apr"]}
    series={[{ name: "Revenue", data: [0, null, 30, 50], stroke: "green" }]} />);
  const lines = [...container.querySelectorAll('path[stroke="green"]')];
  expect(lines).toHaveLength(2);
  expect(lines[0].getAttribute("d")).toMatch(/^M 0 [\d.]+$/);
  expect(lines[1].getAttribute("d")).toMatch(/^M 66\.\d+ [\d.]+ C /);
  expect(container.querySelectorAll("circle")).toHaveLength(3);
});

it("renders a genuine zero-only series as evidence", () => {
  const { container } = render(<TrendChart preserveGaps labels={["Jan", "Feb"]}
    series={[{ name: "Revenue", data: [0, null], stroke: "green" }]} />);
  expect(screen.queryByText("Not enough saved monthly records yet")).toBeNull();
  expect(container.querySelectorAll("circle")).toHaveLength(1);
});

it("retains a gap, a visible recorded zero, and the sign on currency ticks", () => {
  const { container } = render(<TrendChart preserveGaps labels={["Jul", "Aug", "Sep"]}
    series={[{ name: "Gross Profit", data: [-1000, null, 0], stroke: "green" }]} />);
  expect(screen.getByText("−RM 1.0k")).toBeTruthy();
  expect(container.querySelectorAll("svg circle")).toHaveLength(2);
  expect(container.querySelectorAll("path[stroke=green]")).toHaveLength(2);
  const gap = screen.getByRole("button", { name: "Aug: Gross Profit unavailable" });
  fireEvent.focus(gap);
  expect(screen.getAllByText("Aug")).toHaveLength(2);
  fireEvent.keyDown(gap, { key: "Escape" });
  expect(screen.getAllByText("Aug")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Sep: Gross Profit 0" })).toBeTruthy();
});
