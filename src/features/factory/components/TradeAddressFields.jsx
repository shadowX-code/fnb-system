import { useState } from "react";
import Field from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import postcodes from "./malaysia-postcodes.json";

export const emptyTradeAddress = { recipient:"", phone:"", line1:"", line2:"", postcode:"", state:"", city:"" };
const options = values => values.map(value => ({ value, label:value }));

export function validTradeAddress(address) {
  return [address.recipient,address.line1,address.state,address.city].every(value => value?.trim()) &&
    /^[+0-9() .-]{6,32}$/.test(address.phone) && /^\d{5}$/.test(address.postcode);
}

export default function TradeAddressFields({ address, onChange, savedAddresses = [], disabled }) {
  const [manual, setManual] = useState(false);
  const [saved, setSaved] = useState("");
  const places = postcodes[address.state];
  const manualEntry = manual || Boolean(address.state && !places || address.city && !places?.[address.city]);

  function change(next) {
    setSaved("");
    onChange({ ...address,...next });
  }

  function changePostcode(raw) {
    const postcode = raw.replace(/[^0-9]/g,"").slice(0,5);
    const next = { postcode };
    if (!manualEntry && postcode.length === 5 && !address.city) {
      const search = address.state ? [[address.state,places]] : Object.entries(postcodes);
      const matches = search.flatMap(([state,cities]) => Object.entries(cities || {})
        .filter(([,codes]) => codes.includes(postcode)).map(([city]) => ({state,city})));
      if (matches.length === 1) Object.assign(next,matches[0]);
    }
    change(next);
  }

  function input(name, label, maxLength, extra = {}) {
    return <Field label={label}><input className="control w-full" disabled={disabled} required={name !== "line2"}
      maxLength={maxLength} value={address[name] ?? ""} onChange={event => change({[name]:event.target.value})} {...extra} /></Field>;
  }

  return <div className="grid gap-3 sm:grid-cols-2">
    {savedAddresses.length > 0 && <SelectField className="sm:col-span-2" label="Saved address" searchable disabled={disabled}
      value={saved} placeholder="Use an agent’s saved address" options={savedAddresses.map((entry,index) => ({
        value:String(index),label:[entry.recipient,entry.line1,entry.postcode].filter(Boolean).join(" · "),
      }))} onChange={value => {
        const entry = savedAddresses[Number(value)];
        if (!entry) return;
        setSaved(value); setManual(false); onChange({ ...emptyTradeAddress,...entry });
      }} />}
    {input("recipient","Recipient name",120,{autoComplete:"shipping name"})}
    {input("phone","Phone",32,{type:"tel",autoComplete:"shipping tel"})}
    {input("line1","Address line 1",160,{autoComplete:"shipping address-line1"})}
    {input("line2","Address line 2 (optional)",160,{autoComplete:"shipping address-line2"})}
    {input("postcode","Postcode",5,{ inputMode:"numeric",autoComplete:"shipping postal-code",
      pattern:"[0-9]{5}",onChange:event => changePostcode(event.target.value) })}
    {manualEntry ? input("state","State or federal territory",80,{autoComplete:"shipping address-level1"})
      : <SelectField label="State or federal territory" required searchable value={address.state} disabled={disabled}
        placeholder="Choose a state" options={options(Object.keys(postcodes))}
        onChange={state => { if (state !== address.state) change({state,city:""}); }} />}
    {manualEntry ? input("city","City or town",80,{autoComplete:"shipping address-level2"})
      : <SelectField label="City or town" required searchable value={address.city} disabled={disabled || !places}
        placeholder={places ? "Search for a city" : "Choose a state first"} options={options(Object.keys(places || {}))}
        onChange={city => change({city})} />}
    <button type="button" className="btn-ghost justify-self-start self-end sm:col-span-2" disabled={disabled} onClick={() => {
      if (manualEntry) change({state:places ? address.state : "",city:places?.[address.city] ? address.city : ""});
      setManual(!manualEntry);
    }}>{manualEntry ? "Use postcode and city lookup" : "Enter state and city manually"}</button>
  </div>;
}
