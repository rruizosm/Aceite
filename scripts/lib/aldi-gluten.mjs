// El sello «Sin gluten» se reconoce por el nombre del fichero, no por el
// servidor: Aldi lo movió de Scene7 (sin extensión) a prd.an-pcm.com (.png).
const SEAL = /\/07_Sin_gluten(\.[a-z]+)?(\?.*)?$/i;

export function aldiGlutenFreeLabel(assets) {
  return Array.isArray(assets)
    && assets.some((asset) => asset?.type === 'certificate' && SEAL.test(asset?.url ?? ''));
}
