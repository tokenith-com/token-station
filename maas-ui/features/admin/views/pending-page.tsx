import { EmptyState } from "@/components/ui";
import { useCustomerTerminology } from "../i18n/customer-copy";
import { Clock3 } from "lucide-react";
import { tx } from "../i18n/runtime";

export function PendingPageView({ title }: { title: string }) {
  const ui = useCustomerTerminology();
  return <EmptyState icon={<Clock3 size={18} />} title={ui(title)} description={tx("页面内容待更新")} />;
}
