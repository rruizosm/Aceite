import assert from 'node:assert/strict';
import test from 'node:test';
import { fillSorliOrigins, sorliOriginText } from './sorli-origin.mjs';
import { sorliOriginColumns } from './origin-normalizer.mjs';

const info = (texto) => ({ informacionEtiquetado: { parrafos: [{ titulo: 'Origen', texto }] } });
const rows = () => ['1', '2', '3'].map((id) => ({ id, category_ids: ['fruta'] }))
  .concat({ id: '4', category_ids: ['despensa'] });
const stored = new Map([['1', 'ESPAÑA'], ['2', 'PERU'], ['3', 'FRANCIA']]);

test('lee el párrafo «Origen» de la etiqueta', () => {
  assert.equal(sorliOriginText(info(' VALENCIA ')), 'VALENCIA');
  assert.equal(sorliOriginText(null), null);
  assert.equal(sorliOriginText({ informacionEtiquetado: { parrafos: [{ titulo: 'Calibre', texto: '2' }] } }), null);
});

test('variantes propias de Sorli, sin país en continentes ni zonas de pesca', () => {
  assert.deepEqual(sorliOriginColumns('EAPAÑA').origin_countries, ['ES']);
  assert.deepEqual(sorliOriginColumns('REP. DOMINICANA').origin_countries, ['DO']);
  assert.deepEqual(sorliOriginColumns('CHIPIONA'), { origin_countries: ['ES'], origin_region: 'Cádiz' });
  assert.equal(sorliOriginColumns('SUDAMERICA').origin_countries, null);
  assert.equal(sorliOriginColumns('FAO 27 ATLATIC NORD-EST').origin_countries, null);
});

test('actualiza, borra lo que ya no tiene origen y conserva lo que falla', async () => {
  const list = rows();
  const stats = await fillSorliOrigins(list, {
    stored,
    categoryId: 'fruta',
    readInfo: async (id) => {
      if (id === '3') throw new Error('400');
      return id === '1' ? info('MARRUECOS') : null;
    },
  });
  assert.deepEqual(stats, { targets: 3, read: 2, found: 1, failed: 1 });
  assert.deepEqual(list.map((r) => r.origin), ['MARRUECOS', null, 'FRANCIA', null]);
  assert.deepEqual(list[0].origin_countries, ['MA']);
  assert.ok(list.every((r) => 'origin_region' in r && 'origin_countries' in r));
});

test('si ninguna ficha trae origen no borra lo guardado', async () => {
  const list = rows();
  await fillSorliOrigins(list, { stored, categoryId: 'fruta', readInfo: async () => null });
  assert.deepEqual(list.map((r) => r.origin), ['ESPAÑA', 'PERU', 'FRANCIA', null]);
});
