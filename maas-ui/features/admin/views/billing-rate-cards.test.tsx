import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyData } from "../domain/catalog";
import { setActiveLanguage } from "../i18n/runtime";
import { BillingRateCards } from "./billing-rate-cards";

describe("BillingRateCards", () => {
  afterEach(() => {
    setActiveLanguage("en");
    vi.unstubAllGlobals();
  });

  it("localizes an empty billing error response fallback", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    setActiveLanguage("en");
    render(<BillingRateCards api={{ baseURL: "http://localhost:8080", adminToken: "admin-token" }} data={emptyData()} />);

    await userEvent.click(screen.getByRole("button", { name: "Load published versions" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Billing operation failed (500)");
  });

  it("renders stacked field groups and labeled actions", async () => {
    const { container } = render(<BillingRateCards api={{ baseURL: "http://localhost:8080", adminToken: "admin-token" }} data={emptyData()} />);
    expect(container.querySelectorAll(".form-grid").length).toBeGreaterThan(1);
    expect(container.querySelector(".rate-card-form")).not.toBeNull();
    expect(screen.getByRole("button", { name: "预览费用" })).toHaveAttribute("data-variant", "primary");
    expect(screen.getByRole("button", { name: "发布影子价目" })).toHaveAttribute("data-variant", "secondary");
    expect(screen.getByRole("button", { name: "添加时段" })).toHaveAttribute("data-variant", "secondary");
    await userEvent.click(screen.getByRole("button", { name: "添加时段" }));
    expect(screen.getByRole("checkbox", { name: "周一" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "周日" })).not.toBeChecked();
    expect(container.querySelectorAll(".rate-card-weekdays input:checked + span")).toHaveLength(5);
  });

  it("keeps tenant shadow prices in USD and provider prices in their original currency", async () => {
    setActiveLanguage("en");
    render(<BillingRateCards api={{ baseURL: "http://localhost:8080", adminToken: "admin-token" }} data={emptyData()} />);
    const currency = screen.getByLabelText(/^Currency\*?$/);
    expect(currency).toHaveValue("USD");
    expect(currency).toHaveAttribute("readonly");
    await userEvent.selectOptions(screen.getByLabelText("Price purpose"), "provider");
    expect(currency).toHaveValue("CNY");
    expect(currency).not.toHaveAttribute("readonly");
    await userEvent.clear(currency);
    await userEvent.type(currency, "EUR");
    expect(currency).toHaveValue("EUR");
    await userEvent.selectOptions(screen.getByLabelText("Price purpose"), "tenant");
    expect(currency).toHaveValue("USD");
    expect(currency).toHaveAttribute("readonly");
  });

  it("submits original-currency-to-USD exchange rates without converting them", async () => {
    setActiveLanguage("en");
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ snapshot: {}, charge: { amount: "7", currency: "CNY", usd: "1" } }));
    vi.stubGlobal("fetch", fetch);
    const { container } = render(<BillingRateCards api={{ baseURL: "http://localhost:8080", adminToken: "admin-token" }} data={emptyData()} />);
    await userEvent.selectOptions(screen.getByLabelText("Price purpose"), "provider");
    await userEvent.type(screen.getByLabelText("Exchange rate: USD per 1 original currency unit"), "0.142857142857");
    fireEvent.submit(container.querySelector("form")!);
    expect(await screen.findByText("$1.00")).toBeInTheDocument();
    expect(JSON.parse(fetch.mock.calls[0][1]!.body as string)).toMatchObject({ card: { currency: "CNY", kind: "provider" }, exchange_rate: "0.142857142857" });
  });

  it.each([undefined, "0.000000000000"])("distinguishes missing USD conversions from zero (%s)", async (usd) => {
    setActiveLanguage("en");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ snapshot: {}, charge: { amount: "0", currency: "CNY", usd } })));
    const { container } = render(<BillingRateCards api={{ baseURL: "http://localhost:8080", adminToken: "admin-token" }} data={emptyData()} />);
    fireEvent.submit(container.querySelector("form")!);
    expect(await screen.findByText(usd === undefined ? "USD conversion pending" : "$0.00")).toBeInTheDocument();
  });

  it("formats exact original and USD preview amounts in Japanese", async () => {
    setActiveLanguage("ja");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      snapshot: {}, charge: { amount: "123456789012345678.123456789", currency: "CNY", usd: "1234567.89" },
    })));
    const { container } = render(<BillingRateCards api={{ baseURL: "http://localhost:8080", adminToken: "admin-token" }} data={emptyData()} />);
    fireEvent.submit(container.querySelector("form")!);
    expect(await screen.findByText("元 123,456,789,012,345,678.123456789")).toBeInTheDocument();
    expect(screen.getByText("$1,234,567.89")).toBeInTheDocument();
  });
});
