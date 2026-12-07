/** @jsxImportSource react */
"use client";

import type { ComponentPropsWithRef, HTMLAttributes } from "react";
import { useControlSize, type ControlSize } from "./toolbar";

export type InputProps = Omit<ComponentPropsWithRef<"input">, "size"> & {
  size?: ControlSize;
};

export function Input({ size = "md", ...props }: InputProps) {
  const controlSize = useControlSize(size);
  return <input {...props} data-ui="input" data-size={controlSize} />;
}

export function Checkbox(props: Omit<ComponentPropsWithRef<"input">, "type" | "size">) {
  return <input {...props} type="checkbox" data-ui="checkbox" />;
}

export function Textarea(props: ComponentPropsWithRef<"textarea">) {
  return <textarea {...props} data-ui="textarea" />;
}

type InputShellProps = HTMLAttributes<HTMLElement> & {
  htmlFor?: string;
  wrap?: boolean;
  adorned?: boolean;
  as?: "div" | "label" | "span";
};

export function InputShell({ as: Element = "div", wrap = false, adorned = false, ...props }: InputShellProps) {
  return <Element {...props} data-ui="input-shell" data-wrap={wrap || undefined} data-adorned={adorned || undefined} />;
}
