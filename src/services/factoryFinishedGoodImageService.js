import { supabase } from "../lib/supabase.ts";
import { optimizeImageBlob, validateImageFile } from "../utils/imageUpload.js";

const storage = () => supabase.storage.from("finished-goods-images");

async function previews(record) {
  if (!record.images.length) return record;
  const { data, error } = await storage().createSignedUrls(record.images.map(image => image.path), 1800);
  if (error) throw error;
  const urls = new Map((data ?? []).map(image => [image.path, image.signedUrl]));
  return { ...record, images: record.images.map(image => ({ ...image, url: urls.get(image.path) })) };
}

export async function readFinishedGoodImages(sku) {
  const { data, error } = await supabase.rpc("factory_finished_good_images", { p_sku: sku });
  if (error) throw error;
  return previews(data);
}

export async function uploadFinishedGoodImage(sku, file) {
  validateImageFile(file);
  const { blob, width, height } = await optimizeImageBlob(file, { maxLongSide: 1200 });
  if (blob.type !== "image/webp" || blob.size > 2 * 1024 * 1024) {
    throw new Error("Choose an image this browser can optimize to WebP under 2 MB.");
  }
  const path = sku + "/" + crypto.randomUUID() + ".webp";
  const { error } = await storage().upload(path, blob, { contentType: "image/webp", cacheControl: "1800" });
  if (error) throw error;
  return { path, width, height };
}

export async function removeUnlinkedFinishedGoodImages(paths) {
  if (!paths.length) return;
  const { error } = await storage().remove(paths);
  if (error) throw error;
}

export async function saveFinishedGoodImages(sku, revision, images) {
  const { data, error } = await supabase.rpc("factory_finished_good_images_save", {
    p_sku: sku,
    p_revision: revision,
    p_images: images.map(({ path, width, height }) => ({ path, width, height })),
    p_primary: images.find(image => image.primary)?.path ?? null,
  });
  if (error) throw error;
  // A preview failure must not hide a committed change or prevent detached files from being removed.
  return previews(data).catch(() => data);
}
