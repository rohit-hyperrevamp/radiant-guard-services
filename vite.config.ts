import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { nitro } from "nitro/vite";
import viteReact from "@vitejs/plugin-react";
import { fitFontSizes } from "./src/lib/text-fit";

// The populated Radiant Supabase Cloud database is the application's single source of truth.
// Vite bakes `import.meta.env.VITE_*` into browser code, so pin the public client
// configuration for both preview and production instead of allowing preview to
// silently connect to a another empty database.
const PRODUCTION_SUPABASE_CLIENT = {
  VITE_SUPABASE_PROJECT_ID: "ujgmlolzokbwubthqqal",
  VITE_SUPABASE_URL: "https://ujgmlolzokbwubthqqal.supabase.co",
  VITE_SUPABASE_PUBLISHABLE_KEY:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVqZ21sb2x6b2tid3VidGhxcWFsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3Mjc5NjAsImV4cCI6MjExMzMwMzk2MH0.6dmF3ZmkTPMcOWzDjD4Cex7LHxynY89LCf1fasKQWxs",
};

const RELEASE = (process.env.VERCEL_GIT_COMMIT_SHA ?? String(Date.now())).slice(0, 12);

const define = {
  ...Object.fromEntries(
    Object.entries(PRODUCTION_SUPABASE_CLIENT).map(([key, value]) => [
      `import.meta.env.${key}`,
      JSON.stringify(value),
    ]),
  ),
  // Stylesheet links carry the build id: the ?url CSS file names can stay the same after a
  // change, and they are served "immutable", so browsers kept the old styles.
  __STYLE_VERSION__: JSON.stringify(RELEASE),
};

export default defineConfig(({ command, mode }) => {
  const isDevBuild = command === "build" && mode === "development";

  return {
    define,
    ...(isDevBuild
      ? {
          esbuild: { keepNames: true },
        }
      : {}),
    css: { transformer: "lightningcss" },
    // Fewer, larger browser files: every page used to pull 100+ tiny chunks (one per icon or helper)
    // before its data could start. Icons share one chunk and chunks under ~6 KB merge into their importer.
    // (20 KB put small admin files into the first download of everyone: login 413 KB instead of 376 KB,
    // guard home 613 instead of 543. No merging at all doubles the number of files. Measured 25-Dec.)
    environments: {
      client: {
        ...(isDevBuild ? { define: { "process.env.NODE_ENV": JSON.stringify("development") } } : {}),
        build: {
          rollupOptions: {
            output: {
              experimentalMinChunkSize: 6_000,
              // "-r2": every script got a new name once (16-Dec) so no browser keeps a cached 404 from a
              // half-finished rollout (see scripts/fix-vercel-asset-cache.mjs).
              entryFileNames: "assets/[name]-[hash]-r2.js",
              chunkFileNames: "assets/[name]-[hash]-r2.js",
              manualChunks: (id: string) => (id.includes("/node_modules/lucide-react/") ? "icons" : undefined),
            },
          },
        },
      },
    },
    resolve: {
      alias: { "@": `${process.cwd()}/src` },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    optimizeDeps: {
      include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime"],
      ignoreOutdatedRequests: true,
    },
    server: {
      host: "::",
      port: 8080,
      watch: { awaitWriteFinish: { stabilityThreshold: 1000, pollInterval: 100 } },
    },
    plugins: [
      tailwindcss(),
      tsConfigPaths({ projects: ["./tsconfig.json"] }),
      tanstackStart({
        importProtection: {
          behavior: "error",
          client: { files: ["**/server/**"], specifiers: ["server-only"] },
        },
      }),
      // Server bundle for Vercel (build only, as before).
      ...(command === "build" ? [nitro({ preset: process.env.NITRO_PRESET_OVERRIDE || "vercel" })] : []),
      viteReact(),
      // Phones with a very large font size setting: every font size can be corrected (src/lib/text-fit.ts).
      {
        name: "text-fit",
        enforce: "post" as const,
        generateBundle(_options: unknown, bundle: Record<string, { type: string; fileName: string; source?: string | Uint8Array }>) {
          for (const file of Object.values(bundle)) {
            if (file.type !== "asset" || !file.fileName.endsWith(".css") || file.source == null) continue;
            file.source = fitFontSizes(typeof file.source === "string" ? file.source : new TextDecoder().decode(file.source));
          }
        },
      },
      // The live release number, read by pages left open (src/lib/release-watch.ts).
      {
        name: "release-file",
        applyToEnvironment: (env: { name: string }) => env.name === "client",
        generateBundle(this: { emitFile: (f: { type: "asset"; fileName: string; source: string }) => void }) {
          this.emitFile({ type: "asset", fileName: "release.txt", source: RELEASE });
        },
      },
    ],
  };
});
