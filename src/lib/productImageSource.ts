/** Dia uses a CDN thumbnail only when requested by list/grid or their prefetch.
 * Use Lidl's published rendition, shared by rows, grids, detail and prefetch.
 * Arbitrary smaller sizes trigger a slow CDN transform cached for only 300 s;
 * the catalog's 384 px rendition has a long-lived cache and is already small.
 */
export function productImageSource(uri: string, thumbnail = false): string {
  try {
    const url = new URL(uri);
    // Dia publica originales de 2400 px incluso como `thumbnail`. Su CDN
    // admite imwidth: descargar la miniatura evita decodificar/reducir el
    // original en cada fila. Ficha y zoom conservan la fuente de resolución alta.
    if (thumbnail && url.protocol === 'https:' && (url.hostname === 'www.dia.es' || url.hostname === 'dia.es')
      && /^\/product_images\/[^/]+\/[^/]+\.(?:jpe?g|png|webp)$/i.test(url.pathname)) {
      const requested = Number(url.searchParams.get('imwidth'));
      url.searchParams.set('imwidth', String(requested > 0 && Number.isFinite(requested) ? Math.min(requested, 384) : 384));
      return url.toString();
    }
    if (url.protocol !== 'https:' || url.hostname !== 'static-product-catalog.lidlplus.com') return uri;
    // The remote placeholder carries no product information; draw our local one.
    if (/\/images\/common\/ImagePlaceholder[^/]*\.png$/i.test(url.pathname)) return '';
    const transform = url.searchParams.get('im');
    if (transform != null && !/^Resize=\(\d+\)$/.test(transform)) return uri;
    if (transform) return uri.replace(/([?&]im=)[^&]*/, '$1Resize=(384)');
    if (!url.pathname.startsWith('/images/productdata/')) return uri;
    return `${uri}${url.search ? '&' : '?'}im=Resize=(384)`;
  } catch { return uri; }
}
