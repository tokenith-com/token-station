/** @jsxImportSource react */
"use client";

import { useId, type ComponentPropsWithoutRef, type ReactNode } from "react";

export type FormSectionProps = Omit<ComponentPropsWithoutRef<"fieldset">, "title"> & {
  heading?: ReactNode;
  headingHidden?: boolean;
};

export function FormSection({ heading, headingHidden, disabled, children, ...props }: FormSectionProps) {
  const headingId = useId();
  const labelledBy = heading == null ? props["aria-labelledby"] : headingId;
  const content = <>
    {heading != null && <div className={headingHidden ? "sr-only" : "ui-form-section-heading"} id={headingId}>{heading}</div>}
    {children}
  </>;

  // Keep native disabled inheritance even while the group is enabled.
  return disabled !== undefined
    ? <fieldset {...props} data-ui="form-section" disabled={disabled} aria-labelledby={labelledBy}>{content}</fieldset>
    : <section {...props} data-ui="form-section" role="group" aria-labelledby={labelledBy}>{content}</section>;
}
