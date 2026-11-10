import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('./') && !specifier.match(/\.[a-z]+$/)) {
    return nextResolve(`${specifier}.ts`, context);
  }
  return nextResolve(specifier, context);
} });
const { categoryOfItem, groupByZone, indexCategoryRoots, sortZoneItems, OTHER_ZONE } = await import('../../src/constants/zones.ts');

test('la cesta usa el primer nivel de las rutas del supermercado', () => {
  for (const separator of [' › ', ' -> ', ' → ']) {
    assert.deepEqual(categoryOfItem(`Congelados${separator}Pescado y marisco${separator}Merluza`), {
      key: 'congelados', label: 'Congelados', emoji: '🧊',
    });
  }
});

test('los iconos corresponden a la categoría principal del catálogo', () => {
  assert.equal(categoryOfItem('Congelados › Pescado y marisco').emoji, '🧊');
  assert.equal(categoryOfItem('Categoría desconocida').emoji, '🛒');
});

test('sin categoría se usa Otros sin inferirla del nombre del producto', () => {
  for (const category of [null, undefined, '', '   ']) assert.equal(categoryOfItem(category), OTHER_ZONE);
  const groups = groupByZone([
    { categoryName: null, productName: 'Burger Crunchy Chicken' },
    { categoryName: null, productName: 'Lasaña boloñesa' },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].zone.key, 'otros');
  assert.equal(groups[0].data.length, 2);
});

test('agrupa categorías equivalentes y ordena alfabéticamente con Otros al final', () => {
  const items = [
    { id: 1, categoryName: null },
    { id: 2, categoryName: 'Frescos › Lácteos' },
    { id: 3, categoryName: 'Bebidas' },
    { id: 4, categoryName: 'Quesos', rootCategoryName: 'frescos' },
    { id: 5, categoryName: null },
  ];
  const groups = groupByZone(items);
  assert.deepEqual(groups.map(group => group.zone.key), ['bebidas', 'frescos', 'otros']);
  assert.deepEqual(groups.map(group => group.data.map(item => item.id)), [[3], [2, 4], [1, 5]]);
  assert.equal(items[0].id, 1);
});

test('resuelve subcategorías antiguas, alias catalanes y nombres repetidos mediante el id', () => {
  const roots = indexCategoryRoots([
    { id: 1, parent_id: null, name: 'Congelados' },
    { id: 2, parent_id: 1, name: 'Pescado' },
    { id: 3, parent_id: 2, name: 'Merluza', name_ca: 'Lluç' },
    { id: 4, parent_id: null, name: 'Frescos' },
    { id: 5, parent_id: 4, name: 'Pescado' },
    { id: 6, parent_id: 99, name: 'Sin padre' },
  ]);
  assert.equal(roots.byName('LLUC')?.name, 'Congelados');
  assert.equal(roots.byName('Pescado'), null);
  assert.equal(roots.byId.get('2')?.name, 'Congelados');
  assert.equal(roots.byId.get('5')?.name, 'Frescos');
  assert.equal(roots.byName('Sin padre'), undefined);
});

test('ordena pendientes primero y alfabéticamente sin modificar la lista original', () => {
  const items = [
    { productName: 'Zanahorias', inCart: true },
    { productName: 'Leche', inCart: false },
    { productName: 'Arroz', inCart: true },
    { productName: 'Agua', inCart: false },
  ];
  assert.deepEqual(sortZoneItems(items).map(item => item.productName), ['Agua', 'Leche', 'Arroz', 'Zanahorias']);
  assert.equal(items[0].productName, 'Zanahorias');
  assert.deepEqual(groupByZone([]), []);
});
