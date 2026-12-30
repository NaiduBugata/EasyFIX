import tailwind from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";

// Only the EASYFIX_ values of the project folder's .env file, which holds the ports.
const env = loadEnv("development", fileURLToPath(new URL("..", import.meta.url)), "EASYFIX_");

export default {
  cacheDir: process.env.EASYFIX_API ? "node_modules/.vite-test" : "node_modules/.vite",
  plugins: [tailwind()],
  server: { host: "127.0.0.1", port: Number(env.EASYFIX_WEB_PORT || 5273), strictPort: true, warmup: { clientFiles: ["./src/main.jsx", "./src/PortalApp.jsx", "./src/components/**/*.jsx"] }, fs: { deny: ["**/.local/**", "**/.env", "**/.env.*", "**/*.{crt,pem}", "**/.git/**"] }, proxy: { "/api": { target: process.env.EASYFIX_API || `http://127.0.0.1:${env.EASYFIX_API_PORT || 8100}`, ws: true } } },
};
