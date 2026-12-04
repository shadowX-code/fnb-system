const bucket = 'finished-goods-images';
const pathPattern = /^[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/;

export async function catalogueWithProductPresentation(result, client) {
  if (result.error || !Array.isArray(result.data?.items) || !result.data.items.length) return result;
  const skuIds = [...new Set(result.data.items.map(item => item.sku_id).filter(Boolean))];
  if (!skuIds.length) return result;

  const { data, error } = await client.rpc('factory_finished_goods_catalogue_presentation', { p_skus: skuIds });
  if (error) {
    console.warn('Finished Goods catalogue presentation unavailable', { code: error.code });
    return result;
  }
  const rows = data ?? [];
  const imagePaths = rows.flatMap(row => (row.presentation.images ?? [])
    .filter(image => pathPattern.test(image.path) && image.path.startsWith(row.sku_id + '/')).map(image => image.path));
  const signed = imagePaths.length ? await client.storage.from(bucket).createSignedUrls(imagePaths, 1800) : { data: [] };
  if (signed.error) console.warn('Finished Goods catalogue images unavailable');
  const urls = new Map((signed.data ?? []).filter(item => item.signedUrl).map(item => [item.path, item.signedUrl]));
  const presentations = new Map(rows.map(({ sku_id, presentation }) => [sku_id, {
    ...presentation,
    images: (presentation.images ?? []).flatMap(({ path, ...image }) => {
      if (!path.startsWith(sku_id + '/')) return [];
      const url = urls.get(path);
      return url ? [{ ...image, url }] : [];
    }),
  }]));
  return { ...result, data: { ...result.data, items: result.data.items.map(item =>
    presentations.has(item.sku_id) ? { ...item, presentation: presentations.get(item.sku_id) } : item) } };
}
