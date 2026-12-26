// Runs a compiled module and the files it imports in a separate context, with stand-ins for the parts a test replaces.
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/**
 * `replace(spec)` gives the exports of a stand-in, or nothing to load the real module.
 * Each file is made once, and only the first module is linked: Node then links the rest itself. Linking every
 * file on its own instead fails now and then, when two files wait for the same third one.
 */
export async function loadModules(entry, { context, replace = () => undefined, source = (file) => readFile(file, "utf8") }) {
  const files = new Map();
  const standIn = (exports) => new vm.SyntheticModule(Object.keys(exports), function () { for (const [k, v] of Object.entries(exports)) this.setExport(k, v); }, { context });
  const file = (path) => {
    if (!files.has(path)) files.set(path, Promise.resolve(source(path)).then((code) => new vm.SourceTextModule(code, { context, identifier: path, initializeImportMeta(meta) { meta.url = "file://" + path; } })));
    return files.get(path);
  };
  const root = await file(entry);
  await root.link(async (spec, parent) => {
    const exports = replace(spec);
    if (exports) return standIn(exports);
    return spec.startsWith(".") ? file(fileURLToPath(new URL(spec, "file://" + parent.identifier))) : standIn(await import(spec));
  });
  await root.evaluate();
  return root.namespace;
}
