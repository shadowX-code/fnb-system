import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import TransactionalEmailPage from "../TransactionalEmailPage.jsx";
import AuditDetailsDrawer from "../../../../components/audit/AuditDetailsDrawer.jsx";

const { read, provider } = vi.hoisted(() => ({ read:vi.fn(),provider:vi.fn() }));
vi.mock("../../../../services/transactionalEmailService.js",()=>({
  TRANSACTIONAL_EMAIL_ENVIRONMENT:"Staging",transactionalEmailService:{read,provider},
}));
afterEach(()=>{cleanup();vi.resetAllMocks();});

it("keeps provider account usage distinct from observed delivery and exposes signed archive results",async()=>{
  const row={id:"archive",brand:"idamans",stream:"operational",status:"delivered",reference:"ID-759",notification:"order_confirmed",
    audience:"buyer",recorded_at:"2026-12-02T15:50:00Z",provider_updated_at:"2026-12-02T15:50:07Z"};
  read.mockResolvedValue({counts:{delivered:1},types:["order_confirmed"],rows:[row],matched:1,
    usage:[{brand:"idamans",daily:2,monthly:5}]});
  provider.mockResolvedValue({usage_status:"live",usage:{source:"resend_api",captured_at:"2026-12-03T00:00:00Z",
    daily:{used:81,limit:100},monthly:{used:183,limit:3000}}});
  render(<TransactionalEmailPage />);
  expect(await screen.findByText("81 / 100")).toBeTruthy();
  expect(screen.getByText("Near limit")).toBeTruthy();
  expect(screen.getByText("FeedX-observed usage")).toBeTruthy();

  fireEvent.click(screen.getByRole("tab",{name:"Delivery Logs"}));
  expect(await screen.findByText("ID-759")).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox",{name:"Search deliveries"}),{target:{value:"ID-759"}});
  expect(await screen.findByText("ID-759")).toBeTruthy();
  await vi.waitFor(()=>expect(read).toHaveBeenCalledWith({search:"ID-759",offset:0}));
  fireEvent.click(screen.getByRole("button",{name:"View"}));
  expect(within(screen.getByRole("dialog")).getByText("Delivered")).toBeTruthy();
});

it("renders structured outcomes instead of a fictitious before and after comparison",()=>{
  render(<AuditDetailsDrawer onClose={()=>{}} event={{title:"Mail audit",module:"transactional_email",
    after:{Outcomes:[{diagnostic:{code:"not_approved"},provider_reference:"verified-record",token:"redacted-value"}]}}} />);
  expect(screen.getByText("Delivery outcomes")).toBeTruthy();
  expect(screen.getByText("not_approved")).toBeTruthy();
  expect(screen.getByText("verified-record")).toBeTruthy();
  expect(screen.queryByText("Before")).toBeNull();
  expect(screen.queryByText("redacted-value")).toBeNull();
});
