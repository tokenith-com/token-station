/** @jsxImportSource react */
// Playwright uses JSX placeholders by default. Render the real React markup for this fixture.
import { renderToStaticMarkup } from "react-dom/server";
import { activeLanguage, setActiveLanguage } from "@/features/admin/i18n/runtime";
import { ActionBar, Alert, Button, DataTable, FilterBar, FormField, FormSection, Input, InputShell, Modal, ModalFooter, Select, StatusBadge, Tab, Tabs, Textarea } from "@/components/ui";

export function renderUIPrimitives(theme: "light" | "dark") {
  const previousLanguage = activeLanguage;
  setActiveLanguage("en");
  try {
    return renderToStaticMarkup(
      <html lang="en" data-theme={theme}><body><main>
        <FilterBar size="sm" aria-label="Filters">
          <Input type="search" aria-label="Find model" placeholder="Find model" />
          <Select aria-label="Status"><option>All models</option><option>Published only</option></Select>
          <Button>Apply filters</Button>
        </FilterBar>
        <ActionBar aria-label="Actions">
          <InputShell as="label"><span aria-hidden="true">⌕</span><Input aria-label="Find provider" placeholder="Find provider" /></InputShell>
          <Tabs aria-label="Models"><Tab aria-selected={true}>Active</Tab><Tab aria-selected={false}>Archived</Tab></Tabs>
          <Select aria-label="Sort"><option>Most recent</option></Select>
          <Button variant="primary">Add model</Button>
          <Button variant="danger">Archive model</Button>
        </ActionBar>
        <ActionBar aria-label="Auxiliary"><Button variant="ghost">Help</Button></ActionBar>
        <Alert title="Request failed" actions={<Button variant="secondary" size="sm">Try again</Button>}>
          {"synthetic-request-id-".repeat(18)}
        </Alert>
        <Alert variant="warning" compact>Review incomplete usage data.</Alert>
        <Alert variant="info">Changes apply to subsequent requests.</Alert>
        <Alert variant="success">Configuration saved.</Alert>
        <FormSection heading="Selection">
          <label><input type="checkbox" />Include archived models</label>
        </FormSection>
        <FormSection heading="Pending changes" disabled>
          <Button variant="secondary">Apply pending changes</Button>
        </FormSection>
        <details><summary>Advanced settings</summary><p>Connection details</p></details>
        <DataTable
          label="Model results"
          columns={[
            { key: "name", header: "Name", cell: row => row.name },
            { key: "count", header: "Requests", cell: row => row.count, numeric: true },
            { key: "status", header: "Status", cell: () => <StatusBadge tone="success">Published</StatusBadge> },
          ]}
          rows={[{ name: "Sample model", count: 100 }]}
          rowKey={row => row.name}
          pagination={{ totalItems: 30, pagination: {
            page: 1, pageSize: 10, pageCount: 3, startIndex: 0, endIndex: 10,
            setPage() {}, setPageSize() {},
          } }}
        />
        <Modal open={false} title="Edit model" onClose={() => {}}
          footer={<ModalFooter auxiliary={<Button variant="ghost">Help</Button>}><Button>Cancel</Button><Button variant="primary">Save</Button></ModalFooter>}>
          <FormField label="Notes" help="Describe the change.">
            {attributes => <Textarea {...attributes} />}
          </FormField>
        </Modal>
      </main></body></html>,
    );
  } finally {
    setActiveLanguage(previousLanguage);
  }
}
