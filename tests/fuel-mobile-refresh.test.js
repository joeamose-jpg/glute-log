const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
function fn(name,next){const a=html.indexOf('  function '+name+'(');assert.notEqual(a,-1,name);const b=html.indexOf('  function '+next+'(',a+10);assert.notEqual(b,-1,next);return html.slice(a,b)}
const source=['scaleFuelNutrition','fuelMealPortionState','fuelMealSelection','fuelNutritionPreview','fuelMealLogPayload','setFuelSection'].map((n,i,a)=>{const next=a[i+1]||'perServing';return fn(n,next)}).join('\n');
const macroCtx={};vm.runInNewContext(fn('fuelMacro','fuelMacroInputValid')+'\n'+fn('fuelMacroInputValid','legacyFuelEntries')+'\nthis.valid=fuelMacroInputValid;this.parse=fuelMacro;',macroCtx);
assert.equal(macroCtx.valid(''),true,'blank remains unknown');assert.equal(macroCtx.parse('0'),0,'recorded zero remains zero');assert.equal(macroCtx.valid('0'),true);for(const bad of ['-1','-0.1','Infinity','NaN','1e999'])assert.equal(macroCtx.valid(bad),false,`reject invalid manual macro ${bad}`);assert.equal(macroCtx.parse('2.5'),2.5);
assert.match(html,/rawFuel\.some\(function \(v\) \{ return !fuelMacroInputValid\(v\); \}\)/);assert.match(html,/rawEditVals\.some\(function \(v\) \{ return !fuelMacroInputValid\(v\); \}\)/);
const saved={k:190,p:6.5,c:36,f:2.4};
const meal=Object.freeze({id:'toast',name:'Marmite toast',lines:Object.freeze([{id:'bread',g:100}]),servings:1});
const meal2=Object.freeze({id:'toast2',name:'Two-serve toast',lines:meal.lines,servings:2});
const ctx={fuelMealPortions:Object.create(null),mealNutritionForLog:(lines,servings)=>({k:190/servings,p:6.5/servings,c:36/servings,f:2.4/servings}),esc:x=>String(x),macText:n=>['k','p','c','f'].map(k=>n.unknown?.includes(k)?'unknown':n[k]).join('|')};
vm.runInNewContext(source+'\nthis.api={fuelMealPortionState,fuelMealSelection,fuelMealLogPayload,scaleFuelNutrition,setFuelSection};',ctx);
const st={base:'2',amount:'2',unit:'slices'};
for(const [amount,mult,label] of [['2',1,'Marmite toast · 2 slices'],['3',1.5,'Marmite toast · 3 slices'],['4',2,'Marmite toast · 4 slices']]) {st.amount=amount;const payload=ctx.api.fuelMealLogPayload(meal,st);assert.equal(payload.name,label);assert.equal(payload.nutrition.k,190*mult);assert.equal(payload.nutrition.p,6.5*mult)}
assert.deepEqual({...saved},{k:190,p:6.5,c:36,f:2.4});assert.deepEqual(meal.lines,[{id:'bread',g:100}],'selection and repeated previews do not mutate recipe template');
// Identical whole-recipe portion math for recipes saved as one or two servings.
for (const servingsMeal of [meal,meal2]) { for (const [amount,mult] of [['2',1],['3',1.5],['4',2]]) { const x=ctx.api.fuelMealLogPayload(servingsMeal,{base:'2',amount,unit:'slices'}); assert.equal(x.nutrition.k,190*mult); assert.equal(x.nutrition.p,6.5*mult); } }
assert.equal(ctx.api.fuelMealPortionState('new').unit,'whole recipe');
ctx.mealNutritionForLog=()=>({k:190,p:null,c:36,f:2.4,unknown:['f']});let unknown=ctx.api.fuelMealLogPayload(meal,{base:'2',amount:'3',unit:'slices'});assert.equal(unknown.nutrition.p,null);assert.equal(unknown.nutrition.f,null);assert.deepEqual(Array.from(unknown.nutrition.unknown),['f','p']);
ctx.mealNutritionForLog=()=>null;assert.equal(ctx.api.fuelMealLogPayload(meal,{base:'2',amount:'3',unit:'slices'}),null);
ctx.mealNutritionForLog=()=>({k:190,p:6.5,c:36,f:2.4});assert.equal(ctx.api.fuelMealLogPayload(meal,{base:'0',amount:'3',unit:'slices'}),null);assert.equal(ctx.api.fuelMealLogPayload(meal,{base:'2',amount:'50',unit:'slices'}),null);
assert.match(html,/Base amount for whole recipe/);assert.match(html,/Whole-recipe amount today/);assert.match(html,/Saved recipe per serving/);assert.match(html,/all saved servings are included/);assert.match(html,/Example: 2 slices as the base, then 3 slices today/);
assert.match(html,/delete fuelMealPortions\[me\.id\]/);assert.match(html,/delete fuelMealPortions\[meal\.id\]/);assert.match(html,/if \(ix >= 0\) \{ S\.meals\[ix\] = meal; delete fuelMealPortions\[meal\.id\]; \} else S\.meals\.push\(meal\)/,'editing replaces the existing template instead of duplicating it');
assert.equal(ctx.api.setFuelSection('find'),true);assert.equal(ctx.api.setFuelSection('progress'),true);assert.equal(ctx.api.setFuelSection('bogus'),false);
assert.match(html,/if \(tab === \"fuel\"\).*\.hidden = !on/);assert.match(html,/fuelSection = "log"/);
assert.match(html,/setFuelSection\(sectionName\)/);assert.match(html,/fuelSection ===/);assert.match(html,/data-mbase=/);assert.match(html,/data-mamount=/);assert.match(html,/role="status" aria-live="polite"/);assert.match(html,/focus-visible/);assert.match(html,/fuelDate, 'Saved meal/);
console.log('Fuel: whole-recipe 2→2/3/4 portions for servings=1 and 2, unknown/null/invalid, bounds, template isolation and persistent tabs passed.');
