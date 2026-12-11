import {useEffect,useRef,useState} from 'react';
import {Image as ImageIcon,Play,FileText} from 'lucide-react';
import Modal from '../../components/feedback/Modal.jsx';
import MediaLightbox from '../../components/media/MediaLightbox.jsx';
import {marketingService} from './marketingService.js';
const resolveSource=asset=>marketingService.assetUrl(asset);
export default function MarketingMediaPreview({asset,assets,compact=false,cover=false,interactive=true,thumbnail,loadItems,attachmentCount,fullSource=resolveSource}) {
 const [url,setUrl]=useState(''),[error,setError]=useState(false),[retry,setRetry]=useState(0),[open,setOpen]=useState(false);
 const target=useRef(null),active=useRef(false);
 const [gallery,setGallery]=useState(null),[galleryError,setGalleryError]=useState(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
 useEffect(()=>{
  let live=true,observer;
  setUrl('');setError(false);
  const load=()=>Promise.resolve((thumbnail||resolveSource)(asset)).then(value=>{if(live)setUrl(value)}).catch(()=>{if(live)setError(true)});
  if(asset&&!thumbnail)load();
  if(asset&&thumbnail&&asset.mime_type?.startsWith('image/')&&typeof IntersectionObserver==='function'){
   observer=new IntersectionObserver(entries=>{
    if(live&&entries.some(entry=>entry.isIntersecting)){observer.disconnect();load();}
   },{rootMargin:'160px'});
   if(target.current)observer.observe(target.current);
  }
  return()=>{live=false;observer?.disconnect()};
 },[asset?.id,asset?.state,asset?.object_path,retry,thumbnail]);
 async function openPreview(event){
  event.stopPropagation();
  setOpen(true);setGalleryError(false);
  if(!loadItems)return;
  setGallery(null);
  try{const loaded=await loadItems();if(active.current)setGallery(loaded);}
  catch{if(active.current)setGalleryError(true);}
 }
 if(!asset)return <span className={cover?"marketing-preview-cover marketing-preview-empty":compact?"marketing-preview-compact marketing-preview-empty":"planner-thumbnail planner-thumbnail-empty"} aria-label="No media attached"><ImageIcon size={20}/></span>;
 const document=asset.mime_type==='application/pdf',video=asset.mime_type?.startsWith('video/'),items=loadItems?(gallery||[]):assets?.length?assets:[asset],count=attachmentCount??items.length,preview=document?<FileText size={compact?24:36} aria-label="PDF document"/>:thumbnail&&video?<><ImageIcon size={20}/><Play size={compact?18:24} className="marketing-preview-play" aria-hidden="true"/></>:error?<span>{compact?<ImageIcon size={20}/>: 'Media preview unavailable.'}</span>:!url?<span>{compact?<ImageIcon size={20}/>: 'Loading media…'}</span>:video?<><video src={url+'#t=0.1'} muted playsInline preload="metadata" onError={()=>setError(true)}/><Play size={compact?18:24} className="marketing-preview-play" aria-hidden="true"/></>:<img src={url} alt={asset.filename} loading="lazy" onError={()=>setError(true)}/>;
 return <><figure ref={target} className={cover?'marketing-preview-cover':compact?'marketing-preview-compact':'marketing-preview'}>{interactive?<button type="button" className="marketing-preview-trigger" aria-label={`Preview ${asset.filename}`} onClick={openPreview}>{preview}{compact&&count>1?<span className="marketing-preview-count">{count}</span>:null}</button>:<div className="marketing-preview-trigger">{preview}</div>}{!compact&&!cover?<figcaption>{asset.filename}</figcaption>:null}{error&&!compact&&!cover&&!['retired','retiring'].includes(asset.state)?<button className="btn-secondary" onClick={()=>setRetry(v=>v+1)}>Retry preview</button>:null}</figure>{open&&items.length?<MediaLightbox items={items} index={Math.max(0,items.findIndex(v=>v.id===asset.id))} resolveSource={fullSource} onClose={()=>setOpen(false)}/>:null}{open&&!items.length?<Modal title={asset.filename} onClose={()=>setOpen(false)}><p role={galleryError||gallery?'alert':'status'}>{galleryError||gallery?'Media preview unavailable.':'Loading media…'}</p></Modal>:null}</>;
}
