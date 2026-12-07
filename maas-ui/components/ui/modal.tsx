/** @jsxImportSource react */
"use client";

import { X } from "lucide-react";
import { createElement, useCallback, useEffect, useId, useLayoutEffect, useRef, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode, type Ref } from "react";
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
  width?: "wide";
  dismissOnBackdrop?: boolean;
  closeDisabled?: boolean;
  onClose: () => void;
};

type ModalFrameElement = "aside" | "div" | "form" | "section";
type ModalFrameProps<Element extends ModalFrameElement> = Omit<ComponentPropsWithRef<Element>, "role" | "aria-modal"> & {
  as?: Element;
  onDismiss: (() => void) | undefined;
};

const frameStack: Array<{ frame: HTMLElement; previous: HTMLElement | null }> = [];

export function ModalFrame<Element extends ModalFrameElement = "div">({ as, onDismiss, ref, onKeyDown, ...props }: ModalFrameProps<Element>) {
  const frameRef = useRef<HTMLElement>(null);
  const setFrameRef = useCallback((frame: HTMLElement | null) => {
    frameRef.current = frame;
    const forwarded = ref as Ref<HTMLElement> | undefined;
    if (typeof forwarded === "function") return forwarded(frame);
    if (forwarded) forwarded.current = frame;
  }, [ref]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const entry = { frame, previous: document.activeElement instanceof HTMLElement ? document.activeElement : null };
    frameStack.push(entry);
    if (!frame.contains(document.activeElement)) frame.focus();
    return () => {
      const top = frameStack.at(-1) === entry;
      frameStack.splice(frameStack.indexOf(entry), 1);
      for (const remaining of frameStack) {
        if (frame.contains(remaining.previous)) remaining.previous = entry.previous;
      }
      const parent = frameStack.at(-1)?.frame;
      if (top && entry.previous?.isConnected && (!parent || parent.contains(entry.previous))) entry.previous.focus();
      else if (top) parent?.focus();
    };
  }, []);

  useLayoutEffect(() => {
    const frame = frameRef.current;
    const active = document.activeElement;
    if (frame && frameStack.at(-1)?.frame === frame && !frame.contains(active) && !active?.closest("dialog[open]")) {
      frame.focus();
    }
  });

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const keepFocus = (event: FocusEvent) => {
      if (frameStack.at(-1)?.frame !== frame || !(event.target instanceof HTMLElement) || frame.contains(event.target)) return;
      if (!event.target.closest("dialog[open]")) frame.focus();
    };
    const dismiss = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || frameStack.at(-1)?.frame !== frame) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("dialog[open]") && !frame.contains(target)) return;
      if (typeof CSS !== "undefined" && CSS.supports("selector(select:open)") && frame.querySelector("select:open")) return;
      event.preventDefault();
      event.stopPropagation();
      onDismiss?.();
    };
    document.addEventListener("focusin", keepFocus);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("focusin", keepFocus);
      document.removeEventListener("keydown", dismiss);
    };
  }, [onDismiss]);

  function trapTab(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Tab" || event.defaultPrevented || frameStack.at(-1)?.frame !== event.currentTarget) return;
    const frame = event.currentTarget;
    const controls = [...frame.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex]')]
      .filter(control => control.tabIndex >= 0 && !control.matches(":disabled") && !control.closest("[inert]") && control.getClientRects().length > 0);
    const first = controls[0];
    const last = controls.at(-1);
    if (!first || (event.shiftKey && (document.activeElement === first || document.activeElement === frame)) || (!event.shiftKey && document.activeElement === last)) {
      event.preventDefault();
      (event.shiftKey ? last ?? frame : first ?? frame).focus();
    }
  }

  return createElement(as ?? "div", {
    tabIndex: -1, ...props, ref: setFrameRef, "data-ui": "modal-frame", role: "dialog", "aria-modal": true,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      (onKeyDown as ((event: KeyboardEvent<HTMLElement>) => void) | undefined)?.(event);
      trapTab(event);
    },
  });
}

export function Modal({ open, title, children, footer, className, placement, width, dismissOnBackdrop = placement === "end", closeDisabled = false, onClose }: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  return (
    <dialog ref={dialogRef} className={className} data-ui="modal" data-placement={placement} data-width={width}
      role="dialog" aria-modal="true" aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        if (!closeDisabled) onClose();
      }}
      onClick={dismissOnBackdrop ? event => {
        if (closeDisabled || event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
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
