import { startTransition } from "react";
import { deploymentPath } from "@/lib/deployment-path";
import { viewRoutes, type ViewKey } from "../core/types";

export function navigateConsole(path: string, replace = false) {
  const url = new URL(deploymentPath(path), window.location.href);
  url.pathname = url.pathname.replace(/\/?$/, "/");
  if (url.href === window.location.href) return;

  // Next synchronizes usePathname and useSearchParams on native history writes
  // and popstate. The console renders from those values without fetching a route.
  startTransition(() => {
    if (replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
  });
}

export function selectView(view: ViewKey, options: { replace?: boolean; routeModelQuery?: string; pluginPageKey?: string } = {}) {
  const params = new URLSearchParams(window.location.search);
  params.delete("usage_key");
  if (params.has("plugin")) params.delete("section");
  params.delete("plugin");
  if (view === "plugin-pages" && options.pluginPageKey) params.set("plugin_page", options.pluginPageKey);
  else params.delete("plugin_page");
  if (view === "routes" && options.routeModelQuery) params.set("model", options.routeModelQuery);
  else if (view === "routes" || window.location.pathname.replace(/\/+$/, "") === deploymentPath(viewRoutes.routes)) params.delete("model");
  navigateConsole(`${viewRoutes[view]}${params.size ? `?${params}` : ""}${window.location.hash}`, options.replace);
}
