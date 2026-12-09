import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPersonaChoices } from '../persona-tweaker-picker.js';

const current = { id:'111.png', name:'梅', note:'红色围巾', bound:true };
const sibling = { id:'222.png', name:'梅', note:'蓝色 胸针', bound:true };
const other = { id:'333.png', name:'甲', description:'not a display field' };
const scope = { personaId:current.id };
test('picker ranks native ids, deduplicates current binding and never copies descriptions',()=>{
    const model = buildPersonaChoices([other,sibling,current,current],scope,{persona:sibling.name,personaId:sibling.id});
    assert.deepEqual(model.choices.map(row=>[row.id,row.group]),[
        ['','all'],[current.id,'current'],[sibling.id,'bound'],[other.id,'other'],
    ]);
    assert.equal(model.selected.id,sibling.id);
    assert.equal(model.selected.note,sibling.note);
    assert.equal(model.selected.hint,'同名 2/2');
    assert.doesNotMatch(JSON.stringify(model),/not a display field/);
    assert.doesNotMatch(model.choices[3].search,/333\.png/);
});
test('picker preserves unresolved and legacy targets without remapping same names',()=>{
    const personas = [current,sibling,other];
    const legacy = { persona:'梅' };
    const missing = { persona:'梅',personaId:'former.png' };
    assert.equal(buildPersonaChoices(personas,scope,legacy).selected.key,'legacy');
    const select=buildPersonaChoices(personas,scope,missing).selected;
    assert.equal(select.key,'id:former.png');
    assert.equal(select.id,missing.personaId);
    assert.equal(select.group,'old');
    assert.equal(buildPersonaChoices(personas,scope,{}).selected.key,'all');
});
test('picker normalizes character widths and indexes names and notes without exposing stable keys as search',()=>{
    const model=buildPersonaChoices([{id:'hidden-key.png',name:'ＱＷＥ',note:'  图书馆\n管理员  '}],{},{});
    const [all,result]=model.choices;
    assert.equal(all.key,'all');
    assert.equal(result.note,'图书馆 管理员');
    assert.equal(result.search,'qwe 图书馆 管理员');
    assert.equal(result.group,'other');
});
