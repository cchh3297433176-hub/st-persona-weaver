import { applyPersonaTweaksAsync } from './persona-tweaker-core.js';
import { createPersonaPicker } from './persona-tweaker-picker.js';
import { readBinding, makePersonaPatch, parsePersonaTweakerImport } from './persona-tweaker-store.js';

const OPS = [['append','追加'],['prepend','前置'],['insert','锚点插入'],['delete','删除匹配'],['replace','替换匹配']];
const TABS = [['entity','角色 / 群组'],['chat','当前存档'],['library','条目库'],['preview','预览'],['backup','迁移与备份']];
const textFor = (pairs,key) => pairs.find(([id])=>id===key)?.[1] ?? key;
const matchesOp = type => ['insert','delete','replace'].includes(type);
const uuid = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n=>n.toString(16).padStart(8,'0')).join('');
const copy = value => structuredClone(value);
const short = (value,max=80) => String(value ?? '').slice(0,max);
const glyphs = {
    close:'M6 6l12 12M18 6 6 18', up:'m6 14 6-6 6 6', down:'m6 10 6 6 6-6',
    plus:'M5 12h14m-7-7v14', edit:'M4 20l4-1L20 7l-3-3L5 16l-1 4zM14 7l3 3',
    check:'m5 12 4 4L19 6', swap:'M4 8h15m-4-4 4 4-4 4m5 4H5m4-4-4 4 4 4',
    library:'M4 4h4v16H4zm4 0h4v16H8zm4 2 4-1 4 14-4 1z',
};
function glyph(name) {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('fill','none');
    svg.setAttribute('stroke','currentColor');
    svg.setAttribute('stroke-width','1.8');
    svg.setAttribute('stroke-linecap','round');
    svg.setAttribute('stroke-linejoin','round');
    svg.setAttribute('aria-hidden','true');
    const line=document.createElementNS('http://www.w3.org/2000/svg','path');
    line.setAttribute('d',glyphs[name]);
    svg.append(line);return svg;
}
function el(tag, cls, label) {
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(label!=null)node.textContent=label;
    return node;
}
function button(name, run, {icon,quiet=false,primary=false,only=false,disabled=false}={}) {
    const b=el('button',['ptw-button',quiet?'ptw-quiet':'',primary?'ptw-primary':''].join(' '));
    b.type='button';b.disabled=disabled;
    if(icon)b.append(glyph(icon));
    if(only){b.title=name;b.setAttribute('aria-label',name);}
    else b.append(document.createTextNode(name));
    if(run)b.addEventListener('click',run);
    return b;
}
function field(label,input) {
    const node=el('label','ptw-field');
    node.append(el('span','',label),input);
    return node;
}
function input(text,value='',type='text') {
    const control=el('input','ptw-input');
    control.type=type;control.value=value;
    control.setAttribute('aria-label',text);
    return control;
}
function area(label,value='') {
    const control=el('textarea','ptw-input ptw-area');
    control.setAttribute('aria-label',label);control.value=value;control.rows=4;
    return control;
}
function select(label,items,value) {
    const control=el('select','ptw-input');
    control.setAttribute('aria-label',label);
    for(const [k,v] of items) {
        const option=el('option','',v);option.value=k;control.append(option);
    }
    control.value=value;
    return control;
}
function toggle(label,checked,action,disabled=false) {
    const node=el('label','ptw-switch');
    const control=input(label,'','checkbox');
    control.className='ptw-toggle';control.checked=Boolean(checked);control.disabled=disabled;
    if(action)control.addEventListener('change',()=>action(control.checked,control));
    const track=el('span','ptw-track');track.setAttribute('aria-hidden','true');
    node.append(control,track,el('span','ptw-switch-label',label));return node;
}
function heading(title,subtitle) {
    const node=el('div','ptw-section-title');
    node.append(el('h2','',title));
    if(subtitle)node.append(el('p','ptw-muted',subtitle));
    return node;
}
function lightTheme() {
    const css=getComputedStyle(document.body);
    const source=(css.getPropertyValue('--SmartThemeBlurTintColor') || css.backgroundColor).trim();
    const rgb=source.match(/^rgba?\(\s*(\d+(?:\.\d+)?)[, ]+\s*(\d+(?:\.\d+)?)[, ]+\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*([\d.]+)%?)?\s*\)$/i);
    return rgb && (rgb[4]===undefined || Number(rgb[4])>0)
        ? (+rgb[1]*.2126 + +rgb[2]*.7152 + +rgb[3]*.0722)>127
        : !matchMedia('(prefers-color-scheme: dark)').matches;
}
let activeEditor;

// Called on demand from either existing Persona Weaver entry point; native dialog
// works over SillyTavern popups without changing their backing DOM or styles.
export async function openPersonaTweaker({adapter=null,tab:initial='entity'}={}) {
    if(activeEditor?.open) return activeEditor;
    const opener=document.activeElement;
    const dialog=el('dialog','ptw-dialog');
    dialog.dataset.theme=lightTheme()?'light':'dark';
    dialog.setAttribute('aria-labelledby','ptw-title');
    const header=el('header','ptw-header');
    const left=el('div','ptw-title-wrap');
    const title=el('h1','','人设微调');title.id='ptw-title';
    left.append(el('small','ptw-overline','PERSONA WEAVER'),title);
    const contextLabel=el('p','ptw-context','正在读取当前人设');
    left.append(contextLabel);
    const close=button('关闭人设微调',()=>requestClose(),{icon:'close',only:true});
    header.append(left,close);
    const nav=el('nav','ptw-tabs');nav.setAttribute('aria-label','人设微调功能');
    const tabs=new Map(TABS.map(([id,label])=>[id,button(label,()=>setTab(id),{quiet:true})]));
    nav.append(...tabs.values());
    const root=el('main','ptw-body');
    const status=el('p','ptw-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    const footer=el('footer','ptw-footer');
    footer.append(status);
    const frame=el('div','ptw-frame');
    frame.append(header,nav,root,footer);
    dialog.append(frame);
    document.body.append(dialog);
    activeEditor=dialog;
    dialog.showModal();
    const life=new AbortController();
    dialog.addEventListener('cancel',event=>{event.preventDefault();requestClose();});
    dialog.addEventListener('close',()=>{
        life.abort();dialog.remove();
        if(activeEditor===dialog){activeEditor=null;opener?.focus?.();}
    },{once:true});

    let store, contextInfo, contextKey, snapshot=null, libraryMap=new Map(), tab=tabs.has(initial)?initial:'entity', busy=false;
    let editor=null, picker=null, importReview=null, epoch=0, stale=false, libraryQuery='', previewAbort=null;
    let switchControl=null, switchStatus=null, hadSwitch=false, wasPending=false, submittedEditor=null, submittedRevision=0;
    life.signal.addEventListener('abort',()=>previewAbort?.abort());
    document.addEventListener('persona-tweaker:context-changed',()=>{
        if(!adapter||!contextInfo||busy)return;
        void demandCurrent().catch(error=>{if(dialog.isConnected){text(error.message,'error');render();}});
    },{signal:life.signal});
    text('加载中…');
    try {
        if(!adapter) {
            const runtime=await import('./persona-tweaker-runtime.js');
            adapter = runtime.personaTweakerAdapter ?? {
                store:runtime.getPersonaTweakerStore?.(),
                context:runtime.getPersonaTweakerRuntimeContext,
                preview:runtime.previewPersonaTweaker,
            };
        }
        store=adapter.store;
        if(!store?.get || !adapter.context)throw new Error('未能连接人设微调的数据层。');
        await readContext();
        if(dialog.open){
            const unsubscribe=store.subscribePersistence?.(refreshPersistence);
            if(unsubscribe)life.signal.addEventListener('abort',unsubscribe,{once:true});
            text('');render();refreshPersistence(store.getPersistence?.());
        }
    } catch(error) { if(dialog.isConnected){text(error.message,'error');root.replaceChildren(heading('无法打开人设微调','请关闭后重试。'));} }
    return dialog;

    function text(message,type='') {status.textContent=message;status.dataset.type=type;}
    function requestClose() {
        if(editor?.dirty&&(editor!==submittedEditor||(editor.revision??0)!==submittedRevision)&&!confirm('放弃未保存的补丁修改？'))return;
        dialog.close();
    }
    function available(level) {
        const scope=contextInfo?.scope;
        return level==='chat'?Boolean(scope?.chatKey):Boolean(scope?.entityKind&&scope?.entityKey);
    }
    function read() {return snapshot ?? store.get();}
    function binding(level) {return readBinding(read().data,contextInfo.scope,level)??[];}
    function rows(level) {
        const data=binding(level);
        return Array.isArray(data)?data:(data.patches??[]);
    }
    function identity(scope) {
        return JSON.stringify([scope?.entityKind,scope?.entityKey,scope?.chatKey,scope?.personaId,scope?.personaName]);
    }
    async function readContext() {
        const result=await adapter.context();
        contextInfo=result.scope ? result : {...result,scope:result};
        contextKey=identity(contextInfo.scope);
        stale=false;
        const scope=contextInfo.scope;
        contextLabel.textContent=[scope.entityName??contextInfo.entityName,scope.personaName&&'User · '+scope.personaName].filter(Boolean).join('  /  ')||'尚未打开角色';
    }
    async function demandCurrent() {
        const now=adapter.getScope ? await adapter.getScope() : await adapter.context();
        if(identity(now.scope??now)!==contextKey) {
            stale=true;
            throw new Error('角色、聊天或 User 已切换，请重新载入再修改。');
        }
    }
    function setTab(next) {
        if(!tabs.has(next)||tab===next)return;
        if(editor?.dirty&&(editor!==submittedEditor||(editor.revision??0)!==submittedRevision)&&!confirm('放弃未保存的补丁修改？'))return;
        tab=next;editor=null;picker=null;importReview=null;render();
    }
    function render({keepScroll=false}={}) {
        if(!store||!contextInfo||!dialog.open)return;
        epoch++;
        snapshot=store.get();
        libraryMap=new Map((snapshot.data?.library??[]).map(item=>[item.id,item]));
        previewAbort?.abort();
        const y=keepScroll?root.scrollTop:0;
        switchControl=null;switchStatus=null;
        root.replaceChildren();
        for(const [id,b] of tabs) b.setAttribute('aria-current',id===tab?'page':'false');
        if(stale) {
            const reload=button('重新载入当前范围',async()=>{
                if(editor?.dirty&&!confirm('放弃当前草稿？'))return;
                try {await readContext();editor=null;picker=null;render();text('已切换到新的上下文。');}catch(error){text(error.message,'error');}
            });
            root.append(reload);
        }
        if(editor){renderEditor();return;}
        if(picker){renderPicker();return;}
        if(tab==='entity'||tab==='chat') {root.append(renderMainSwitch());renderBindings(tab);}
        if(tab==='library') renderLibrary();
        if(tab==='preview') void renderPreview(epoch);
        if(tab==='backup') renderBackup();
        root.scrollTop=y;
    }
    async function work(run,success,{scoped=false,rerender=true,post}={}) {
        const saving=store.getPersistence?.();
        if(busy||saving?.pending||saving?.uncertain) {
            text(saving?.lastError||'还有修改在保存，请稍后再操作。',saving?.uncertain?'error':'');
            return false;
        }
        busy=true;
        const before=contextKey, view=[tab,editor,picker,importReview];
        submittedEditor=editor;submittedRevision=editor?.revision??0;
        const sameView=()=>before===contextKey&&view[0]===tab&&view[1]===editor&&view[2]===picker&&view[3]===importReview;
        try {
            if(scoped) {
                await demandCurrent();
                if(!dialog.open||!sameView())return false;
            }
            const result=await run();
            if(!dialog.open)return true;
            if(post&&sameView())post(result);
            if(rerender&&(!editor&&!picker&&!importReview||sameView()))render({keepScroll:before===contextKey});
            if(success)text(typeof success==='function'?success(result):success,'success');
            return true;
        } catch(error) {
            if(!dialog.open)return false;
            if(stale||!sameView()&&!editor&&!picker&&!importReview)render({keepScroll:true});
            text(error?.message || '操作失败，数据未更新。','error');
            return false;
        } finally {busy=false;submittedEditor=null;}
    }
    function data(){return read().data;}
    function libraries(){return data().library??[];}
    function choice(bound){return bound?.source==='library'?libraryMap.get(bound.entry_id):null;}
    function patchOf(bound){return bound?.source==='inline'?bound.patch:choice(bound)?.patch;}
    function nameOf(bound) {
        const patch=patchOf(bound);
        return choice(bound)?.name || patch?.label || (patch ? textFor(OPS,patch.type) : '未找到的条目库引用');
    }
    function targetName(bound){
        const roster=contextInfo.personas??[];
        if(bound?.personaId) {
            const match=roster.find(x=>x.id===bound.personaId);
            return match?'仅 '+match.name:'未识别 User · '+(bound.persona||'已有范围');
        }
        if(!bound?.persona)return '所有 User';
        const matches=roster.filter(x=>x.name===bound.persona);
        return matches.length===1?'仅 '+bound.persona:'未识别 User · '+bound.persona;
    }
    function active(bound){return bound?.source==='library'?bound.enabled!==false:bound?.patch?.enabled!==false;}

    async function update(level,operation,success) {
        return work(()=>store.updateBinding(contextInfo.scope,level,operation),success,{scoped:true});
    }
    function moveRow(list,from,to) {
        if(from<0)throw new Error('补丁已经变更，请重新打开。');
        if(to<0||to>=list.length||from===to)return;
        list.splice(to,0,...list.splice(from,1));
    }
    function renderBindings(level) {
        const scope=contextInfo.scope;
        const isGroup=scope.entityKind==='groups';
        const title=level==='chat'?'当前存档':isGroup?'群组补丁':'角色补丁';
        const tip=level==='chat'?'只在当前存档使用，在角色或群组补丁之后运行。':'这个'+(isGroup?'群组':'角色')+'的所有聊天优先运行这些补丁。';
        const toolbar=el('div','ptw-section-head');
        toolbar.append(heading(title,tip));
        if(available(level)) {
            const add=el('div','ptw-actions');
            add.append(button('添加补丁',()=>beginInline(level),{icon:'plus',primary:true}),button('从库中选',()=>{picker={level,choice:'',query:''};render();},{icon:'library'}));
            toolbar.append(add);
        }
        root.append(toolbar);
        if(!available(level)){root.append(el('div','ptw-empty','请先打开对应的角色、群组或聊天存档。'));return;}
        if(level==='chat')renderBranch();
        const items=rows(level);
        const board=el('ol','ptw-list');
        items.forEach((bound,index)=>board.append(bindingRow(level,bound,index,items.length)));
        if(!items.length)board.append(el('li','ptw-empty','还没有补丁。添加一条，或从条目库复用。'));
        root.append(board);
    }
    function bindingRow(level,bound,index,total) {
        const row=el('li','ptw-row');
        const patch=patchOf(bound);
        const name=nameOf(bound);
        const find=list=>list.findIndex(x=>x.id===bound.id);
        const title=el('div','ptw-row-title');
        title.append(el('span','ptw-number',String(index+1).padStart(2,'0')),el('strong','',name));
        const meta=el('p','ptw-muted ptw-row-meta',[
            patch ? textFor(OPS,patch.type) : '引用失效',
            bound.source==='library'?(patch?.enabled===false?'库条目已停用':'条目库链接'):'独立补丁',
            targetName(bound),
            patch?.use_regex?'正则':'文本',
        ].join(' · '));
        const overview=el('div','ptw-row-copy');overview.append(title,meta);
        const controls=el('div','ptw-row-controls');
        controls.append(toggle('启用 '+short(name),active(bound),async(enabled,control)=>{
            const changed=await update(level,list=>{
                const item=list[find(list)];
                if(!item)throw new Error('补丁已变更，请重新打开。');
                if(bound.source==='library')item.enabled=enabled;else item.patch.enabled=enabled;
            },enabled?'补丁已启用。':'补丁已停用。');
            if(changed===false)control.checked=!enabled;
        },!patch),
        button('编辑 '+short(name),()=>{editor={level,index,bound:copy(bound),originalTarget:{persona:bound.persona,personaId:bound.personaId},dirty:false};render();},{icon:'edit',only:true}),
        button('上移 '+short(name),()=>update(level,list=>moveRow(list,find(list),find(list)-1),'顺序已保存。'),{icon:'up',only:true,disabled:index===0}),
        button('下移 '+short(name),()=>update(level,list=>moveRow(list,find(list),find(list)+1),'顺序已保存。'),{icon:'down',only:true,disabled:index===total-1}));
        const options=el('details','ptw-row-options');
        const summary=el('summary','','更多');
        options.append(summary);
        const menu=el('div','ptw-actions');
        menu.append(button(level==='chat'?'移到角色 / 群组':'移到当前存档',()=>transfer(level,index),{icon:'swap',disabled:!available(level==='chat'?'entity':'chat')}),
            button('保存到条目库',()=>beginLibrary(patch,name),{disabled:!patch||bound.source==='library'}),
            button('删除补丁',()=>{if(confirm('删除这条补丁？不会删除原人设。'))void update(level,list=>{const at=find(list);if(at<0)throw new Error('补丁已不存在。');list.splice(at,1);},'补丁已删除。');}));
        options.append(menu);row.append(overview,controls,options);
        return row;
    }
    function transfer(level,index) {
        const target=level==='chat'?'entity':'chat';
        if(!available(target))return;
        const record=rows(level)[index];
        if(record) void work(()=>store.transferBinding(contextInfo.scope,level,record.id),
            target==='chat'?'已移到当前存档。':'已移到角色 / 群组。',{scoped:true});
    }
    function renderBranch() {
        const parent=contextInfo.mainChatId??contextInfo.parentChatId??contextInfo.parentChat;
        if(!parent||typeof store.branchInfo!=='function')return;
        const branch=store.branchInfo(contextInfo.scope,parent);
        if(!branch?.needsChoice)return;
        const row=el('div','ptw-notice');
        const actions=el('div','ptw-actions');
        row.append(el('p','', '这是分支存档。来源存档有 '+branch.sourceCount+' 条存档补丁。'));
        actions.append(button('继承旧存档补丁',()=>work(()=>store.setBranch(contextInfo.scope,parent,'inherit'),'已复制母存档补丁。',{scoped:true}),{primary:true}),
            button('不继承',()=>work(()=>store.setBranch(contextInfo.scope,parent,'skip'),'这个分支保持独立。',{scoped:true})));
        row.append(actions);root.append(row);
    }
    function beginInline(level) {
        editor={level,index:null,bound:{id:uuid(),source:'inline',patch:makePersonaPatch(),persona:'',personaId:''},dirty:false};
        render();
    }
    function beginLibrary(patch=null,name='') {
        editor={level:'library',index:null,library:{id:uuid(),name,description:'',patch:patch?{...copy(patch),id:uuid()}:makePersonaPatch()},dirty:false};
        render();
    }
    function renderEditor() {
        const editing=editor;
        const library=editing.level==='library';
        const link=!library&&editing.bound.source==='library';
        const card=library?editing.library:editing.bound;
        const patch=library?card.patch:link?choice(card)?.patch:card.patch;
        const form=el('form','ptw-editor');
        const top=el('div','ptw-section-head');
        top.append(heading(editing.index==null?'新建'+(library?'条目':'补丁'):'编辑'+(library?'条目':'补丁'),link?'正文和操作在条目库维护。':null));
        top.append(button('返回列表',()=>{if(!editing.dirty||confirm('放弃未保存的修改？')){editor=null;render();}},{quiet:true}));
        form.append(top);
        const fields=el('div','ptw-fields');
        const dirty=()=>{editing.dirty=true;editing.revision=(editing.revision??0)+1;};
        const monitor=(control,handler,event='input')=>control.addEventListener(event,()=>{handler(control);dirty();});
        if(library) {
            const name=input('条目名称',card.name);name.maxLength=160;name.required=true;
            monitor(name,c=>card.name=c.value);
            const memo=input('说明（可选）',card.description);memo.maxLength=500;
            monitor(memo,c=>card.description=c.value);
            fields.append(field('条目名称',name),field('说明（可选）',memo));
        }
        if(!library){
            const roster=contextInfo.personas??[];
            const target=createPersonaPicker({
                load:()=>adapter.getPersonas?.()??roster,personas:roster,
                scope:contextInfo.scope,target:card,originalTarget:editing.originalTarget,
                onSelect:({persona,personaId})=>{card.persona=persona;card.personaId=personaId;dirty();},
            });
            fields.append(target);
        }
        form.append(fields);
        if(patch&&!link) {
            const options=el('div','ptw-fields');
            const name=input('补丁标签',patch.label||'');name.maxLength=160;
            monitor(name,c=>patch.label=c.value);
            const kind=select('补丁操作',OPS,patch.type);
            monitor(kind,c=>{patch.type=c.value;if(!matchesOp(c.value))patch.use_regex=false;render();},'change');
            options.append(field('补丁标签（可选）',name),field('操作',kind));
            if(patch.type==='insert'){
                const place=select('插入位置',[['before','锚点之前'],['after','锚点之后']],patch.position||'after');
                monitor(place,c=>patch.position=c.value,'change');options.append(field('插入位置',place));
            }
            form.append(options);
            const switches=el('div','ptw-actions');
            switches.append(toggle('启用',patch.enabled!==false,value=>{patch.enabled=value;dirty();}));
            if(matchesOp(patch.type))switches.append(toggle('使用正则',Boolean(patch.use_regex),value=>{patch.use_regex=value;dirty();render();}));
            form.append(switches);
            const label=patch.type==='insert'?'锚点':matchesOp(patch.type)?'匹配内容':'补丁正文';
            const value=area(label,patch.value||'');
            value.required=true;value.maxLength=100000;
            if(patch.use_regex) value.placeholder='例如 /某段文字/gi；未加 /…/ 的按字面匹配';
            monitor(value,c=>patch.value=c.value);
            form.append(field(label,value));
            if(patch.type==='replace'||patch.type==='insert'){
                const label=patch.type==='insert'?'插入文本':'替换为';
                const replacement=area(label,patch.replacement||'');
                replacement.required=patch.type==='insert';replacement.maxLength=100000;
                monitor(replacement,c=>patch.replacement=c.value);
                form.append(field(label,replacement));
            }
        } else if(link) form.append(toggle('启用此链接',card.enabled!==false,value=>{card.enabled=value;dirty();}));
        const controls=el('div','ptw-actions');
        const save=button(library?'保存条目':'保存补丁',null,{icon:'check',primary:true,disabled:stale});save.type='submit';
        controls.append(save);form.append(controls);
        form.addEventListener('submit',event=>{
            event.preventDefault();
            if(stale)return;
            if(library&&!card.name.trim()){text('条目名称不能为空。','error');return;}
            if(!link&&!patch.value.trim()){text('请填写补丁正文或匹配内容。','error');return;}
            const submitted=copy(card);
            const success=library?'条目已保存。':'补丁已保存。';
            const revision=editing.revision??0;
            const finish=()=>{if((editing.revision??0)===revision)editor=null;};
            if(library)void work(()=>store.mutate(next=>{
                const index=next.library.findIndex(item=>item.id===card.id);
                if(editing.index!==null&&index<0)throw new Error('条目已不存在。');
                if(index<0)next.library.push(submitted);else next.library[index]=submitted;
            }),success,{post:finish});
            else void work(()=>store.updateBinding(contextInfo.scope,editing.level,list=>{
                const index=list.findIndex(item=>item.id===card.id);
                if(editing.index!==null&&index<0)throw new Error('补丁已不存在。');
                if(index<0)list.push(submitted);else list[index]=submitted;
            }),success,{scoped:true,post:finish});
        });
        root.append(form);
    }
    function renderPicker() {
        const state=picker;
        const top=el('div','ptw-section-head');
        top.append(heading('从条目库选','可以建立共享链接，也可以复制成独立补丁。'),
            button('返回补丁',()=>{picker=null;render();},{quiet:true}));
        const q=input('搜索条目库',state.query,'search');
        q.placeholder='搜索名称或说明';
        const list=el('div','ptw-picker-list');
        function setup(){
            list.replaceChildren();
            const term=state.query.trim().toLocaleLowerCase();
            for(const item of libraries().filter(item=>!term||(item.name+' '+item.description).toLocaleLowerCase().includes(term))){
                const row=el('label','ptw-pick');
                const radio=input('选择 '+short(item.name),item.id,'radio');
                radio.name='ptw-library-choice';radio.checked=state.choice===item.id;
                radio.addEventListener('change',()=>{state.choice=item.id;link.disabled=independent.disabled=false;});
                row.append(radio,el('span','',item.name),el('small','ptw-muted',textFor(OPS,item.patch.type)));list.append(row);
            }
            if(!list.childElementCount)list.append(el('div','ptw-empty','没有符合条件的条目。'));
        }
        q.addEventListener('input',()=>{state.query=q.value;setup();});
        const controls=el('div','ptw-actions');
        const choose=asLink=>{
            const item=libraries().find(x=>x.id===state.choice);
            if(!item)return;
            const bound=asLink?{id:uuid(),source:'library',entry_id:item.id,enabled:true,persona:''}:{id:uuid(),source:'inline',patch:{...copy(item.patch),id:uuid()},persona:''};
            void work(()=>store.updateBinding(contextInfo.scope,state.level,list=>{list.push(bound);}),asLink?'已添加库条目链接。':'已复制独立补丁。',{scoped:true,post:()=>picker=null});
        };
        const link=button('添加链接',()=>choose(true),{primary:true,disabled:!state.choice});
        const independent=button('复制为独立补丁',()=>choose(false),{disabled:!state.choice});
        controls.append(link,independent);setup();
        root.append(top,q,list,controls);
    }
    function renderLibrary() {
        const top=el('div','ptw-section-head');
        top.append(heading('条目库','复用同一份补丁；编辑库条目会更新所有指向它的链接。'),
            button('新建库条目',()=>beginLibrary(),{icon:'plus',primary:true}));
        const query=input('搜索条目库',libraryQuery,'search');query.placeholder='搜索名称、说明或正文';
        const list=el('div','ptw-list');
        function draw() {
            list.replaceChildren();
            const key=libraryQuery.trim().toLocaleLowerCase();
            for(const [index,item] of libraries().entries()){
                if(key&&![item.name,item.description,item.patch.value].some(x=>String(x??'').toLocaleLowerCase().includes(key)))continue;
                const row=el('article','ptw-library-row');
                const info=el('div','ptw-row-copy');
                info.append(el('strong','',item.name||'未命名'),el('p','ptw-muted',textFor(OPS,item.patch.type)+(item.description?' · '+item.description:'')));
                const controls=el('div','ptw-actions');
                controls.append(toggle('启用库条目 '+short(item.name),item.patch.enabled!==false,async(enabled,control)=>{
                    if(!await work(()=>store.mutate(next=>{const row=next.library.find(x=>x.id===item.id);if(row)row.patch.enabled=enabled;}),'已更新库条目状态。'))
                        control.checked=!enabled;
                }),button('编辑 '+short(item.name),()=>{editor={level:'library',index,library:copy(item),dirty:false};render();},{icon:'edit',only:true}),
                button('删除库条目',()=>{
                    const bindings=['characters','groups','chats'].flatMap(scope=>Object.values(data()[scope]??{}).flatMap(x=>x.patches??[]));
                    const count=bindings.filter(x=>x.source==='library'&&x.entry_id===item.id).length;
                    const ask=count?'此条目有 '+count+' 个链接。删除库条目时会同时移除这些链接；独立补丁不受影响。确定？':'删除库条目「'+item.name+'」？';
                    if(!confirm(ask))return;
                    void work(()=>store.mutate(next=>{
                        next.library=next.library.filter(x=>x.id!==item.id);
                        for(const scope of ['characters','groups','chats'])
                            for(const bound of Object.values(next[scope]??{}))
                                bound.patches=bound.patches.filter(x=>!(x.source==='library'&&x.entry_id===item.id));
                    }),'库条目已删除。');
                }));
                row.append(info,controls);list.append(row);
            }
            if(!list.childElementCount)list.append(el('div','ptw-empty','还没有匹配的库条目。'));
        }
        query.addEventListener('input',()=>{libraryQuery=query.value;draw();});
        root.append(top,query,list);draw();
    }
    function refreshPersistence(state, {announce=true}={}) {
        if(!dialog.open||!state)return;
        const settled=hadSwitch&&!state.switchPending;
        const finished=wasPending&&!state.pending;
        hadSwitch=state.switchPending;wasPending=state.pending;
        const enabled=state.switchPending?state.intended:(store.getEnabled?.()??read().enabled);
        if(switchControl) {
            switchControl.checked=enabled;
            switchControl.disabled=state.pending||state.uncertain;
            switchStatus.textContent=state.switchPending
                ? ({queued:'等待保存…',native:'保存中…','native-slow':'服务器未返回，可先关闭',verify:'正在核对…'}[state.phase]??'保存中…')
                : state.uncertain?'请刷新核对':enabled?'已开启':'已关闭';
        }
        if(!announce)return;
        if(state.switchPending) {
            text(state.phase==='native-slow'?'保存还在等待服务器，关闭这个窗口也能继续。':'正在保存发送时微调设置…');
        } else if(state.lastError) {
            text(state.lastError,'error');
        } else if(settled) {
            text(enabled?'发送时微调已启用。':'发送时微调已停用，补丁仍保留。','success');
        } else if(state.pending && !busy) {
            text('上一次修改还在保存，可以先查看其他标签页。');
        } else if(!state.pending && !busy && status.textContent==='上一次修改还在保存，可以先查看其他标签页。') {
            text('保存已完成。','success');
        }
        if((settled&&tab==='preview'||finished&&!settled&&!busy)&&!editor&&!picker&&!importReview)render({keepScroll:true});
    }
    function renderMainSwitch() {
        const row=el('div','ptw-global');
        const control=toggle('启用发送时微调',read().enabled,async(value)=>{
            try { await store.setEnabled(value); }
            catch (error) {
                if(!dialog.open)return;
                refreshPersistence(store.getPersistence?.());
                text(error?.message||'发送开关未能保存。','error');
            }
        });
        switchControl=control.querySelector('input');
        switchStatus=el('span','ptw-muted');
        row.append(control,switchStatus);
        refreshPersistence(store.getPersistence?.(),{announce:false});
        return row;
    }
    async function renderPreview(revision) {
        const preview=previewAbort=new AbortController();
        const panel=el('section','ptw-preview');
        const top=el('div','ptw-section-head');
        top.append(heading('发送前预览','以当前 User 人设和补丁顺序为基础；不请求 AI，也不更新原人设。'),
            button('重新计算',async()=>{try{await readContext();render();}catch(error){text(error.message,'error');}},{quiet:true}));
        panel.append(top,el('p','ptw-notice','正在计算补丁…'));root.append(panel);
        try {
            const config=read();
            const base=contextInfo.baseText??'';
            const transformed=adapter.preview ? await adapter.preview({config,scope:contextInfo.scope,base,signal:preview.signal}) :
                await applyPersonaTweaksAsync(base,config,contextInfo.scope,{signal:preview.signal});
            if(revision!==epoch||!panel.isConnected)return;
            panel.lastChild.remove();
            if(contextInfo.legacyActive)panel.append(el('p','ptw-notice','旧脚本仍开启；这里只看新配置的效果，不代表实际发送。'));
            if(!config.enabled)panel.append(el('p','ptw-notice','功能已停用。当前不会改变发送的人设。'));
            for(const item of transformed.issues??[]) {
                const codes={'invalid-regex':'正则无效','not-found':'没有匹配','result-limit':'结果过长','regex-timeout':'正则超时','regex-needs-worker':'复杂正则已跳过','missing-library':'库引用缺失','ambiguous-library':'库引用不确定','macro-failed':'变量解析失败','operation-limit':'单次操作超限','description-limit':'人设长度超限','rule-limit':'补丁数过多'};
                panel.append(el('p','ptw-warn',[item.label,codes[item.code]||'此操作未生效'].filter(Boolean).join(' · ')));
            }
            const count=Array.isArray(transformed.changes)?transformed.changes.length:Number(transformed.changes)||0;
            panel.append(el('p','ptw-muted',count+' 项补丁产生变化'));
            const traces=el('div','ptw-preview-columns');
            let start=0,end=0;
            const out=transformed.text??base;
            while(start<base.length&&start<out.length&&base[start]===out[start])start++;
            while(end<base.length-start&&end<out.length-start&&base[base.length-end-1]===out[out.length-end-1])end++;
            for(const [key,value] of [['原人设',base],['应用后',out]]){
                const section=el('section','ptw-diff');
                const view=el('pre','','');view.tabIndex=0;view.setAttribute('aria-label',key+'正文');
                if(start+end>=value.length)view.textContent=value||'（空）';
                else view.append(document.createTextNode(value.slice(0,start)),el('mark','ptw-change',value.slice(start,value.length-end)),document.createTextNode(value.slice(value.length-end)));
                section.append(el('h3','',key),view);traces.append(section);
            }
            panel.append(traces);
            const status=contextInfo.lastStatus??contextInfo.status;
            if(status?.at||typeof status?.state==='string') panel.append(el('p','ptw-muted','最近运行结果已记录；预览不保证其他扩展不会在后续阶段修改发送文本。'));
        } catch(error) { if(!preview.signal.aborted&&revision===epoch&&panel.isConnected)panel.lastChild.textContent=error.message; }
    }
    function reportCounts(payload) {
        const kind=payload.kind??'full';
        const config=payload.data??payload;
        if(kind==='library')return {entries:config.length,bindings:0};
        return {
            entries:config.library?.length??0,
            bindings:['characters','groups','chats'].reduce((count,key)=>count+Object.values(config[key]??{}).reduce((sum,b)=>sum+(b.patches?.length??0),0),0),
        };
    }
    function download(kind) {
        try {
            const blob=new Blob([JSON.stringify(store.export(kind),null,2)],{type:'application/json'});
            const uri=URL.createObjectURL(blob);
            const a=el('a');a.href=uri;a.download='persona-tweaker-'+kind+'-'+new Date().toISOString().slice(0,10)+'.json';
            a.click();setTimeout(()=>URL.revokeObjectURL(uri),1000);
            text('已生成下载文件。','success');
        } catch(error){text(error.message,'error');}
    }
    function renderBackup() {
        const envelope=read();
        const top=el('div','ptw-section-head');
        top.append(heading('迁移与备份','导出的 JSON 包含补丁正文。请像原人设一样妥善保管。'));
        root.append(top);
        const files=el('section','ptw-pane');
        files.append(el('h3','','JSON 文件'));
        const fileActions=el('div','ptw-actions');
        const picker=input('选择 JSON 文件','','file');
        picker.accept='.json,application/json';picker.hidden=true;
        fileActions.append(button('导出全部配置',()=>download('full')),
            button('导出条目库',()=>download('library')),
            button('选择文件导入',()=>picker.click(),{primary:true}),picker);
        picker.addEventListener('change',async()=>{
            const file=picker.files?.[0];
            if(!file)return;
            if(file.size>2_500_000){text('文件太大，不能安全导入。','error');return;}
            try {
                const value=await file.text();
                const parsed=await (adapter.reviewImport?.(value)??store.reviewImport?.(value)??parsePersonaTweakerImport(value));
                importReview={...parsed, source:value, label:file.name};
                render();
            } catch(error){text(error.message,'error');}
        });
        files.append(fileActions);root.append(files);
        const legacy=el('section','ptw-pane');
        legacy.append(el('h3','','酒馆助手旧数据'),el('p','ptw-muted','先预览再迁移。只复制配置，不会修改或停用旧脚本。'));
        if(contextInfo.legacyActive) legacy.append(el('p','ptw-notice','检测到旧脚本仍开启。此时新版本不会接管实际请求。'));
        const commands=el('div','ptw-actions');
        commands.append(button('查看迁移预览',async()=>{
            try {
                const found=await (adapter.reviewLegacy?.()??store.reviewLegacy?.());
                if(!found){text('没有可迁移的旧版配置。','error');return;}
                importReview={...found,label:'酒馆助手旧数据',legacy:true};
                render();
            }catch(error){text(error.message,'error');}
        },{disabled:envelope.importedLegacy||(!adapter.reviewLegacy&&!store.reviewLegacy)}));
        if(envelope.importedLegacy)commands.append(el('span','ptw-muted','已完成这份配置的迁移'));
        legacy.append(commands);root.append(legacy);
        if(importReview)root.append(renderImportReview());
        if(envelope.backup) {
            const backup=el('section','ptw-pane');
            backup.append(el('h3','','导入前的备份'),el('p','ptw-muted','可恢复上次导入之前的'+(envelope.backup.kind==='library'?'条目库':'全部微调配置')+'。'));
            backup.append(button('恢复上次导入前配置',()=>{
                if(confirm('恢复备份会替换当前对应配置。确定恢复？'))void work(()=>store.restoreImport(),'已恢复导入前配置。');
            }));
            root.append(backup);
        }
        let warnings=adapter.currentUnresolved?.()??contextInfo.unresolved;
        if(!warnings&&adapter.reviewImport&&!envelope.invalid){
            try {
                const result=adapter.reviewImport(store.export('full'));
                if(!result?.then)warnings=[...(result?.unresolved??[]),...(result?.ambiguous??[])];
            }catch{/* Corrupt data is surfaced by the dedicated import controls. */}
        }
        if(Array.isArray(warnings)&&warnings.length) {
            const problems=el('section','ptw-pane');
            problems.append(el('h3','','当前未解析的映射'));
            for(const row of warnings.slice(0,30))problems.append(el('p','ptw-muted',typeof row==='string'?row:[row.category??row.kind,row.label??row.name??row.key].filter(Boolean).join(' · ')));
            if(warnings.length>30)problems.append(el('p','ptw-muted','另外 '+(warnings.length-30)+' 条'));
            root.append(problems);
        }
    }
    function renderImportReview() {
        const review=importReview;
        const counts=review.stats?{entries:review.stats.library,bindings:review.stats.patches}:reportCounts(review);
        const box=el('section','ptw-pane ptw-import');
        box.append(el('h3','','导入预览 · '+review.label),
            el('p','ptw-muted',counts.entries+' 个库条目，'+counts.bindings+' 条角色或存档补丁。'));
        const unresolved=[
            ...(review.unresolved??review.warnings??[]),
            ...(review.ambiguous??[]),
            ...(review.unverifiedChats??[]).map(key=>({category:'未核验的存档',key})),
            ...(review.danglingLibrary??[]).map(key=>({category:'缺失的库条目',key})),
        ];
        if(Array.isArray(unresolved)&&unresolved.length) {
            box.append(el('p','ptw-warn',unresolved.length+' 项不能唯一映射，将保持原范围或不生效，不会扩大成「所有 User」。'));
            for(const issue of unresolved.slice(0,30))
                box.append(el('p','ptw-muted',typeof issue==='string'?issue:[issue.category??issue.kind??issue.code,issue.name??issue.label??issue.key].filter(Boolean).join(' · ')));
            if(unresolved.length>30)box.append(el('p','ptw-muted','另外 '+(unresolved.length-30)+' 项未展开'));
        }
        let replace=false;
        if(!review.legacy)box.append(toggle('覆盖对应配置（默认合并）',false,value=>replace=value));
        const buttons=el('div','ptw-actions');
        buttons.append(button('取消预览',()=>{importReview=null;render();}),button('确认导入',()=>{
            if(replace&&!confirm('确定覆盖对应配置？系统会留下一份导入前备份。'))return;
            const operation=review.legacy?()=>adapter.importLegacy?.(review)??store.importLegacy():
                ()=>adapter.importReviewed?.(review,{replace})??store.import(review.source,{replace,kind:review.kind});
            void work(operation,'导入完成；旧脚本状态和原人设未改动。',{post:()=>importReview=null});
        },{primary:true}));
        box.append(buttons);return box;
    }
}
