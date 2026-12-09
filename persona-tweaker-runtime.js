/* At the native chat-completion preparation event, replace exactly the
 * verified Persona Description cell in the transient request. Do not change
 * the active persona, history, preset, world books, or global settings here. */
import { getContext, extension_settings } from '../../../extensions.js';
import { eventSource, event_types, getThumbnailUrl, saveSettings } from '../../../../script.js';
import { persona_description_positions, user_avatar } from '../../../personas.js';
import { promptManager } from '../../../openai.js';
import { applyPersonaTweaksAsync } from './persona-tweaker-core.js';
import { readPersonaTweakerSettings } from './persona-tweaker-readback.js';
import {
    PERSONA_WEAVER_KEY, PERSONA_TWEAKER_KEY, getPersonaTweakerStore as getSharedStore,
    readBinding, readPersonaTweaker, resolvePersonaTweakerScope,
} from './persona-tweaker-store.js';

const INSTALLED = Symbol.for('st-persona-weaver.tweaker-runtime.v1');
const legacyCache = new WeakMap();
const LEGACY_ID = '565d3ac6-820f-4bc2-83a8-6ae4c5879932';
const PERSONA_PROMPT = 'personaDescription';
const own = (object, key) => object != null && Object.hasOwn(object, key);
const rawConfig = () => extension_settings[PERSONA_WEAVER_KEY]?.[PERSONA_TWEAKER_KEY];
const viewport = () => globalThis.document;

function nativeSettings(context = getContext()) {
    return context.powerUserSettings ?? {};
}

function nativeScope(context = getContext()) {
    const names = nativeSettings(context).personas ?? {};
    const personaId = typeof user_avatar === 'string' && own(names, user_avatar) ? user_avatar : '';
    const personaName = personaId ? names[personaId] : '';
    const scope = resolvePersonaTweakerScope(context, { personaId, personaName });
    return { ...scope, personaNameUnique: Boolean(personaId && !scope.personaAmbiguous) };
}

function identityScope(scope) {
    return JSON.stringify([scope.entityType, scope.entityId, scope.chatKey, scope.personaId, scope.personaName]);
}

function expand(text, context = getContext(), strict = false) {
    // Only local, side-effect-free text substitutions. In particular, never
    // run {{setvar}}, a user-defined macro, or network work during preview.
    const names = {
        user: String(context.name1 ?? ''),
        char: String(context.name2 ?? ''),
        newline: '\n',
    };
    return String(text).replace(/\{\{([^{}]+)\}\}/g, (original, inner) => {
        const name = inner.trim().toLowerCase();
        if (hasOwnMacro(name, names)) return names[name];
        if (strict) throw new Error('unsupported-persona-macro');
        return original;
    });
}
function hasOwnMacro(name, macros) { return Object.hasOwn(macros, name); }

function legacyDefinition(node) {
    const previous = legacyCache.get(node);
    const id = String(node?.id ?? node?.script_id ?? '').toLowerCase();
    const name = typeof node?.name === 'string' ? node.name.trim().replace(/\s+/g, '') : '';
    const content = typeof node?.content === 'string' ? node.content : '';
    if (previous?.id === id && previous.name === name && previous.content === content) return previous.matches;
    const matches = id === LEGACY_ID || /^(?:user人设微调|personatweaker)(?:[vV][0-9.]+)?$/i.test(name)
        || (content.includes('persona_tweaker') && content.includes('GENERATE_AFTER_DATA'));
    legacyCache.set(node, { id, name, content, matches });
    return matches;
}

/** Fail closed on an active (or unknown enabled) copy of the helper script.
 * Both configured and actually mounted copies matter when a toggle is in flight. */
export function legacyPersonaTweakerActive(settings = extension_settings, doc = viewport()) {
    if (doc?.querySelector?.(`[script_id="${LEGACY_ID}"], [data-script-id="${LEGACY_ID}"]`)) return true;
    const helper = settings?.tavern_helper?.script;
    if (!helper || helper.enabled?.global === false) return false;
    const stack = [helper.scripts];
    const visited = new WeakSet();
    let count = 0;
    while (stack.length) {
        const value = stack.pop();
        if (!value || typeof value !== 'object' || visited.has(value)) continue;
        visited.add(value);
        if (++count > 4000) return true;
        if (Array.isArray(value)) { stack.push(...value); continue; }
        if (legacyDefinition(value) && value.enabled !== false) return true;
        for (const [key, child] of Object.entries(value)) {
            if (!['content', 'data', 'button', 'code', 'description'].includes(key)
                && child && typeof child === 'object') stack.push(child);
        }
    }
    return false;
}

// Opt-in, in-memory only. Do not measure or expose any payload values.
let saveMetrics=null;
function measure(stage,ms,count) {
    if (!saveMetrics) return;
    if (saveMetrics.length>=40) saveMetrics.shift();
    saveMetrics.push({stage,ms:Math.round(ms),...(Number.isFinite(count)?{count}:{})});
}
export function setPersonaTweakerSaveDiagnostics(enabled) {
    saveMetrics=enabled===true?[]:null;
}
export function getPersonaTweakerSaveDiagnostics() {
    return saveMetrics?.map(row=>({...row}))??[];
}

async function readbackInWorker(request,signal) {
    if (typeof Worker==='function') {
        let worker;
        try { worker=new Worker(new URL('./persona-tweaker-readback.js',import.meta.url),{type:'module'}); }
        catch {/* Browser/CSP does not allow module Workers. */}
        if(worker) {
            const result=await new Promise((resolve,reject)=>{
                let started=false;
                const finish=(fn,value)=>{
                    clearTimeout(startup);
                    signal.removeEventListener('abort',abort);
                    worker.terminate();
                    fn(value);
                };
                const abort=()=>finish(reject,new Error('aborted'));
                const startup=setTimeout(()=>finish(resolve,null),1800);
                signal.addEventListener('abort',abort,{once:true});
                worker.onerror=event=>{
                    event.preventDefault?.();
                    if (started) finish(reject,new Error('verification-worker-failed'));
                    else finish(resolve,null);
                };
                worker.onmessage=({data})=>{
                    if (data?.type==='ready'&&!started) {
                        clearTimeout(startup);
                        started=true;
                        measure('verify-worker',0);
                        worker.postMessage({type:'read',...request});
                    } else if (started&&(data?.type==='done'||data?.type==='failed')) {
                        for (const sample of data.samples??[]) measure(...sample);
                        if (data.type==='done') finish(resolve,data.result);
                        else finish(reject,new Error('verification-readback-failed'));
                    }
                };
            });
            if (result) return result;
        }
    }
    measure('verify-fallback',0);
    return readPersonaTweakerSettings({...request,signal,measure});
}

async function saveChecked(expected,phase) {
    // Let the checkbox and saving state paint before ST serializes its settings.
    if (typeof requestAnimationFrame==='function' && !document.hidden) {
        await new Promise(resolve=>{
            const fallback=setTimeout(resolve,50);
            requestAnimationFrame(()=>{clearTimeout(fallback);setTimeout(resolve,0);});
        });
    }
    const start=performance.now();
    phase('native');
    // ST 1.19.1 does not accept an AbortSignal. Never release this write
    // while the host might still persist it; flag it slow without locking UI.
    const slow=setTimeout(()=>phase('native-slow'),8000);
    try { await saveSettings(); }
    catch { measure('native-error',performance.now()-start); }
    finally { clearTimeout(slow);measure('native',performance.now()-start); }

    phase('verify');
    const controller=new AbortController();
    let timer, actual;
    try {
        const headers=new Headers(getContext().getRequestHeaders());
        const request={headers:Object.fromEntries(headers.entries()),expected:JSON.stringify(expected)};
        actual=await Promise.race([
            readbackInWorker(request,controller.signal),
            new Promise((_,reject)=>{
                timer=setTimeout(()=>{reject(new Error('timeout'));controller.abort();},10000);
            }),
        ]);
    } catch {
        measure('verify-unconfirmed',performance.now()-start);
        throw Object.assign(new Error('无法确认服务器是否已保存。此页暂不应用补丁，请刷新酒馆核对。'),{personaSave:'unknown'});
    } finally { clearTimeout(timer); }
    if (!actual.match) {
        measure('verify-mismatch',performance.now()-start);
        throw Object.assign(new Error('服务器没有保存本次状态，已恢复服务器上的配置。'),{personaSave:'mismatch',actual:actual.remote});
    }
}

export const getPersonaTweakerStore = () => getSharedStore(extension_settings, saveChecked, measure);

function personaDirectory(context, details = false) {
    const settings = nativeSettings(context);
    const scope = details ? nativeScope(context) : null;
    return Object.entries(settings.personas ?? {})
        .filter(([,name]) => typeof name === 'string' && name.trim())
        .map(([id,name]) => {
            if (!details) return { id,name };
            const entry = own(settings.persona_descriptions,id) ? settings.persona_descriptions[id] : null;
            const connections = Array.isArray(entry?.connections) ? entry.connections : [];
            // ST 1.19.1 calls the display-only remark “Persona Title”.
            // Never read or return the Persona Description field here.
            return { id,name,note:typeof entry?.title === 'string' ? entry.title : '',
                bound:Boolean(scope?.entityId != null && connections.some(connection =>
                    connection?.type === scope.entityType && String(connection.id) === String(scope.entityId))),
                avatarUrl:getThumbnailUrl('persona',id),
            };
        });
}

function parentFile(context, scope) {
    const main = context.chatMetadata?.main_chat;
    if (!scope.chatKey || typeof main !== 'string' || !main.trim()
        || main.replace(/\.jsonl$/i, '') === scope.chatId) return null;
    return main;
}

export function getPersonaTweakerRuntimeContext() {
    const context = getContext();
    const scope = nativeScope(context);
    const raw = nativeSettings(context).persona_description;
    const mainChatId = parentFile(context, scope);
    let baseText = '';
    try { baseText = typeof raw === 'string' ? expand(raw, context) : ''; } catch { /* Native preview unavailable. */ }
    return {
        scope, baseText, mainChatId, parentChatId: mainChatId, personas: personaDirectory(context),
        legacyActive: legacyPersonaTweakerActive(),
        lastStatus: globalThis[INSTALLED]?.readStatus?.() ?? { code: 'not-run' },
    };
}

export function previewPersonaTweaker({ config, scope, base, signal } = {}) {
    const context = getContext();
    return applyPersonaTweaksAsync(base ?? getPersonaTweakerRuntimeContext().baseText,
        config ?? getPersonaTweakerStore().get(), scope ?? nativeScope(context),
        { expand: value => expand(value, context, true), readBinding, signal });
}

export const personaTweakerAdapter = Object.freeze({
    get store() { return getPersonaTweakerStore(); },
    context: getPersonaTweakerRuntimeContext,
    preview: previewPersonaTweaker,
    getScope: () => nativeScope(),
    getBase: () => getPersonaTweakerRuntimeContext().baseText,
    getParentChat: () => parentFile(getContext(), nativeScope()),
    getPersonas: () => personaDirectory(getContext(), true),
    reviewImport: input => getPersonaTweakerStore().reviewImport(input, { context: getContext() }),
    reviewLegacy: () => getPersonaTweakerStore().reviewLegacy({ context: getContext() }),
});

/**
 * Match exactly one standalone cell in the actual outgoing body, but only
 * against the Persona Description message identified by the native prompt
 * manager. A like-looking main prompt or history row can never prove identity.
 */
export function findNativePersonaCell(prompt, nativeMessages) {
    let marker;
    try {
        const item = nativeMessages?.getItemByIdentifier?.(PERSONA_PROMPT);
        const messages = item?.getCollection?.() ?? (item ? [item] : []);
        marker = messages.length === 1 ? messages[0] : null;
    } catch { return null; }
    if (!Array.isArray(prompt) || marker?.identifier !== PERSONA_PROMPT || marker.role !== 'system'
        || typeof marker.content !== 'string' || !marker.content.trim()) return null;
    const native = marker.content;
    // Verify the native marker's location as well as its text. This excludes a
    // similarly worded main/history message even if another hook removed the
    // real persona later in preparation.
    let flattened;
    try {
        const entries = nativeMessages.getCollection();
        flattened = entries.flatMap(item => item?.getCollection?.() ?? [item])
            .filter(item => Boolean(item?.content || item?.tool_calls));
    } catch { return null; }
    const index = flattened.indexOf(marker);
    if (index < 0 || flattened.length !== prompt.length) return null;
    const matches = [];
    for (const message of prompt) {
        if (typeof message?.content === 'string' && message.content === native) {
            matches.push({ holder: message, key: 'content', message, text: native });
        } else if (Array.isArray(message?.content)) {
            for (const segment of message.content) {
                if (segment?.type === 'text' && segment.text === native) {
                    matches.push({ holder: segment, key: 'text', message, text: native });
                }
            }
        }
    }
    if (matches.length !== 1 || matches[0].message.role !== 'system' || matches[0].message !== prompt[index]) return null;
    const result = matches[0];
    if (result.message.name || result.message.tool_calls || result.message.tool_call_id) return null;
    return result;
}

function validNative(message, context) {
    return context.mainApi === 'openai'
        && context.chatCompletionSettings?.squash_system_messages !== true
        && nativeSettings(context).persona_description_position === persona_description_positions.IN_PROMPT
        && typeof nativeSettings(context).persona_description === 'string'
        && Boolean(nativeSettings(context).persona_description.trim())
        && Array.isArray(message?.prompt);
}

function sameRun(run, context, scope) {
    return Boolean(run && identityScope(scope) === run.scopeKey
        && context.chatMetadata === run.metadata && context.mainApi === run.api
        && context.chatCompletionSettings?.chat_completion_source === run.source);
}

export function initPersonaTweakerRuntime() {
    if (globalThis[INSTALLED]) return globalThis[INSTALLED];
    let run = null;
    let lastStatus = { code: 'not-run' };
    const handled = new WeakSet();
    const seenBranches = new Set();
    const notify = (type, detail) => {
        const doc = viewport();
        if (doc?.dispatchEvent && typeof CustomEvent === 'function') doc.dispatchEvent(new CustomEvent(type, { detail }));
    };
    const bind = (key, callback) => { if (event_types[key]) eventSource.on(event_types[key], callback); };
    const status = (code, changes = 0, issues = []) => {
        lastStatus = { code, changes, issues: [...new Set(issues.map(item => item?.code).filter(Boolean))].slice(0, 16) };
    };
    const api = Object.freeze({ readStatus: () => ({ ...lastStatus, issues: [...(lastStatus.issues ?? [])] }) });
    globalThis[INSTALLED] = api;

    bind('GENERATION_AFTER_COMMANDS', (type, _options, dryRun) => {
        run = null;
        if (dryRun || type === 'quiet' || type === 'impersonate') return;
        const context = getContext();
        const scope = nativeScope(context);
        // This hook should never attach a description from an unspecified chat.
        if (!scope.chatKey || !context.chatMetadata || context.mainApi !== 'openai') return;
        run = { scopeKey: identityScope(scope), metadata: context.chatMetadata, api: context.mainApi,
            source: context.chatCompletionSettings?.chat_completion_source, consumed: false };
    });
    bind('GENERATE_AFTER_DATA', async (data, dryRun) => {
        if (dryRun || !data || typeof data !== 'object' || handled.has(data)) return;
        const ticket = run;
        if (!ticket || ticket.consumed) return;
        ticket.consumed = true;
        handled.add(data);
        const context = getContext();
        const scope = nativeScope(context);
        if (!sameRun(ticket, context, scope)) return status('context-changed');
        if (legacyPersonaTweakerActive()) return status('legacy-active');
        if (!validNative(data, context)) return status('unsupported-native-prompt');
        const configRef = rawConfig();
        const config = readPersonaTweaker(extension_settings);
        const saveState=getPersonaTweakerStore().getPersistence();
        if (!config.enabled || config.invalid || saveState.switchPending || saveState.uncertain)
            return status(config.invalid ? 'invalid-settings' : 'disabled');
        const cell = findNativePersonaCell(data.prompt, promptManager?.messages);
        if (!cell) return status('ambiguous-or-missing-native-prompt');
        const raw = nativeSettings(context).persona_description;
        try {
            const result = await applyPersonaTweaksAsync(cell.text, config, scope, { expand: value => expand(value, context, true), readBinding });
            const current = getContext();
            const latest = findNativePersonaCell(data.prompt, promptManager?.messages);
            if (run !== ticket || !sameRun(ticket, current, nativeScope(current)) || rawConfig() !== configRef
                || current.name1 !== context.name1 || current.name2 !== context.name2
                || nativeSettings(current).persona_description !== raw || !validNative(data, current)
                || legacyPersonaTweakerActive() || latest?.holder !== cell.holder || latest?.text !== cell.text) {
                return status('context-changed');
            }
            if (typeof result.text !== 'string' || result.text === cell.text) return status('unchanged', 0, result.issues ?? []);
            cell.holder[cell.key] = result.text;
            status('applied', result.changes, result.issues ?? []);
        } catch { status('processing-failed'); }
    });

    function onContextChange(branch) {
        run = null;
        status('not-run');
        notify('persona-tweaker:context-changed', {});
        if (!branch) return;
        const context = getContext();
        const scope = nativeScope(context);
        const parent = parentFile(context, scope);
        if (!parent || legacyPersonaTweakerActive() || seenBranches.has(scope.chatKey)) return;
        const option = getPersonaTweakerStore().branchInfo(scope, parent);
        if (!option?.needsChoice) return;
        if (seenBranches.size >= 128) seenBranches.delete(seenBranches.values().next().value);
        seenBranches.add(scope.chatKey);
        // The UI offers explicit inherit/skip; no metadata or file is edited by this event.
        notify('persona-tweaker:branch-option', { sourceCount: option.sourceCount });
    }
    bind('CHAT_CHANGED', () => onContextChange(true));
    for (const name of ['CHARACTER_SELECTED', 'GROUP_SELECTED', 'PERSONA_CHANGED', 'MAIN_API_CHANGED', 'CHAT_RENAMED',
        'CHATCOMPLETION_SOURCE_CHANGED', 'CHATCOMPLETION_MODEL_CHANGED', 'CONNECTION_PROFILE_LOADED']) {
        bind(name, () => onContextChange(false));
    }
    for (const name of ['GENERATION_ENDED', 'GENERATION_STOPPED']) bind(name, () => { run = null; });
    return api;
}
