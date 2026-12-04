import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import { emptyData } from "../domain/catalog";
import { routingPolicyConfig } from "../legacy-source/resources/routing-policy-config";
import { FieldInput } from "../shared/ui";

it("mounts model choices on demand and keeps selections across searches and collapse", () => {
  const data = emptyData();
  data.models = Array.from({ length: 312 }, (_, index) => ({
    id: `model-${index}`, name: `model-${index}`, family: "", modality: "chat", status: "active",
  }));
  const field = routingPolicyConfig().fields.find(({ key }) => key === "allowed_models")!;

  function ModelField() {
    const [value, setValue] = useState("model-311");
    return <FieldInput field={field} data={data} value={value} editing onChange={setValue} />;
  }

  render(<ModelField />);
  const toggle = screen.getByRole("button", { name: /允许的模型/ });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryAllByRole("checkbox", { hidden: true })).toHaveLength(0);

  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(screen.getAllByRole("checkbox")).toHaveLength(8);
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  expect(screen.getAllByRole("checkbox")).toHaveLength(8);
  expect(screen.getByRole("checkbox", { name: "model-8" })).toBeInTheDocument();
  expect(screen.queryByRole("checkbox", { name: "model-0" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox", { name: "搜索模型" }), { target: { value: "model-311" } });
  expect(screen.getByRole("checkbox", { name: "model-311" })).toBeChecked();

  fireEvent.change(screen.getByRole("searchbox", { name: "搜索模型" }), { target: { value: "model-310" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "model-310" }));
  fireEvent.click(toggle);
  expect(screen.queryAllByRole("checkbox", { hidden: true })).toHaveLength(0);

  fireEvent.click(toggle);
  expect(screen.getByRole("checkbox", { name: "model-310" })).toBeChecked();
  fireEvent.change(screen.getByRole("searchbox", { name: "搜索模型" }), { target: { value: "model-311" } });
  expect(screen.getByRole("checkbox", { name: "model-311" })).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "清空" }));
  expect(toggle).toHaveTextContent("全部可路由模型");
});
