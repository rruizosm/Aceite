// Miniatura de Aldi (~400 px de ancho). Cada CDN tiene sus parámetros: el DAM
// (prd.an-pcm.com, Fastly) ignora los de Scene7 y devuelve el PNG original, de
// 1–16 MB. `webply` es WebP con pérdida y conserva el alfa.
export function aldiThumbnail(url) {
  if (!url) return null;
  const dam = url.startsWith('https://prd.an-pcm.com/');
  return `${url}?${dam ? 'width=400&format=webply' : 'wid=400&fmt=webp'}`;
}
