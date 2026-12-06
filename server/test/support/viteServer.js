import { createServer } from "vite";

process.env.VITE_API_BASE_URL = "http://127.0.0.1:3001";
process.env.VITE_PUBLIC_APP_URL = "http://127.0.0.1:5173";

const server = await createServer({
  configFile: "vite.config.js",
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});
await server.listen();

async function shutdown() {
  await server.close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
