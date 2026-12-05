/** @jsxImportSource react */
import type { ComponentPropsWithoutRef, Key, ReactNode } from "react";
import { tx } from "@/features/admin/i18n/runtime";
import { EmptyState } from "./empty-state";
import { Pagination, type PaginationProps } from "./pagination";
import { FilterBar, RowActions } from "./toolbar";

export type DataColumn<Row> = {
  key: string;
  header: ReactNode;
  cell: (row: Row) => ReactNode;
  numeric?: boolean;
  align?: "end";
};

export type DataTableLayout = "auto" | "fixed" | "scroll";

export type DataTableProps<Row> = {
  label: string;
  columns: readonly DataColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => Key;
  empty?: ReactNode;
  pagination?: PaginationProps;
  busy?: boolean;
  tableLayout?: DataTableLayout;
  rowActions?: (row: Row) => ReactNode;
  onRowClick?: (row: Row) => void;
  selectedRowKey?: Key;
  loadingRows?: number;
};

type DataTableFrameProps = ComponentPropsWithoutRef<"div"> & {
  label: string;
  footer?: ReactNode;
};

export function DataTableFrame({ label, footer, children, ...props }: DataTableFrameProps) {
  return (
    <div {...props} data-ui="data-table">
      <div className="ui-table-scroll" role="region" aria-label={label} tabIndex={props["aria-busy"] ? undefined : 0}>
        {children}
      </div>
      {footer}
    </div>
  );
}

export function EmptyTableRow({ columns, children }: { columns: number; children?: ReactNode }) {
  return <tr><td className="ui-table-empty" colSpan={columns}>{children ?? <EmptyState compact title={tx("暂无数据")} />}</td></tr>;
}

export function DataTable<Row>({
  label, columns, rows, rowKey, empty, pagination, busy, tableLayout, rowActions, onRowClick, selectedRowKey, loadingRows,
}: DataTableProps<Row>) {
  const columnCount = columns.length + Number(Boolean(rowActions));
  return (
    <DataTableFrame label={label} aria-busy={busy || loadingRows ? true : undefined} footer={pagination && <Pagination {...pagination} />}>
      <table aria-label={label} data-table-layout={tableLayout}>
        <thead>
          <tr>
            {columns.map(column => (
              <th key={column.key} scope="col" data-column={column.key} data-numeric={column.numeric} data-align={column.align}>{column.header}</th>
            ))}
            {rowActions && <th scope="col" data-column="actions">{tx("操作")}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => {
            const key = rowKey(row);
            return (
              <tr key={key} className={[onRowClick && "clickable-row", selectedRowKey === key && "selected-row"].filter(Boolean).join(" ")}
                onClick={onRowClick && (() => onRowClick(row))}>
                {columns.map(column => (
                  <td key={column.key} data-column={column.key} data-numeric={column.numeric} data-align={column.align}>{column.cell(row)}</td>
                ))}
                {rowActions && <td data-column="actions"><RowActions onClick={event => event.stopPropagation()}>{rowActions(row)}</RowActions></td>}
              </tr>
            );
          })}
          {rows.length === 0 && (loadingRows ? (
            Array.from({ length: loadingRows }, (_, index) => (
              <tr key={index} aria-hidden="true">
                {Array.from({ length: columnCount }, (_, column) => <td key={column}><span className="ui-table-placeholder" /></td>)}
              </tr>
            ))
          ) : <EmptyTableRow columns={columnCount}>{empty ?? <EmptyState compact title={tx("暂无数据")} />}</EmptyTableRow>)}
        </tbody>
      </table>
    </DataTableFrame>
  );
}

export type DataListProps<Row> = DataTableProps<Row> & {
  filters: ReactNode;
  heading?: ReactNode;
  notice?: ReactNode;
  layoutClassName?: string;
};

export function DataList<Row>({ filters, heading, notice, layoutClassName, ...table }: DataListProps<Row>) {
  if (table.columns.some(column => column.key === "actions")) {
    throw new Error("DataList uses rowActions to render its action column.");
  }
  return (
    <section data-ui="data-list" className={layoutClassName ? `list-card ${layoutClassName}` : "list-card"} aria-label={table.label}>
      {heading && <h3 className="ui-data-list-heading">{heading}</h3>}
      {filters && <FilterBar className="list-card-toolbar">{filters}</FilterBar>}
      {notice}
      <DataTable tableLayout="auto" {...table} />
    </section>
  );
}
