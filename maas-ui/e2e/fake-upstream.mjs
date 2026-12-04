import { createServer } from "node:http";
import e2eDefaults from "./config.cjs";
import { handleFakeOIDC } from "./fake-oidc.mjs";

const host = process.env.TOKENHUB_E2E_UPSTREAM_HOST ?? "127.0.0.1";
const port = Number(process.env.TOKENHUB_E2E_UPSTREAM_PORT ?? e2eDefaults.upstreamPort);
const expectedKey = process.env.TOKENHUB_E2E_UPSTREAM_KEY ?? e2eDefaults.upstreamKey;
const stoppedPlaygroundRequests = new Set();

function sendPlaygroundChunk(response, delta, finishReason = null) {
  response.write(`data: ${JSON.stringify({
    id: "e2e-playground-completion", object: "chat.completion.chunk", model: "e2e-chat-model",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`);
}

async function handlePlayground(request, response) {
  const url = new URL(request.url, "http://127.0.0.1");
  if (request.method === "GET" && url.pathname === "/test/playground/stopped") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ stopped: stoppedPlaygroundRequests.has(url.searchParams.get("prompt")) }));
    return true;
  }
  if (request.method !== "POST" || url.pathname !== "/open/v1/chat/completions") return false;
  let body = "";
  for await (const chunk of request) body += chunk;
  const message = JSON.parse(body).messages?.findLast(item => item.role === "user")?.content;
  const prompt = typeof message === "string" ? message : "";
  const hasImage = Array.isArray(message) && message.some(item =>
    item.type === "image_url" && item.image_url?.url?.startsWith("data:image/png;base64,"),
  );
  response.writeHead(200, { "content-type": "text/event-stream" });
  if (prompt.startsWith("Stop browser stream ")) {
    response.once("close", () => stoppedPlaygroundRequests.add(prompt));
    sendPlaygroundChunk(response, { role: "assistant", content: "First partial result" });
    return true;
  }
  sendPlaygroundChunk(response, { role: "assistant", content: hasImage ? "Image received by local upstream" : "Image missing" });
  sendPlaygroundChunk(response, {}, "stop");
  response.end("data: [DONE]\n\n");
  return true;
}

const server = createServer(async (request, response) => {
  if (await handleFakeOIDC(request, response)) return;
  if (await handlePlayground(request, response)) return;
  if (request.method === "GET" && request.url === "/healthz") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
    return;
  }

  if (request.method === "GET" && ["/v1/models", "/open/v1/models"].includes(request.url)) {
    const expectedAuthorization = request.url === "/open/v1/models" ? undefined : `Bearer ${expectedKey}`;
    if (request.headers.authorization !== expectedAuthorization) {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: "invalid test credential" } }));
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      object: "list",
      data: [{ id: "e2e-chat-model", object: "model", owned_by: "tokenhub-e2e" }],
    }));
    return;
  }

  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: { message: "not found" } }));
});

server.listen(port, host, () => {
  process.stdout.write(`[e2e upstream] listening on http://${host}:${port}\n`);
});

function shutdown() {
  server.close((error) => {
    if (error) {
      process.stderr.write(`[e2e upstream] shutdown failed: ${error.message}\n`);
      process.exitCode = 1;
    }
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
