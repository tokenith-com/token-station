import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Button, Modal, ModalFooter } from ".";

describe("modal", () => {
  it("provides a named modal with grouped footer actions and controlled dismissal", () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
    const close = vi.fn(function (this: HTMLDialogElement) { this.open = false; });
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value: showModal },
      close: { configurable: true, value: close },
    });
    const onClose = vi.fn();
    const footer = <ModalFooter size="sm" auxiliary={<Button>Help</Button>}><Button variant="primary">Save</Button></ModalFooter>;
    const { rerender } = render(<Modal open title="Edit setting" footer={footer} onClose={onClose}>Modal content</Modal>);
    const dialog = screen.getByRole("dialog", { name: "Edit setting" });
    expect(dialog).toHaveAttribute("data-ui", "modal");
    expect(showModal).toHaveBeenCalledOnce();
    const help = within(dialog).getByRole("button", { name: "Help" });
    expect(help.closest('[data-ui="modal-footer"]')).toContainElement(within(dialog).getByRole("button", { name: "Save" }));
    expect(help).toHaveAttribute("data-size", "sm");
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    const cancel = new Event("cancel", { cancelable: true });
    fireEvent(dialog, cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(2);
    rerender(<Modal open={false} title="Edit setting" onClose={onClose}>Modal content</Modal>);
    expect(close).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
