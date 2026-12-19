import test from 'node:test';
import assert from 'node:assert/strict';
import { auditHiperberNutrition } from './hiperber-nutrition-audit.mjs';
const entry=(name,value,measurementUnit='g',extra={})=>({name,value,valueStr:String(value),measurementUnit,...extra});
const wrap=(values,other={})=>({nutrilabel:{productInformation:{nutritionalValues:[{productName:'Composición principal',values}],...other}}});
const complete=[entry('Valor energético',21,'kcal'),entry('Valor energético',88,'kj'),entry('Grasas',0.5),entry('Ácidos grasos saturados',0.1),entry('Hidratos de carbono',3.2),entry('Azúcares',3.1),entry('Proteínas',1),entry('Sal',0.45)];
test('una tabla nutricional válida tiene siete campos principales y energía coherente',()=>{
 const result=auditHiperberNutrition(wrap(complete));
 assert.equal(result.hasNutrition,true);assert.equal(result.completeCoreNutrition,true);assert.deepEqual(result.flags,[]);
 assert.equal(result.tableReferenceExplicit,false);
});
test('ceros declarados se cuentan; fibra es opcional; una tabla sin sal queda incompleta',()=>{
 const zero=complete.map(v=>({...v,value:0,valueStr:'0'}));
 assert.equal(auditHiperberNutrition(wrap(zero)).completeCoreNutrition,true);
 assert.equal(auditHiperberNutrition(wrap(complete.filter(v=>v.name!=='Sal'))).completeCoreNutrition,false);
});
test('los valores anidados se reconocen y los alérgenos vacíos no afirman ausencia',()=>{
 const nested=complete.filter(v=>v.name!=='Ácidos grasos saturados').map(v=>v.name==='Grasas'?{...v,children:[entry('Ácidos grasos saturados',0.1)]}:v);
 const result=auditHiperberNutrition(wrap(nested,{allergensInformation:[{allergens:[]}]}));
 assert.equal(result.completeCoreNutrition,true);assert.equal(result.hasAllergens,false);
});
test('un JSON 200 vacío no equivale a nutrición',()=>{
 const result=auditHiperberNutrition({nutrilabel:{productInformation:{name:'Solo nombre'}}});
 assert.equal(result.hasNutrition,false);assert.equal(result.hasAnyDetail,false);
});
test('comparaciones internas detectan anomalías sin tratar límites como cifras exactas',()=>{
 const bad=complete.map(v=>v.name==='Azúcares'?entry('Azúcares',10):v);
 assert(auditHiperberNutrition(wrap(bad)).flags.includes('sugars_above_carbs:0'));
 const limit=complete.map(v=>v.name==='Azúcares'?entry('Azúcares',10,'g',{valueStr:'<10'}):v);
 assert(!auditHiperberNutrition(wrap(limit)).flags.includes('sugars_above_carbs:0'));
});
test('una referencia explícita en ml se conserva; servingSize sin unidad no se interpreta como gramos',()=>{
 assert.equal(auditHiperberNutrition(wrap(complete.map(v=>({...v,name:v.name+' por 100 ml'})))).tableReferenceExplicit,true);
 const r=auditHiperberNutrition(wrap(complete.map(v=>({...v,servingSize:'100'}))));
 assert.equal(r.tableReferenceExplicit,false);assert.deepEqual(r.servingSizes,['100']);
});
test('no se unen campos de preparaciones distintas para inventar una tabla completa',()=>{
 const payload={nutrilabel:{productInformation:{nutritionalValues:[{values:complete.slice(0,4)},{values:complete.slice(4)}]}}};
 assert.equal(auditHiperberNutrition(payload).completeCoreNutrition,false);
});
test('dos preparaciones mezcladas no provocan una falsa contradicción entre kcal y kJ',()=>{
 const result=auditHiperberNutrition(wrap([...complete,entry('Valor energético',4,'kcal'),entry('Grasas',0.2)]));
 assert.equal(result.completeCoreNutrition,true);assert.equal(result.unambiguousCoreNutrition,false);
 assert(result.flags.includes('ambiguous_values:0'));
 assert(!result.flags.includes('energy_conversion:0'));
});
