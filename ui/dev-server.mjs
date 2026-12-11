import { createServer as createHttpServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";

const [address, base, port] = process.argv.slice(2);
const httpServer = createHttpServer();
const vite = await createViteServer({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base,
  appType: "custom",
  logLevel: "error",
  server: {
    middlewareMode: true,
    hmr: { server: httpServer, clientPort: Number(port) },
  },
});

httpServer.on("request", vite.middlewares);
process.stdin.once("end", async () => {
  await vite.close();
  httpServer.close();
});
process.stdin.resume();

await new Promise((resolve, reject) => {
  httpServer.once("error", reject);
  httpServer.listen(address, resolve);
});
process.stdout.write("ready\n");
