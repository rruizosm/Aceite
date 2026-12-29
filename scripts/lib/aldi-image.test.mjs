import test from 'node:test';
import assert from 'node:assert/strict';
import { aldiThumbnail } from './aldi-image.mjs';

test('el DAM usa los parámetros de Fastly', () => {
  assert.equal(aldiThumbnail('https://prd.an-pcm.com/dam/a/1_pack.png'),
    'https://prd.an-pcm.com/dam/a/1_pack.png?width=400&format=webply');
});

test('Scene7 conserva sus parámetros y sin imagen queda null', () => {
  assert.equal(aldiThumbnail('https://s7g10.scene7.com/is/image/aldinord/x'),
    'https://s7g10.scene7.com/is/image/aldinord/x?wid=400&fmt=webp');
  assert.equal(aldiThumbnail(undefined), null);
});
