/** @jsxImportSource react */
import type { ComponentPropsWithoutRef, Key, ReactNode } from "react";
import { tx } from "@/features/admin/i18n/runtime";
import { EmptyState } from "./empty-state";
import { Pagination, type PaginationProps } from "./pagination";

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

export function DataTable<Row>({ label, columns, rows, rowKey, empty, pagination, busy, tableLayout }: DataTableProps<Row>) {
  return (
    <DataTableFrame label={label} aria-busy={busy} footer={pagination && <Pagination {...pagination} />}>
      <table aria-label={label} data-table-layout={tableLayout}>
        <thead>
          <tr>{columns.map(column => (
            <th key={column.key} scope="col" data-numeric={column.numeric} data-align={column.align}>{column.header}</th>
          ))}</tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={rowKey(row)}>{columns.map(column => (
              <td key={column.key} data-numeric={column.numeric} data-align={column.align}>{column.cell(row)}</td>
            ))}</tr>
          ))}
          {rows.length === 0 && (
            <EmptyTableRow columns={columns.length}>{empty}</EmptyTableRow>
          )}
        </tbody>
      </table>
    </DataTableFrame>
  );
}
