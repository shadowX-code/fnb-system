import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ImageIcon, Star } from "lucide-react";
import AdminEvidenceFilePicker from "../../../../components/forms/AdminEvidenceFilePicker.jsx";
import Badge from "../../../../components/ui/Badge.jsx";
import Card from "../../../../components/ui/Card.jsx";
import { IMAGE_UPLOAD_ACCEPT } from "../../../../utils/imageUpload.js";
import {
  readFinishedGoodImages, removeUnlinkedFinishedGoodImages, saveFinishedGoodImages, uploadFinishedGoodImage,
} from "../../../../services/factoryFinishedGoodImageService.js";

export default function FactoryFinishedGoodImages({ sku, canEdit }) {
  const [record, setRecord] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [replacement, setReplacement] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    readFinishedGoodImages(sku).then(
      result => { if (current) setRecord(result); },
      cause => { if (current) setError(cause.message || "Product images could not be loaded."); },
    ).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [sku, reload]);

  const images = record?.images ?? [];
  const refresh = () => {
    setError("");
    setLoading(true);
    setReload(value => value + 1);
  };

  async function persist(makeList) {
    if (!record || busy) return;
    setBusy(true);
    setError("");
    let uploaded;
    try {
      const next = await makeList(path => { uploaded = path; });
      const result = await saveFinishedGoodImages(sku, record.revision, next);
      setRecord(result);
      setReplacement(null);
      try {
        await removeUnlinkedFinishedGoodImages(result.removed);
      } catch {
        setError("The images were saved. A detached file could not be cleaned up.");
      }
    } catch (cause) {
      if (uploaded) await removeUnlinkedFinishedGoodImages([uploaded]).catch(() => {});
      setError(cause.message || "Product images could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  function upload(file) {
    void persist(async rememberUpload => {
      const added = await uploadFinishedGoodImage(sku, file);
      rememberUpload(added.path);
      return replacement
        ? images.map(image => image.path === replacement ? { ...added, primary: image.primary } : image)
        : [...images, { ...added, primary: images.length === 0 }];
    });
  }

  function move(at, by) {
    const next = [...images];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    void persist(() => next);
  }

  function remove(path) {
    const next = images.filter(image => image.path !== path);
    if (next.length && !next.some(image => image.primary)) next[0] = { ...next[0], primary: true };
    void persist(() => next);
  }

  return <Card title="Product Images">
    <div className="space-y-3" aria-busy={loading || busy}>
      {error && <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-danger" role="alert">{error}</p>
        <button className="btn-secondary" type="button" onClick={refresh} disabled={busy || loading}>Refresh images</button></div>}
      {loading ? <p className="type-body-sm text-text-secondary" role="status">Loading images…</p>
        : !images.length && record && <p className="type-body-sm text-text-secondary">No images have been added.</p>}
      {images.length > 0 && <ol className="grid gap-3 sm:grid-cols-2">
        {images.map((image, index) => <li key={image.path} className="min-w-0 rounded-control border border-border p-3">
          <div className="relative flex h-28 items-center justify-center rounded-control bg-[var(--theme-subtle)]">
            {image.url ? <img src={image.url} width={image.width} height={image.height} alt={"Product image " + (index + 1)}
              className="h-full max-w-full object-contain" loading="lazy" /> : <ImageIcon size={28} aria-hidden="true" />}
            {image.primary && <span className="absolute left-2 top-2"><Badge tone="success">Primary</Badge></span>}
          </div>
          {canEdit && <div className="mt-2 flex flex-wrap items-center gap-1">
            <button type="button" className="icon-btn" aria-label={"Move image " + (index + 1) + " earlier"} disabled={busy || loading || index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
            <button type="button" className="icon-btn" aria-label={"Move image " + (index + 1) + " later"} disabled={busy || loading || index === images.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
            {!image.primary && <button type="button" className="icon-btn" title="Set primary" aria-label={"Set image " + (index + 1) + " as primary"} disabled={busy || loading}
              onClick={() => void persist(() => images.map(item => ({ ...item, primary: item.path === image.path })))}><Star size={16} /></button>}
            <button type="button" className="btn-secondary" disabled={busy || loading} onClick={() => setReplacement(image.path)}>Replace <span className="sr-only">image {index + 1}</span></button>
            <button type="button" className="btn-secondary" disabled={busy || loading} onClick={() => remove(image.path)}>Remove <span className="sr-only">image {index + 1}</span></button>
          </div>}
        </li>)}
      </ol>}
      {record && canEdit && (images.length < 8 || replacement) && <div>
        <AdminEvidenceFilePicker file={null} disabled={busy || loading} accept={IMAGE_UPLOAD_ACCEPT} onChange={upload}
          label={busy ? "Saving images…" : replacement ? "Choose replacement for image " + (images.findIndex(image => image.path === replacement) + 1) : "Add product image"}
          helper="JPG, PNG or WebP · up to 5 MB · up to 8 images per SKU" />
        {replacement && <button className="btn-ghost mt-2" type="button" disabled={busy} onClick={() => setReplacement(null)}>Cancel replacement</button>}
      </div>}
    </div>
  </Card>;
}
