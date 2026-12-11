import {useEffect,useRef,useState} from 'react';
import {Upload,Plus,X,ChevronLeft,ChevronRight} from 'lucide-react';
import AdminSortableList from '../../components/ui/AdminSortableList.jsx';
import Modal from '../../components/feedback/Modal.jsx';
import AdminSegmentedControl from '../../components/forms/AdminSegmentedControl.jsx';
import AsyncDataSurface from '../../components/feedback/AsyncDataSurface.jsx';
import AdminPagination from '../../components/tables/AdminPagination.jsx';
import MarketingMediaPreview from './MarketingMediaPreview.jsx';
import DriveMediaBrowser from './DriveMediaBrowser.jsx';
import {driveService} from './driveService.js';
import {marketingService} from './marketingService.js';
import {instagramPngPreparation,publishingMediaEligible,publishingMediaSelectable,publishingSelectionMimeTypes} from './publishingMedia.js';
const EMPTY_ASSETS=[];
const fileKey=file=>file.selection_id||file.id;
const attachmentTypes=['image/jpeg','image/png','image/webp','video/mp4','application/pdf'];
const eligible=(asset,format,channel,attachments=false)=>attachments?asset.state==='ready'&&attachmentTypes.includes(asset.mime_type)&&asset.size_bytes<=104857600:publishingMediaSelectable(asset,format,channel);
export default function MarketingMediaPicker({brand,format,channel,values=[],assets=EMPTY_ASSETS,onChange,onAssetsResolved,disabled=false,thumbnailPreviews=false,initialOpen=false,attachments=false,renderActions,previewSources}){
 const mediaChannel=attachments?undefined:channel;
 const scope=JSON.stringify([brand.organization_id,brand.id,format,mediaChannel,attachments]);const activeScope=useRef(scope);activeScope.current=scope;
 const saving=useRef(false),prepared=useRef(new Map());
 const [pending,setPending]=useState(()=>values.map(id=>({id})));
 const [open,setOpen]=useState(initialOpen),[tab,setTab]=useState('drive'),[known,setKnown]=useState(assets),[rows,setRows]=useState([]),[page,setPage]=useState(1),[total,setTotal]=useState(0),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{activeScope.current=scope;return()=>{activeScope.current=null};},[scope]);
 useEffect(()=>{setKnown(assets);setRows([]);setPage(1);setTotal(0);setError('');setBusy(false);setOpen(initialOpen);setPending(values.map(id=>({id})));prepared.current.clear();saving.current=false;},[brand.organization_id,brand.id,format,mediaChannel,attachments]);
 useEffect(()=>{setKnown(current=>[...new Map([...current,...assets].map(a=>[a.id,a])).values()]);},[assets]);
 useEffect(()=>{let live=true;if(!open||tab!=='existing')return;setLoading(true);marketingService.listing({organizationId:brand.organization_id,brandId:brand.id,kind:'assets',page,pageSize:20}).then(data=>{if(live){setRows(data.rows);setTotal(data.total_count);setKnown(current=>[...new Map([...current,...data.rows].map(a=>[a.id,a])).values()]);}}).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setLoading(false)});return()=>{live=false};},[open,tab,page,brand.id]);
 function assetFor(entry){return entry.id?known.find(a=>a.id===entry.id):null;}
 function driveIdentity(entry){
  const source=assetFor(entry)?.source_metadata,key=entry.file?fileKey(entry.file):source?.selection_id,version=entry.file?.version??source?.version;
  return key&&version!=null?JSON.stringify([key,String(version)]):null;
 }
 function matchesDrive(entry,file){const identity=driveIdentity(entry);return Boolean(identity&&identity===driveIdentity({file}));}
 function matchesAsset(entry,asset){return entry.id===asset.id||Boolean(asset.source_kind==='drive'&&asset.source_metadata?.selection_id&&matchesDrive(entry,{selection_id:asset.source_metadata.selection_id,version:asset.source_metadata.version}));}
 function toggle(entry,match){
  if(disabled||saving.current)return;
  setError('');
  if(pending.some(match)){setPending(pending.filter(value=>!match(value)));return;}
  if(!attachments&&format!=='carousel'){setPending([entry]);return;}
  if(pending.length>=10){setError(attachments?'A task supports up to 10 attachments. Remove a file first.':'A carousel supports up to 10 items. Remove an item first.');return;}
  setPending([...pending,entry]);
 }
 function select(asset){
  if(!eligible(asset,format,mediaChannel,attachments)){setError(attachments?'Choose a ready JPG, PNG, WebP, MP4 or PDF attachment up to 100 MB.':'Choose compatible media: images up to 8 MB; Instagram images require JPEG. Videos require MP4.');return;}
  setKnown(current=>[...new Map([...current,asset].map(a=>[a.id,a])).values()]);
  toggle({id:asset.id},entry=>matchesAsset(entry,asset));
 }
 async function upload(file){
  if(disabled||saving.current)return;
  if(!eligible({state:'ready',mime_type:file.type,size_bytes:file.size},format,mediaChannel,attachments)){setError(attachments?'Choose a supported attachment up to 100 MB.':'Choose compatible media: images up to 8 MB, MP4 up to 50 MB.');return;}
  const expectedScope=scope;saving.current=true;setBusy(true);setError('');
  try{const asset=await driveService.upload(brand.organization_id,brand.id,file,mediaChannel,format);if(activeScope.current!==expectedScope)return;
   saving.current=false;select(asset);
  }catch(e){if(activeScope.current===expectedScope)setError(e.message)}finally{if(activeScope.current===expectedScope){saving.current=false;setBusy(false)}}
 }
 async function confirm(selection=pending,close=true){
  if(disabled||saving.current)return;
  const expectedScope=scope;saving.current=true;setBusy(true);setError('');setPending(selection);
  try{
   const ids=[];
   for(const entry of selection){
    let id=entry.id;
    if(entry.file){
     const key=JSON.stringify([fileKey(entry.file),entry.file.version]);
     let asset=prepared.current.get(key);
     if(!asset){asset=await driveService.import(brand.organization_id,brand.id,entry.file,mediaChannel,format);if(activeScope.current!==expectedScope)return;
      if(!(attachments?eligible(asset,format,mediaChannel,true):publishingMediaEligible(asset,format,mediaChannel)))throw new Error(attachments?'This attachment is unavailable or unsupported. Choose a JPG, PNG, WebP, MP4 or PDF up to 100 MB.':'This file is not compatible. Choose another image or MP4 video.');
      prepared.current.set(key,asset);setKnown(current=>[...new Map([...current,asset].map(a=>[a.id,a])).values()]);
     }
     id=asset.id;
    }
    if(entry.id){
     const original=known.find(asset=>asset.id===entry.id);
     if(original&&!attachments&&instagramPngPreparation(original,format,mediaChannel)){const asset=await driveService.prepareMedia(brand.organization_id,brand.id,original,mediaChannel,format);if(activeScope.current!==expectedScope)return;
      if(!publishingMediaEligible(asset,format,mediaChannel))throw new Error('Image preparation did not produce compatible media. Your selection is kept.');
      id=asset.id;prepared.current.set(`asset:${entry.id}`,asset);setKnown(current=>[...new Map([...current,asset].map(a=>[a.id,a])).values()]);
     }
    }
    if(!ids.includes(id))ids.push(id);
   }
   const resolved=[...known,...prepared.current.values()];
   onAssetsResolved?.(ids.map(id=>resolved.find(a=>a.id===id)).filter(Boolean));
   const result=await onChange(ids);
   if(activeScope.current!==expectedScope)return;
   if(result===false)throw new Error('Media could not be saved. Your selection is kept. Review the task error and try again.');
   if(close)setOpen(false);
  }catch(e){if(activeScope.current===expectedScope)setError(e.message||'Media could not be saved. Try again.');}
  finally{if(activeScope.current===expectedScope){saving.current=false;setBusy(false)}}
 }
 const sortable=!attachments&&format==='carousel';
 function move(source,target,position){
  if(disabled||busy||saving.current||source===target||!values.includes(source)||!values.includes(target))return;
  const next=values.filter(id=>id!==source);next.splice(next.indexOf(target)+(position==='after'?1:0),0,source);
  if(next.some((id,index)=>id!==values[index]))confirm(next.map(id=>({id})),false);
 }
 function selectedMedia(id,index,handle){const asset=known.find(a=>a.id===id);return <div className={`media-selection-item${sortable?' is-sortable':''}`} key={id}>
  {handle}{asset?<MarketingMediaPreview thumbnail={previewSources?.thumbnail} fullSource={previewSources?.original} compact={thumbnailPreviews||sortable} cover={thumbnailPreviews||sortable} asset={asset} assets={values.map(id=>known.find(a=>a.id===id)).filter(Boolean)}/>:<span className="text-sm">Preview unavailable</span>}
  {sortable?<><span className="media-selection-name" title={asset?.filename}>{asset?.filename||'Saved media'}</span><div className="media-order-controls"><span aria-label={`Position ${index+1} of ${values.length}`}>{index+1}</span>{[-1,1].map(direction=><button key={direction} type="button" className="icon-btn" disabled={disabled||busy||index+direction<0||index+direction>=values.length} aria-label={`Move ${asset?.filename||'media'} ${direction<0?'earlier':'later'}`} onClick={()=>move(id,values[index+direction],direction<0?'before':'after')}>{direction<0?<ChevronLeft size={14}/>:<ChevronRight size={14}/>}</button>)}</div></>:null}
  <button type="button" className="icon-btn media-selection-remove" aria-label={`Remove ${asset?.filename||'media'}`} disabled={disabled||busy} onClick={()=>confirm(values.filter(value=>value!==id).map(id=>({id})),false)}><X size={15}/></button>
 </div>}
 return <div className="space-y-3">
 {sortable?<><p className="text-sm text-text-secondary">Drag to reorder · selection order is publication order.</p><AdminSortableList key={scope} items={values} getId={id=>id} getLabel={id=>`Reorder ${known.find(a=>a.id===id)?.filename||'media'}`} disabled={disabled||busy} className="media-selection-sortable" onMove={move}>{({item,index,handle})=>selectedMedia(item,index,handle)}</AdminSortableList></>:<div className="media-selection">{values.map((id,index)=>selectedMedia(id,index))}</div>}
 <div className="media-selection-actions"><button type="button" className="btn-secondary" disabled={disabled||busy} onClick={()=>{setPending(values.map(id=>({id})));setOpen(true);setError('')}}><Plus size={15}/>{values.length&&!attachments&&format!=='carousel'?'Replace media':'Add media'}</button>{renderActions?.({disabled:disabled||busy})}</div>

 {!open&&error?<div><p role="alert" className="text-sm text-danger">{error}</p><button type="button" className="btn-secondary" disabled={disabled||busy} onClick={()=>confirm(pending,false)}>Retry media save</button></div>:null}
 {open?<Modal title={format==='reel_cover'?'Select Reel cover':'Select media'} size="xl" onClose={()=>{if(!busy)setOpen(false)}} footer={<><span role="status" aria-live="polite" className="mr-auto text-sm text-text-secondary">{busy?'Preparing and verifying media…':`${pending.length} selected`}</span><button className="btn-primary" type="button" disabled={busy||disabled} onClick={()=>confirm()}>{busy?'Saving…':'Done'}</button></>}>
 {!attachments&&channel==='instagram'&&['image','carousel'].includes(format)?<p className="text-sm text-text-secondary mb-3">PNG images are prepared as JPEG. Transparency and any required padding use white; originals stay unchanged.</p>:null}
 {attachments?<p className="text-sm text-text-secondary mb-3">Working files and references for any task type · up to 10 files. Publishing formats are checked separately.</p>:null}
 <AdminSegmentedControl label="Media source" value={tab} onChange={value=>{if(!busy){setTab(value);setError('')}}} options={[{value:'drive',label:'Google Drive'},{value:'upload',label:'Upload from device'},{value:'existing',label:'Existing FeedX media'}]}/>
 {error?<p role="alert" className="text-sm text-danger mt-3">{error}</p>:null}
 <div inert={busy||disabled} className={`mt-4 ${busy||disabled?'pointer-events-none opacity-60':''}`}>
 {tab==='drive'?<DriveMediaBrowser organizationId={brand.organization_id} brandId={brand.id} selectOnClick includeDocuments={attachments} isSelected={file=>pending.some(entry=>matchesDrive(entry,file))} onSelect={file=>{
  if(attachments?!attachmentTypes.includes(file.mimeType):!publishingSelectionMimeTypes(format,channel).includes(file.mimeType)){setError(attachments?'Choose a JPG, PNG, WebP, MP4 or PDF attachment.':'Choose an image, or MP4 for a Reel.');return;}
  toggle({file},entry=>matchesDrive(entry,file));
 }}/>:null}
 {tab==='upload'?<div className="media-upload-zone"><Upload size={28}/><strong>{attachments?'Choose a task attachment':format==='reel_cover'?'Choose a Reel cover':'Choose an image or video'}</strong><span>{attachments?'JPG, PNG, WebP, MP4 or PDF':format==='reel_cover'?'9:16 JPEG · up to 8 MB':'JPG, PNG, WebP or MP4'}{format==='reel_cover'?'':' · up to 100 MB'}</span><label className="btn-primary">Choose file<input className="sr-only" aria-label={attachments?'Upload task attachment':'Upload post media'} type="file" accept={attachments?attachmentTypes.join(','):publishingSelectionMimeTypes(format,channel).join(',')} disabled={busy} onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)upload(file)}}/></label></div>:null}
 {tab==='existing'?<><AsyncDataSurface loading={loading} error={null} isEmpty={!loading&&!rows.length} emptyTitle="No eligible saved media"><div className="drive-grid">{rows.filter(asset=>eligible(asset,format,mediaChannel,attachments)).map(asset=>{const selected=pending.some(entry=>matchesAsset(entry,asset));return <article className={`drive-tile p-3 ${selected?'is-selected':''}`} key={asset.id}><MarketingMediaPreview thumbnail={previewSources?.thumbnail} fullSource={previewSources?.original} asset={asset}/><button className="btn-secondary" type="button" onClick={()=>select(asset)} aria-pressed={selected} aria-label={`${selected?'Remove':'Select'} ${asset.filename}`}>{selected?'Selected':'Select media'}</button></article>})}</div></AsyncDataSurface><AdminPagination page={page} pageSize={20} total={total} onPageChange={setPage} onPageSizeChange={()=>{}}/></>:null}
 </div></Modal>:null}</div>;
}
