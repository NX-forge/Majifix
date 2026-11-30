import { configDefaults, defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: { environment: "node", exclude: [...configDefaults.exclude, "src/integration-tests/**", "e2e/**"] },
  resolve: { alias: { "@": path.resolve(projectRoot, "./src") } },
});
