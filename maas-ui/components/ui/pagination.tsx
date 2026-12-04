/** @jsxImportSource react */
"use client";

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { formatLocaleNumber, formatTranslationTemplate, tx } from "@/features/admin/i18n/runtime";
import { Button } from "./button";
import { Select } from "./select";
import { ActionBar } from "./toolbar";

export type PaginationState = {
  page: number;
  pageSize: number;
  pageCount: number;
  startIndex: number;
  endIndex: number;
  setPage: (page: number) => void;
  setPageSize: (pageSize: number) => void;
};

export const pageSizeOptions = [10, 20, 50, 100];

export type PaginationProps = {
  pagination: Omit<PaginationState, "setPageSize"> & Partial<Pick<PaginationState, "setPageSize">>;
  totalItems: number;
  alwaysVisible?: boolean;
  disabled?: boolean;
  navigation?: "edges" | "first-pages" | "nearby-pages" | "steps";
  label?: string;
  summaryTemplate?: string | false;
  pageSizes?: readonly number[];
  pageSizeLabel?: string;
  pageSizeTemplate?: string;
};

export function Pagination({
  pagination, totalItems, alwaysVisible = false, disabled = false, navigation = "edges", label,
  summaryTemplate = tx("第 {start}-{end} 条，共 {total} 条"),
  pageSizes = pageSizeOptions, pageSizeLabel, pageSizeTemplate,
}: PaginationProps) {
  if (!alwaysVisible && totalItems <= pageSizes[0]) return null;
  const { page, pageCount, setPage, setPageSize } = pagination;
  const atStart = disabled || page <= 1;
  const atEnd = disabled || page >= pageCount;
  const numbered = navigation === "first-pages" || navigation === "nearby-pages";
  const firstNumber = navigation === "nearby-pages" ? Math.max(1, Math.min(page - 2, pageCount - 4)) : 1;
  const numbers = numbered ? Array.from({ length: Math.min(5, pageCount) }, (_, index) => firstNumber + index) : [];
  const renderNumber = (number: number) => (
    <Button key={number} size="sm" variant={number === page ? "primary" : "secondary"}
      aria-current={number === page ? "page" : undefined} disabled={disabled} onClick={() => setPage(number)}>
      {formatLocaleNumber(number)}
    </Button>
  );

  return (
    <div className="pagination" data-ui="pagination" role={label ? "navigation" : undefined} aria-label={label}>
      {summaryTemplate && <div className="pagination-summary">
        {formatTranslationTemplate(summaryTemplate, {
          start: formatLocaleNumber(totalItems === 0 ? 0 : pagination.startIndex + 1),
          end: formatLocaleNumber(pagination.endIndex),
          total: formatLocaleNumber(totalItems),
          page: formatLocaleNumber(page),
        })}
      </div>}
      <ActionBar className="pagination-controls" size="sm">
        {setPageSize && <label className="page-size">
          {!pageSizeLabel && <span>{tx("每页")}</span>}
          <Select aria-label={pageSizeLabel} size="sm" disabled={disabled} value={pagination.pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>
            {pageSizes.map((option) => {
              const count = formatLocaleNumber(option);
              return <option key={option} value={option}>{pageSizeTemplate ? formatTranslationTemplate(pageSizeTemplate, { count }) : count}</option>;
            })}
          </Select>
        </label>}
        <div className="page-buttons" data-navigation={navigation}>
          {navigation === "edges" && <Button size="sm" title={tx("第一页")} onClick={() => setPage(1)} disabled={atStart}><ChevronsLeft size={15} aria-hidden="true" /></Button>}
          <Button size="sm" aria-label={tx("上一页")} title={tx("上一页")} onClick={() => setPage(page - 1)} disabled={atStart}>
            {navigation === "steps" ? tx("上一页") : <ChevronLeft size={15} aria-hidden="true" />}
          </Button>
          {numbered ? numbers.map(renderNumber) : <span>{formatLocaleNumber(page)} / {formatLocaleNumber(pageCount)}</span>}
          {navigation === "first-pages" && pageCount > 6 && <span aria-hidden="true">...</span>}
          {navigation === "first-pages" && pageCount > 5 && renderNumber(pageCount)}
          <Button size="sm" aria-label={tx("下一页")} title={tx("下一页")} onClick={() => setPage(page + 1)} disabled={atEnd}>
            {navigation === "steps" ? tx("下一页") : <ChevronRight size={15} aria-hidden="true" />}
          </Button>
          {navigation === "edges" && <Button size="sm" title={tx("最后一页")} onClick={() => setPage(pageCount)} disabled={atEnd}><ChevronsRight size={15} aria-hidden="true" /></Button>}
        </div>
      </ActionBar>
    </div>
  );
}
