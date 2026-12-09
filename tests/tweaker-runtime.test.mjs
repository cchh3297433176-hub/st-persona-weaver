import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const fixtureBase = 'Reusable fixture description';
const oldId = '565d3ac6-820f-4bc2-83a8-6ae4c5879932';
const rules = value => [{ id:'test-reference', source:'inline', personaId:'selected.png', patch:{
    id:'test-rule', enabled:true, type:'append', label:'anonymous fixture rule', value, replacement:'', use_regex:false, position:'after',
} }];
const bound = value => ({ patches:rules(value) });
const fromRepo = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');

function packet() {
    const marker={ identifier:'personaDescription', role:'system', content:fixtureBase };
    const main={ identifier:'main', role:'system', content:'Other fixture instructions.' };
    const hist={ identifier:'history', role:'user', content:'Synthetic message.' };
    const cell={ getCollection:()=>[marker] };
    const native={
        getItemByIdentifier:id=>id==='personaDescription'?cell:null,
        getCollection:()=>[main,cell,hist],
    };
    const prompt=[main,marker,hist].map(({role,content})=>({role,content}));
    return { native, marker, data:{prompt} };
}

async function setup() {
    let legacyMounted=false, network=0, nativeSaves=0;
    const changes=[], listeners=new Map();
    const names=['GENERATION_AFTER_COMMANDS','GENERATE_AFTER_DATA','CHAT_CHANGED','GROUP_SELECTED','CHARACTER_SELECTED','PERSONA_CHANGED','MAIN_API_CHANGED','CHAT_RENAMED','GENERATION_ENDED','GENERATION_STOPPED'];
    const doc={querySelector:q=>legacyMounted&&q.includes(oldId)?{}:null,dispatchEvent:e=>changes.push(e)};
    const events={on:(name,fn)=>{
        const callbacks=listeners.get(name)??[];
        listeners.set(name,[...callbacks,fn]);
    }};
    const scope={
        name1:'Synthetic User',name2:'Synthetic Character',chatId:'current',chatMetadata:{integrity:'fixture-id'},
        mainApi:'openai',characterId:0,characters:[{avatar:'fixture.png',name:'Synthetic Character'}],groups:[],
        powerUserSettings:{persona_description:fixtureBase,persona_description_position:0,personas:{'selected.png':'Synthetic User'}},
        chatCompletionSettings:{squash_system_messages:false},
        getRequestHeaders(){return {};},
        substituteParams(){throw Error('preview must never run host macros');},
    };
    const seed={'st-persona-weaver':{personaTweaker:{version:1,enabled:true,data:{
        characters:{'fixture.png':bound('For {{user}}.')},groups:{},chats:{},library:[],prompted_branches:[],
    }}}};
    const manager={};
    const savedSettings=()=>({extension_settings:settings});
    const sandbox=vm.createContext({
        console,structuredClone,crypto,document:doc, AbortSignal,AbortController, Headers, TextEncoder,performance,setTimeout,clearTimeout,
        CustomEvent:class { constructor(type,{detail}){this.type=type;this.detail=detail;} },
        fetch:async()=>{network++;return {ok:true,status:200,text:async()=>JSON.stringify({settings:JSON.stringify(savedSettings())})};},
    });
    vm.runInContext('globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));', sandbox);
    const realm = value => vm.runInContext('('+JSON.stringify(value)+')', sandbox);
    const settings = realm(seed);
    const modules=new Map();
    const mock=(name,exports)=>modules.set(name,new vm.SyntheticModule(Object.keys(exports),function(){
        for(const [k,v] of Object.entries(exports))this.setExport(k,v);
    },{context:sandbox}));
    mock('../../../extensions.js',{getContext:()=>scope,extension_settings:settings});
    mock('../../../../script.js',{eventSource:events,event_types:Object.fromEntries(names.map(x=>[x,x])),saveSettings:async()=>{nativeSaves++;},getThumbnailUrl:(_type,id)=>'/thumbnail?file='+encodeURIComponent(id)});
    mock('../../../personas.js',{persona_description_positions:{IN_PROMPT:0},user_avatar:'selected.png'});
    mock('../../../openai.js',{promptManager:manager});
    for(const name of ['persona-tweaker-core.js','persona-tweaker-store.js','persona-tweaker-readback.js']){
        modules.set('./'+name,new vm.SourceTextModule(await fromRepo(name),{context:sandbox,identifier:name}));
    }
    const m=new vm.SourceTextModule(await fromRepo('persona-tweaker-runtime.js'),{context:sandbox});
    await m.link(specifier=>modules.get(specifier)); await m.evaluate();
    const runtime=m.namespace, installer=runtime.initPersonaTweakerRuntime();
    const emit=async(name,...data)=>{for(const callback of listeners.get(name)??[]) await callback(...data);};
    const begin=(type='normal',dry=false)=>emit('GENERATION_AFTER_COMMANDS',type,{},dry);
    const request=async (p=packet(), dry=false)=>{manager.messages=p.native;await emit('GENERATE_AFTER_DATA',p.data,dry);return p.data.prompt;};
    return {get code(){return installer.readStatus().code;},runtime,settings,scope,manager,realm,listeners,emit,request,begin,changes,
        setMounted:v=>{legacyMounted=v;}, counters:()=>({network,nativeSaves})};
}

test('verified native request is changed only for the actual persona cell and only once', async()=>{
    const f=await setup();
    f.runtime.initPersonaTweakerRuntime();
    assert.equal(f.listeners.get('GENERATE_AFTER_DATA').length,1);
    const data=packet();
    await f.begin();
    const output=await f.request(data);
    assert.equal(output[0].content,'Other fixture instructions.');
    assert.equal(output[1].content,fixtureBase+'\nFor Synthetic User.');
    assert.equal(output[2].content,'Synthetic message.');
    assert.equal(f.scope.powerUserSettings.persona_description,fixtureBase);
    assert.equal(data.marker.content,fixtureBase);
    assert.equal(f.code,'applied');
    await f.request(data);
    assert.equal(output[1].content,fixtureBase+'\nFor Synthetic User.');
    assert.deepEqual(f.counters(),{network:0,nativeSaves:0});
});

test('native slot evidence and unique exact cell are mandatory',async()=>{
    const f=await setup();
    for(const [i,p] of [packet(),packet(),packet(),packet()].entries()){
        [
            ()=>{p.native.getItemByIdentifier=()=>null;},
            ()=>{p.data.prompt[0].content=fixtureBase;},
            ()=>{p.data.prompt[1].content='prefix '+fixtureBase;},
            ()=>{[p.data.prompt[0],p.data.prompt[1]]=[p.data.prompt[1],p.data.prompt[0]];},
        ][i]();
        await f.begin();
        const before=p.data.prompt.map(x=>x.content);
        await f.request(p);
        assert.deepEqual(p.data.prompt.map(x=>x.content),before);
        assert.equal(f.code,'ambiguous-or-missing-native-prompt');
    }
});

test('draft labels, user history, unsupported format and dry runs cannot become request overrides',async()=>{
    const f=await setup();
    f.scope.chatCompletionSettings.squash_system_messages=true;
    await f.begin();
    assert.equal((await f.request())[1].content,fixtureBase);
    assert.equal(f.code,'unsupported-native-prompt');
    f.scope.chatCompletionSettings.squash_system_messages=false;
    f.scope.powerUserSettings.persona_description_position=4;
    await f.begin();
    assert.equal((await f.request())[1].content,fixtureBase);
    f.scope.powerUserSettings.persona_description_position=0;
    await f.begin('normal',true);
    assert.equal((await f.request(packet(),true))[1].content,fixtureBase);
    f.scope.mainApi='textgenerationwebui';
    await f.begin();
    assert.equal((await f.request())[1].content,fixtureBase);
    f.scope.mainApi='openai';
    await f.begin('quiet');
    assert.equal((await f.request())[1].content,fixtureBase);
});

test('legacy helper enabled in a nested folder and mounted old instance both suppress the new hook',async()=>{
    const f=await setup();
    const old={id:oldId,name:'old display label',enabled:true};
    f.settings.tavern_helper={script:{enabled:{global:true},scripts:[{type:'folder',scripts:[old]}]}};
    await f.begin(); assert.equal((await f.request())[1].content,fixtureBase); assert.equal(f.code,'legacy-active');
    old.enabled=false;
    f.setMounted(true);
    await f.begin(); assert.equal((await f.request())[1].content,fixtureBase); assert.equal(f.code,'legacy-active');
    f.setMounted(false);
    await f.begin(); assert.match((await f.request())[1].content,/For Synthetic User/);
});

test('a chat switch or replacement of chat metadata invalidates an in-flight generation',async()=>{
    const f=await setup();
    const p=packet(); await f.begin();
    const processing=f.request(p);
    f.scope.chatMetadata={integrity:'different chat with same filename'};
    await f.emit('CHAT_CHANGED');
    assert.equal((await processing)[1].content,fixtureBase);
    assert.equal(f.code,'context-changed');
    await f.begin(); assert.match((await f.request())[1].content,/For Synthetic User/);
});

test('a native parent relationship offers explicit one-time inheritance without mutation or reload',async()=>{
    const f=await setup();
    f.settings['st-persona-weaver'].personaTweaker.data.chats['["character","fixture.png","base-chat"]']=f.realm(bound('From parent.'));
    f.scope.chatId='child - Branch #1';
    f.scope.chatMetadata={integrity:'child-fixture',main_chat:'base-chat'};
    await f.emit('CHAT_CHANGED'); await f.emit('CHAT_CHANGED');
    assert.equal(f.changes.filter(x=>x.type==='persona-tweaker:branch-option').length,1);
    const context=f.runtime.getPersonaTweakerRuntimeContext();
    assert.equal(context.parentChatId,'base-chat');
    assert.equal(f.runtime.getPersonaTweakerStore().branchInfo(context.scope,context.parentChatId).sourceCount,1);
    assert.deepEqual(f.counters(),{network:0,nativeSaves:0});
    assert.equal(Object.keys(f.settings['st-persona-weaver'].personaTweaker.data.chats).length,1);
});

test('preview resolves pure macros but blocks effectful ones without network or native save',async()=>{
    const f=await setup();
    const config=f.settings['st-persona-weaver'].personaTweaker;
    const result=await f.runtime.previewPersonaTweaker();
    assert.equal(result.text,fixtureBase+'\nFor Synthetic User.');
    const next = f.realm(config);
    next.data.characters['fixture.png']=f.realm(bound('{{setvar::unsafe::text}}'));
    f.settings['st-persona-weaver'].personaTweaker=next;
    const guarded=await f.runtime.previewPersonaTweaker();
    assert.equal(guarded.text,fixtureBase);
    assert.equal(guarded.issues[0].code,'macro-failed');
    assert.deepEqual(f.counters(),{network:0,nativeSaves:0});
});
