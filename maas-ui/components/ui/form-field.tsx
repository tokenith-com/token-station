/** @jsxImportSource react */
"use client";

import { useId, type ReactNode } from "react";

type FieldAttributes = {
  id: string;
  required?: true;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
};

export type FormFieldProps = {
  id?: string;
  label: ReactNode;
  required?: boolean;
  help?: ReactNode;
  error?: ReactNode;
  children: (attributes: FieldAttributes) => ReactNode;
};

export function RequiredMark() {
  return <span className="ui-required-mark" aria-hidden="true">*</span>;
}

export function FormField({ id, label, required, help, error, children }: FormFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const helpId = help ? `${fieldId}-help` : undefined;
  const errorId = error ? `${fieldId}-error` : undefined;
  return (
    <div data-ui="form-field">
      <label htmlFor={fieldId}><span>{label}{required && <RequiredMark />}</span></label>
      {children({
        id: fieldId,
        required: required || undefined,
        "aria-describedby": [helpId, errorId].filter(Boolean).join(" ") || undefined,
        "aria-invalid": errorId ? true : undefined,
      })}
      {helpId && <div className="ui-field-help" id={helpId}>{help}</div>}
      {errorId && <div className="ui-field-error" id={errorId} role="alert">{error}</div>}
    </div>
  );
}
