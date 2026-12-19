import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hiperberLocations, buildHiperberNavigation, hiperberProductRow, assertHiperberCoverage } from './hiperber.mjs';
const time='2026-12-04T18:00:00Z';
const menu=[{id:1,name:'Bebidas',subcategories:[{id:101,name:'Agua',subcategories:[{id:10101,name:'Mineral'}]}]}];
const navigation=buildHiperberNavigation(menu,{syncedAt:time});
const raw={code:'123',ean:'8429359001735',productData:{name:'Agua Mineral 1L',imageURL:'https://cdn-hiperber.aktiosdigitalservices.com/a.jpg',availability:'1'},priceData:{prices:[{id:'PRICE',value:{centAmount:0.35,centUnitAmount:0.35}}],unitPriceUnitType:'LT'},categories:[{id:10101,type:0}],offers:[]};
test('una modalidad de recogida no duplica el centro de catálogo',()=>{
 const rows=hiperberLocations([{shippingAreas:[{enabled:true,shippingZoneId:'16T',deliveryTypeId:'T',zone:{id:16,name:'Elche'}},{enabled:true,shippingZoneId:'16D',deliveryTypeId:'D',zone:{id:16,name:'Elche'}},{enabled:false,shippingZoneId:'99D',deliveryTypeId:'D',zone:{id:99}}]}]);
 assert.equal(rows.length,1); assert.equal(rows[0].shippingZoneId,'16D');
});
test('identidad, precio en euros y categoría se conservan por centro',()=>{
 const a=hiperberProductRow(raw,{shippingZoneId:'16D',zoneId:'16'},navigation,time);
 const b=hiperberProductRow({...raw,priceData:{...raw.priceData,prices:[{id:'PRICE',value:{centAmount:0.40,centUnitAmount:0.40}}]}},{shippingZoneId:'46D',zoneId:'46'},navigation,time);
 assert.equal(a.id,b.id); assert.notEqual(a.location_id,b.location_id); assert.equal(a.unit_price,0.35); assert.equal(b.unit_price,0.40);
 assert.equal(a.cart_category_name,'Bebidas › Agua'); assert.equal(a.category_id,'101'); assert.equal(a.gluten_free_label,undefined);
});
test('filas sin nombre se excluyen; sin categoría se conservan; unidades incoherentes se omiten',()=>{
 assert.equal(hiperberProductRow({...raw,productData:{name:''}}, {shippingZoneId:'16D'},navigation,time),null);
 const uncategorized=hiperberProductRow({...raw,categories:[]}, {shippingZoneId:'16D'},navigation,time);
 assert.equal(uncategorized.category_id,null); assert.equal(uncategorized.cart_category_name,null);
 const row=hiperberProductRow({...raw,priceData:{...raw.priceData,prices:[{id:'PRICE',value:{centAmount:0.35,centUnitAmount:3.5}}]}},{shippingZoneId:'16D'},navigation,time);
 assert.equal(row.price_per_unit,null);
});
test('productos asignados al departamento sin subcategoría se conservan',()=>{
 const row=hiperberProductRow({...raw,categories:[{id:1,type:0}]},{shippingZoneId:'16D'},navigation,time);
 assert.equal(row.root_category_id,'1'); assert.equal(row.category_id,'1:general');
});
test('precios nulos, vacíos o ausentes nunca se convierten en productos gratuitos',()=>{
 for(const priceData of [null,{prices:[]},{prices:[{id:'PRICE',value:{centAmount:null}}]},
   {prices:[{id:'PRICE',value:{centAmount:''}}]},
   {prices:[...raw.priceData.prices,{id:'OFFER_PRICE',value:{centAmount:null}}]}])
   assert.equal(hiperberProductRow({...raw,priceData},{shippingZoneId:'16D'},navigation,time),null);
});

test('una promoción por tercera unidad no rebaja el precio individual',()=>{
 const row=hiperberProductRow({...raw,offers:[{id:1,from:'2026-12-01',to:'2026-12-31',shortDescription:'Descuento de 14% en la 3 Unidad',discount:14}]},{shippingZoneId:'16D'},navigation,time);
 assert.equal(row.unit_price,0.35); assert.equal(row.promo_type,'multibuy');
});
test('descarga parcial, centro perdido o exclusión masiva bloquean escritura',()=>{
 const good=Array.from({length:6},(_,i)=>({locationId:String(i),total:7000,downloaded:7000,accepted:6900,rejected:100}));
 assert.doesNotThrow(()=>assertHiperberCoverage(good,6));
 assert.throws(()=>assertHiperberCoverage(good.slice(1),6));
 assert.throws(()=>assertHiperberCoverage([{...good[0],downloaded:6999},...good.slice(1)],6));
 assert.throws(()=>assertHiperberCoverage([{...good[0],accepted:100},...good.slice(1)],6));
});
