import { createServer } from "vite";

const server = await createServer();
const { host, port } = server.config.server;
const url = `http://${host}:${port}`;
try {
  await server.listen();
  server.printUrls();
  if (process.stdin.isTTY) server.bindCLIShortcuts({ print: true });
} catch (error) {
  await server.close();
  if (error.code !== "EADDRINUSE" && !/already in use/.test(error.message)) throw error;
  const page = await fetch(url, { signal: AbortSignal.timeout(3000) }).then((r) => r.text(), () => "");
  console.error(
    /<title>[^<]*EasyFIX/i.test(page)
      ? `EasyFIX is already running at ${url}. Use that one, or press Ctrl+C in its terminal first.`
      : `Port ${port} is used by another program. Close it, or change EASYFIX_WEB_PORT in the .env file of the project folder.`,
  );
  process.exit(1);
}
