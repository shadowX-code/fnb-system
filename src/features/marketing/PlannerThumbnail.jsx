import MarketingMediaPreview from './MarketingMediaPreview.jsx';
import {plannerAttachments} from './contentPlanner.js';
import {marketingService} from './marketingService.js';

// Scoped to the mounted Planner identity, brand and period. Failed URLs are never cached.
export function plannerMediaSources(loadAttachments) {
 const sources=new Map(),galleries=new Map();
 function resolve(asset,thumbnail) {
  const key=JSON.stringify([asset.id,asset.object_path,asset.state,thumbnail]);
  const cached=sources.get(key);
  if(cached&&cached.expires>Date.now())return cached.promise;
  const entry={expires:Date.now()+240000,promise:null};
  entry.promise=marketingService.assetUrl(asset,{thumbnail}).catch(error=>{
   if(sources.get(key)===entry)sources.delete(key);
   throw error;
  });
  sources.set(key,entry);
  return entry.promise;
 }
 return {
  thumbnail:asset=>resolve(asset,true),
  original:asset=>resolve(asset,false),
  attachments:task=>{
   const key=task.id+':'+task.revision;
   if(galleries.has(key))return galleries.get(key);
   const request=loadAttachments(task).finally(()=>galleries.delete(key));
   galleries.set(key,request);
   return request;
  },
 };
}
export default function PlannerThumbnail({task,media,cover=false}) {
 const assets=task.cover?null:plannerAttachments(task);
 const asset=task.cover||assets?.[0];
 if(!asset)return null;
 return <MarketingMediaPreview key={asset.id} compact cover={cover} asset={asset} assets={assets}
   thumbnail={media?.thumbnail} fullSource={media?.original}
   attachmentCount={task.attachment_count} loadItems={media?()=>media.attachments(task):undefined}/>;
}
