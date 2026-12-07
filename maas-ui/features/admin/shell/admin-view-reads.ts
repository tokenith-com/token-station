const freshnessMs = 15_000;

type Snapshot = { status: number; body: string; headers: Headers; expiresAt: number };
type Entry = { value?: Snapshot; pending?: Promise<Snapshot> };

function asResponse({ status, body, headers }: Snapshot) {
  return new Response(body || null, { status, headers });
}

export function cacheAdminReads(fetchRead: (path: string) => Promise<Response>) {
  const reads = new Map<string, Entry>();

  function refresh(path: string, entry: Entry) {
    if (entry.pending) return entry.pending;
    entry.pending = fetchRead(path).then(async response => {
      const next = {
        status: response.status,
        body: await response.text(),
        headers: response.headers,
        expiresAt: Date.now() + freshnessMs,
      };
      // Cache optional endpoint misses and revoked permissions alongside successful reads.
      if (response.ok || [403, 404, 405].includes(next.status)) entry.value = next;
      return next;
    }).finally(() => {
      entry.pending = undefined;
      if (!entry.value && reads.get(path) === entry) reads.delete(path);
    });
    return entry.pending;
  }

  return {
    invalidate() {
      for (const [path, entry] of reads) {
        // A request started before a write must not overwrite its readback.
        if (entry.value) reads.set(path, { value: { ...entry.value, expiresAt: 0 } });
        else reads.delete(path);
      }
    },
    batch(onMiss: () => void, mode: "stale" | "fresh" | "snapshot") {
      const revalidations: Promise<boolean>[] = [];
      return {
        read(path: string) {
          const entry = reads.get(path) ?? {};
          reads.set(path, entry);
          const cached = entry.value;
          if (!cached || mode === "fresh") {
            if (!cached) onMiss();
            return refresh(path, entry).then(asResponse);
          }
          if (mode === "stale" && cached.expiresAt <= Date.now()) {
            revalidations.push(refresh(path, entry).then(
              next => next === entry.value && (next.status !== cached.status || next.body !== cached.body),
              () => false,
            ));
          }
          return Promise.resolve(asResponse(cached));
        },
        async changed() {
          return (await Promise.all(revalidations)).some(Boolean);
        },
      };
    },
  };
}
