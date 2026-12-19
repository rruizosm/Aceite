import test from 'node:test';
import assert from 'node:assert/strict';
import { hiperberShippingUrl, selectHiperberLocation } from '../../src/lib/hiperberLocation.ts';
const area=(id,shippingZoneId,deliveryTypeId='D',enabled=true)=>({shippingZoneId,deliveryTypeId,enabled,zone:{id}});
test('la resolución mantiene el CP exacto: dos CP de Alicante no se sustituyen por una capital',()=>{
 assert.match(hiperberShippingUrl('03001'),/zipCode=03001$/);
 assert.match(hiperberShippingUrl('03801'),/zipCode=03801$/);
 assert.equal(hiperberShippingUrl(null),null);
 for(const cp of ['0300','123456','03&x=1'])assert.equal(hiperberShippingUrl(cp),null);
});
test('sin cobertura no se elige un centro de referencia',()=>{
 assert.equal(selectHiperberLocation([]),null);
 assert.equal(selectHiperberLocation([{shippingAreas:[area(16,'16D','D',false)]}]),null);
 assert.throws(()=>selectHiperberLocation({error:'offline'}));
 assert.throws(()=>selectHiperberLocation([{error:'bad data'}]));
});
test('entrega y recogida se deduplican por la preferencia del usuario de catálogo',()=>{
 assert.equal(selectHiperberLocation([{shippingAreas:[area(62,'62T','T'),area(62,'62D')]}]),'62D');
 assert.equal(selectHiperberLocation([{shippingAreas:[area(102,'102')]}]),'102');
});
