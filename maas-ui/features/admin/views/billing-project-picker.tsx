import { Button, FormSection, Input, InputShell } from "@/components/ui";
import { Check, ChevronDown, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { formatLocaleNumber, formatTranslationTemplate, tx } from "../i18n/runtime";

const batchSize = 50;
const chipLimit = 3;

export function BillingProjectPicker({ projects, value, onChange }: { projects: { id: string; name: string }[]; value: string[]; onChange: (value: string[]) => void }) {
  const ui = useCustomerTerminology();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const combobox = useRef<HTMLDivElement>(null);
  const pointerDown = useRef(false);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(batchSize);
  const [activeIndex, setActiveIndex] = useState(-1);
  const projectNames = useMemo(() => new Map(projects.map(project => [project.id, project.name])), [projects]);
  const selected = useMemo(() => new Set(value), [value]);
  const matches = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? projects.filter(project => `${project.name} ${project.id}`.toLowerCase().includes(query)) : projects;
  }, [projects, search]);
  const visible = open ? matches.slice(0, limit) : [];
  const overflow = value.length - chipLimit;
  const optionId = (index: number) => `${listId}-${index}`;

  const close = useCallback(() => {
    setOpen(false);
    setSearch("");
    setLimit(batchSize);
    setActiveIndex(-1);
  }, []);

  useEffect(() => {
    if (!open) return;
    function startPointer() { pointerDown.current = true; }
    function endPointer() { pointerDown.current = false; }
    function closeOnOutsideClick(event: MouseEvent) {
      if (event.target instanceof Node && !combobox.current?.contains(event.target)) close();
    }

    // Let a click reach its target before collapsing the list and moving the form.
    document.addEventListener("pointerdown", startPointer, true);
    document.addEventListener("pointerup", endPointer, true);
    document.addEventListener("pointercancel", endPointer, true);
    document.addEventListener("click", closeOnOutsideClick);
    return () => {
      document.removeEventListener("pointerdown", startPointer, true);
      document.removeEventListener("pointerup", endPointer, true);
      document.removeEventListener("pointercancel", endPointer, true);
      document.removeEventListener("click", closeOnOutsideClick);
      endPointer();
    };
  }, [open, close]);

  function remove(id: string) {
    onChange(value.filter(projectID => projectID !== id));
  }

  function toggle(id: string) {
    if (selected.has(id)) remove(id);
    else onChange([...value, id]);
  }

  function handleSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      if (open && visible[activeIndex]) toggle(visible[activeIndex].id);
      else setOpen(true);
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    setOpen(true);
    const count = Math.min(matches.length, limit);
    if (!count) return;
    const index = event.key === "ArrowDown"
      ? (activeIndex + 1) % count
      : (activeIndex <= 0 ? count - 1 : activeIndex - 1);
    setActiveIndex(index);
    requestAnimationFrame(() => document.getElementById(optionId(index))?.scrollIntoView?.({ block: "nearest" }));
  }

  return (
    <FormSection className="billing-project-picker" heading={ui("客户项目（可多选）")}>
      <div className="billing-project-combobox" ref={combobox} onBlur={event => {
        if (!pointerDown.current && !event.currentTarget.contains(event.relatedTarget)) close();
      }} onKeyDown={event => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        close();
        input.current?.focus();
      }}>
        <div className="billing-project-bar">
          <InputShell wrap className="billing-project-control" onClick={event => {
            if (event.target instanceof Element && event.target.closest("button")) return;
            setOpen(true);
            input.current?.focus();
          }}>
            {value.slice(0, chipLimit).map(id => {
              const name = projectNames.get(id) ?? id;
              return <span className="billing-project-chip" key={id}>
                <span title={name}>{name}</span>
                <Button iconOnly variant="ghost" size="sm" aria-label={formatTranslationTemplate(tx("移除项目 {name}"), { name })} onClick={() => {
                  remove(id);
                  input.current?.focus();
                }}><X size={12} aria-hidden="true" /></Button>
              </span>;
            })}
            {overflow > 0 && <span className="billing-project-chip">{formatTranslationTemplate(tx("+{count} 项"), { count: formatLocaleNumber(overflow) })}</span>}
            <Input ref={input} type="search" role="combobox" aria-autocomplete="list" aria-expanded={open}
              aria-controls={open ? listId : undefined}
              aria-activedescendant={visible[activeIndex] ? optionId(activeIndex) : undefined}
              aria-label={ui("搜索项目")} placeholder={ui("搜索项目")} value={search}
              onKeyDown={handleSearchKey} onChange={event => {
                setSearch(event.target.value);
                setLimit(batchSize);
                setActiveIndex(-1);
                setOpen(true);
              }} />
            <ChevronDown className="billing-project-chevron" size={14} aria-hidden="true" />
          </InputShell>
          <div className="billing-project-summary">
            <span aria-live="polite">{formatTranslationTemplate(tx("已选 {count} 项"), { count: formatLocaleNumber(value.length) })}</span>
            <Button variant="ghost" disabled={value.length === 0} onClick={() => {
              onChange([]);
              input.current?.focus();
            }}>{tx("清空")}</Button>
          </div>
        </div>
        {open && <div className="billing-project-dropdown">
          <ul id={listId} className="billing-project-options" role="listbox" aria-label={ui("客户项目（可多选）")} aria-multiselectable="true">
            {visible.map((project, index) => (
              <li id={optionId(index)} key={project.id} role="option" aria-selected={selected.has(project.id)} data-active={activeIndex === index || undefined}
                onMouseDown={event => event.preventDefault()} onClick={() => { toggle(project.id); input.current?.focus(); }}>
                <Check size={14} aria-hidden="true" />
                <span>{project.name}<small>{project.id}</small></span>
              </li>
            ))}
          </ul>
          {!matches.length && <p className="billing-help" aria-live="polite">{tx("没有匹配的选项")}</p>}
          <div className="billing-project-dropdown-actions">
            <Button variant="ghost" disabled={!matches.some(project => !selected.has(project.id))} onClick={() => {
              onChange([...new Set([...value, ...matches.map(project => project.id)])]);
              input.current?.focus();
            }}>{tx("全选当前结果")}</Button>
            {visible.length < matches.length && <Button onClick={() => {
              setLimit(current => current + batchSize);
              input.current?.focus();
            }}>{tx("加载更多")}</Button>}
          </div>
        </div>}
      </div>
    </FormSection>
  );
}
