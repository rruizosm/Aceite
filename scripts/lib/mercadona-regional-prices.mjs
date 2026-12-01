// Precio de Mercadona por provincia (columna mercadona_products.regional_prices).
import { canonicalPricePerUnit } from './price.mjs';

const number = (value) => {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** Lo que se compara de un producto en un almacén (de `price_instructions`). */
export function priceSnapshot(pi = {}) {
  const ppu = canonicalPricePerUnit(pi.reference_price, pi.reference_format);
  return {
    p: number(pi.unit_price),
    ppu: ppu?.value ?? null,
    ppuu: ppu?.unit ?? null,
    us: number(pi.unit_size),
    approx: pi.approx_size === true,
  };
}

/** ¿Es otro precio, y no solo otra pieza de un producto de peso variable? */
export function differsFromBase(base, other) {
  if (base.p == null || other.p == null) return false;
  const otherPiece = (base.approx || other.approx) && base.us !== other.us;
  if (otherPiece && base.ppu != null && other.ppu != null && base.ppuu === other.ppuu) {
    return Math.abs(other.ppu - base.ppu) >= 0.005;
  }
  return Math.abs(other.p - base.p) >= 0.005;
}

/**
 * Provincia → almacén representativo. Si una provincia tiene el almacén de
 * referencia (Madrid: mad1 y el que resuelva su CP) manda el de referencia.
 */
export function provinceWarehouses(whProvinces, referenceWh) {
  const result = new Map();
  for (const [wh, provinces] of whProvinces) {
    for (const province of provinces) {
      if (!result.has(province) || wh === referenceWh) result.set(province, wh);
    }
  }
  return result;
}

/** `snapshots`: almacén → priceSnapshot de UN producto. */
export function regionalPrices(snapshots, baseWh, byProvince) {
  const base = snapshots.get(baseWh);
  if (!base) return null;
  const entries = [];
  for (const [province, wh] of byProvince) {
    const other = snapshots.get(wh);
    if (!other || !differsFromBase(base, other)) continue;
    const { p, ppu, ppuu, us } = other;
    entries.push([province, { p, ppu, ppuu, us }]);
  }
  entries.sort(([a], [b]) => a.localeCompare(b));
  return entries.length ? Object.fromEntries(entries) : null;
}
