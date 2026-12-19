import { readFileSync } from 'node:fs';
import ts from 'typescript';

const compiled = new Map();

// Carga módulos enteros y sustituye únicamente sus dependencias externas.
// Ninguna de estas pruebas importa la configuración de Supabase de la app.
export function loadSource(file, deps = {}, globals = {}) {
  if (!compiled.has(file)) {
    const source = readFileSync(new URL('../../../src/' + file, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    compiled.set(file, outputText);
  }
  const exports = {};
  const run = new Function('require', 'exports', ...Object.keys(globals), compiled.get(file));
  run((path) => {
    if (path in deps) return deps[path];
    throw new Error('Dependencia sin configurar en ' + file + ': ' + path);
  }, exports, ...Object.values(globals));
  return exports;
}
