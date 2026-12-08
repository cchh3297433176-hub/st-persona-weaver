import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const source = await readFile(new URL('../persona-tweaker-core.js', import.meta.url), 'utf8');
const module = new vm.SourceTextModule(source);
await module.link(() => { throw Error('Core must not depend on runtime or storage'); });
await module.evaluate();
const { personaChatKey, resolveTweaks, applyPersonaTweaks, applyPersonaTweaksAsync } = module.namespace;
const chatKey = personaChatKey('character', 'card.png', 'chat.jsonl');
const scope = { entityType: 'character', entityId: 'card.png', chatId: 'chat', personaName: 'Test User', personaId: 'user.png' };
const own = (type, value, overflow = {}) => ({ source: 'inline', patch: { id: type, type, value, ...overflow } });
const link = (entry_id, extra = {}) => ({ source: 'library', entry_id, ...extra });
const data = (patches, chat = [], library = []) => ({
    version: 1, enabled: true, library, groups: {}, characters: { 'card.png': { patches } },
    chats: { [chatKey]: { patches: chat } }, prompted_branches: [],
});
const observed = (base, rules, options) => applyPersonaTweaks(base, data(rules), scope, options);

test('legacy splice semantics and entity-before-chat array order', () => {
    const config = data([
        own('append','after'), own('prepend','before'),
        own('insert','KEY',{position:'after',replacement:'inserted'}),
        own('replace','inserted',{replacement:'changed'}),
    ],[own('insert','KEY',{position:'before',replacement:'insert2'}),own('delete','before')]);
    const result = applyPersonaTweaks('KEY KEY', {data:config}, scope);
    assert.equal(result.text, '\ninsert2\nKEY\nchanged KEY\nafter');
    assert.equal(result.changes, 6);
    assert.equal(result.issues.length, 0);
});

test('append/prepend preserve old newlines and no base is not treated as a new persona', () => {
    const rules = [own('append','tail\n'), own('prepend','\nhead\n')];
    assert.equal(observed('main\n',rules).text, '\nhead\n\nmain\n\ntail\n');
    assert.equal(observed('',rules).text,'');
});

test('scope isolates groups and same-named chats through a stable composite key', () => {
    const gkey = personaChatKey('group', 1, 'chat');
    const config = data([own('append','char')],[own('append','charChat')]);
    config.groups['1'] = {patches:[own('append','group')]};
    config.chats[gkey] = {patches:[own('append','groupChat')]};
    assert.equal(applyPersonaTweaks('base',config,{...scope,entityType:'group',entityId:'1'}).text,'base\ngroup\ngroupChat');
    assert.equal(applyPersonaTweaks('base',config,scope).text,'base\nchar\ncharChat');
});

test('persona IDs take precedence over display labels; name-only legacy refuses ambiguous names', () => {
    const config = data([
        {...own('append','all')},
        {...own('append','exact ID'),persona:'old user name',personaId:'user.png'},
        {...own('append','wrong ID'),persona:'Test User',personaId:'second.png'},
        {...own('append','legacy name'),persona:'Test User'},
    ]);
    assert.equal(applyPersonaTweaks('base',config,scope).text,'base\nall\nexact ID\nlegacy name');
    assert.equal(applyPersonaTweaks('base',config,{...scope,personaAmbiguous:true}).text,'base\nall\nexact ID');
});

test('library links resolve live and respect both local and library enable flags', () => {
    const cfg = data([link('a'),link('b',{enabled:false}),link('c'),link('missing')],[],[
        {id:'a', name:'visible label', patch:{type:'append',value:'before'}},
        {id:'b', patch:{type:'append',value:'should not add'}},
        {id:'c', patch:{type:'append',value:'disabled',enabled:false}},
    ]);
    const r = applyPersonaTweaks('base',cfg,scope);
    assert.equal(r.text,'base\nbefore');
    assert.equal(r.changes,1);
    assert.equal(r.issues[0].code,'missing-library');
    cfg.library[0].patch.value='after';
    assert.equal(applyPersonaTweaks('base',cfg,scope).text,'base\nafter');
    cfg.enabled=false;
    assert.equal(resolveTweaks(cfg,scope).rules.length,0);
});

test('duplicate library ID is not resolved to guessed target', () => {
    const cfg = data([link('same')],[],[
        {id:'same',patch:{type:'append',value:'left'}}, {id:'same',patch:{type:'append',value:'right'}},
    ]);
    const r=applyPersonaTweaks('base',cfg,scope);
    assert.equal(r.text,'base');
    assert.equal(r.issues[0].code,'ambiguous-library');
});

test('injected binding resolver can apply permitted legacy alias without changing other keys', () => {
    const cfg=data([]);
    cfg.characters['Display name']={patches:[own('append','target')]};
    assert.equal(applyPersonaTweaks('base',cfg,scope).text,'base');
    assert.equal(applyPersonaTweaks('base',cfg,scope,{readBinding:(d,s,l)=>l==='entity'?d.characters['Display name']:null}).text,'base\ntarget');
});

test('literal delete and replace are global; literal replacement does not expand dollar syntax', () => {
    assert.equal(observed('catcat fox cat',[own('replace','cat',{replacement:'$& $$'}),own('delete','fox')]).text,'$& $$$& $$  $& $$');
    assert.equal(observed('ababab',[own('delete','ab')]).text,'');
});

test('regex searches all replacements, preserves captures, supports first or sticky insertion', () => {
    const text='dog42 Dog85';
    const rule=own('replace','/dog(\\d\u002b)/i',{replacement:'[$1-$&-$$]',use_regex:true});
    assert.equal(observed(text,[rule]).text,text.replace(/dog(\d+)/gi,'[$1-$&-$$]'));
    assert.equal(observed('X key key',[own('insert','/KEY/ig',{use_regex:true,replacement:'before',position:'before'})]).text,'X before\nkey key');
    assert.equal(observed('X key key',[own('insert','/key/y',{use_regex:true,replacement:'no'})]).issues[0].code,'not-found');
});

test('with regex checkbox, bare matching remains literal and replacement keeps legacy dollar syntax', () => {
    assert.equal(observed('oranges apples oranges',[own('replace','oranges',{use_regex:true,replacement:'<$&>'})]).text,'<oranges> apples <oranges>');
    assert.equal(observed('A.B AAB',[own('delete','A.B',{use_regex:true})]).text,' AAB');
});

test('unicode zero-width matches progress at code-point bounds; $prefix/$suffix are correct', () => {
    const base='😺猫';
    assert.equal(observed(base,[own('replace','/(?:)/u',{use_regex:true,replacement:'•'})]).text,base.replace(/(?:)/gu,'•'));
    const p='a#b#c';
    assert.equal(observed(p,[own('replace','/#/',{use_regex:true,replacement:"($`/ $'/ $$)"})]).text,p.replace(/#/g,"($`/ $'/ $$)"));
});

test('macros apply only to inserted/replacement text and failed expansion remains local', () => {
    const opts={expand:x=> {if(x==='bad') throw Error('private'); return x.replace('{{user}}','Test User');}};
    const r=observed('anchor {{user}}',[
        own('insert','{{user}}',{position:'before',replacement:'{{user}}'}),
        own('append','bad'), own('append','{{user}}'),
    ],opts);
    assert.equal(r.text,'anchor Test User\n{{user}}\nTest User');
    assert.deepEqual(Array.from(r.issues,x=>x.code),['macro-failed']);
    assert(!JSON.stringify(r.issues).includes('private'));
});

test('sync rejects unsafe or invalid regex without dropping other operations', async () => {
    const rules=[
        own('replace','/(a+)+$/i',{use_regex:true,replacement:'unsafe'}),
        own('replace','/[/g',{use_regex:true,replacement:'invalid'}),
        own('replace','/(a|a)(a|a)b/g',{use_regex:true,replacement:'multi branch'}),
        own('append','safe'),
    ];
    const r=await applyPersonaTweaksAsync('a'.repeat(400)+'!',data(rules),scope);
    assert(r.text.endsWith('!\nsafe'));
    assert.deepEqual(Array.from(r.issues,x=>x.code),['regex-needs-worker','invalid-regex','regex-needs-worker']);
});

test('result expansion fails the offending operation atomically rather than returning truncated output', () => {
    const r=observed('a'.repeat(3000),[own('replace','a',{replacement:'x'.repeat(128)}),own('append','safe')]);
    assert.equal(r.text.length,3005);
    assert(r.text.endsWith('\nsafe'));
    assert.equal(r.issues[0].code,'result-limit');
});

test('complex named expressions execute through a bounded module-worker channel', async () => {
    const { Worker: Thread } = await import('node:worker_threads');
    const sourceURL = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
    const workerCode = [
        'const { parentPort } = require("node:worker_threads");',
        'globalThis.DedicatedWorkerGlobalScope = class { static [Symbol.hasInstance]() { return true; } };',
        'globalThis.postMessage = data => parentPort.postMessage(data);',
        'import(' + JSON.stringify(sourceURL) + ').then(() => parentPort.on("message", data => globalThis.onmessage({data})));',
    ].join('\n');
    class BrowserWorkerAdapter {
        constructor() {
            this.thread = new Thread(workerCode, { eval: true });
            this.thread.on('message', data => this.onmessage?.({ data }));
            this.thread.on('error', error => this.onerror?.({ error, preventDefault() {} }));
        }
        postMessage(data) { this.thread.postMessage(data); }
        terminate() { return this.thread.terminate(); }
    }
    const context = vm.createContext({ Worker:BrowserWorkerAdapter, URL, setTimeout,clearTimeout });
    const threaded = new vm.SourceTextModule(source,{
        context, initializeImportMeta(meta) { meta.url='https://fixture.example/persona-tweaker-core.js'; },
    });
    await threaded.link(() => {});
    await threaded.evaluate();
    const rule=own('replace','/(?<person>[A-Z][a-z]+) (?<action>jumps|runs)/g',{
        use_regex:true,replacement:'$<action>! $<person>.',
    });
    const r=await threaded.namespace.applyPersonaTweaksAsync('Alex jumps then Noa runs',data([rule]),scope);
    assert.equal(r.text,'jumps! Alex. then runs! Noa.');
    assert.equal(r.changes,1);
    assert.equal(r.issues.length,0);

    const canceller=new AbortController();
    const promise=threaded.namespace.applyPersonaTweaksAsync('Alex jumps',data([rule]),scope,{signal:canceller.signal});
    canceller.abort();
    const aborted=await promise;
    assert.equal(aborted.text,'Alex jumps');
    assert.equal(aborted.changes,0);
});
