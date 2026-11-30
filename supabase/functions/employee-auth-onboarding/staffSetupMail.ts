type LeaseRpc = (
  name: string,
  args: Record<string, string>,
) => PromiseLike<{ data: unknown; error: unknown }>;

// Concurrent onboarding requests own independent leases. The database rechecks the
// employee and subject and expires a lease even if the worker stops before cleanup.
export async function withStaffSetupMailRequest(
  rpc: LeaseRpc,
  employee: string,
  subject: string,
  send: () => Promise<void>,
) {
  const lease = await rpc("transactional_staff_setup_begin", { p_employee: employee, p_subject: subject });
  if (lease.error || typeof lease.data !== "string") throw Error("Staff setup request unavailable");
  try {
    await send();
  } finally {
    try {
      const closed = await rpc("transactional_staff_setup_end", { p_request: lease.data });
      if (closed.error) throw Error("Lease cleanup failed");
    } catch {
      // Delivery may have succeeded. A cleanup failure alone must not trigger a second send.
      console.warn("Staff setup mail authorization will expire automatically");
    }
  }
}
