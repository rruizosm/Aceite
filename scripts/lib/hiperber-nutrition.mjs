import { auditHiperberNutrition } from './hiperber-nutrition-audit.mjs';
import { BM_DETAIL_FIELDS, parseBmNutrition } from './bm-nutrition.mjs';

export const HIPERBER_NUTRITION_URL = 'https://cdn-hiperber.aktiosdigitalservices.com/tol/hiperber/media/product/nutritional-info/';
export const HIPERBER_NUTRITION_POLICY = 'complete-coherent-v1';
const emptyDetails = () => Object.fromEntries(BM_DETAIL_FIELDS.map(field => [field, null]));
const eanOf = row => /^\d+$/.test(row.ean ?? '') ? String(row.ean) : null;

// A numeric servingSize does not declare g versus ml. Never invent that basis.
function withoutServingSizes(values) {
  return (values ?? []).map(({ servingSize: _size, children, ...value }) => ({
    ...value, ...(children ? { children: withoutServingSizes(children) } : {}),
  }));
}

export function selectHiperberNutrition(payload) {
  const analysis = auditHiperberNutrition(payload);
  const info = payload?.nutrilabel?.productInformation;
  const groups = info?.nutritionalValues ?? [];
  // Every preparation must be complete by itself; fields cannot be joined across groups.
  const accepted = analysis.coherentCoreNutrition && groups.length > 0 && groups.every(group =>
    auditHiperberNutrition({ nutrilabel: { productInformation: { nutritionalValues: [group] } } }).coherentCoreNutrition);
  if (!accepted) return { accepted: false, analysis, fields: emptyDetails() };
  const safePayload = { ...payload, nutrilabel: { ...payload.nutrilabel, productInformation: {
    ...info, nutritionalValues: groups.map(group => ({ ...group, values: withoutServingSizes(group.values) })),
  } } };
  return { accepted: true, analysis, fields: parseBmNutrition(safePayload) };
}

/** Download every EAN once per run, shared by every center. Missing files are retried next week. */
export async function collectHiperberNutrition(products, { request, now = () => new Date().toISOString(), log = console.log } = {}) {
  const eans = [...new Set(products.map(eanOf).filter(Boolean))].sort();
  const records = new Array(eans.length);
  let cursor = 0, done = 0, failure;
  await Promise.all(Array.from({ length: Math.min(4, eans.length) }, async () => {
    while (!failure) {
      const index = cursor++;
      if (index >= eans.length) break;
      const ean = eans[index];
      try {
        const { status, payload } = await request(`${HIPERBER_NUTRITION_URL}${ean}.json`, {}, { allowMissing: true });
        if (![200, 404, 410].includes(status)) throw new Error(`Nutrición HTTP ${status}: ${ean}`);
        records[index] = { ean, httpStatus: status, checkedAt: now(), ...(status === 200 ? { payload } : {}) };
        done++;
        if (done % 500 === 0 || done === eans.length) log(`[hiperber] nutrición: ${done}/${eans.length} EAN`);
      } catch (error) { failure ??= error; }
    }
  }));
  if (failure) throw failure;
  return records;
}

/** Recompute the policy even for imported snapshots; never trust pre-filled nutritional columns. */
export function applyHiperberNutrition(products, records, { now = Date.now(), maxAgeMs = 86400000 } = {}) {
  const expected = new Set(products.map(eanOf).filter(Boolean));
  const details = new Map();
  const counts = { policy: HIPERBER_NUTRITION_POLICY, uniqueEans: expected.size, accepted: 0, rejected: 0, missing: 0, flags: {}, variantsWithNutrition: 0 };
  if (!Array.isArray(records) || records.length !== expected.size) throw new Error('Censo nutricional incompleto');
  for (const record of records) {
    const age = now - Date.parse(record.checkedAt);
    if (!expected.has(record.ean) || details.has(record.ean) || !Number.isFinite(age) || age < -300000 || age > maxAgeMs || record.error)
      throw new Error(`Respuesta nutricional duplicada, ajena, caducada o inválida: ${record.ean}`);
    let selected;
    if ([404, 410].includes(record.httpStatus)) { counts.missing++; selected = { fields: emptyDetails() }; }
    else if (record.httpStatus === 200 && record.payload && typeof record.payload === 'object' && !Array.isArray(record.payload)) {
      selected = selectHiperberNutrition(record.payload);
      counts[selected.accepted ? 'accepted' : 'rejected']++;
      for (const flag of new Set(selected.analysis.flags.map(flag => flag.split(':')[0]))) counts.flags[flag] = (counts.flags[flag] ?? 0) + 1;
    } else throw new Error(`Respuesta nutricional no definitiva: ${record.ean}`);
    details.set(record.ean, selected.fields);
  }
  // Apply only after validating the entire census, including the last record.
  for (const row of products) {
    Object.assign(row, details.get(eanOf(row)) ?? emptyDetails());
    if (row.nutrition) counts.variantsWithNutrition++;
  }
  return counts;
}
