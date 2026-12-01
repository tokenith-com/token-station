import { useId, useState } from "react";
import type { ReportCustomer } from "../domain/customer-reconciliation";
import { tx } from "../i18n/runtime";

export function CustomerReconciliationPicker({ customers, value, disabled, onChange }: {
  customers: ReportCustomer[]; value: string; disabled: boolean; onChange: (id: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const selected = customers.find(customer => customer.id === value);
  const matches = customers.filter(customer => customer.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  function close() { setOpen(false); setSearch(""); setActive(0); }
  function choose(customer: ReportCustomer) { if (customer.id !== value) onChange(customer.id); close(); }
  return <div className="reconciliation-customer-picker" data-open={open && !disabled} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}>
    <label htmlFor={id}>{tx("客户")}</label>
    <input id={id} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-list`}
      aria-activedescendant={open && matches[active] ? `${id}-option-${active}` : undefined}
      autoComplete="off" disabled={disabled} placeholder={tx("搜索客户")} value={open ? search : selected?.name ?? ""}
      onFocus={() => { setOpen(true); setSearch(""); setActive(0); }}
      onClick={() => setOpen(true)}
      onChange={event => { setSearch(event.target.value); setOpen(true); setActive(0); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") { event.preventDefault(); close(); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault(); setOpen(true);
          setActive(current => Math.max(0, Math.min(matches.length - 1, current + (event.key === "ArrowDown" ? 1 : -1))));
        }
        if (event.key === "Enter" && open) { event.preventDefault(); if (matches[active]) choose(matches[active]); }
      }} />
    {open && !disabled ? <div className="reconciliation-customer-options" id={`${id}-list`} role="listbox" aria-label={tx("客户")}>
      {matches.map((customer, index) => <div key={customer.id} id={`${id}-option-${index}`} role="option" aria-selected={customer.id === value}
        className={index === active ? "is-active" : undefined} onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => choose(customer)}>{customer.name}</div>)}
      {!matches.length ? <p role="status">{tx("没有匹配的客户")}</p> : null}
    </div> : null}
  </div>;
}
