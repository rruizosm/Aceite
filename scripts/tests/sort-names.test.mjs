import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// sortNames/compareNameBase sustituyen a localeCompare(x, 'es') en Novedades,
// Ofertas y Cambios de precio: en Hermes/Android esa llamada cruza a Intl
// nativo en cada comparación y ordenar ~300 nombres costaba ~1 s de hilo JS.
function loadSort() {
  const code = ts.transpileModule(readFileSync(new URL('../../src/lib/sort.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module, exports: module.exports,
    require: (path) => (path === '../i18n' ? { getLanguage: () => 'es' } : {}),
  });
  return module.exports;
}

test('sortNames ordena sin distinguir acentos ni mayúsculas', () => {
  const sort = loadSort();
  const result = sort.sortNames(new Set(['Lácteos', 'aceites', 'Bebidas', 'Ácidos', 'zumos']));
  assert.deepEqual([...result], ['aceites', 'Ácidos', 'Bebidas', 'Lácteos', 'zumos']);
});

test('sortNames es determinista con nombres equivalentes y no muta la entrada', () => {
  const sort = loadSort();
  const input = ['pan', 'Pan', 'pán'];
  assert.deepEqual([...sort.sortNames(input)], [...sort.sortNames([...input].reverse())]);
  assert.deepEqual(input, ['pan', 'Pan', 'pán']);
});

test('compareNameBase equivale a sensitivity base', () => {
  const sort = loadSort();
  assert.equal(sort.compareNameBase('Café', 'cafe'), 0);
  assert.ok(sort.compareNameBase('Aceite', 'Bebida') < 0);
  assert.ok(sort.compareNameBase('Zumo', 'agua') > 0);
});

test('sort.ts no usa localeCompare en las funciones nuevas', () => {
  const source = readFileSync(new URL('../../src/lib/sort.ts', import.meta.url), 'utf8');
  for (const name of ['compareNameBase', 'sortNames']) {
    const start = source.indexOf(`export function ${name}`);
    assert.ok(start >= 0, `${name} no encontrado`);
    const end = source.slice(start).search(/\r?\n\}\r?\n/);
    assert.ok(end > 0, `fin de ${name} no encontrado`);
    const body = source.slice(start, start + end);
    assert.ok(!body.includes('localeCompare'), `${name} no debe llamar a localeCompare`);
  }
});
