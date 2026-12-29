import assert from 'node:assert/strict';
import test from 'node:test';
import { aldiGlutenFreeLabel } from './aldi-gluten.mjs';

const certificate = (url) => [{ type: 'certificate', url }];

test('reconoce el sello en el servidor antiguo y en el nuevo', () => {
  assert.equal(aldiGlutenFreeLabel(certificate('https://s7g10.scene7.com/is/image/aldinord/07_Sin_gluten')), true);
  assert.equal(aldiGlutenFreeLabel(certificate('https://prd.an-pcm.com/dam/near-product-assets/Spain/Sellos/07_Sin_gluten.png')), true);
});

test('ignora otros sellos, fotos y fichas sin assets', () => {
  assert.equal(aldiGlutenFreeLabel(certificate('https://prd.an-pcm.com/dam/near-product-assets/Spain/Sellos/06_Sin_lactosa.png')), false);
  assert.equal(aldiGlutenFreeLabel([{ type: 'primary', url: 'https://x/07_Sin_gluten.png' }]), false);
  assert.equal(aldiGlutenFreeLabel(undefined), false);
});
