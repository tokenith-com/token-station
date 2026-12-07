import type { ComponentPropsWithRef } from "react";

type FloatingPanelProps = Omit<ComponentPropsWithRef<"div">, "style"> & {
  position: { left: number; top: number };
};

export function FloatingPanel({ position, ...props }: FloatingPanelProps) {
  return <div {...props} style={{ left: position.left, top: position.top }} />;
}
