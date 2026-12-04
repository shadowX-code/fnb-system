import { useEffect, useId, useRef, useState } from "react";
import { Ellipsis, ImageIcon, ImagePlus } from "lucide-react";
import AdminEvidenceFilePicker from "../../../../components/forms/AdminEvidenceFilePicker.jsx";
import ActionMenu from "../../../../components/ui/ActionMenu.jsx";
import Badge from "../../../../components/ui/Badge.jsx";
import { IMAGE_UPLOAD_ACCEPT, validateImageFile } from "../../../../utils/imageUpload.js";
import { readFinishedGoodImages } from "../../../../services/factoryFinishedGoodImageService.js";
import { FactoryBulkThumbnail, FactoryImagePreview } from "../FactoryImagePreview.jsx";

export function useFinishedGoodImages(sku) {
  const [record, setRecord] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!sku) return;
    let current = true;
    readFinishedGoodImages(sku).then(
      result => { if (current) setRecord(result); },
      cause => { if (current) setError(cause.message || "Product images could not be loaded."); },
    );
    return () => { current = false; };
  }, [sku, attempt]);

  return {
    record, error,
    retry() {
      setRecord(null);
      setError("");
      setAttempt(value => value + 1);
    },
  };
}

function DraftThumbnail({ image, index }) {
  const [localUrl, setLocalUrl] = useState("");
  useEffect(() => {
    if (!image.file) return;
    const url = URL.createObjectURL(image.file);
    setLocalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image.file]);

  const url = localUrl || image.url;
  return url
    ? <img src={url} alt={`Product image ${index + 1}`} className="h-full w-full object-contain" loading="lazy" />
    : <ImageIcon size={20} aria-hidden="true" />;
}

function ImageActions({ image, index, count, disabled, onAction, onReplace }) {
  const [open, setOpen] = useState(false);
  const label = `Image ${index + 1} actions`;
  const triggerButton = useRef(null);
  const items = [
    { name: "Set as primary", action: "primary", disabled: image.primary },
    { name: "Move earlier", action: "earlier", disabled: index === 0 },
    { name: "Move later", action: "later", disabled: index + 1 === count },
    { name: "Replace image", action: "replace" },
    { name: "Remove image", action: "remove" },
  ];
  return <AdminEvidenceFilePicker disabled={disabled} accept={IMAGE_UPLOAD_ACCEPT} label={`Replace image ${index + 1}`} onChange={onReplace}
    renderTrigger={choose => <ActionMenu open={open} onOpenChange={setOpen} width={168} ariaLabel={label}
      trigger={({ toggle }) => <button ref={triggerButton} type="button" className="icon-btn h-8 w-8" disabled={disabled}
        aria-label={label} aria-haspopup="menu" aria-expanded={open} title={label} onClick={toggle}><Ellipsis size={16} /></button>}>
      <div role="menu" aria-label={label}>
        {items.map(item => <button key={item.action} type="button" role="menuitem" disabled={item.disabled}
          className={`w-full rounded-control px-3 py-1.5 text-left hover:bg-[var(--theme-hover)] focus-visible:bg-[var(--theme-hover)] disabled:opacity-50 ${item.action === "remove" ? "text-danger" : "text-text-primary"}`}
          onClick={() => {
            setOpen(false);
            triggerButton.current?.focus();
            if (item.action === "replace") choose();
            else onAction(item.action);
          }}>{item.name}</button>)}
      </div>
    </ActionMenu>} />;
}

export function FactoryFinishedGoodImageEditor({ source, images, disabled, onChange }) {
  const [fileError, setFileError] = useState("");
  const titleId = useId();

  function select(file, index) {
    try {
      validateImageFile(file);
      setFileError("");
    } catch (error) {
      setFileError(error.message);
      return;
    }
    const next = { file, draftId: crypto.randomUUID(), primary: index == null ? images.length === 0 : images[index].primary };
    onChange(index == null ? [...images, next] : images.map((image, position) => position === index ? next : image));
  }

  function change(action, index) {
    const next = [...images];
    if (action === "primary") {
      onChange(next.map((image, position) => ({ ...image, primary: position === index })));
      return;
    }
    if (action === "remove") {
      const [removed] = next.splice(index, 1);
      if (removed.primary && next.length) next[0] = { ...next[0], primary: true };
    } else {
      const target = action === "earlier" ? index - 1 : index + 1;
      [next[index], next[target]] = [next[target], next[index]];
    }
    onChange(next);
  }

  return <section aria-labelledby={titleId} className="space-y-3 rounded-xl border border-border p-4">
    <div>
      <h3 id={titleId} className="text-sm font-semibold text-text-primary">Product Images</h3>
      <p className="mt-1 text-xs text-text-secondary">JPG, PNG or WebP · up to 5 MB each · 8 images per SKU</p>
    </div>
    {fileError && <p role="alert" className="text-sm text-danger">{fileError}</p>}
    {source.error ? <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-danger">{source.error}</p>
      <button type="button" className="btn-secondary" disabled={disabled} onClick={source.retry}>Retry loading images</button>
    </div> : !source.record ? <p role="status" className="text-sm text-text-secondary">Loading images…</p> :
      <ul aria-label="Product image order" className="flex flex-wrap gap-2">
        {images.map((image, index) => <li key={image.path || image.draftId} className="w-28 rounded-control border border-border">
          <div className="flex h-20 items-center justify-center rounded-t-control bg-[var(--theme-subtle)] p-1 text-text-muted">
            <DraftThumbnail image={image} index={index} />
          </div>
          <div className="flex min-h-9 items-center justify-between gap-1 px-1.5">
            {image.primary ? <Badge tone="success">Primary</Badge> : <span className="pl-1 text-xs text-text-secondary">{index + 1}</span>}
            <ImageActions image={image} index={index} count={images.length} disabled={disabled}
              onAction={action => change(action, index)} onReplace={file => select(file, index)} />
          </div>
        </li>)}
        {images.length < 8 && <li className="w-28">
          <AdminEvidenceFilePicker disabled={disabled} accept={IMAGE_UPLOAD_ACCEPT} label="Add Image" onChange={file => select(file)}
            renderTrigger={choose => <button type="button" disabled={disabled} onClick={choose}
              className="btn-secondary flex h-full min-h-[118px] w-full flex-col gap-2 border-dashed bg-[var(--theme-subtle)] px-2 text-xs">
              <ImagePlus size={18} aria-hidden="true" /> Add Image
            </button>} />
        </li>}
      </ul>}
  </section>;
}

export function FactoryFinishedGoodImagePreview({ sku, name }) {
  const { record } = useFinishedGoodImages(sku);
  const [expanded, setExpanded] = useState(false);
  const [preview, setPreview] = useState(null);
  const trigger = useRef(null);
  const galleryId = useId();
  const images = record?.images.filter(image => image.url) ?? [];
  const primary = images.find(image => image.primary) ?? images[0];
  if (!primary) return null;

  function thumbnail(image, label) {
    return <FactoryBulkThumbnail item={{ primary: label, imageUrl: image.url }} onPreview={(item, button) => {
      trigger.current = button;
      setPreview(item);
    }} />;
  }

  return <section aria-label="Product images" className="space-y-2">
    <div className="flex items-center gap-3">
      {thumbnail(primary, name)}
      <div>
        <h3 className="text-sm font-semibold text-text-primary">Product image</h3>
        {images.length > 1 && <button type="button" className="btn-ghost -ml-2 min-h-7 px-2 text-xs" aria-controls={galleryId}
          aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? "Hide gallery" : `View gallery (${images.length})`}</button>}
      </div>
    </div>
    {expanded && <ul id={galleryId} className="flex flex-wrap gap-2">
      {images.map((image, index) => <li key={image.path}>{thumbnail(image, `${name}, image ${index + 1}`)}</li>)}
    </ul>}
    {preview && <FactoryImagePreview item={preview} onClose={() => {
      setPreview(null);
      window.requestAnimationFrame(() => trigger.current?.focus());
    }} />}
  </section>;
}
