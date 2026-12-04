/** @jsxImportSource react */
"use client";

import { X } from "lucide-react";
import { createElement, useEffect, useId, useRef, type ComponentPropsWithRef, type ReactNode } from "react";
import { tx } from "@/features/admin/i18n/runtime";
import { Button } from "./button";
import { FooterBar, type ToolbarProps } from "./toolbar";

export type ModalProps = {
  open: boolean;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  placement?: "end";
  closeDisabled?: boolean;
  onClose: () => void;
};

type ModalFrameElement = "aside" | "div" | "form" | "section";
type ModalFrameProps<Element extends ModalFrameElement> = Omit<ComponentPropsWithRef<Element>, "role" | "aria-modal"> & {
  as?: Element;
};

export function ModalFrame<Element extends ModalFrameElement = "div">({ as, ...props }: ModalFrameProps<Element>) {
  return createElement(as ?? "div", { ...props, "data-ui": "modal-frame", role: "dialog", "aria-modal": true });
}

export function Modal({ open, title, children, footer, className, placement, closeDisabled = false, onClose }: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  return (
    <dialog ref={dialogRef} className={className} data-ui="modal" data-placement={placement}
      role="dialog" aria-modal="true" aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        if (!closeDisabled) onClose();
      }}
      onClick={placement === "end" ? event => {
        if (closeDisabled || event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right) onClose();
      } : undefined}
    >
      <header className="ui-modal-header">
        <h2 id={titleId}>{title}</h2>
        <Button variant="ghost" aria-label={tx("关闭")} disabled={closeDisabled} onClick={onClose}><X size={16} aria-hidden="true" /></Button>
      </header>
      <div className="ui-modal-content">{children}</div>
      {footer}
    </dialog>
  );
}

export function ModalFooter({ children, auxiliary, ...props }: ToolbarProps & { auxiliary?: ReactNode }) {
  return (
    <FooterBar {...props}>
      {auxiliary && <div className="ui-modal-auxiliary">{auxiliary}</div>}
      <div className="ui-modal-actions">{children}</div>
    </FooterBar>
  );
}
