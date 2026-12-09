import test from 'node:test';
import assert from 'node:assert/strict';
import {
    PERSONA_WEAVER_KEY, PERSONA_TWEAKER_KEY, createPersonaTweakerStore, getPersonaTweakerStore,
    makePersonaPatch, migratePersonaTweaker, parsePersonaTweakerImport, personaChatKey, readBinding,
    readPersonaTweaker, resolvePersonaTweakerScope,
} from '../persona-tweaker-store.js';

const entry = (value='fictional note', patchId='patch1') => ({
    source:'inline',persona:'Fixture Persona',patch:{id:patchId,type:'append',value,enabled:true},
});
const library = (id='library1',value='fictional library text')=>({id,name:'Fixture entry',patch:{type:'prepend',value}});
const legacy = () => ({
    library:[library()], characters:{'Fixture name':{patches:[entry()]}},groups:{},
    chats:{'Fixture name::parent':{patches:[{source:'library',entry_id:'library1',enabled:false,persona:'Fixture Persona'}]}},
    prompted_branches:[],
});
const makeContext = (overrides={}) => ({
    characters:[{name:'Fixture name',avatar:'fixture.png'}],characterId:0,chatId:'child',
    powerUserSettings:{personas:{'persona1.png':'Fixture Persona'}},name1:'Fixture Persona',...overrides,
});
const resolve = (...args) => resolvePersonaTweakerScope(makeContext(args[0]),args[1]);
function fixture() {
    const settings={variables:{global:{persona_tweaker:legacy()}},[PERSONA_WEAVER_KEY]:{unrelated:'safe'}};
    let saved=0,last,fail=false;
    const check=async data=>{saved++;if(fail)throw Error('fixture save failure');last=structuredClone(data);};
    const store=createPersonaTweakerStore({settings,save:check});
    return {settings,store,saved:()=>saved,last:()=>last,setFail:b=>fail=b,check};
}

test('strict parser handles raw legacy, full archive and library-only imports',()=>{
    const source=legacy();
    const data=migratePersonaTweaker(source);
    assert.equal(data.characters['Fixture name'].patches[0].patch.position,'after');
    assert.equal(data.chats['Fixture name::parent'].patches[0].enabled,false);
    assert.equal(migratePersonaTweaker(source).characters['Fixture name'].patches[0].id,data.characters['Fixture name'].patches[0].id);
    const archive={format:'persona-tweaker',kind:'full',version:1,data:source};
    assert.equal(parsePersonaTweakerImport(JSON.stringify(archive)).data.library[0].id,'library1');
    assert.equal(parsePersonaTweakerImport([library()]).kind,'library');
    assert.throws(()=>parsePersonaTweakerImport({format:'persona-tweaker',kind:'full',version:2,data:source}));
    assert.throws(()=>parsePersonaTweakerImport(JSON.parse('{"characters":{"__proto__":{"patches":[]}}}')));
    assert.throws(()=>parsePersonaTweakerImport({library:[library(),library()]}));
    assert.throws(()=>parsePersonaTweakerImport({characters:{Character:{patches:[{...entry(),patch:{type:'shell'}}]}}}));
    assert.throws(()=>parsePersonaTweakerImport({library:[library('a','z'.repeat(100001))]}));
});

test('one-time legacy migration copies only expected data and never enables old hooks',async()=>{
    const f=fixture();
    assert.equal(f.store.get().enabled,false);
    assert.equal(f.store.get().data.library.length,0);
    await f.store.importLegacy();
    assert.equal(f.store.get().enabled,false);
    assert.equal(f.store.get().importedLegacy,true);
    assert.equal(f.store.get().data.library.length,1);
    assert.equal(f.saved(),1);
    assert.equal(await f.store.importLegacy(),false);
    assert.equal(f.saved(),1);
    assert.equal(f.settings[PERSONA_WEAVER_KEY].unrelated,'safe');
    assert.deepEqual(f.settings.variables.global.persona_tweaker,legacy());
    await f.store.restoreImport();
    assert.equal(f.store.get().importedLegacy,undefined);
    assert.equal(f.store.get().data.library.length,0);
    await f.store.importLegacy();
    assert.equal(f.store.get().data.library.length,1);
});

test('adopts legacy binding by unique name; stable ID wins including empty and duplicate names do not adopt',async()=>{
    const f=fixture();
    await f.store.importLegacy();
    const old=resolve();
    assert.equal(old.entityId,'fixture.png');
    assert.equal(old.legacyEntityKey,'Fixture name');
    assert.equal(old.personaId,'persona1.png');
    assert.equal(readBinding(f.store.get().data, old,'entity').patches.length,1);
    await f.store.updateBinding(old,'entity',()=>[]);
    const renamed=resolve({characters:[{name:'Renamed fixture',avatar:'fixture.png'}]});
    assert.equal(readBinding(f.store.get().data,renamed,'entity').patches.length,0);
    const ambiguous=resolve({characters:[{name:'Fixture name',avatar:'other.png'},{name:'Fixture name',avatar:'fixture.png'}]});
    assert.equal(ambiguous.legacyEntityKey,null);
    assert.equal(readBinding(f.store.get().data,ambiguous,'entity'),null);
});

test('separate character/chat IDs, branch explicit choice and guard against existing patch overwrite',async()=>{
    const f=fixture();await f.store.importLegacy();
    const scope=resolve();
    const other=resolve({characters:[{name:'Different fixture',avatar:'other.png'}]});
    const group=resolve({groupId:13,groups:[{id:'13',name:'Fixture name'}]});
    assert.notEqual(scope.chatKey,other.chatKey);
    assert.notEqual(scope.chatKey,group.chatKey);
    assert.equal(personaChatKey('character','fixture.png','parent.jsonl'),personaChatKey('character','fixture.png','parent'));
    assert.equal(f.store.branchInfo(scope,'parent.jsonl').needsChoice,true);
    assert.equal(f.store.branchInfo(other,'parent.jsonl').needsChoice,false);
    await f.store.setBranch(scope,'parent.jsonl','skip');
    assert.equal(f.store.branchInfo(scope,'parent').needsChoice,false);
    assert.equal(readBinding(f.store.get().data,scope,'chat'),null);
    await f.store.setBranch(scope,'parent.jsonl','inherit');
    const inherited=readBinding(f.store.get().data,scope,'chat').patches[0];
    assert.equal(inherited.entry_id,'library1');
    assert.equal(inherited.enabled,false);
    assert.equal(inherited.persona,'Fixture Persona');
    await assert.rejects(f.store.setBranch(scope,'parent.jsonl','inherit'),/已有/);
});

test('transfer from legacy entity to chat is one verified save and failed save restores both',async()=>{
    const f=fixture(); await f.store.importLegacy();
    const scope=resolve(), key=readBinding(f.store.get().data,scope,'entity').patches[0].id;
    f.setFail(true);
    await assert.rejects(f.store.transferBinding(scope,'entity',key),/fixture save failure/);
    assert.equal(readBinding(f.store.get().data,scope,'entity').patches.length,1);
    assert.equal(readBinding(f.store.get().data,scope,'chat'),null);
    f.setFail(false);
    await f.store.transferBinding(scope,'entity',key);
    assert.equal(readBinding(f.store.get().data,scope,'entity').patches.length,0);
    assert.equal(readBinding(f.store.get().data,scope,'chat').patches[0].id,key);
});

test('library-only overwrite import preserves all character data and backs up originals, full default merges',async()=>{
    const f=fixture();
    await f.store.importLegacy();
    const before=f.store.get().data;
    await f.store.import([library('other','alternate')],{replace:true});
    let data=f.store.get().data;
    assert.deepEqual(data.characters,before.characters);
    assert.deepEqual(data.library.map(x=>x.id),['other']);
    assert.equal(f.store.export('library').data[0].id,'other');
    await f.store.restoreImport();
    assert.equal(f.store.get().importedLegacy,true);
    assert.deepEqual(f.store.get().data,before);
    await f.store.import({characters:{Other:{patches:[entry('other')]}},library:[library()]});
    data=f.store.get().data;
    assert.deepEqual(Object.keys(data.characters).sort(),['Fixture name','Other']);
    assert.equal(data.library.length,1);
});

test('singleton queues writes and read guards corrupt/future persisted schema',async()=>{
    const f=fixture();
    const a=getPersonaTweakerStore(f.settings,f.check), b=getPersonaTweakerStore(f.settings,()=>{throw Error('should not replace callback');});
    assert.equal(a,b);
    await Promise.all([a.setEnabled(true),b.updateBinding(resolve(),'entity',rows=>rows.push({source:'inline',patch:makePersonaPatch()}))]);
    assert.equal(a.get().enabled,true);
    assert.equal(readBinding(a.get().data,resolve(),'entity').patches.length,1);
    f.settings[PERSONA_WEAVER_KEY][PERSONA_TWEAKER_KEY]={version:99,enabled:true,data:legacy()};
    assert.equal(readPersonaTweaker(f.settings).invalid,true);
    assert.equal(readPersonaTweaker(f.settings).enabled,false);
    await assert.rejects(a.setEnabled(false),/未修改/);
    assert.equal(f.settings[PERSONA_WEAVER_KEY][PERSONA_TWEAKER_KEY].version,99);
});

test('migration review reports unresolved and duplicate scopes without changing settings',()=>{
    const f=fixture();
    const context=makeContext({
        characters:[{name:'Fixture name',avatar:'fixture.png'},{name:'Fixture name',avatar:'sibling.png'}],
        powerUserSettings:{personas:{'a.png':'Fixture Persona','b.png':'Fixture Persona'}},
    });
    const reviewed=f.store.reviewLegacy({context});
    assert.equal(reviewed.stats.characters,1);
    assert.equal(reviewed.stats.chats,1);
    assert.equal(reviewed.stats.patches,2);
    assert.deepEqual(reviewed.ambiguous.map(x=>x.category),['character','chat','persona']);
    assert.equal(reviewed.unresolved.length,0);
    assert.equal(f.saved(),0);
    const absent=f.store.reviewImport({characters:{ Missing:{patches:[{source:'library',entry_id:'unknown'}]} }},{context});
    assert.equal(absent.unresolved[0].key,'Missing');
    assert.deepEqual(absent.danglingLibrary,['unknown']);
});

test('native chat integrity prevents copied/reused filename aliases from applying across saves',async()=>{
    const f=fixture();await f.store.importLegacy();
    const original=resolve({chatId:'parent',chatMetadata:{integrity:'one'}});
    const reused=resolve({chatId:'parent',chatMetadata:{integrity:'two'}});
    const child=resolve({chatMetadata:{integrity:'branch'}});
    assert.notEqual(original.chatKey,reused.chatKey);
    assert.equal(readBinding(f.store.get().data,original,'chat').patches.length,1);
    await f.store.updateBinding(original,'chat',xs=>xs);
    assert.equal(readBinding(f.store.get().data,reused,'chat'),null);
    assert.equal(f.store.branchInfo(child,'parent').sourceCount,1);
    await f.store.updateBinding(reused,'chat',xs=>xs.push(entry()));
    assert.equal(f.store.branchInfo(child,'parent'),null);
});

test('rapid toggles share one write, reopen observers see pending and later rollback',async()=>{
    const settings={};
    let release,signal, writes=0;
    const store=createPersonaTweakerStore({settings,save:(_expected,phase)=>{
        writes++;signal=phase;phase('native');
        return new Promise((_,reject)=>{release=reject;});
    }});
    const a=store.setEnabled(true);
    const b=store.setEnabled(false);
    assert.equal(a,b);
    assert.equal(store.getPersistence().intended,true);
    const outcome=assert.rejects(a,/fixture timeout/);
    await new Promise(r=>setImmediate(r));
    assert.equal(writes,1);
    const observed=[];
    const stop=store.subscribePersistence(state=>observed.push(state));
    signal('native-slow');
    assert.equal(observed.at(-1).phase,'native-slow');
    assert.equal(observed.at(-1).switchPending,true);
    release(Object.assign(Error('fixture timeout'),{personaSave:'unknown'}));
    await outcome;
    assert.equal(store.getEnabled(),false);
    assert.equal(observed.at(-1).pending,false);
    assert.equal(observed.at(-1).uncertain,true);
    await assert.rejects(store.setEnabled(true),/fixture timeout/);
    assert.equal(writes,1);
    stop();
});

test('server mismatch adopts confirmed settings rather than retrying automatically',async()=>{
    const migrated={version:1,enabled:false,importedLegacy:true,data:{library:[],characters:{},groups:{},chats:{},prompted_branches:[]}};
    const settings={};
    const store=createPersonaTweakerStore({settings,save:async()=>{
        throw Object.assign(Error('mismatch'),{personaSave:'mismatch',actual:migrated});
    }});
    await assert.rejects(store.setEnabled(true),/mismatch/);
    assert.equal(store.get().importedLegacy,true);
    assert.equal(store.getEnabled(),false);
    assert.equal(store.getPersistence().uncertain,false);
});
