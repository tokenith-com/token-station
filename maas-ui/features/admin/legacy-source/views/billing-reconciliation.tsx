import type { ComponentProps } from "react";
import { ReconciliationManager as AdminReconciliationManager } from "../../views/billing-reconciliation";

export function ReconciliationManager(props: Omit<ComponentProps<typeof AdminReconciliationManager>, "inlineErrors">) {
  return <AdminReconciliationManager {...props} inlineErrors />;
}
