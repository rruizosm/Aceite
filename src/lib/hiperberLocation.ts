/** Exact postal lookup: never substitutes a provincial reference or a default center. */
export function hiperberShippingUrl(postalCode: string | null): string | null {
  return postalCode && /^\d{5}$/.test(postalCode)
    ? `https://tienda.hiperber.com/api/rest/V1.0/shipping/area?shippingMethod=D,X,T,L&showDisableStore=false&zipCode=${postalCode}`
    : null;
}
export function selectHiperberLocation(payload: unknown): string | null {
  if (!Array.isArray(payload)) throw new Error('Invalid Hiperber shipping response');
  const areas = payload.flatMap(group => {
    if (!Array.isArray(group?.shippingAreas)) throw new Error('Invalid Hiperber shipping areas');
    return group.shippingAreas;
  }).filter(area => area.enabled === true && area.zone?.id != null && typeof area.shippingZoneId === 'string'
    && ['D', 'X', 'T', 'L'].includes(area.deliveryTypeId));
  const priority = ['D', 'X', 'T', 'L'];
  areas.sort((a,b) => priority.indexOf(a.deliveryTypeId) - priority.indexOf(b.deliveryTypeId)
    || String(a.shippingZoneId).localeCompare(String(b.shippingZoneId)));
  return areas[0]?.shippingZoneId ?? null;
}
