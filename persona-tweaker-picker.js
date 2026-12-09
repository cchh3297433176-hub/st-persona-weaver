// Search UI only. Identity is the native avatar key; labels and notes are never
// used as IDs or rendered as HTML. Only the current batch gets DOM or images.
const BATCH = 12;
const normalize = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase().trim();
const noteText = value => String(value ?? '').trim().replace(/\s+/g, ' ');
const shorten = (value, max) => value.length > max ? value.slice(0, max - 1) + '…' : value;
const sortNames = new Intl.Collator('zh-CN', { sensitivity:'base', numeric:true }).compare;
const ALL = { key:'all', id:'', name:'所有 User', note:'', group:'all' };
const PATHS = {
    avatar:'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    everyone:'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m10-13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm4 7a4 4 0 0 1 4 4v2M18 4a4 4 0 0 1 0 8',
    down:'m6 9 6 6 6-6',
    check:'m5 12 4 4L19 6',
    search:'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.35-4.35',
};
let sequence = 0;

export function buildPersonaChoices(personas, scope = {}, target = {}, originalTarget = target) {
    const people = new Map();
    for (const person of personas ?? []) {
        if (typeof person?.id !== 'string' || !person.id || people.has(person.id)) continue;
        people.set(person.id, {
            key:'id:'+person.id, id:person.id,
            name:typeof person.name === 'string' && person.name.trim() ? person.name.trim() : '未命名 User',
            note:typeof person.note === 'string' ? noteText(person.note) : '',
            avatarUrl:person.avatarUrl, group:person.id === scope.personaId ? 'current' : person.bound ? 'bound' : 'other',
        });
    }
    if (scope.personaId && !people.has(scope.personaId)) {
        people.set(scope.personaId, {
            key:'id:'+scope.personaId, id:scope.personaId, name:scope.personaName || '当前 User', note:'', group:'current',
        });
    }

    const current = people.get(scope.personaId);
    const bound = [...people.values()].filter(person => person.group === 'bound').sort((a,b) => sortNames(a.name,b.name));
    const other = [...people.values()].filter(person => person.group === 'other').sort((a,b) => sortNames(a.name,b.name));
    const old = [];
    const existing = originalTarget ?? target;
    if (existing.personaId && !people.has(existing.personaId)) {
        old.push({ key:'id:'+existing.personaId, id:existing.personaId,
            name:existing.persona || '未知 User', note:'', group:'old', legacy:true });
    } else if (!existing.personaId && existing.persona) {
        old.push({ key:'legacy', id:'', name:existing.persona, note:'', group:'old', legacy:true });
    }

    const ordered = [ALL, ...(current ? [current] : []), ...bound, ...other, ...old];
    const nameCounts = new Map();
    for (const user of people.values()) {
        const key = normalize(user.name);
        nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
    const nameIndex = new Map();
    const choices = ordered.map(item => {
        const name = normalize(item.name);
        const duplicate = !item.legacy && item.id && nameCounts.get(name) > 1;
        const count = duplicate ? (nameIndex.get(name) ?? 0) + 1 : 0;
        if (duplicate) nameIndex.set(name, count);
        return { ...item, search: name + ' ' + normalize(item.note),
            hint: count ? `同名 ${count}/${nameCounts.get(name)}` : '' };
    });
    const key = target.personaId ? 'id:'+target.personaId : target.persona ? 'legacy' : 'all';
    return { choices, selected:choices.find(item => item.key === key) ?? choices[0] };
}

function element(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
}

function icon(key) {
    const create = tag => document.createElementNS('http://www.w3.org/2000/svg', tag);
    const svg = create('svg'), path = create('path');
    for (const [name,value] of Object.entries({
        viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', 'stroke-width':'1.8',
        'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':'true',
    })) svg.setAttribute(name,value);
    path.setAttribute('d',PATHS[key]);svg.append(path);
    return svg;
}

function avatar(person) {
    const node = element('span','ptw-user-avatar');
    node.setAttribute('aria-hidden','true');
    node.append(icon(person.key === 'all' ? 'everyone' : 'avatar'));
    // Only first-party absolute-path thumbnails, never remote settings input.
    if (typeof person.avatarUrl === 'string' && person.avatarUrl.startsWith('/thumbnail?type=persona&')) {
        const img = element('img');
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error',() => img.remove(),{ once:true });
        img.src = person.avatarUrl;
        node.append(img);
    }
    return node;
}

function copy(person, summary = false) {
    const node = element('span','ptw-user-copy');
    node.append(element('strong','ptw-user-name',person.name));
    if (person.note) node.append(element('span','ptw-user-note',shorten(person.note,100)));
    else if (person.legacy) node.append(element('span','ptw-user-note','保留旧范围'));
    else if (summary && person.group === 'current') node.append(element('span','ptw-user-note','当前使用'));
    else if (summary && person.group === 'bound') node.append(element('span','ptw-user-note','已绑定'));
    return node;
}

const HEADINGS = { current:'当前使用', bound:'已绑定当前角色 / 群组', other:'其他 User', old:'旧规则范围' };

export function createPersonaPicker({ load, personas, scope, target, originalTarget, onSelect }) {
    const frame = element('div','ptw-field ptw-user-picker');
    const heading = element('span','ptw-user-caption','目标 User');
    const popup = element('div','ptw-user-popup');
    popup.id = 'ptw-user-picker-'+(++sequence);
    popup.hidden = true;
    const trigger = element('button','ptw-button ptw-user-trigger');
    trigger.type = 'button';
    trigger.setAttribute('aria-controls',popup.id);
    trigger.setAttribute('aria-expanded','false');

    const searchWrap = element('div','ptw-user-search');
    const search = element('input','ptw-input');
    search.type = 'search';
    search.autocomplete = 'off';
    search.spellcheck = false;
    search.placeholder = '搜索名称或备注';
    search.setAttribute('aria-label','搜索 User 名称或备注');
    searchWrap.append(icon('search'),search);

    const list = element('div','ptw-user-results');
    list.setAttribute('role','group');
    list.setAttribute('aria-label','可选 User');
    const status = element('span','ptw-sr-only');
    status.setAttribute('aria-live','polite');
    popup.append(searchWrap,list,status);
    frame.append(heading,trigger,popup);

    let model = null;
    const summary = personas?.find(person => person.id === target.personaId);
    let selected = target.personaId
        ? { key:'id:'+target.personaId, name:summary?.name || target.persona || '未知 User',
            note:'', group:target.personaId === scope.personaId ? 'current' : null, legacy:!summary }
        : target.persona ? { key:'legacy', name:target.persona, note:'', legacy:true } : ALL;
    let visible = BATCH;

    function showSelection() {
        trigger.replaceChildren(avatar(selected),copy(selected,true),icon('down'));
        trigger.setAttribute('aria-label','目标 User：'+selected.name);
    }
    function close(focus = false) {
        popup.hidden = true;
        trigger.setAttribute('aria-expanded','false');
        // Do not keep a hidden tree of thumbnails alive behind the form.
        list.replaceChildren();
        if (focus) trigger.focus();
    }
    function option(person) {
        const row = element('button','ptw-button ptw-user-choice');
        row.type = 'button';
        row.setAttribute('aria-pressed',String(selected.key === person.key));
        row.append(avatar(person),copy(person));
        if (person.hint) row.append(element('span','ptw-user-hint',person.hint));
        if (selected.key === person.key) row.append(icon('check'));
        row.addEventListener('click',() => {
            if (selected.key !== person.key) onSelect({ persona:person.key === 'all' ? '' : person.name, personaId:person.id });
            selected = person;
            showSelection();
            close(true);
        });
        return row;
    }
    function draw(scrollTop = 0) {
        const words = normalize(search.value).split(/\s+/).filter(Boolean);
        const results = model.choices.filter(user => user.key !== 'all' && words.every(word=>user.search.includes(word)));
        const primary = results.filter(user => user.group === 'current' || user.group === 'bound');
        const secondary = results.filter(user => user.group === 'other');
        const legacy = results.filter(user => user.group === 'old');
        const groups = [['current',primary.filter(x=>x.group==='current')],['bound',primary.filter(x=>x.group==='bound')],
            ['other',secondary],['old',legacy]];
        let budget = visible;
        const out = document.createDocumentFragment();
        out.append(option(model.choices[0]));
        for (const [group,items] of groups) {
            if (!items.length) continue;
            // An unresolved older target is always discoverable; it must not
            // be hidden behind dozens of valid current identities.
            const page = group === 'old' ? items : items.slice(0,budget);
            if (group !== 'old') budget = Math.max(0,budget-page.length);
            if (!page.length) continue;
            const label = element('div','ptw-user-group',HEADINGS[group]);
            out.append(label,...page.map(option));
        }
        if (results.length === 0) out.append(element('div','ptw-user-empty',words.length ? '未找到匹配的人设' : '没有可选的人设'));
        if (primary.length+secondary.length > visible) {
            const more = element('button','ptw-button ptw-quiet ptw-user-more',
                words.length ? '显示更多结果' : '显示更多 User');
            more.type = 'button';
            more.addEventListener('click',() => {
                const top = list.scrollTop;
                const count = list.querySelectorAll('.ptw-user-choice').length;
                const keyboard = document.activeElement === more;
                visible += BATCH;draw(top);
                if (keyboard) list.querySelectorAll('.ptw-user-choice')[count]?.focus();
            });
            out.append(more);
        }
        list.replaceChildren(out);
        list.scrollTop = scrollTop;
        status.textContent = words.length ? `找到 ${results.length} 个人设` : '';
    }
    trigger.addEventListener('click',event => {
        if (!popup.hidden) { close();return; }
        if (!model) {
            model = buildPersonaChoices(load(),scope,target,originalTarget);
            selected = model.selected;
            showSelection();
        }
        popup.hidden = false;
        trigger.setAttribute('aria-expanded','true');
        search.value = '';
        visible = BATCH;
        draw();
        if (event.detail === 0) search.focus();
    });
    frame.addEventListener('keydown',event => {
        if (!popup.hidden && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close(true);
        }
        if (popup.hidden) return;
        if (event.target === search && ['Enter','ArrowDown'].includes(event.key) && !event.isComposing) {
            event.preventDefault(); // Do not accidentally submit the patch form.
            const options = list.querySelectorAll('.ptw-user-choice');
            const match = search.value.trim() && options.length > 1 ? options[1] : options[0];
            match?.focus();
        } else if (['ArrowDown','ArrowUp'].includes(event.key) && list.contains(event.target)) {
            const rows = [...list.querySelectorAll('button')];
            const index = rows.indexOf(event.target);
            if (index < 0) return;
            event.preventDefault();
            if (event.key === 'ArrowUp' && index === 0) search.focus();
            else rows[index + (event.key === 'ArrowUp' ? -1 : 1)]?.focus();
        }
    });
    search.addEventListener('input',() => { visible = BATCH;draw(); });
    // Build the closed trigger from the cheap list already available to the
    // editor; defer native remarks, binding reads and avatars until opening.
    showSelection();
    return frame;
}
