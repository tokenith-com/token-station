/** @jsxImportSource react */
"use client";

import { ChevronDown } from "lucide-react";
import type { ComponentPropsWithRef } from "react";
import { useControlSize, type ControlSize } from "./toolbar";

export type SelectProps = Omit<ComponentPropsWithRef<"select">, "size" | "multiple"> & {
  size?: ControlSize;
};

export function Select({ size = "md", ...props }: SelectProps) {
  const controlSize = useControlSize(size);
  return (
    <span className="ui-select">
      <select {...props} data-ui="select" data-size={controlSize} />
      <ChevronDown className="ui-select-arrow" size={14} aria-hidden="true" />
    </span>
  );
}
