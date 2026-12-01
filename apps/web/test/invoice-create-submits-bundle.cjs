// Helper for invoice-create-submits-browser: bundles the real NewInvoice sheet around a form like the page's (its onSubmit
// prevents the browser's own submission and records that the page's create ran) into one browser script and prints it.
// A child process, as adversary-ze1-bundle.cjs, because vite's build does not run inside vitest.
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
      resolveId: (id) => (id.endsWith("nv-entry.js") ? "\0entry" : null),
      load: (id) =>
        id === "\0entry"
          ? `import { createRoot } from "react-dom/client";
import { createElement as h } from "react";
import { NewInvoice } from ${JSON.stringify(path.join(src, "app/invoices/new-invoice.tsx"))};
window.__created = 0;
const draft = { account: "A", amount: "1", client: "Ada", description: "", restore: () => {} };
function App() {
  return h(NewInvoice, { busy: null, notice: null, noticeClass: "msg", tone: "bad", draft },
    h("form", { noValidate: true, onSubmit: (e) => { e.preventDefault(); window.__created += 1; } },
      h("button", { id: "create", type: "submit" }, "Create invoice")));
}
createRoot(document.getElementById("root")).render(h(App));`
          : null,
    },
    { name: "css", transform: (_c, id) => (id.endsWith(".css") ? { code: "export default ''", map: null } : null) },
  ],
  build: { write: false, lib: { entry: "nv-entry.js", formats: ["iife"], name: "Nv", fileName: "nv" }, minify: false },
}).then((out) => {
  const o = Array.isArray(out) ? out[0] : out;
  process.stdout.write(o.output.filter((c) => c.type === "chunk").map((c) => c.code).join("\n"));
});
