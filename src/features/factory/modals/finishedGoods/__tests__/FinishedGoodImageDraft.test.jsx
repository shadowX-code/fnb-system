/* @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FinishedGoodMasterModal from "../FactoryFinishedGoodMasterModal.jsx";
import { FactoryFinishedGoodImagePreview } from "../../../components/finishedGoods/FactoryFinishedGoodImages.jsx";
import { commitFinishedGoodImageDraft, readFinishedGoodImages } from "../../../../../services/factoryFinishedGoodImageService.js";

vi.mock("../../../../../services/factoryFinishedGoodImageService.js", () => ({
  readFinishedGoodImages: vi.fn(),
  commitFinishedGoodImageDraft: vi.fn(),
}));

const images = [
  { path: "sku/original.webp", primary: true, url: "https://example.test/original.webp" },
  { path: "sku/second.webp", primary: false, url: "https://example.test/second.webp" },
];
const sku = { id: "sku", product_code: "FG-1", product_name: "Oil", pack_size_qty: 120, pack_size_uom: "g", category_id: "cat", b2b_price: null, shelf_life_days: null };
const photo = () => new File(["image"], "photo.webp", { type: "image/webp" });

async function openEditor() {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(<FinishedGoodMasterModal initialValue={sku} categories={[{ id: "cat", name: "Food" }]}
    onSave={onSave} onClose={onClose} onSaved={onSaved} />);
  await screen.findByRole("button", { name: "Add Image" });
  return { onSave, onClose, onSaved };
}

function action(index, name) {
  fireEvent.click(screen.getByRole("button", { name: `Image ${index} actions` }));
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

beforeEach(() => {
  vi.resetAllMocks();
  readFinishedGoodImages.mockResolvedValue({ revision: "revision-1", images });
  commitFinishedGoodImageDraft.mockResolvedValue(true);
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(() => "blob:preview"),
    revokeObjectURL: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Packaging SKU image drafts", () => {
  it("keeps staged files and image changes local when Cancel closes the editor", async () => {
    const { onClose, onSave } = await openEditor();
    fireEvent.change(screen.getByLabelText("Add Image"), { target: { files: [photo()] } });
    action(2, "Set as primary");
    action(1, "Remove image");
    expect(commitFinishedGoodImageDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledWith(false);
    expect(onSave).not.toHaveBeenCalled();
    expect(commitFinishedGoodImageDraft).not.toHaveBeenCalled();
  });

  it("saves all staged image changes together without rewriting an unchanged SKU", async () => {
    const { onSave, onSaved } = await openEditor();
    fireEvent.change(screen.getByLabelText("Replace image 1"), { target: { files: [photo()] } });
    action(2, "Move earlier");
    action(1, "Set as primary");
    expect(commitFinishedGoodImageDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save Packaging SKU" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ isExisting: true, cleanupSucceeded: true }));
    expect(onSave).not.toHaveBeenCalled();
    expect(commitFinishedGoodImageDraft).toHaveBeenCalledExactlyOnceWith("sku", "revision-1", [
      expect.objectContaining({ path: "sku/second.webp", primary: true }),
      expect.objectContaining({ file: expect.any(File), primary: false }),
    ]);
  });

  it("keeps image failure visible and retries without writing already saved fields again", async () => {
    const { onSave, onSaved } = await openEditor();
    commitFinishedGoodImageDraft.mockRejectedValueOnce(new Error("Could not upload product image."));
    fireEvent.change(screen.getByLabelText("Remarks"), { target: { value: "Updated note" } });
    action(2, "Set as primary");
    fireEvent.click(screen.getByRole("button", { name: "Save Packaging SKU" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Packaging changes were saved. Could not upload product image.");
    expect(onSaved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save Packaging SKU" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("requires reloading an image conflict before saving again", async () => {
    const { onSaved } = await openEditor();
    commitFinishedGoodImageDraft.mockRejectedValueOnce(Object.assign(new Error("Product images changed."), { code: "PT409" }));
    action(2, "Set as primary");
    fireEvent.click(screen.getByRole("button", { name: "Save Packaging SKU" }));
    const reload = await screen.findByRole("button", { name: "Reload saved images" });
    expect(screen.getByRole("button", { name: "Save Packaging SKU" }).disabled).toBe(true);
    expect(onSaved).not.toHaveBeenCalled();
    readFinishedGoodImages.mockResolvedValue({ revision: "revision-2", images });
    fireEvent.click(reload);
    await screen.findByRole("button", { name: "Add Image" });
    expect(readFinishedGoodImages).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Save Packaging SKU" }).disabled).toBe(false);
  });

  it("shows the primary photo and optional gallery with no edit controls in Product Details", async () => {
    render(<FactoryFinishedGoodImagePreview sku="sku" name="Oil" />);
    expect(await screen.findByRole("button", { name: "Preview image for Oil" })).not.toBeNull();
    expect(screen.queryByLabelText("Add Image")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "View gallery (2)" }));
    expect(screen.getByRole("button", { name: "Preview image for Oil, image 2" })).not.toBeNull();
  });
});
