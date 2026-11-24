const PAGE_PARAM = '_ProductosFoodPortlet_WAR_comerzziaportletsfood_pagina';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function readEljamonPagination(page) {
  const state = await page.evaluate(() => {
    const pagination = document.querySelector('.paginacion.top');
    const cards = document.querySelectorAll('.articulo[id*="_articulo_"]');
    const selected = Number(pagination?.querySelector('.selected')?.textContent?.trim());
    const pages = [...(pagination?.querySelectorAll('[onclick*="_pagina="]') || [])]
      .map((node) => Number(node.getAttribute('onclick')?.match(/_pagina=(\d+)/)?.[1]))
      .filter(Number.isFinite);
    const next = pagination?.querySelector('img[title="Siguiente"].activo');
    return {
      selected, total: Math.max(selected, ...pages), hasNext: Boolean(next),
      firstSku: cards[0]?.id || null, productCount: cards.length,
      nextHandler: next?.getAttribute('onclick') || null,
    };
  });
  if (!Number.isInteger(state.selected) || state.selected < 1 || !state.productCount || !state.firstSku) {
    throw new Error(`paginación ilegible o sin productos: ${JSON.stringify(state)}`);
  }
  return state;
}

// Repetir "Siguiente" después de un timeout puede saltar una página si la
// respuesta anterior llegó tarde. Todos los intentos solicitan el mismo destino.
export async function advanceEljamonPage(page, previous, {
  waitMs = 45000, attempts = 3, retryDelayMs = 1000, pageDelayMs = 250,
  delay = sleep, warn = (message) => console.warn(message),
} = {}) {
  const targetPage = previous.selected + 1;
  const handler = previous.nextHandler?.match(/^\s*_ProductosFoodPortlet_WAR_comerzziaportletsfood_verPagina\((['"])(.*?)\1\);?\s*$/);
  if (!previous.hasNext || !handler) throw new Error(`página ${previous.selected}: falta el destino de Siguiente`);
  const currentUrl = new URL(page.url());
  const targetUrl = new URL(handler[2], currentUrl);
  if (targetUrl.origin !== currentUrl.origin || targetUrl.pathname !== currentUrl.pathname
    || Number(targetUrl.searchParams.get(PAGE_PARAM)) !== targetPage) {
    throw new Error(`página ${previous.selected}: destino inesperado ${targetUrl.href}`);
  }
  const arrived = (state) => state?.selected === targetPage && state.firstSku !== previous.firstSku;
  const sameCategory = () => {
    const url = new URL(page.url());
    return url.origin === targetUrl.origin && url.pathname === targetUrl.pathname;
  };
  const assertNoSkip = (state) => {
    if (state?.selected > targetPage) throw new Error(`paginación saltó de ${previous.selected} a ${state.selected}; se esperaba ${targetPage}`);
  };
  const finish = async () => { if (pageDelayMs) await delay(pageDelayMs); };
  const events = [];
  const addEvent = (event) => { if (events.length === 10) events.shift(); events.push(event); };
  const relevant = (request) => new URL(request.url()).origin === targetUrl.origin
    && ['document', 'xhr', 'fetch'].includes(request.resourceType());
  const onResponse = (response) => {
    if (response.status() >= 400 && relevant(response.request())) addEvent({ status: response.status(), url: response.url() });
  };
  const onRequestFailed = (request) => {
    if (relevant(request)) addEvent({ url: request.url(), error: request.failure()?.errorText });
  };
  const onPageError = (error) => addEvent({ javascript: error.message.slice(0, 500) });
  page.on('response', onResponse);
  page.on('requestfailed', onRequestFailed);
  page.on('pageerror', onPageError);
  try {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        let current = await readEljamonPagination(page).catch(() => null);
        if (!current || !sameCategory()) {
          // Una respuesta de error puede sustituir todo el documento. Recuperamos
          // el handler desde la raíz, conservando cookies y el destino pendiente.
          await page.goto(`${targetUrl.origin}${targetUrl.pathname}`, { waitUntil: 'domcontentloaded', timeout: waitMs });
          await page.waitForFunction(() => typeof window._ProductosFoodPortlet_WAR_comerzziaportletsfood_verPagina === 'function', null, { timeout: waitMs });
          if (!sameCategory()) throw new Error(`la recuperación salió de la categoría: ${page.url()}`);
          current = await readEljamonPagination(page);
        }
        assertNoSkip(current);
        if (arrived(current)) { await finish(); return; }
        await page.waitForFunction(() => typeof window._ProductosFoodPortlet_WAR_comerzziaportletsfood_verPagina === 'function', null, { timeout: waitMs });
        await page.evaluate((url) => window._ProductosFoodPortlet_WAR_comerzziaportletsfood_verPagina(url), targetUrl.href);
        // No esperamos una navegación de Liferay: verificamos el DOM del destino.
        await page.waitForFunction(({ expectedPage, oldSku }) => {
          const selected = Number(document.querySelector('.paginacion.top .selected')?.textContent?.trim());
          const firstSku = document.querySelector('.articulo[id*="_articulo_"]')?.id;
          return selected > expectedPage || (selected === expectedPage && firstSku && firstSku !== oldSku);
        }, { expectedPage: targetPage, oldSku: previous.firstSku }, { timeout: waitMs });
        const next = await readEljamonPagination(page);
        assertNoSkip(next);
        if (!arrived(next)) throw new Error(`no se confirmó la página ${targetPage}`);
        await finish();
        return;
      } catch (error) {
        const state = await readEljamonPagination(page).catch((stateError) => ({ stateError: stateError.message }));
        warn(`[eljamon] fallo de paginación ${JSON.stringify({
          attempt, attempts, previousPage: previous.selected, targetPage, url: page.url(),
          state, error: error.message.split('\n')[0], events,
        })}`);
        assertNoSkip(state);
        if (arrived(state)) { await finish(); return; }
        if (attempt === attempts) {
          throw new Error(`paginación ${previous.selected} → ${targetPage} falló tras ${attempts} intentos; publicación cancelada`, { cause: error });
        }
        await delay(retryDelayMs * attempt);
      }
    }
  } finally {
    page.off('response', onResponse);
    page.off('requestfailed', onRequestFailed);
    page.off('pageerror', onPageError);
  }
}
