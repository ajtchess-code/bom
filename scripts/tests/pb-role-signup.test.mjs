import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanPbRoles,pbRoleOrder,PB_ROLES} from '../../packages/shared/src/pbRoles.ts';
import {roleFormBattles,parseRoleForm,buildRoleModal,ROLE_FORM_BATTLES} from '../../apps/controller/src/pbRoleForm.ts';

test('roles: known ones only, once each, at most three',()=>{
  assert.deepEqual(cleanPbRoles(['Siege','Anson','Siege','Heavy','Barrels','Combat']),['Siege','Heavy','Barrels']);
  assert.deepEqual(cleanPbRoles('Heavy'),[]);
  assert.equal(pbRoleOrder('Heavy'),0);assert.equal(pbRoleOrder('Sovereign'),PB_ROLES.length);
});
test('pop-up lists the clicked battle first, then the soonest, four at most',()=>{
  const b=(id,h)=>({id,port_name:id,starts_at:new Date(Date.UTC(2026,11,10,h)).toISOString()});
  const list=roleFormBattles([b('late',9),b('a',1),b('focus',5),b('c',3),b('d',4)],'focus');
  assert.deepEqual(list.map(x=>x.id),['focus','a','c','d']);assert.equal(list.length,ROLE_FORM_BATTLES);
});
test('pop-up has one dropdown per battle plus duties, five questions at most',()=>{
  const battles=['1','2','3','4'].map(id=>({id:`0000000${id}-0000-4000-8000-000000000000`,port_name:'Nevis',rate:2}));
  const json=buildRoleModal(battles,{[battles[0].id]:{roles:['Siege'],signedUp:true}},{horn:true,flare:false},()=> 'in 2h').toJSON();
  assert.equal(json.components.length,5);
  assert.equal(json.components[0].component.max_values,3);
  assert.ok(json.components[0].component.options.find(o=>o.value==='Siege').default);
});
test('reading the pop-up: empty means skip or leave; battles not shown are left out',()=>{
  const values={r_a:['Siege','Heavy'],r_b:[]};
  const fields={getStringSelectValues:id=>{if(!(id in values))throw new Error('missing');return values[id];},getCheckboxGroup:()=>['FLARE']};
  const out=parseRoleForm(fields,['a','b','c']);
  assert.deepEqual(out.picks,{a:['Heavy','Siege'],b:[]});assert.equal(out.horn,false);assert.equal(out.flare,true);
});
