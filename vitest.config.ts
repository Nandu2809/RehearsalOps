import { configDefaults, defineConfig } from "vitest/config";

// Generated qualification snapshots contain a second checkout of the same tests.
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, "runtime/qualification-*/**"] },
});
