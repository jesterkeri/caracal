// Helper for adversary-zd3: bundles the real ReceiveMoney (and so the real Sheet) with vite into one browser script and
// prints it. vite is vitest's own dependency, so it is found from vitest. A child process, because vite's build does not
// run inside vitest's own module graph. Usage: node adversary-zd3-bundle.cjs <wallet>
const { createRequire } = require("node:module");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const { build } = createRequire(createRequire(path.join(root, "package.json")).resolve("vitest"))("vite");
const src = path.join(root, "src");
const wallet = process.argv[2];
build({
  configFile: false,
  logLevel: "silent",
  root,
  resolve: { alias: { "@": src } },
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "entry",
      resolveId: (id) => (id.endsWith("zd3-entry.js") ? "\0entry" : null),
      load: (id) =>
        id === "\0entry"
          ? `import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { ReceiveMoney } from ${JSON.stringify(path.join(src, "app/home/receive.tsx"))};
createRoot(document.getElementById("root")).render(createElement(ReceiveMoney, { wallet: ${JSON.stringify(wallet)} }));`
          : null,
    },
    { name: "css", transform: (_c, id) => (id.endsWith(".css") ? { code: "export default ''", map: null } : null) },
  ],
  build: { write: false, lib: { entry: "zd3-entry.js", formats: ["iife"], name: "Zd3", fileName: "zd3" }, minify: false },
}).then((out) => {
  const o = Array.isArray(out) ? out[0] : out;
  process.stdout.write(o.output.filter((c) => c.type === "chunk").map((c) => c.code).join("\n"));
});
