// Persona Weaver owns this data namespace. Legacy scripts and variables are read-only sources.
export const PERSONA_WEAVER_KEY = 'st-persona-weaver';
export const PERSONA_TWEAKER_KEY = 'personaTweaker';
const VERSION = 1;
const FORMAT = 'persona-tweaker';
const MODES = new Set(['append', 'prepend', 'insert', 'delete', 'replace']);
const SCOPES = ['characters', 'groups', 'chats'];
const MAX_BYTES = 1_600_000;
const MAX_RECORDS = 1500;
const MAX_LIST = 5000;
const BAD_KEYS = new Set(['__proto__','prototype','constructor']);
const own = (node, key) => node != null && Object.hasOwn(node,key);
const clone = (x) => structuredClone(x);
const plain = (value) => value != null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const err = () => new Error('人设微调配置格式无效或超出容量，未修改原数据');
const blank = () => ({library:[],characters:{},groups:{},chats:{},prompted_branches:[]});
const envelope = () => ({version:VERSION,enabled:false,data:blank()});
const size = (x) => new TextEncoder().encode(JSON.stringify(x)).length;
const id = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n=>n.toString(16).padStart(8,'0')).join('');
const stableId = (namespace, value, index = 0) => {
    const input = JSON.stringify(value);
    let a = 2166136261, b = 0x9747b28c;
    for (let j = 0; j < input.length; j++) {
        const c = input.charCodeAt(j);
        a = Math.imul(a ^ c, 16777619);
        b = Math.imul(b ^ c, 0x5bd1e995);
    }
    return namespace+'-'+(a>>>0).toString(16)+(b>>>0).toString(16)+'-'+index;
};
const normalizeChat = (v) => typeof v === 'string' ? v.replace(/\.jsonl$/i,'') : null;

function boundedText(value, limit, fallback='') {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || value.length > limit) throw err();
    return value;
}
function bool(value, fallback) {
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') throw err();
    return value;
}
function safeKey(value, limit=1024) {
    const v=boundedText(value,limit);
    if (!v || BAD_KEYS.has(v) || /[\x00-\x1f]/.test(v)) throw err();
    return v;
}
function array(value, max=MAX_LIST) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > max) throw err();
    return value;
}

export function makePersonaPatch(type='append') {
    if (!MODES.has(type)) throw err();
    return {id:id(),type,enabled:true,value:'',replacement:'',use_regex:false,position:'after',label:''};
}

function sanitizePatch(patch) {
    if (!plain(patch) || !MODES.has(patch.type)) throw err();
    const position=boundedText(patch.position,10,'after');
    if (position!=='before' && position!=='after') throw err();
    return {
        id: patch.id === undefined ? id() : safeKey(patch.id,128),
        type:patch.type, enabled:bool(patch.enabled,true), value:boundedText(patch.value,100_000),
        replacement:boundedText(patch.replacement,100_000), use_regex:bool(patch.use_regex,false),
        position, label:boundedText(patch.label,512),
    };
}
function sanitizeLibrary(input) {
    const seen=new Set();
    return array(input,MAX_RECORDS).map((raw,index)=>{
        if (!plain(raw)) throw err();
        const key=raw.id===undefined ? stableId('library',raw,index) : safeKey(raw.id,128);
        if (seen.has(key)) throw err();
        seen.add(key);
        return {id:key,name:boundedText(raw.name,512),description:boundedText(raw.description,10_000),patch:sanitizePatch(raw.patch)};
    });
}
function sanitizeBinding(input) {
    if (!plain(input)) throw err();
    const seen=new Set();
    const patches=array(input.patches,MAX_RECORDS).map((raw,index)=>{
        if (!plain(raw)) throw err();
        const persona=boundedText(raw.persona,512), personaId=boundedText(raw.personaId,512);
        const bindingId=raw.id===undefined ? stableId('binding',raw,index) : safeKey(raw.id,128);
        if (seen.has(bindingId)) throw err();
        seen.add(bindingId);
        const identity={id:bindingId,persona,...(personaId?{personaId}:{})};
        if (raw.source==='inline') return {...identity,source:'inline',patch:sanitizePatch(raw.patch)};
        if (raw.source==='library') return {...identity,source:'library',entry_id:safeKey(raw.entry_id,128),enabled:bool(raw.enabled,true)};
        throw err();
    });
    return {patches};
}
function sanitizeMap(input) {
    if (input===undefined) return {};
    if (!plain(input)) throw err();
    const pairs=Object.entries(input);
    if (pairs.length>MAX_RECORDS) throw err();
    return Object.fromEntries(pairs.map(([key,binding])=>[safeKey(key),sanitizeBinding(binding)]));
}
export function normalizePersonaConfig(input) {
    if (!plain(input) || ![...SCOPES,'library','prompted_branches'].some(k=>own(input,k)) || size(input)>MAX_BYTES) throw err();
    const state={
        library:sanitizeLibrary(input.library),
        characters:sanitizeMap(input.characters),groups:sanitizeMap(input.groups),chats:sanitizeMap(input.chats),
        prompted_branches:[...new Set(array(input.prompted_branches).map(k=>safeKey(k)))],
    };
    return state;
}

/** File exports from older script, plain raw variable payloads, and new exports. */
export function parsePersonaTweakerImport(input, requestedKind) {
    let payload=input;
    if (typeof payload==='string') {
        if (new TextEncoder().encode(payload).length>MAX_BYTES) throw err();
        try { payload=JSON.parse(payload); } catch { throw err(); }
    }
    let kind=requestedKind;
    if (plain(payload) && own(payload,'format')) {
        if (payload.format!==FORMAT || payload.version!==VERSION || !['full','library'].includes(payload.kind)) throw err();
        if (kind && kind!==payload.kind) throw err();
        kind=payload.kind; payload=payload.data;
    }
    kind ||= Array.isArray(payload) ? 'library' : 'full';
    if (kind!=='library' && kind!=='full') throw err();
    if (kind==='library') {
        if (!Array.isArray(payload) || size(payload)>MAX_BYTES) throw err();
        return {kind,data:sanitizeLibrary(payload)};
    }
    return {kind,data:normalizePersonaConfig(payload)};
}

export const migratePersonaTweaker = input => parsePersonaTweakerImport(input,'full').data;

export function reviewPersonaTweakerImport(input, {kind,context}={}) {
    const parsed=parsePersonaTweakerImport(input,kind);
    const data=parsed.kind==='full'?parsed.data:{...blank(),library:parsed.data};
    const chars=Array.isArray(context?.characters)?context.characters:[];
    const groups=Array.isArray(context?.groups)?context.groups:[];
    const personas=context?.powerUserSettings?.personas;
    const unresolved=[], ambiguous=[], unverifiedChats=[];
    const stats={
        library:data.library.length,characters:Object.keys(data.characters).length,
        groups:Object.keys(data.groups).length,chats:Object.keys(data.chats).length,branches:data.prompted_branches.length,
        patches:SCOPES.flatMap(k=>Object.values(data[k])).reduce((n,b)=>n+b.patches.length,0),
    };
    function groupResult(category,key,rows) {
        if (!rows.length) unresolved.push({category,key});
        if (rows.length>1) ambiguous.push({category,key});
    }
    if (context) {
        const currentScope=resolvePersonaTweakerScope(context);
        for (const key of Object.keys(data.characters)) groupResult('character',key,
            chars.filter(x=>x?.avatar===key || x?.name===key));
        for (const key of Object.keys(data.groups)) groupResult('group',key,
            groups.filter(x=>String(x?.id)===key || x?.name===key));
        for (const key of Object.keys(data.chats)) {
            let tuple;
            try { tuple=JSON.parse(key); } catch {}
            if (Array.isArray(tuple)&&(tuple.length===3||tuple.length===4)&&['character','group'].includes(tuple[0])) {
                const rows=(tuple[0]==='group'?groups:chars).filter(x=>
                    tuple[0]==='group'?String(x?.id)===tuple[1]:x?.avatar===tuple[1]);
                groupResult('chat',key,rows);
                if (rows.length===1 && key!==currentScope.chatKey) unverifiedChats.push(key);
            } else {
                const group=key.startsWith('group:');
                const hostCandidates=(group?groups:chars).filter(x=>
                    typeof x?.name==='string'&&key.startsWith((group?'group:':'')+x.name+'::'));
                const length=Math.max(0,...hostCandidates.map(x=>x.name.length));
                const rows=hostCandidates.filter(x=>x.name.length===length);
                groupResult('chat',key,rows);
                if (rows.length===1 && ![currentScope.legacyChatKey,currentScope.legacyChatAlternate].includes(key)) unverifiedChats.push(key);
            }
        }
    }
    if (plain(personas)) {
        const selectors=new Map();
        for (const bind of SCOPES.flatMap(k=>Object.values(data[k]))) {
            for (const row of bind.patches) {
                const key=row.personaId || row.persona;
                if (key) selectors.set((row.personaId?'id:':'name:')+key,row);
            }
        }
        for (const row of selectors.values()) {
            if (row.personaId) groupResult('persona',row.personaId,own(personas,row.personaId)?[row.personaId]:[]);
            else groupResult('persona',row.persona,Object.keys(personas).filter(k=>personas[k]===row.persona));
        }
    }
    const knownLibrary=new Set(data.library.map(row=>row.id));
    const danglingLibrary=[...new Set(SCOPES.flatMap(k=>Object.values(data[k])).flatMap(b=>b.patches)
        .flatMap(row=>row.source==='library'&&!knownLibrary.has(row.entry_id)?[row.entry_id]:[]))];
    return {kind:parsed.kind,stats,rosterChecked:Boolean(context),unresolved,ambiguous,unverifiedChats,danglingLibrary};
}


function rawEnvelope(settings) {
    return settings?.[PERSONA_WEAVER_KEY]?.[PERSONA_TWEAKER_KEY];
}
const validated=new WeakMap();
function validateEnvelope(raw) {
    if (raw==null) return envelope();
    if (!plain(raw) || raw.version!==VERSION) throw err();
    if (validated.has(raw)) return validated.get(raw);
    if (size(raw)>MAX_BYTES) throw err();
    const out={version:VERSION,enabled:bool(raw.enabled,false),data:normalizePersonaConfig(raw.data),
        ...(raw.importedLegacy===true?{importedLegacy:true}:{}),
    };
    if (raw.backup!==undefined) {
        if (!plain(raw.backup) || !['full','library'].includes(raw.backup.kind)) throw err();
        out.backup={
            kind:raw.backup.kind, importedLegacy:bool(raw.backup.importedLegacy,false),
            data:raw.backup.kind==='full'?normalizePersonaConfig(raw.backup.data):sanitizeLibrary(raw.backup.data),
        };
    }
    validated.set(raw,out);
    return out;
}

/** Defensive read; corrupt data won't activate or be silently overwritten. */
export function readPersonaTweaker(settings) {
    try { return validateEnvelope(rawEnvelope(settings)); }
    catch { return {...envelope(),invalid:true}; }
}

export function getLegacyPersonaTweaker(settings) {
    const variables=settings?.variables?.global;
    return own(variables,'persona_tweaker') ? variables.persona_tweaker : null;
}

export function personaChatKey(entityType, entityId, chatId, integrity=null) {
    const file=normalizeChat(chatId);
    const token=typeof integrity==='string' && integrity && integrity.length<=128 ? integrity : null;
    return ['character','group'].includes(entityType) && typeof entityId==='string' && entityId && file
        ? JSON.stringify([entityType,entityId,file,...(token?[token]:[])]) : null;
}
function qualifiedChatKeys(map, scope) {
    let keys=[];
    for (const key of Object.keys(map??{})) {
        if (!key.startsWith('[')) continue;
        try {
            const [kind,entity,file,token]=JSON.parse(key);
            if (typeof token==='string' && kind===scope.entityType && entity===scope.entityId && file===scope.chatId) keys.push(key);
        } catch {}
    }
    return keys;
}

export function resolvePersonaTweakerScope(context, {personaName,personaId}={}) {
    const groupId=context?.groupId;
    const character=context?.characters?.[context.characterId];
    const isGroup=groupId != null && groupId!=='' && groupId!==false;
    const group=isGroup ? context.groups?.find(g=>String(g?.id)===String(groupId)) : null;
    const entityType=isGroup?'group':character?.avatar?'character':null;
    const entityId=isGroup?String(groupId):character?.avatar??null;
    const entityKind=entityType==='group'?'groups':entityType==='character'?'characters':null;
    const name=(isGroup ? group?.name??String(groupId) : character?.name) || null;
    const candidates=isGroup?context?.groups:context?.characters;
    const uniqueName=Boolean(name && Array.isArray(candidates) && candidates.filter(item=>item?.name===name).length===1);
    const actualChat=typeof context?.chatId==='string' ? context.chatId : context?.getCurrentChatId?.();
    const chatId=normalizeChat(actualChat);
    const chatIntegrity=context?.chatMetadata?.integrity;
    const nativeKey=personaChatKey(entityType,entityId,chatId,chatIntegrity);
    const filenameKey=personaChatKey(entityType,entityId,chatId);
    const people=context?.powerUserSettings?.personas ?? {};
    const display=personaName??(personaId?people[personaId]:null)??context?.name1??'';
    const alternatives=Object.keys(people).filter(k=>people[k]===display);
    return {
        entityType,entityKind,entityId,entityName:name,entityKey:entityId,
        chatId,chatKey:nativeKey,legacyStableChatKey:nativeKey!==filenameKey?filenameKey:null,
        legacyEntityKey:uniqueName?name:null,
        legacyChatKey:uniqueName&&chatId?(isGroup?'group:':'')+name+'::'+chatId:null,
        legacyChatAlternate:uniqueName&&actualChat&&actualChat!==chatId?(isGroup?'group:':'')+name+'::'+actualChat:null,
        personaName:display,personaId:personaId??(alternatives.length===1?alternatives[0]:''),
        personaAmbiguous:alternatives.length>1,
    };
}

function bindingRoute(scope, level) {
    if (level==='entity') return [scope.entityKind,scope.entityKey??scope.entityId,[scope.legacyEntityKey]];
    if (level==='chat') return ['chats',scope.chatKey,[scope.legacyStableChatKey,scope.legacyChatKey,scope.legacyChatAlternate]];
    throw new Error('无效的人设微调范围');
}

export function readBinding(data,scope,level) {
    const [kind,key,aliases]=bindingRoute(scope,level);
    if (!kind || !key) return null;
    const map=data?.[kind];
    if (own(map,key)) return map[key];
    for (const alias of aliases) {
        if (!alias || !own(map,alias)) continue;
        // A stable binding for another integrity token proves this filename was
        // anchored elsewhere. Never reactivate the old alias for a reused name.
        if (kind==='chats' && qualifiedChatKeys(map,scope).some(k=>k!==key)) return null;
        return map[alias];
    }
    return null;
}

function writeBinding(data,scope,level,fn) {
    const [kind,key]=bindingRoute(scope,level);
    if (!kind || !key) throw new Error('请先选择角色或聊天');
    safeKey(key);
    const value=readBinding(data,scope,level) ?? {patches:[]};
    const patch=clone(value);
    const result=fn(patch.patches,patch);
    if (result && typeof result.then==='function') throw new Error('微调编辑必须同步返回');
    const next=Array.isArray(result)?{patches:result}:plain(result)?result:patch;
    data[kind][key]=sanitizeBinding(next);
    // Keep old aliases for portability/archiving. This stable key is authoritative
    // even when empty, so old aliases cannot reanimate a removed patch.
}

function branchParent(scope,mainChatId,data) {
    const file=normalizeChat(mainChatId);
    if (!file || file===scope.chatId || !scope.chatKey) return null;
    const legacyBase=scope.legacyEntityKey?(scope.entityType==='group'?'group:':'')+scope.legacyEntityKey+'::':'';
    const parentScope={...scope,chatId:file};
    const candidates=qualifiedChatKeys(data?.chats,parentScope);
    if (candidates.length>1) return null; // renamed/reused parent names cannot be guessed.
    return {...parentScope,chatKey:candidates[0]??personaChatKey(scope.entityType,scope.entityId,file), legacyStableChatKey:null,
        legacyChatKey:legacyBase?legacyBase+file:null,
        legacyChatAlternate:legacyBase&&file!==mainChatId?legacyBase+mainChatId:null,
    };
}
export function personaBranchInfo(data,scope,mainChatId) {
    const parent=branchParent(scope,mainChatId,data);
    if (!parent) return null;
    const source=readBinding(data,parent,'chat')?.patches??[];
    const target=readBinding(data,scope,'chat')?.patches??[];
    const marks=data?.prompted_branches??[];
    const prompted=[scope.chatKey,scope.legacyStableChatKey,scope.legacyChatKey,scope.legacyChatAlternate].some(key=>key&&marks.includes(key));
    return {
        mainChatId:parent.chatId,currentChatId:scope.chatId, sourceCount:source.length, targetCount:target.length,prompted,
        canInherit:source.length>0&&!target.length,
        needsChoice:source.length>0&&!target.length&&!prompted,
    };
}
function branchDecision(data,scope,mainChatId,choice) {
    const parent=branchParent(scope,mainChatId,data);
    const info=personaBranchInfo(data,scope,mainChatId);
    if (!info?.sourceCount) throw new Error('没有可继承的分支微调');
    if (choice==='inherit') {
        if (!info.canInherit) throw new Error('当前分支已有自己的微调，不会覆盖');
        const source=readBinding(data,parent,'chat').patches;
        writeBinding(data,scope,'chat',()=>source.map(row=>({
            ...clone(row),id:id(),...(row.source==='inline'?{patch:{...row.patch,id:id()}}:{}),
        })));
    } else if (choice!=='skip' && choice!=='decline') throw new Error('无效的分支选择');
    if (!data.prompted_branches.includes(scope.chatKey)) data.prompted_branches.push(scope.chatKey);
    return info;
}

function combineList(old,incoming) {
    const byId=new Map(old.map(x=>[x.id,x]));
    for (const row of incoming) if (!byId.has(row.id)) byId.set(row.id,row);
    return [...byId.values()];
}
function mergeConfig(old,incoming) {
    const next={
        library:combineList(old.library,incoming.library),
        prompted_branches:[...new Set([...old.prompted_branches,...incoming.prompted_branches])],
    };
    for (const kind of SCOPES) {
        next[kind]={...old[kind]};
        for (const [key,value] of Object.entries(incoming[kind])) {
            next[kind][key]=own(next[kind],key)?{patches:combineList(next[kind][key].patches,value.patches)}:value;
        }
    }
    return next;
}

/** One serialized save path; native caller can supply an awaited/checked save. */
export function createPersonaTweakerStore({settings,save,measure=()=>{}}) {
    if (!plain(settings) || typeof save!=='function') throw new TypeError('需要酒馆配置和保存函数');
    let queue=Promise.resolve(), depth=0, switchJob=null, phase='', lastError='', uncertain=false;
    const subscribers=new Set();
    const now=()=>globalThis.performance?.now() ?? Date.now();
    const getPersistence=()=>({pending:depth>0, queued:Math.max(0,depth-1),
        switchPending:!!switchJob, intended:switchJob?.value, phase, lastError, uncertain});
    const notify=()=>{for(const fn of subscribers){try{fn(getPersistence());}catch{/* UI observers cannot cancel persistence. */}}};
    const get=()=>{
        const start=now(), result=clone(readPersonaTweaker(settings));
        measure('config-read',now()-start);
        return result;
    };
    const transact=(action,{target}={})=>{
        if (uncertain) return Promise.reject(new Error(lastError));
        // Support one already scheduled edit, but never accumulate unbounded writes.
        if (depth>=2) return Promise.reject(new Error('还有修改在保存，请稍后再试。'));
        const entered=now();
        depth++;
        lastError='';
        if (phase==='') phase='queued';
        const work=queue.catch(()=>{}).then(async()=>{
            if (uncertain) throw new Error(lastError);
            measure('queue',now()-entered,depth-1);
            const started=now();
            const parent=settings[PERSONA_WEAVER_KEY];
            if (parent!==undefined && !plain(parent)) throw err();
            const prior=rawEnvelope(settings);
            const previous=validateEnvelope(prior);
            let value, normalized;
            if (target!==undefined) {
                if (previous.enabled===target) return false;
                // Only a boolean changes. Share the already validated data even for
                // large imports; snapshots returned to callers remain detached.
                normalized={...previous,enabled:target};
                if (target===false && size(normalized)>MAX_BYTES) throw err();
                validated.set(normalized,normalized);
            } else {
                const draft=clone(previous);
                value=action(draft);
                if (value && typeof value.then==='function') throw new Error('微调编辑必须同步返回');
                if (value===NO_CHANGE) return false;
                normalized=validateEnvelope(draft);
                if (size(normalized)>MAX_BYTES) throw err();
                validated.set(normalized,normalized);
            }
            measure('config-prepare',now()-started);
            const container=parent??(settings[PERSONA_WEAVER_KEY]={});
            container[PERSONA_TWEAKER_KEY]=normalized;
            try {
                await save(normalized,(next)=>{phase=next;notify();});
            } catch(error) {
                if (container[PERSONA_TWEAKER_KEY]===normalized) {
                    const authoritative=error?.personaSave==='mismatch' ? error.actual : prior;
                    if (authoritative===undefined) delete container[PERSONA_TWEAKER_KEY];
                    else container[PERSONA_TWEAKER_KEY]=authoritative;
                }
                if (error?.personaSave==='unknown') uncertain=true;
                throw error;
            }
            return value ?? true;
        }).catch(error=>{
            lastError=error?.message || '保存失败。';
            throw error;
        }).finally(()=>{
            depth--;
            if (switchJob?.work===work) switchJob=null;
            phase=depth?'queued':'';
            notify();
        });
        queue=work;
        if (target!==undefined) switchJob={value:target,work};
        notify();
        return work;
    };
    const importData=(source,{kind,replace=false}={},legacy=false)=>{
        const parsed=parsePersonaTweakerImport(source,kind);
        return transact(draft=>{
            if (legacy && draft.importedLegacy) return NO_CHANGE;
            const before=parsed.kind==='full'?draft.data:draft.data.library;
            draft.backup={kind:parsed.kind,data:clone(before),importedLegacy:draft.importedLegacy===true};
            if (parsed.kind==='full') draft.data=replace?parsed.data:mergeConfig(draft.data,parsed.data);
            else draft.data.library=replace?parsed.data:combineList(draft.data.library,parsed.data);
            if (legacy) draft.importedLegacy=true;
        });
    };
    return {
        get, getPersistence, getEnabled:()=>readPersonaTweaker(settings).enabled,
        subscribePersistence:fn=>{subscribers.add(fn);return ()=>subscribers.delete(fn);},
        mutate:action=>transact(draft=>action(draft.data,draft)),
        setEnabled:value=>switchJob?.work ?? transact(null,{target:bool(value,false)}),
        updateBinding:(scope,level,change)=>transact(draft=>{writeBinding(draft.data,scope,level,change);}),
        transferBinding:(scope,sourceLevel,recordId)=>transact(draft=>{
            if (sourceLevel!=='entity' && sourceLevel!=='chat') throw new Error('无效的人设微调范围');
            const destination=sourceLevel==='entity'?'chat':'entity';
            let selected;
            writeBinding(draft.data,scope,sourceLevel,rows=>{
                const at=rows.findIndex(row=>row.id===recordId);
                if (at<0) throw new Error('要移动的微调条目已变更');
                [selected]=rows.splice(at,1);
            });
            writeBinding(draft.data,scope,destination,rows=>{
                if (rows.some(row=>row.id===selected.id)) selected={...selected,id:id()};
                rows.push(selected);
            });
        }),
        import:importData,
        reviewImport:(input,options)=>reviewPersonaTweakerImport(input,options),
        reviewLegacy:options=>{
            const source=getLegacyPersonaTweaker(settings);
            if (!source) throw new Error('找不到旧版人设微调的全局配置');
            return reviewPersonaTweakerImport(source,{...options,kind:'full'});
        },
        importLegacy:()=>{
            const source=getLegacyPersonaTweaker(settings);
            if (!source) throw new Error('找不到旧版人设微调的全局配置');
            return importData(source,{kind:'full'},true);
        },
        export:(kind='full')=>{
            if (kind!=='full' && kind!=='library') throw err();
            const data=get();
            if (data.invalid) throw err();
            return {format:FORMAT,kind,version:VERSION,data:kind==='full'?data.data:data.data.library};
        },
        restoreImport:()=>transact(draft=>{
            if (!draft.backup) throw new Error('没有可恢复的导入备份');
            if (draft.backup.kind==='full') draft.data=draft.backup.data;
            else draft.data.library=draft.backup.data;
            if (draft.backup.importedLegacy) draft.importedLegacy=true;
            else delete draft.importedLegacy;
            delete draft.backup;
        }),
        branchInfo:(scope,mainChatId)=>personaBranchInfo(get().data,scope,mainChatId),
        setBranch:(scope,mainChatId,choice)=>transact(draft=>branchDecision(draft.data,scope,mainChatId,choice)),
    };
}
const NO_CHANGE=Symbol('no change');

const stores = new WeakMap();
export function getPersonaTweakerStore(settings, save, measure) {
    if (!plain(settings)) throw new TypeError('需要酒馆配置');
    let value=stores.get(settings);
    if (!value) {
        value=createPersonaTweakerStore({settings,save,measure});
        stores.set(settings,value);
    }
    return value;
}
