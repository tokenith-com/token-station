import { afterEach, describe, expect, it, vi } from "vitest";
import { apiGatewayBaseURL, apiReferenceURL } from "./formatting";

afterEach(() => vi.unstubAllGlobals());

describe("gateway documentation URLs", () => {
  it.each([
    ["/", "http://localhost:3000/v1"],
    ["/v1", "http://localhost:3000/v1"],
    ["/gateway/", "http://localhost:3000/gateway/v1"],
    ["http://localhost:8080/", "http://localhost:8080/v1"],
    [" https://gateway.example.test/v1/ ", "https://gateway.example.test/v1"],
    ["", "http://localhost:8080/v1"],
  ])("resolves %s to an absolute SDK endpoint", (input, expected) => {
    expect(apiGatewayBaseURL(input)).toBe(expected);
  });

  it("resolves relative paths against the production HTTPS origin", () => {
    vi.stubGlobal("window", { location: { origin: "https://gateway.example.test:8443" } });
    expect(apiGatewayBaseURL("/")).toBe("https://gateway.example.test:8443/v1");
    expect(apiGatewayBaseURL("/gateway/v1/")).toBe("https://gateway.example.test:8443/gateway/v1");
    expect(apiReferenceURL("/gateway/")).toBe("https://gateway.example.test:8443/gateway/docs");
  });

  it("does not require window for explicit backend URLs", () => {
    vi.stubGlobal("window", undefined);
    expect(apiGatewayBaseURL("https://gateway.example.test")).toBe("https://gateway.example.test/v1");
  });
});
