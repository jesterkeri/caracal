// Helper for adversary-ze1: bundles the real Sheet (src/components/ui.tsx) opened around a text input and a button into one
// browser script and prints it. A child process, as adversary-zd3-bundle.cjs, because vite's build does not run inside vitest.
const { createRequire } = require("node:module");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const { build } = createRequire(createRequire(path.join(root, "package.json")).resolve("vitest"))("vite");
const src = path.join(root, "src");
build({
  configFile: false,
  logLevel: "silent",
  root,
  resolve: { alias: { "@": src } },
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "entry",
      resolveId: (id) => (id.endsWith("ze1-entry.js") ? "\0entry" : null),
      load: (id) =>
        id === "\0entry"
          ? `import { createRoot } from "react-dom/client";
import { createElement as h, useState } from "react";
import { Sheet } from ${JSON.stringify(path.join(src, "components/ui.tsx"))};
function App() {
  const [open, setOpen] = useState(true);
  return h(Sheet, { open, onClose: () => setOpen(false), labelledBy: "t" },
    h("div", null,
      h("h2", { id: "t" }, "A sheet"),
      h("input", { id: "text", defaultValue: "https://pay.example/link-to-select", style: { width: "100%" } }),
      h("button", { id: "other", type: "button" }, "Not the close button")));
}
createRoot(document.getElementById("root")).render(h(App));`
          : null,
    },
    { name: "css", transform: (_c, id) => (id.endsWith(".css") ? { code: "export default ''", map: null } : null) },
  ],
  build: { write: false, lib: { entry: "ze1-entry.js", formats: ["iife"], name: "Ze1", fileName: "ze1" }, minify: false },
}).then((out) => {
  const o = Array.isArray(out) ? out[0] : out;
  process.stdout.write(o.output.filter((c) => c.type === "chunk").map((c) => c.code).join("\n"));
});
