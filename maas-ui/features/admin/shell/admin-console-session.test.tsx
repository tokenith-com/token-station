import { StrictMode } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readRecentViews } from "../core/navigation";
import { clearSavedSession, readSavedSession, saveSession } from "../core/session";
import { authExpiredEventName, type AdminUser } from "../core/types";
import { AdminConsole } from "./admin-console";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const baseURL = "https://backend.example";
const user: AdminUser = { id: "admin", username: "admin", name: "Session Admin", email: "admin@example.com", role: "admin", status: "active" };
const session = { baseURL, token: "backend-session-token", user, expiresAt: "2099-01-01T00:00:00Z" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function holdProfile() {
  const pending = deferred<Response>();
  const profileCalls: RequestInit[] = [];
  const paths: string[] = [];
  const unexpected: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    paths.push(path);
    if (path === "/api/admin/auth/me") {
      profileCalls.push(init);
      return pending.promise;
    }
    if (path === "/api/admin/auth/appearance") return Response.json({ appearance: { preset: "ocean-breeze", theme: "light" } });
    if (!/^\/api\/admin\/(auth\/identity-providers|users|resources\/(teams|role-configs|project-members|announcements)|teams\/current\/wallet|overview|usage\/(breakdown|timeseries|daily)|api-keys|audit\/requests|models|projects)$/.test(path)) {
      unexpected.push(path);
      throw new Error(`Unexpected request: ${path}`);
    }
    return Response.json({ data: [] });
  }));
  return { pending, profileCalls, paths, unexpected };
}

async function openLoginForm(browser: ReturnType<typeof userEvent.setup>) {
  const homeLogin = document.querySelector<HTMLButtonElement>(".tc-home-login-btn");
  if (homeLogin) await browser.click(homeLogin);
  const password = await screen.findByLabelText("密码");
  return within(password.closest("form") as HTMLElement);
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, "", "/users/");
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});

describe("console session restoration", () => {
  it("offers configured SSO and email registration on the same login page", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ data: [{ id: "enterprise", name: "Enterprise SSO", provider_type: "oidc", login_label: "Enterprise SSO" }] }));
    vi.stubGlobal("fetch", fetcher);
    render(<AdminConsole defaultBaseURL={baseURL} />);
    await openLoginForm(userEvent.setup());
    expect(await screen.findByRole("link", { name: /Enterprise SSO/ })).toHaveAttribute("href", expect.stringContaining("/api/admin/auth/oauth/start?id=enterprise&return_url="));
    expect(screen.getByRole("button", { name: "邮箱注册" })).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith(`${baseURL}/api/admin/auth/identity-providers`, expect.objectContaining({ credentials: "omit", headers: { accept: "application/json" } }));
    expect(fetcher.mock.calls.every(([path]) => path === `${baseURL}/api/admin/auth/identity-providers`)).toBe(true);
  });

  it.each(["http", "network"])("keeps password login available when provider discovery fails with %s errors", async failure => {
    vi.stubGlobal("fetch", failure === "http" ? vi.fn().mockResolvedValue(new Response(null, { status: 503 })) : vi.fn().mockRejectedValue(new TypeError("offline")));
    render(<AdminConsole defaultBaseURL={baseURL} />);
    await openLoginForm(userEvent.setup());
    expect(screen.getByLabelText("密码")).toBeInTheDocument();
    expect(screen.queryByText(/Enterprise SSO/)).not.toBeInTheDocument();
  });
  it("reports invalid credentials as the status plus a localized reason", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: { code: "invalid_credentials", message: "Invalid username or password" } }, { status: 401 })));
    render(<AdminConsole defaultBaseURL={baseURL} />);
    const browser = userEvent.setup();
    const form = await openLoginForm(browser);
    await browser.type(form.getByRole("textbox", { name: "账号" }), "account@example.com");
    await browser.type(form.getByLabelText("密码"), "wrong-password");
    await browser.click(form.getByRole("button", { name: "登录" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("401 · 账号或密码不正确");
    expect(alert).not.toHaveTextContent("Invalid username or password");
    expect(readSavedSession()).toBeNull();
  });

  it("stores the password only through the browser credential manager when requested", async () => {
    const store = vi.fn().mockResolvedValue(undefined);
    const PasswordCredential = vi.fn(function (this: { id: string; password: string }, data: { id: string; password: string }) {
      this.id = data.id;
      this.password = data.password;
    });
    const originalSecureContext = window.isSecureContext;
    const originalPasswordCredential = (window as Window & { PasswordCredential?: unknown }).PasswordCredential;
    const originalCredentials = navigator.credentials;
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    Object.defineProperty(window, "PasswordCredential", { configurable: true, value: PasswordCredential });
    Object.defineProperty(navigator, "credentials", { configurable: true, value: { store } });
    try {
      const fetcher = vi.fn().mockImplementation(async (path: string) => Response.json(path.endsWith("/auth/login")
        ? { token: session.token, user, expires_at: session.expiresAt } : { data: [] }));
      vi.stubGlobal("fetch", fetcher);
      render(<AdminConsole defaultBaseURL={baseURL} />);
      const browser = userEvent.setup();
      const form = await openLoginForm(browser);
      await browser.type(form.getByRole("textbox", { name: "账号" }), user.email);
      await browser.type(form.getByLabelText("密码"), "fixture-password");
      await browser.click(form.getByRole("checkbox", { name: "记住密码" }));
      await browser.click(form.getByRole("button", { name: "登录" }));
      expect(await screen.findByText(user.name)).toBeInTheDocument();
      await waitFor(() => expect(store).toHaveBeenCalledOnce());
      expect(store).toHaveBeenCalledWith(expect.objectContaining({ id: user.email, password: "fixture-password" }));
      expect(localStorage.getItem("tokenstation.remembered-password")).toBeNull();
    } finally {
      Object.defineProperty(window, "isSecureContext", { configurable: true, value: originalSecureContext });
      Object.defineProperty(window, "PasswordCredential", { configurable: true, value: originalPasswordCredential });
      Object.defineProperty(navigator, "credentials", { configurable: true, value: originalCredentials });
    }
  });

  it.each(["admin", "team_leader", "user", "consumer"])("signs in role %s through the shared form", async role => {
    const account = { ...user, role };
    const fetcher = vi.fn().mockImplementation(async (path: string) => Response.json(path.endsWith("/auth/login")
      ? { token: session.token, user: account, expires_at: session.expiresAt } : { data: [] }));
    vi.stubGlobal("fetch", fetcher);
    render(<AdminConsole defaultBaseURL={baseURL} />);
    const browser = userEvent.setup();
    const form = await openLoginForm(browser);
    await browser.type(form.getByRole("textbox", { name: "账号" }), account.email);
    await browser.type(form.getByLabelText("密码"), "fixture-password");
    await browser.click(form.getByRole("button", { name: "登录" }));
    expect(await screen.findByText(account.name)).toBeInTheDocument();
    expect(readSavedSession()?.user.role).toBe(role);
  });

  it("applies account appearance after password login instead of keeping the browser choice", async () => {
    localStorage.setItem("tokenhub.admin.appearance", JSON.stringify({ theme: "light", preset: "violet", contentWidth: "standard" }));
    const account = { ...user, appearance: { theme: "dark", preset: "ocean-breeze", content_width: "full" } };
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async (path: string) => Response.json(path.endsWith("/auth/login")
      ? { token: session.token, user: account, expires_at: session.expiresAt } : { data: [] })));
    render(<AdminConsole defaultBaseURL={baseURL} />);
    const browser = userEvent.setup();
    const form = await openLoginForm(browser);
    await browser.type(form.getByRole("textbox", { name: "账号" }), account.email);
    await browser.type(form.getByLabelText("密码"), "fixture-password");
    await browser.click(form.getByRole("button", { name: "登录" }));
    await waitFor(() => {
      expect(document.querySelector(".app-shell")).toHaveAttribute("data-theme", "dark");
      expect(document.querySelector(".app-shell")).toHaveAttribute("data-accent", "ocean-breeze");
      expect(document.querySelector(".app-shell")).toHaveAttribute("data-content-width", "full");
    });
  });

  it("prefers the account appearance over the stale snapshot saved in the session", async () => {
    // The snapshot records the appearance at sign-in. When the account has since
    // moved on, a reload must follow the account instead of repainting the old one.
    const staleSession = { ...session, user: { ...user, appearance: { theme: "light", preset: "rose-garden", content_width: "standard" } } };
    saveSession(staleSession);
    const fetcher = vi.fn().mockImplementation(async (path: string) => {
      if (path.endsWith("/auth/appearance")) return Response.json({ appearance: { theme: "light", preset: "ocean-breeze", content_width: "standard" } });
      return Response.json({ data: [] });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<AdminConsole defaultBaseURL={baseURL} />);
    await waitFor(() => expect(document.querySelector(".app-shell")).toHaveAttribute("data-accent", "ocean-breeze"));
    expect(fetcher.mock.calls.some(([path]) => path.endsWith("/auth/appearance"))).toBe(true);
  });

  it("refreshes the restored user profile before rendering team-scoped controls", async () => {
    saveSession(session);
    const fetcher = vi.fn().mockImplementation(async (path: string) => path.endsWith("/auth/me")
      ? Response.json({ user: { ...user, team_id: "team/current" } }) : Response.json({ data: [] }));
    vi.stubGlobal("fetch", fetcher);
    const firstPage = render(<StrictMode><AdminConsole defaultBaseURL={baseURL} /></StrictMode>);
    expect(await screen.findByText(user.name)).toBeInTheDocument();
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(`${baseURL}/api/admin/auth/me`, expect.anything()));
    expect(readSavedSession()?.user.team_id).toBe("team/current");
    firstPage.unmount();

    render(<StrictMode><AdminConsole defaultBaseURL={baseURL} /></StrictMode>);
    expect(await screen.findByText(user.name)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "登录" })).not.toBeInTheDocument();
    expect(readSavedSession()?.token).toBe(session.token);
  });

  it.each(["user", "team_leader"])("keeps the deep link pending until a cached %s refreshes as leader", async role => {
    saveSession({ ...session, user: { ...user, role } });
    const { pending, paths, profileCalls, unexpected } = holdProfile();
    render(<AdminConsole defaultBaseURL={baseURL} />);
    expect(screen.getByRole("status")).toHaveTextContent("正在加载");
    expect(paths).toEqual(["/api/admin/auth/me"]);
    expect(new Headers(profileCalls[0].headers).get("authorization")).toBe(`Bearer ${session.token}`);
    expect(window.location.pathname).toBe("/users/");
    expect(readRecentViews()).toEqual([]);
    const refreshed = { ...user, role: "team_leader", team_id: "current", appearance: { preset: "rose-garden" } };
    await act(async () => pending.resolve(Response.json({ user: refreshed })));
    expect(window.location.pathname).toBe("/users/");
    expect(readRecentViews()).toEqual(["users"]);
    expect(readSavedSession()?.user).toEqual(refreshed);
    expect(paths).toContain("/api/admin/teams/current/wallet");
    expect(paths.filter(path => path.endsWith("/appearance"))).toHaveLength(1);
    expect(document.querySelector(".app-shell")).toHaveAttribute("data-accent", "ocean-breeze");
    expect(unexpected).toEqual([]);
  });

  it("redirects a demoted leader without recording a restricted view", async () => {
    saveSession({ ...session, user: { ...user, role: "team_leader" } });
    const { pending, paths, unexpected } = holdProfile();
    render(<AdminConsole defaultBaseURL={baseURL} />);
    expect(readRecentViews()).toEqual([]);
    await act(async () => pending.resolve(Response.json({ user: { ...user, role: "user" } })));
    expect(window.location.pathname).toBe("/overview/");
    expect(readRecentViews()).not.toContain("users");
    expect(paths).not.toContain("/api/admin/users");
    expect(unexpected).toEqual([]);
  });

  it.each(["headers", "body"])("recovers from stalled profile %s even when abort is ignored", async stage => {
    vi.useFakeTimers();
    try {
      saveSession({ ...session, user: { ...user, role: "team_leader" } });
      const { pending, profileCalls, unexpected } = holdProfile();
      const body = deferred<{ user: AdminUser }>();
      render(<AdminConsole defaultBaseURL={baseURL} />);
      if (stage === "body") {
        const response = Response.json({});
        const json = vi.spyOn(response, "json").mockReturnValue(body.promise);
        await act(async () => pending.resolve(response));
        expect(json).toHaveBeenCalledOnce();
      }
      expect(readRecentViews()).toEqual([]);
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(profileCalls[0].signal?.aborted).toBe(true);
      expect(screen.getByText(user.name)).toBeVisible();
      expect(readRecentViews()).toEqual(["users"]);
      const late = { user: { ...user, role: "user" } };
      await act(async () => stage === "body" ? body.resolve(late) : pending.resolve(Response.json(late)));
      expect(readSavedSession()?.user.role).toBe("team_leader");
      expect(window.location.pathname).toBe("/users/");
      expect(unexpected).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["network", "503"])("keeps a valid saved session after a temporary %s failure", async failure => {
    const cached = { ...session, user: { ...user, role: "team_leader" } };
    saveSession(cached);
    const { pending, unexpected } = holdProfile();
    render(<AdminConsole defaultBaseURL={baseURL} />);
    await act(async () => failure === "network" ? pending.reject(new TypeError("offline")) : pending.resolve(new Response(null, { status: 503 })));
    expect(screen.getByText(user.name)).toBeVisible();
    expect(readSavedSession()).toEqual(cached);
    expect(unexpected).toEqual([]);
  });

  it("clears an unauthorized session before loading any account or business data", async () => {
    saveSession(session);
    const { pending, paths } = holdProfile();
    render(<AdminConsole defaultBaseURL={baseURL} />);
    await act(async () => pending.resolve(new Response(null, { status: 401 })));
    expect(readSavedSession()).toBeNull();
    expect(screen.getByRole("button", { name: "登录" })).toBeVisible();
    expect(readRecentViews()).toEqual([]);
    expect(paths).toEqual(["/api/admin/auth/me", "/api/admin/auth/identity-providers"]);
  });

  it.each([
    { change: "token", next: { ...session, token: "replacement" }, result: "success" },
    { change: "account", next: { ...session, user: { ...user, id: "replacement" } }, result: "401" },
    { change: "backend", next: { ...session, baseURL: "https://other.example" }, result: "network" },
    { change: "logout", next: null, result: "success" },
  ])("ignores a stale $result after $change while still mounted", async ({ next, result }) => {
    saveSession(session);
    const { pending, paths } = holdProfile();
    render(<AdminConsole defaultBaseURL={baseURL} />);
    if (next) saveSession(next);
    else clearSavedSession();
    await act(async () => {
      if (result === "network") pending.reject(new TypeError("offline"));
      else pending.resolve(Response.json({ user: { ...user, role: "user" } }, { status: result === "401" ? 401 : 200 }));
    });
    expect(readSavedSession()).toEqual(next);
    expect(screen.getByRole("button", { name: "登录" })).toBeVisible();
    expect(paths).toEqual(["/api/admin/auth/me", "/api/admin/auth/identity-providers"]);
    expect(readRecentViews()).toEqual([]);
  });

  it.each([200, 401])("aborts on cleanup and ignores a late %i on the same backend", async status => {
    saveSession(session);
    const first = holdProfile();
    const firstPage = render(<AdminConsole defaultBaseURL={baseURL} />);
    firstPage.unmount();
    expect(first.profileCalls[0].signal?.aborted).toBe(true);
    const replacement = { ...session, token: "second", user: { ...user, id: "second", name: "Second User", role: "team_leader" } };
    saveSession(replacement);
    const second = holdProfile();
    render(<AdminConsole defaultBaseURL={baseURL} />);
    await act(async () => second.pending.resolve(Response.json({ user: replacement.user })));
    const expired = vi.fn();
    window.addEventListener(authExpiredEventName, expired);
    try {
      await act(async () => first.pending.resolve(Response.json({ user }, { status })));
      expect(expired).not.toHaveBeenCalled();
      expect(readSavedSession()).toEqual(replacement);
      expect(screen.getByText(replacement.user.name)).toBeVisible();
      expect(second.unexpected).toEqual([]);
    } finally {
      window.removeEventListener(authExpiredEventName, expired);
    }
  });

  it("returns to login when a business API reports an expired session", async () => {
    saveSession(session);
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async (path: string) =>
      Response.json({ data: [] }, { status: path.endsWith("/users") ? 401 : 200 })));
    render(<AdminConsole defaultBaseURL={baseURL} />);
    expect(await screen.findByRole("button", { name: "登录" })).toBeInTheDocument();
    expect(readSavedSession()).toBeNull();
  });

  it("requires a new login after changing backends and restores the new session on the next page", async () => {
    saveSession({ ...session, baseURL: "https://old-backend.example" });
    const fetcher = vi.fn().mockImplementation(async (path: string) => Response.json(path.endsWith("/auth/login")
      ? { token: session.token, user, expires_at: session.expiresAt } : { data: [] }));
    vi.stubGlobal("fetch", fetcher);
    const firstPage = render(<AdminConsole defaultBaseURL={baseURL} />);
    expect(await screen.findByRole("button", { name: "登录" })).toBeInTheDocument();
    expect(readSavedSession()).toBeNull();
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      `${baseURL}/api/admin/auth/identity-providers`,
    ]);

    const browserUser = userEvent.setup();
    const form = await openLoginForm(browserUser);
    await browserUser.type(form.getByRole("textbox", { name: "账号" }), user.username);
    await browserUser.type(form.getByLabelText("密码"), "password");
    await browserUser.click(form.getByRole("button", { name: "登录" }));
    expect(await screen.findByText(user.name)).toBeInTheDocument();
    expect(readSavedSession()?.baseURL).toBe(baseURL);
    firstPage.unmount();

    render(<AdminConsole defaultBaseURL={baseURL} />);
    expect(await screen.findByText(user.name)).toBeInTheDocument();
    expect(fetcher.mock.calls.some(([path]) => path.endsWith("/auth/me"))).toBe(true);
  });
});
