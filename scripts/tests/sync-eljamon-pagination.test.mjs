import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { advanceEljamonPage, readEljamonPagination } from '../lib/eljamon-pagination.mjs';

const base = 'https://www.supermercadoseljamon.com/categorias/desayuno-y-dulces/02';
const pageUrl = (n) => `${base}?_ProductosFoodPortlet_WAR_comerzziaportletsfood_pagina=${n}`;
const handler = (n) => `_ProductosFoodPortlet_WAR_comerzziaportletsfood_verPagina('${pageUrl(n)}')`;

class ListingPage extends EventEmitter {
  constructor(navigate = (page, n) => page.arrive(n)) {
    super();
    this.state = { selected: 49, total: 73, firstSku: 'sku49', productCount: 20, hasNext: true };
    this.requests = [];
    this.reloads = [];
    this.navigate = navigate;
    this.document = {
      querySelector: (selector) => {
        if (selector === '.paginacion.top') return this.state.unreadable ? null : {
          querySelector: (selector) => selector === '.selected' ? { textContent: String(this.state.selected) }
            : this.state.hasNext ? { getAttribute: () => this.state.nextHandler ?? handler(this.state.selected + 1) } : null,
          querySelectorAll: () => [{ getAttribute: () => handler(this.state.total) }],
        };
        if (selector === '.paginacion.top .selected') return { textContent: String(this.state.selected) };
        return this.state.productCount ? { id: this.state.firstSku } : null;
      },
      querySelectorAll: () => Array.from({ length: this.state.productCount }, () => ({ id: this.state.firstSku })),
    };
    this.window = {
      _ProductosFoodPortlet_WAR_comerzziaportletsfood_verPagina: (url) => {
        const n = Number(new URL(url).searchParams.get('_ProductosFoodPortlet_WAR_comerzziaportletsfood_pagina'));
        this.requests.push(n);
        this.navigate(this, n);
      },
    };
  }
  url() { return pageUrl(this.state.selected); }
  async goto(url) {
    this.reloads.push(url);
    this.arrive(1);
    this.state.productCount = 20;
    this.state.unreadable = false;
  }
  arrive(n) { this.state.selected = n; this.state.firstSku = `sku${n}`; }
  async evaluate(fn, arg) {
    return vm.runInNewContext(`(${fn.toString()})(arg)`, { document: this.document, window: this.window, arg });
  }
  async waitForFunction(fn, arg) {
    if (arg?.expectedPage && this.beforeWait) this.beforeWait(this);
    if (!await this.evaluate(fn, arg)) throw new Error('Timeout 45000ms exceeded');
  }
}

const options = (extra = {}) => ({ delay: async () => {}, warn: () => {}, pageDelayMs: 0, ...extra });
const assertListenersRemoved = (page) => {
  for (const event of ['response', 'requestfailed', 'pageerror']) assert.equal(page.listenerCount(event), 0);
};

test('avanza exactamente de 49 a 50 mediante el handler de la web', async () => {
  const page = new ListingPage();
  await advanceEljamonPage(page, await readEljamonPagination(page), options());
  assert.deepEqual(page.requests, [50]);
  assert.equal(page.state.selected, 50);
  assertListenersRemoved(page);
});

test('una petición fallida se reintenta con el mismo destino y registra HTTP, red y DOM', async () => {
  const warnings = [];
  const delays = [];
  const page = new ListingPage((page, n) => {
    if (page.requests.length > 1) { page.arrive(n); return; }
    const request = { url: () => pageUrl(n), resourceType: () => 'document', failure: () => ({ errorText: 'net::ERR_CONNECTION_RESET' }) };
    page.emit('response', { status: () => 503, url: request.url, request: () => request });
    page.emit('requestfailed', request);
    page.emit('pageerror', new Error('fallo de la tienda'));
  });
  await advanceEljamonPage(page, await readEljamonPagination(page), options({
    warn: (message) => warnings.push(message), delay: async (ms) => delays.push(ms),
  }));
  assert.deepEqual(page.requests, [50, 50]);
  assert.deepEqual(delays, [1000]);
  const diagnostic = JSON.parse(warnings[0].slice(warnings[0].indexOf('{')));
  assert.equal(diagnostic.targetPage, 50);
  assert.equal(diagnostic.state.selected, 49);
  assert.equal(diagnostic.state.firstSku, 'sku49');
  assert.equal(diagnostic.events[0].status, 503);
  assert.equal(diagnostic.events[1].error, 'net::ERR_CONNECTION_RESET');
  assert.equal(diagnostic.events[2].javascript, 'fallo de la tienda');
  assertListenersRemoved(page);
});

test('una respuesta tardía justo al vencer la espera se acepta sin pedir la página 51', async () => {
  const page = new ListingPage(() => {});
  page.beforeWait = () => { page.arrive(50); throw new Error('Timeout 45000ms exceeded'); };
  await advanceEljamonPage(page, await readEljamonPagination(page), options());
  assert.deepEqual(page.requests, [50]);
  assertListenersRemoved(page);
});

test('recupera una página de error desde la raíz y vuelve al destino pendiente sin extraer páginas intermedias', async () => {
  const page = new ListingPage((page, n) => {
    if (page.requests.length === 1) page.state.productCount = 0;
    else page.arrive(n);
  });
  await advanceEljamonPage(page, await readEljamonPagination(page), options());
  assert.deepEqual(page.reloads, [base]);
  assert.deepEqual(page.requests, [50, 50]);
  assert.equal(page.state.selected, 50);
  assertListenersRemoved(page);
});

test('una respuesta que llega durante el backoff evita otra petición', async () => {
  const page = new ListingPage(() => {});
  await advanceEljamonPage(page, await readEljamonPagination(page), options({ delay: async () => page.arrive(50) }));
  assert.deepEqual(page.requests, [50]);
});

test('una navegación que termina entre la comprobación inicial y el envío nunca salta a 51', async () => {
  const page = new ListingPage((page, n) => page.arrive(n));
  const wait = page.waitForFunction.bind(page);
  page.waitForFunction = async (fn, arg) => {
    if (!arg) page.arrive(50); // La petición anterior termina al esperar al handler.
    await wait(fn, arg);
  };
  await advanceEljamonPage(page, await readEljamonPagination(page), options());
  assert.deepEqual(page.requests, [50]);
  assert.equal(page.state.selected, 50);
});

test('tres timeouts abortan la extracción y liberan los listeners', async () => {
  const page = new ListingPage(() => {});
  const delays = [];
  await assert.rejects(advanceEljamonPage(page, await readEljamonPagination(page), options({
    delay: async (ms) => delays.push(ms),
  })), /49 → 50 falló tras 3 intentos; publicación cancelada/);
  assert.deepEqual(page.requests, [50, 50, 50]);
  assert.deepEqual(delays, [1000, 2000]);
  assertListenersRemoved(page);
});

test('un salto a 51 aborta inmediatamente aunque el SKU haya cambiado', async () => {
  const page = new ListingPage((page) => page.arrive(51));
  await assert.rejects(advanceEljamonPage(page, await readEljamonPagination(page), options()), /saltó de 49 a 51/);
  assert.deepEqual(page.requests, [50]);
  assertListenersRemoved(page);
});

test('cambiar solo el número de página no da por válida una respuesta con productos antiguos', async () => {
  const page = new ListingPage((page, n) => { page.state.selected = n; });
  await assert.rejects(advanceEljamonPage(page, await readEljamonPagination(page), options()), /falló tras 3 intentos/);
  assert.deepEqual(page.requests, [50, 50, 50]);
});

test('la ausencia de paginación o productos no se interpreta como última página', async () => {
  for (const state of [{ unreadable: true }, { productCount: 0 }, { selected: 0 }]) {
    const page = new ListingPage();
    Object.assign(page.state, state);
    await assert.rejects(readEljamonPagination(page), /paginación ilegible o sin productos/);
  }
});

test('rechaza destinos que saltan páginas, cambian de categoría o salen del dominio', async () => {
  for (const target of [handler(51), handler(50).replace('/02?', '/03?'), handler(50).replace('www.supermercadoseljamon.com', 'other.invalid')]) {
    const page = new ListingPage();
    page.state.nextHandler = target;
    await assert.rejects(advanceEljamonPage(page, await readEljamonPagination(page), options()), /destino inesperado/);
    assert.deepEqual(page.requests, []);
  }
});

async function crawlFixture(page, maxPages = Infinity) {
  const source = readFileSync(new URL('../sync-eljamon.mjs', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function crawlRoot('), source.indexOf('\nasync function extractDetails('));
  page.locator = () => ({ first() { return this; }, waitFor: async () => {} });
  const crawl = vm.runInNewContext(`(${body})`, {
    BASE: 'https://www.supermercadoseljamon.com', MAX_PAGES: maxPages, WAIT_MS: 1,
    PAGE_RETRIES: 3, PAGE_RETRY_DELAY_MS: 0, PAGE_DELAY_MS: 0, runStart: '2026-11-24T12:00:00Z',
    readEljamonPagination, advanceEljamonPage: (page, state) => advanceEljamonPage(page, state, options()),
    discoverCategoryTree: async () => [{ id: '02', name: 'Desayuno y dulce' }],
    extractCurrentPage: async () => [{ id: page.state.firstSku, display_name: 'Producto', category_ids: ['02'] }],
    console: { log() {} },
  });
  const products = new Map();
  const result = await crawl(page, { id: '02', name: 'Desayuno y dulce', path: '/categorias/desayuno-y-dulces/02' }, products, new Map());
  return { result, products };
}

test('la raíz completa extrae cada página una sola vez y conserva todos sus productos', async () => {
  const page = new ListingPage((page, n) => { page.arrive(n); page.state.hasNext = n < 3; });
  page.state.total = 3;
  const { result, products } = await crawlFixture(page);
  assert.equal(result.pagesRead, 3);
  assert.deepEqual([...products.keys()], ['sku1', 'sku2', 'sku3']);
  assert.deepEqual(page.requests, [2, 3]);
});

test('perder Siguiente antes del total esperado cancela el catálogo incompleto', async () => {
  const page = new ListingPage((page, n) => { page.arrive(n); page.state.hasNext = false; });
  page.state.total = 3;
  await assert.rejects(crawlFixture(page), /recorrido incompleto \(2\/3 páginas\)/);
  assert.deepEqual(page.requests, [2]);
});

test('un DRY RUN limitado puede terminar tras dos páginas sin exigir todo el catálogo', async () => {
  const page = new ListingPage();
  page.state.total = 3;
  const { result, products } = await crawlFixture(page, 2);
  assert.equal(result.pagesRead, 2);
  assert.equal(products.size, 2);
});
