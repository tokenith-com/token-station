import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { createInterface } from "node:readline";

export async function startMailSink() {
  const messages: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    let message: string[] | undefined;
    socket.write("220 localhost test mail sink\r\n");
    lines.on("line", line => {
      if (message && line === ".") {
        messages.push(message.join("\n"));
        message = undefined;
        socket.write("250 message accepted\r\n");
      } else if (message) {
        message.push(line.replace(/^\.\./, "."));
      } else if (line === "DATA") {
        message = [];
        socket.write("354 end with a dot\r\n");
      } else if (line === "QUIT") {
        socket.end("221 closing\r\n");
      } else {
        socket.write("250 localhost\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { address: host, port } = server.address() as AddressInfo;
  return { host, port, messages, async close() {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } };
}
