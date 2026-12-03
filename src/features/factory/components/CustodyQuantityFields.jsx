import { useState } from "react";
import Field from "../../../components/forms/AdminFormField.jsx";

const positive = quantity => Number.isSafeInteger(quantity) && quantity > 0;
export const returnReasons = [
  {value:"unsold",label:"Unsold Stock"}, {value:"near_expiry",label:"Near Expiry"},
  {value:"damaged_packaging",label:"Damaged Packaging"}, {value:"other",label:"Other"},
];

export function useCustodyQuantities(products, lots) {
  const [quantity,setQuantity] = useState({});
  const [adjustment,setAdjustment] = useState({});
  const lines = products.flatMap(product => {
    const stock = lots.filter(lot => lot.sku_id === product.sku_id);
    if (!stock.length) return [];
    const requested = Number(quantity[product.sku_id] || 0);
    let remaining = requested;
    const suggested = Object.fromEntries(stock.map(lot => {
      const take = Math.max(0, Math.min(lot.available_quantity,remaining));
      remaining -= take;
      return [lot.id,take];
    }));
    const selected = adjustment[product.sku_id] ?? suggested;
    const max = stock.reduce((sum,lot)=>sum+Number(lot.available_quantity),0);
    const items = stock.flatMap(lot=> Number(selected[lot.id])>0 ? [{lot_id:lot.id,quantity:Number(selected[lot.id])}] : []);
    const consistent = items.every(item=>positive(item.quantity) && item.quantity<=stock.find(lot=>lot.id===item.lot_id).available_quantity)
      && items.reduce((sum,item)=>sum+item.quantity,0)===requested;
    return [{product,requested,stock,suggested,selected,max,items,consistent,adjusted:Boolean(adjustment[product.sku_id])}];
  });
  const requested = lines.filter(line=>line.requested>0);
  const valid = requested.length>0 && lines.every(line=>line.requested===0 ||
    (positive(line.requested) && line.requested<=line.max && line.consistent))
    && Object.entries(quantity).every(([sku,value])=>!Number(value) || lines.some(line=>line.product.sku_id===sku));
  const batchItems = requested.flatMap(line=>line.items);
  const payload = {products:requested.map(line=>({sku_id:line.product.sku_id,quantity:line.requested})),
    ...(requested.some(line=>line.adjusted) ? {items:batchItems} : {expected_items:batchItems})};
  return {lines,requested,valid,payload,batchItems,quantity,setQuantity,setAdjustment};
}

export default function CustodyQuantityFields({ editor, disabled, availability }) {
  return <div className="space-y-3" aria-label="Product quantities">
    {editor.lines.map(line=>{
      const {product,max,stock,suggested,selected,adjusted,items} = line;
      const sku = product.sku_id;
      return <section className="space-y-2 border-b border-border pb-3" key={sku}>
        <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-3">
          <div><h3 className="type-heading-sm">{product.label || "Product"}</h3>
            <p className="type-caption text-text-secondary">{max} packs {availability}</p></div>
          <Field label="Packs"><input className="control w-full" type="number" min={0} max={max} step={1}
            aria-label={`Packs for ${product.label || "product"}`} value={editor.quantity[sku]??""} disabled={disabled}
            onChange={event=>{
              const value=event.target.value;
              editor.setQuantity(previous=>({...previous,[sku]:value}));
              editor.setAdjustment(previous=>({...previous,[sku]:null}));
            }}/></Field>
        </div>
        {line.requested>0 && <>
          <p className="type-caption text-text-secondary">{adjusted?"Adjusted batches: ":"Suggested batches: "}
            {items.map(item=>`${stock.find(lot=>lot.id===item.lot_id).batch_no || "Batch"} × ${item.quantity}`).join(", ") || "None"}
          </p>
          {!line.consistent && <p className="type-caption text-danger" role="status">Batch quantities must match the product total.</p>}
          <details className="space-y-2">
            <summary className="cursor-pointer type-body-sm">Edit batch quantities</summary>
            {stock.map(lot=><Field label={`${lot.batch_no || "Batch"} · ${lot.available_quantity} available`} key={lot.id}>
              <input className="control w-full" type="number" min={0} max={lot.available_quantity} step={1}
                value={selected[lot.id]??0} disabled={disabled} onChange={event=>{
                  const value=event.target.value;
                  editor.setAdjustment(previous=>({...previous,[sku]:{...(previous[sku]??suggested),[lot.id]:value}}));
                }}/></Field>)}
            {adjusted && <button type="button" className="btn-secondary" disabled={disabled}
              onClick={()=>editor.setAdjustment(previous=>({...previous,[sku]:null}))}>Use suggestion</button>}
          </details>
        </>}
      </section>;
    })}
  </div>;
}
