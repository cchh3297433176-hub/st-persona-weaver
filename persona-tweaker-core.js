// Persona Weaver · local User-description operations. This module does not read
// chat, account storage or network. Its only browser worker receives the base
// description and resolved instructions for one calculation, never a request.
const OPERATIONS = new Set(['append', 'prepend', 'insert', 'delete', 'replace']);
const MAX_BASE = 128 * 1024;
const MAX_RESULT = 256 * 1024;
const MAX_VALUE = 64 * 1024;
const MAX_REGEX = 1024;
const MAX_RULES = 256;
const REGEX_TIMEOUT = 350;

const string = value => typeof value === 'string' ? value : '';
const record = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const own = (object, key) => record(object) && Object.hasOwn(object, key) ? object[key] : undefined;
const inputRecord = config => record(config?.data) ? config.data : config;
const validKey = value => (typeof value === 'string' || typeof value === 'number') && String(value) !== '';

export function personaChatKey(entityType, entityId, chatId) {
    if (!['character', 'group'].includes(entityType) || !validKey(entityId) || !validKey(chatId)) return null;
    return JSON.stringify([entityType, String(entityId), String(chatId).replace(/\.jsonl$/i, '')]);
}

function directBinding(data, scope, level) {
    if (level === 'chat') {
        const key = scope.chatKey ?? personaChatKey(scope.entityType, scope.entityId, scope.chatId);
        return key ? own(data.chats, key) : undefined;
    }
    const area = scope.entityType === 'character' ? data.characters : scope.entityType === 'group' ? data.groups : null;
    return validKey(scope.entityId) ? own(area, scope.entityId) : undefined;
}

function personaEligible(reference, scope) {
    const personaId = string(reference.personaId);
    if (personaId) return personaId === string(scope.personaId);
    const name = string(reference.persona);
    if (!name) return true;
    return scope.personaAmbiguous !== true && scope.personaNameUnique !== false && name === string(scope.personaName);
}

function patchIssue(source, code) {
    return { code, id: source.id, label: source.label, scope: source.scope };
}

/** Returns eligible instructions in actual order: character/group, then chat. */
export function resolveTweaks(config, scope = {}, { readBinding = directBinding } = {}) {
    const data = inputRecord(config);
    const rules = [], issues = [];
    if (!record(data) || data.enabled === false || config?.enabled === false) return { rules, issues };
    if (data.version !== undefined && data.version !== 1) {
        issues.push({ code: 'unsupported-version', id: '', scope: '', label: '' });
        return { rules, issues };
    }
    const scopes = ['entity', 'chat'].map(level => [level, readBinding(data, scope, level)]);
    if (!scopes.some(([, binding]) => Array.isArray(binding?.patches) && binding.patches.length)) return { rules, issues };

    const library = new Map();
    for (const item of Array.isArray(data.library) ? data.library : []) {
        if (!record(item) || !string(item.id)) continue;
        library.set(item.id, library.has(item.id) ? null : item);
    }

    let checked = 0;
    for (const [level, binding] of scopes) {
        if (!Array.isArray(binding?.patches)) continue;
        for (const [index, ref] of binding.patches.entries()) {
            if (++checked > MAX_RULES) {
                issues.push({ code: 'rule-limit', id: '', scope: level, label: '' });
                return { rules, issues };
            }
            if (!record(ref) || !personaEligible(ref, scope)) continue;
            let patch, label = '';
            const id = string(ref.id) || string(ref.patch?.id) || String(index);
            if (ref.source === 'inline') {
                patch = ref.patch;
                label = string(patch?.label);
            } else if (ref.source === 'library') {
                if (ref.enabled === false) continue;
                const item = library.get(ref.entry_id);
                if (!item) {
                    issues.push({ code: item === null ? 'ambiguous-library' : 'missing-library', id, label, scope: level });
                    continue;
                }
                patch = item.patch;
                label = string(item.name) || string(patch?.label);
            } else continue;
            if (!record(patch) || patch.enabled === false || !string(patch.value)) continue;
            if (!OPERATIONS.has(patch.type)) {
                issues.push({ code: 'unknown-operation', id, label, scope: level });
                continue;
            }
            rules.push({
                id, label, scope: level, type: patch.type,
                value: patch.value, replacement: string(patch.replacement),
                regex: patch.use_regex === true,
                position: patch.position === 'before' ? 'before' : 'after',
            });
        }
    }
    return { rules, issues };
}

// A slash-delimited legacy expression is explicit. With regex enabled, other
// text remains literal but replacement captures keep the old JS dollar syntax.
function explicitRegex(value) {
    const match = /^\/(.+)\/([gimsuy]*)$/.exec(value);
    return match ? [match[1], match[2]] : null;
}

/**
 * Conservative sync fallback. General JavaScript regex are handled off-thread
 * when available. In the current thread only simple expressions are allowed:
 * no lookaround/backrefs, no quantified groups and at most one repeat.
 */
function simpleExpression(source, textLength) {
    let group = false, prev = '', repeats = 0, alternatives = 0;
    for (let i = 0; i < source.length; i++) {
        const c = source[i];
        if (c === '\\') {
            if (!group && /[1-9k]/.test(source[i + 1] ?? '')) return false;
            i++;
            prev = 'atom';
        } else if (c === '[' && !group) {
            group = true;
        } else if (c === ']' && group) {
            group = false;
            prev = 'atom';
        } else if (group) continue;
        else if (c === '(') {
            if (source[i + 1] === '?') {
                if (source[i + 2] !== ':') return false;
                i += 2;
            }
            prev = '(';
        } else if (c === ')') {
            prev = ')';
        } else if (c === '|') {
            if (++alternatives > 1 || repeats || textLength > 4096) return false;
            prev = '';
        } else if (c === '*' || c === '+' || c === '?' || c === '{') {
            if (!prev || prev === ')' || prev === '(') return false;
            // Lazy quantifier after an already-counted quantifier.
            if (c === '?' && prev === 'repeat') { prev = 'lazy'; continue; }
            if (prev === 'repeat' || prev === 'lazy') return false;
            if (c === '{') {
                const bound = /^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(i));
                if (!bound || Math.max(Number(bound[1]), Number(bound[2] || 0)) > 1024) return false;
                i += bound[0].length - 1;
            }
            if (++repeats > 1 || alternatives || textLength > 4096) return false;
            prev = 'repeat';
        } else {
            prev = 'atom';
        }
    }
    return true;
}

function overflow() {
    const error = new Error('result-limit');
    error.tweakCode = 'result-limit';
    return error;
}

function builder() {
    const chunks = [];
    let length = 0;
    return {
        add(text) {
            if (!text) return;
            if (length + text.length > MAX_RESULT) throw overflow();
            chunks.push(text);
            length += text.length;
        },
        text() { return chunks.join(''); },
    };
}

function appendReplacement(out, replacement, base, match) {
    // JavaScript String.replace substitution semantics, but capped before
    // constructing each match's expansion. A capture out of range stays literal.
    const dollar = /\$(\$|&|`|'|[0-9]{1,2}|<[^>]+>)/g;
    let cursor = 0;
    for (const token of replacement.matchAll(dollar)) {
        out.add(replacement.slice(cursor, token.index));
        const key = token[1];
        let value = token[0];
        if (key === '$') value = '$';
        else if (key === '&') value = match[0];
        else if (key === '`') value = base.slice(0, match.index);
        else if (key === "'") value = base.slice(match.index + match[0].length);
        else if (key[0] === '<' && match.groups !== undefined) {
            value = match.groups[key.slice(1, -1)] ?? '';
        } else if (/^\d/.test(key)) {
            const n = Number(key);
            if (n > 0 && n < match.length) value = match[n] ?? '';
            else if (key.length === 2 && Number(key[0]) > 0 && Number(key[0]) < match.length) value = (match[Number(key[0])] ?? '') + key[1];
        }
        out.add(value);
        cursor = token.index + token[0].length;
    }
    out.add(replacement.slice(cursor));
}

function insertAt(base, index, length, rule) {
    const out = builder();
    if (rule.position === 'before') {
        out.add(base.slice(0, index));
        out.add(rule.replacement);
        out.add('\n');
        out.add(base.slice(index));
    } else {
        const end = index + length;
        out.add(base.slice(0, end));
        out.add('\n');
        out.add(rule.replacement);
        out.add(base.slice(end));
    }
    return out.text();
}

function literalOperation(base, rule) {
    let index = base.indexOf(rule.value);
    if (index < 0) return { found: false };
    if (rule.type === 'insert') return { text: insertAt(base, index, rule.value.length, rule), found: true };
    const out = builder();
    let last = 0;
    while (index !== -1) {
        out.add(base.slice(last, index));
        if (rule.type === 'replace') {
            if (rule.regex) appendReplacement(out, rule.replacement, base, { 0: rule.value, index, length: 1 });
            else out.add(rule.replacement);
        }
        last = index + rule.value.length;
        index = base.indexOf(rule.value, last);
    }
    out.add(base.slice(last));
    return { text: out.text(), found: true };
}

function regexOperation(base, rule, expression, allowUnsafeRegex) {
    const [source, flags] = expression;
    if (source.length > MAX_REGEX) return { code: 'regex-limit' };
    let regex;
    try {
        const mode = rule.type === 'insert' ? flags.replace('g', '') : (flags.includes('g') ? flags : flags + 'g');
        regex = new RegExp(source, mode);
    } catch { return { code: 'invalid-regex' }; }
    if (!allowUnsafeRegex && !simpleExpression(source, base.length)) return { code: 'regex-needs-worker' };
    let match = regex.exec(base);
    if (!match) return { found: false };
    if (rule.type === 'insert') return { text: insertAt(base, match.index, match[0].length, rule), found: true };
    const out = builder();
    let last = 0;
    while (match) {
        out.add(base.slice(last, match.index));
        if (rule.type === 'replace') appendReplacement(out, rule.replacement, base, match);
        last = match.index + match[0].length;
        if (!match[0].length) {
            const width = regex.unicode && base.codePointAt(regex.lastIndex) > 0xffff ? 2 : 1;
            regex.lastIndex += width;
        }
        match = regex.exec(base);
    }
    out.add(base.slice(last));
    return { text: out.text(), found: true };
}

function operation(base, rule, allowUnsafeRegex) {
    if (rule.type === 'append' || rule.type === 'prepend') {
        const out = builder();
        const pieces = rule.type === 'append' ? [base, '\n', rule.value] : [rule.value, '\n', base];
        pieces.forEach(piece => out.add(piece));
        return { text: out.text(), found: true };
    }
    const expression = rule.regex ? explicitRegex(rule.value) : null;
    return expression ? regexOperation(base, rule, expression, allowUnsafeRegex) : literalOperation(base, rule);
}

function prepare(base, config, scope, options) {
    const text = string(base);
    // The legacy implementation never treated a missing description as a new
    // persona. Keep the same rule, including no append to a genuinely empty base.
    if (!text) return { text, rules: [], issues: [] };
    const { rules, issues } = resolveTweaks(config, scope, options);
    if (text.length > MAX_BASE && rules.length) {
        issues.push({ code: 'description-limit', id: '', scope: '', label: '' });
        return { text, rules: [], issues };
    }
    const expand = typeof options.expand === 'function' ? options.expand : value => value;
    const prepared = [];
    for (const rule of rules) {
        try {
            const r = { ...rule };
            if (r.value.length > MAX_VALUE || r.replacement.length > MAX_VALUE) {
                issues.push(patchIssue(r, 'operation-limit'));
                continue;
            }
            if (r.type === 'append' || r.type === 'prepend') r.value = String(expand(r.value) ?? '');
            if (r.type === 'insert' || r.type === 'replace') r.replacement = String(expand(r.replacement) ?? '');
            if (r.value.length > MAX_VALUE || r.replacement.length > MAX_VALUE) {
                issues.push(patchIssue(r, 'operation-limit'));
                continue;
            }
            prepared.push(r);
        } catch { issues.push(patchIssue(rule, 'macro-failed')); }
    }
    return { text, rules: prepared, issues };
}

function run({ text, rules, issues }, allowUnsafeRegex = false) {
    const outputIssues = [...issues];
    let changes = 0;
    for (const rule of rules) {
        try {
            const result = operation(text, rule, allowUnsafeRegex);
            if (result.code) outputIssues.push(patchIssue(rule, result.code));
            else if (!result.found) outputIssues.push(patchIssue(rule, 'not-found'));
            else if (result.text !== text) { text = result.text; changes++; }
        } catch (error) {
            outputIssues.push(patchIssue(rule, error.tweakCode || 'operation-failed'));
        }
    }
    return { text, changes, issues: outputIssues };
}

export function applyPersonaTweaks(base, config, scope = {}, options = {}) {
    return run(prepare(base, config, scope, options));
}

function needsWorker(rule) {
    return rule.regex && rule.type !== 'append' && rule.type !== 'prepend' && !!explicitRegex(rule.value);
}

export async function applyPersonaTweaksAsync(base, config, scope = {}, options = {}) {
    const request = prepare(base, config, scope, options);
    if (!request.rules.some(needsWorker) || typeof Worker !== 'function') return run(request);
    const local = () => run(request);
    let worker;
    try { worker = new Worker(new URL(import.meta.url), { type: 'module' }); }
    catch { return local(); }
    const signal = options.signal;
    const result = await new Promise(resolve => {
        let done = false;
        const onAbort = () => finish({ aborted: true });
        const finish = value => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            worker.terminate();
            resolve(value);
        };
        const timer = setTimeout(() => finish({ timedOut: true }), REGEX_TIMEOUT);
        if (signal?.aborted) { onAbort(); return; }
        signal?.addEventListener('abort', onAbort, { once: true });
        worker.onmessage = ({ data }) => finish(data);
        worker.onerror = event => { event.preventDefault(); finish(null); };
        worker.onmessageerror = () => finish(null);
        try { worker.postMessage(request); }
        catch { finish(null); }
    });
    if (result?.aborted) return { text: request.text, changes: 0, issues: [] };
    if (!result?.timedOut) return result ?? local();
    const fallback = local();
    return {
        ...fallback,
        issues: fallback.issues.map(item => item.code === 'regex-needs-worker' ? { ...item, code: 'regex-timeout' } : item),
    };
}

if (typeof DedicatedWorkerGlobalScope !== 'undefined' && globalThis instanceof DedicatedWorkerGlobalScope) {
    globalThis.onmessage = event => { globalThis.postMessage(run(event.data, true)); };
}
