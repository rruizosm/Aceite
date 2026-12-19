import { parseBmNutrition } from './bm-nutrition.mjs';
const text = value => String(value ?? '').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const norm = value => text(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function flattenNutritionValues(values) {
  return (Array.isArray(values) ? values : []).flatMap(value => [value, ...flattenNutritionValues(value?.children)]);
}
function numberOf(value) {
  const label = text(value?.valueStr ?? value?.value);
  const numeric = label.replace(',', '.');
  const match = numeric.match(/^([<>≤≥]?)\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  return { value: Number(match[2]), qualifier: match[1] || null, label };
}
function nutrientOf(value) {
  const unit = norm(value?.measurementUnit);
  const name = norm(value?.name);
  if (/kcal/.test(unit)) return 'energy_kcal';
  if (/^kj\b/.test(unit)) return 'energy_kj';
  if (/saturad/.test(name)) return 'saturated_fat';
  if (/azucar/.test(name)) return 'sugars';
  if (/hidrato|carbohidrato/.test(name)) return 'carbohydrates';
  if (/protein/.test(name)) return 'protein';
  if (/grasas|lipidos/.test(name)) return 'fat';
  if (/fibra/.test(name)) return 'fibre';
  if (/^sal$/.test(name)) return 'salt';
  if (/sodio/.test(name)) return 'sodium';
  return null;
}
const CORE = ['fat','saturated_fat','carbohydrates','sugars','protein','salt'];
export function auditHiperberNutrition(payload) {
  const info = payload?.nutrilabel?.productInformation;
  const parsed = parseBmNutrition(payload);
  const groups = Array.isArray(info?.nutritionalValues) ? info.nutritionalValues : [];
  const nutrients = new Set();
  const units = new Set();
  const flags = [];
  const servingSizes = new Set();
  let complete = false, unambiguousComplete = false, explicitReference = false, numericEntries = 0;
  for (const [index,group] of groups.entries()) {
    const values = flattenNutritionValues(group?.values);
    const table = new Map();
    const alternatives = new Map();
    const labels = [group?.productName];
    for (const value of values) {
      labels.push(value?.name, value?.measurementUnit);
      if (value?.servingSize != null && text(value.servingSize)) servingSizes.add(text(value.servingSize));
      const kind = nutrientOf(value);
      const amount = numberOf(value);
      if (kind && (!amount || !text(value?.measurementUnit))) flags.push(`invalid_value:${index}:${kind}`);
      if (kind && text(value?.measurementUnit) && !(
        kind === 'energy_kcal' ? norm(value.measurementUnit) === 'kcal'
          : kind === 'energy_kj' ? norm(value.measurementUnit) === 'kj'
            : norm(value.measurementUnit) === 'g'
      )) flags.push(`invalid_unit:${index}:${kind}`);
      if (!amount || !text(value?.name) || !text(value?.measurementUnit)) continue;
      if (amount.value >= 0) numericEntries++;
      units.add(text(value.measurementUnit));
      if (!kind) continue;
      if (amount.value < 0) flags.push(`negative:${index}:${kind}`);
      else {
        nutrients.add(kind); table.set(kind, amount);
        const seen = alternatives.get(kind) ?? new Set();
        seen.add(`${amount.value}:${amount.qualifier ?? ''}:${norm(value.measurementUnit)}`);
        alternatives.set(kind, seen);
      }
    }
    if (labels.some(label => /(?:por|per|\/)\s*100\s*(?:g|ml)\b/i.test(text(label)))) explicitReference = true;
    const ambiguous = new Set([...alternatives].filter(([,seen]) => seen.size>1).map(([kind])=>kind));
    if (ambiguous.size) flags.push(`ambiguous_values:${index}`);
    if ((table.has('energy_kcal') || table.has('energy_kj')) && CORE.every(kind => table.has(kind))) {
      complete = true;
      if (!ambiguous.size) unambiguousComplete = true;
    }
    const exact = kind => table.get(kind)?.qualifier || ambiguous.has(kind) ? null : table.get(kind)?.value;
    const kcal=exact('energy_kcal'), kj=exact('energy_kj');
    if (kcal!=null && kj!=null && Math.abs(kcal*4.184-kj)>Math.max(5,kj*0.05)) flags.push(`energy_conversion:${index}`);
    const sat=exact('saturated_fat'), fat=exact('fat'), sugars=exact('sugars'), carbs=exact('carbohydrates');
    if (sat!=null && fat!=null && sat>fat+0.2) flags.push(`saturates_above_fat:${index}`);
    if (sugars!=null && carbs!=null && sugars>carbs+0.2) flags.push(`sugars_above_carbs:${index}`);
  }
  const grade = text(info?.nutriScore).toUpperCase();
  return {
    hasNutrition: numericEntries>0, completeCoreNutrition: complete, unambiguousCoreNutrition: unambiguousComplete, coherentCoreNutrition: unambiguousComplete && flags.length===0,
    hasIngredients: !!parsed.ingredients, hasAllergens: !!parsed.allergens,
    hasConservation: !!parsed.conservation, hasAnyDetail: Object.values(parsed).some(Boolean),
    hasManufacturer: !!text(info?.manufacturer?.name), hasOrigin: !!text(info?.originCountry),
    hasLegalName: !!text(info?.legalName), hasNetAmount: !!text(info?.netAmount?.netAmount),
    nutriScore: /^[A-E]$/.test(grade) ? grade : null,
    tableReferenceExplicit: explicitReference,
    servingSizes:[...servingSizes].sort(), nutrients:[...nutrients].sort(), units:[...units].sort(),
    groups: groups.length, numericEntries, flags,
    nutritionName: text(info?.name) || null,
  };
}
