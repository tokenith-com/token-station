import { expect, it, vi } from "vitest";
import { cacheAdminReads } from "./admin-view-reads";

it("deduplicates revalidation and preserves the mutation readback when an older request finishes last", async () => {
  let finishStale!: (response: Response) => void;
  const staleRequest = new Promise<Response>(resolve => { finishStale = resolve; });
  const fetchRead = vi.fn<(path: string) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ version: 1 }))
    .mockReturnValueOnce(staleRequest)
    .mockResolvedValueOnce(Response.json({ version: 3 }));
  const cache = cacheAdminReads(fetchRead);
  const miss = vi.fn();
  const path = "/resource";

  const initial = await cache.batch(miss, "stale").read(path);
  expect(await initial.json()).toEqual({ version: 1 });
  cache.invalidate();

  const first = cache.batch(miss, "stale");
  const second = cache.batch(miss, "stale");
  expect(await (await first.read(path)).json()).toEqual({ version: 1 });
  expect(await (await second.read(path)).json()).toEqual({ version: 1 });
  expect(fetchRead).toHaveBeenCalledTimes(2);
  expect(miss).toHaveBeenCalledTimes(1);

  cache.invalidate();
  const readback = await cache.batch(miss, "fresh").read(path);
  expect(await readback.json()).toEqual({ version: 3 });
  finishStale(Response.json({ version: 2 }));
  await Promise.all([first.changed(), second.changed()]);
  const latest = await cache.batch(miss, "snapshot").read(path);
  expect(await latest.json()).toEqual({ version: 3 });
});
