const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** One rate gate across concurrent workers. Access/rate blocks stop all subsequent requests. */
export function createHiperberRequester({ delay = 180, fetchImpl = fetch, wait = sleep } = {}) {
  let gate = Promise.resolve(), nextAt = 0, blocked;
  async function slot() {
    const previous = gate;
    let release;
    gate = new Promise(resolve => { release = resolve; });
    await previous;
    try { await wait(Math.max(0, nextAt - Date.now())); nextAt = Date.now() + delay; }
    finally { release(); }
    if (blocked) throw blocked;
  }
  return async function request(url, headers = {}, { allowMissing = false } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      await slot();
      let response;
      try {
        response = await fetchImpl(url, { headers: { Accept: 'application/json',
          'User-Agent': 'QueFalta Hiperber catalog/2.0 (+https://quefalta.es)', ...headers }, signal: AbortSignal.timeout(30000) });
      } catch (error) {
        if (attempt === 2) throw error;
        await wait(1000 * 2 ** attempt); continue;
      }
      if (response.ok) return { status: response.status, payload: await response.json() };
      // Thousands of missing EAN files must not leave their HTTP streams open.
      await response.body?.cancel().catch(() => {});
      if (allowMissing && [404, 410].includes(response.status)) return { status: response.status, payload: null };
      const error = new Error(`Hiperber HTTP ${response.status}: ${url}`);
      if ([401, 403, 429].includes(response.status)) { blocked = error; throw error; }
      if (response.status < 500 || attempt === 2) throw error;
      await wait(1000 * 2 ** attempt);
    }
  };
}
