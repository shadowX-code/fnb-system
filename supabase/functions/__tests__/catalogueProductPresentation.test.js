import { expect, it, vi } from "vitest";
import { catalogueWithProductPresentation } from "../agent-portal-v1/cataloguePresentation.mjs";

it("signs only eligible SKU images without rewriting existing pricing or availability", async () => {
  const sku = "a559de12-42d6-44ed-b2ab-10c6fa387084";
  const image = "7767a78d-ebec-4f78-8510-8d42e888ff36.webp";
  const path = sku + "/" + image;
  const result = { data: { next_cursor: "cursor", items: [{ sku_id: sku, unit_price: 13.9 }] }, error: null };
  const sign = vi.fn().mockResolvedValue({ data: [{ path, signedUrl: "https://example.test/signed" }] });
  const rpc = vi.fn().mockResolvedValue({ data: [
    { sku_id: sku, presentation: { names: { ms: "Sambal Udang Kering" }, packaging: { quantity: 120, unit: "g" }, images: [
      { path, width: 640, height: 956, primary: true },
      { path: "caa99988-edcd-497b-b31f-66de0de3542b/" + image, width: 640, height: 956, primary: false },
    ] } },
  ], error: null });
  const client = { rpc, storage: { from: () => ({ createSignedUrls: sign }) } };
  const projected = await catalogueWithProductPresentation(result, client);
  expect(rpc).toHaveBeenCalledWith("factory_finished_goods_catalogue_presentation", { p_skus: [sku] });
  expect(sign).toHaveBeenCalledWith([path], 1800);
  expect(projected.data.next_cursor).toBe(result.data.next_cursor);
  expect(projected.data.items[0]).toEqual({ ...result.data.items[0], presentation: {
    names: { ms: "Sambal Udang Kering" }, packaging: { quantity: 120, unit: "g" },
    images: [{ url: "https://example.test/signed", width: 640, height: 956, primary: true }],
  } });
});
