import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import type { Route } from "@playwright/test";
import configuration from "./config.cjs";

export async function fulfillStaticExport(route: Route, pathname: string) {
  const root = resolve(configuration.distDirectory);
  const file = resolve(root, "." + decodeURIComponent(pathname));
  const request = route.request();
  const head = request.method() === "HEAD";
  if (file === root || file.startsWith(root + sep)) {
    const candidates = [file, resolve(file, "index.html"), file + ".html"];
    if (!pathname.startsWith("/_next/") && (head || request.resourceType() === "document")) {
      // Legacy deep links are resolved by the console after loading the exported entry point.
      candidates.push(resolve(root, "index.html"));
    }
    for (const candidate of candidates) {
      if (!(await stat(candidate).catch(() => undefined))?.isFile()) continue;
      if (head) await route.fulfill({ status: 200 });
      else await route.fulfill({ path: candidate });
      return;
    }
  }
  await route.fulfill({ status: 404, body: "Missing static export file" });
}
