const { chromium }=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES ? process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright' : 'playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const shots=process.env.PTW_SCREENSHOTS;
const testSource=String.raw`
import {openPersonaTweaker} from '/persona-tweaker-ui.js';
import {createPersonaTweakerStore,resolvePersonaTweakerScope,makePersonaPatch} from '/persona-tweaker-store.js';
import {applyPersonaTweaksAsync} from '/persona-tweaker-core.js';
let failed=false,writes=0,pickerReads=0,hold=false,release=null;
const settings={variables:{global:{persona_tweaker:{library:[],characters:{'缺失旧角色':{patches:[{id:'legacy-row',source:'inline',persona:'废弃 User',patch:{...makePersonaPatch(),value:'旧版例子'}}]}},groups:{},chats:{},prompted_branches:[]}}}};
const users=[
 {id:'mei.png',name:'梅',note:'当前：红色围巾',connection:'clock.png'},
 {id:'1700012345.png',name:'梅',note:'蓝色徽记',connection:'clock.png'},
 {id:'1700098765.png',name:'梅',note:'群组：秋季跑团',connection:'gate-1'},
 {id:'gan.png',name:'干草',note:'小草帽'},
 ...Array.from({length:240},(_,i)=>({id:'user-'+i+'.png',name:'用户 '+i,note:i===239?'深海向导':'普通条目'})),
];
const initial={
 characters:[{avatar:'clock.png',name:'钟楼守夜人'},{avatar:'shepherd.png',name:'牧羊人'}],
 characterId:0,groupId:null,chatId:'分支',groups:[],
 powerUserSettings:{personas:Object.fromEntries(users.map(x=>[x.id,x.name]))},name1:'梅',
};
let context=structuredClone(initial);
const makeScope=()=>resolvePersonaTweakerScope(context,{personaId:'mei.png'});
const store=createPersonaTweakerStore({settings,save:async(_expected,phase)=>{phase('native');await new Promise(r=>hold?(release=r):setTimeout(r,15));if(failed)throw Error('保存受阻，未修改');writes++;}});
const patch={id:'seed-patch',source:'inline',patch:{...makePersonaPatch(),label:'守夜人的工作',value:'检查铜钟。'},persona:'梅',personaId:'mei.png'};
const parent={...context,chatId:'母存档'};
await store.updateBinding(resolvePersonaTweakerScope(parent,{personaId:'mei.png'}),'chat',list=>{list.push(patch);});
await store.updateBinding(makeScope(),'entity',list=>{list.push({...patch,id:'old-rule',persona:'不在名单上的旧 User',personaId:undefined});});
window.fixture={
  store,hold:v=>{hold=v;if(!v){release?.();release=null;}},base:'夜色明亮。钟表准时。',pickerReads:()=>pickerReads,writes:()=>writes,failed:v=>failed=v,
  switchToOther:()=>{context.characterId=1;context.chatId='另一聊天';document.dispatchEvent(new Event('persona-tweaker:context-changed'));},
  restoreScope:()=>{context=structuredClone(initial);},
  switchToGroup:()=>{context.groupId='gate-1';context.groups=[{id:'gate-1',name:'钟楼小队'}];},
  open:tab=>openPersonaTweaker({adapter:{
      store,
      context:()=>({scope:makeScope(),baseText:window.fixture.base,mainChatId:'母存档',personas:users.map(({id,name})=>({id,name})),legacyActive:true}),
      getPersonas:()=>{pickerReads++;return users.map(x=>({...x,description:'不要展示这段人设正文',bound:x.connection===(context.groupId||context.characters[context.characterId].avatar),avatarUrl:'/thumbnail?type=persona&file='+encodeURIComponent(x.id)}));},
      preview:({base,config,scope,signal})=>applyPersonaTweaksAsync(base,config,scope,{signal}),
      reviewImport:value=>store.reviewImport(value,{context}),
      reviewLegacy:()=>store.reviewLegacy({context}),
  },tab})
};
document.querySelector('#open').addEventListener('click',()=>window.fixture.open());
`;
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.WBR_BROWSER_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const page=await browser.newPage({viewport:{width:390,height:800},isMobile:true,hasTouch:true,acceptDownloads:true});
    page.setDefaultTimeout(6000);
    const failures=[];page.on('pageerror',e=>failures.push(e.message));
    page.on('dialog',d=>d.accept());
    await page.route('http://tweaker.test/**',r=>{
      const name=new URL(r.request().url()).pathname;
      if(name==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/persona-tweaker-ui.css"><style>body{font-family:system-ui;margin:6vw;color:#333}body.dark{background:#20282c}</style><button id="open">打开人设微调</button><script type="module" src="/fixture.js"></script></html>'});
      if(name==='/fixture.js')return r.fulfill({contentType:'text/javascript',body:testSource});
      if(name==='/thumbnail')return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><rect width="28" height="28" fill="#7795a8"/></svg>'});
      if(!/^\/persona-tweaker-(?:ui|core|store|picker)\.(?:css|js)$/.test(name))return r.fulfill({status:404});
      return r.fulfill({contentType:name.endsWith('.css')?'text/css':'text/javascript',body:fs.readFileSync(path.join(root,name.slice(1)))});
    });
    await page.goto('http://tweaker.test/');await page.waitForFunction(()=>window.fixture);
    const btn=name=>page.getByRole('button',{name,exact:true});
    const snap=async name=>{if(shots){await page.waitForTimeout(240);fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:path.join(shots,name+'.png')});}};
    await page.locator('#open').tap();
    await page.getByText(/未识别 User · 不在名单/).waitFor();
    await page.getByLabel('启用发送时微调',{exact:true}).check();
    await page.getByText('发送时微调已启用。').waitFor();
    await btn('编辑 守夜人的工作').tap();
    const trigger=page.getByRole('button',{name:/^目标 User：/});
    const picker=page.locator('.ptw-user-popup');
    const search=()=>page.getByRole('searchbox',{name:'搜索 User 名称或备注'});
    const choices=()=>picker.locator('.ptw-user-choice');
    assert.match(await trigger.textContent(),/保留旧范围/);
    assert.equal(await page.evaluate(()=>fixture.pickerReads()),0);
    await trigger.tap();
    assert.equal(await page.evaluate(()=>fixture.pickerReads()),1);
    assert.match(await choices().nth(0).textContent(),/^所有 User/);
    assert.match(await choices().nth(1).textContent(),/红色围巾/);
    assert.match(await choices().nth(2).textContent(),/蓝色徽记/);
    assert.equal(await choices().count(),14); // fixed all User + 12 + legacy
    for(const width of [320,390]){
      await page.setViewportSize({width,height:800});
      assert.ok(await page.locator('.ptw-body').evaluate(x=>x.scrollWidth<=x.clientWidth+1));
    }
    let shown=await picker.locator('.ptw-user-results').textContent();
    assert.doesNotMatch(shown, /1700012345|\.png|不要展示这段人设正文/);
    assert.equal(await choices().filter({hasText:'红色围巾'}).count(),1); // also bound, don't duplicate
    await snap('persona-picker-mobile-light');
    await picker.getByRole('button',{name:'显示更多 User',exact:true}).tap();
    assert.equal(await choices().count(),26); // fixed all User + 24 + legacy
    await search().fill('深海 向导');
    assert.equal(await choices().count(),2); // fixed all + one search hit outside the initial batch
    assert.match(await choices().last().textContent(),/用户 239/);
    await search().fill('梅');
    assert.equal(await choices().filter({hasText:'同名'}).count(),3);
    await search().press('Escape');
    await picker.waitFor({state:'hidden'});
    await trigger.tap();
    await search().fill('红色围巾');
    await choices().filter({hasText:'红色围巾'}).tap();
    await btn('保存补丁').tap();await page.getByText('补丁已保存。').waitFor();
    await page.getByText(/仅 梅/).waitFor();
    await btn('编辑 守夜人的工作').tap();
    await trigger.tap();await search().fill('蓝色徽记');
    await choices().filter({hasText:'蓝色徽记'}).tap();
    await btn('保存补丁').tap();await page.getByText('补丁已保存。').waitFor();
    const targetId=()=>page.evaluate(()=>fixture.store.get().data.characters['clock.png'].patches[0].personaId);
    assert.equal(await targetId(),'1700012345.png');
    await btn('编辑 守夜人的工作').tap();
    await trigger.tap();await search().fill('红色围巾');
    await choices().filter({hasText:'红色围巾'}).tap();
    await btn('保存补丁').tap();await page.getByText('补丁已保存。').waitFor();
    assert.equal(await targetId(),'mei.png');
    await snap('persona-tweaker-mobile-light');
    async function add(label,type,value,replacement,regex=false,pos) {
      await btn('添加补丁').tap();
      await page.getByLabel('补丁操作').selectOption(type);
      await page.getByLabel('补丁标签').fill(label);
      if(regex)await page.getByLabel('使用正则',{exact:true}).check();
      if(pos)await page.getByLabel('插入位置').selectOption(pos);
      await page.getByLabel(type==='insert'?'锚点':type==='append'||type==='prepend'?'补丁正文':'匹配内容',{exact:true}).fill(value);
      if(replacement!==undefined)await page.getByLabel(type==='insert'?'插入文本':'替换为',{exact:true}).fill(replacement);
      await btn('保存补丁').tap();await page.getByText('补丁已保存。').waitFor();
    }
    await add('前置说明','prepend','【开场】');
    await add('钟表锚点','insert','钟表','老式',false,'before');
    await add('去掉旧描述','delete','/明亮/g',undefined,true);
    await add('替换时间','replace','准时','刚刚敲响');
    await btn('上移 替换时间').tap();await page.getByText('顺序已保存。').waitFor();
    let rows=await page.locator('.ptw-row-title strong').allTextContents();
    assert.ok(rows.indexOf('替换时间')<rows.indexOf('去掉旧描述'));
    await snap('persona-tweaker-mobile-light');
    await btn('当前存档').tap();
    await btn('继承旧存档补丁').tap();await page.getByText('已复制母存档补丁。').waitFor();
    await page.locator('.ptw-row-options summary').tap();
    await btn('移到角色 / 群组').tap();await page.getByText('已移到角色 / 群组。').waitFor();
    await btn('角色 / 群组').tap();
    assert.equal(await page.getByText('守夜人的工作',{exact:true}).count(),2);
    await page.locator('.ptw-row-options summary').first().tap();await btn('保存到条目库').tap();
    await btn('保存条目').tap();await page.getByText('条目已保存。').waitFor();
    await btn('当前存档').tap();await btn('从库中选').tap();
    await page.getByRole('radio',{name:'选择 守夜人的工作'}).check();
    await btn('添加链接').tap();await page.getByText('已添加库条目链接。').waitFor();
    await btn('预览').tap();
    const preview=await page.locator('.ptw-diff').last().textContent();
    assert.match(preview,/【开场】/);assert.match(preview,/老式\s*钟表刚刚敲响/);assert.doesNotMatch(preview,/明亮/);
    assert.equal(await page.evaluate(()=>fixture.base),'夜色明亮。钟表准时。');
    await page.getByText('旧脚本仍开启；这里只看新配置的效果，不代表实际发送。').waitFor();
    await snap('persona-tweaker-preview-light');
    await btn('条目库').tap();
    await page.evaluate(()=>fixture.failed(true));await btn('新建库条目').tap();
    await page.getByLabel('条目名称').fill('不能写入');
    await page.getByLabel('补丁正文').fill('不保存');
    await btn('保存条目').tap();await page.getByText('保存受阻，未修改').waitFor();
    assert.equal(await page.evaluate(()=>fixture.store.get().data.library.some(x=>x.name==='不能写入')),false);
    await page.evaluate(()=>fixture.failed(false));await btn('返回列表').tap();
    await btn('迁移与备份').tap();
    await btn('查看迁移预览').tap();
    await page.getByText(/不能唯一映射/).waitFor();
    assert.match(await page.locator('.ptw-import').textContent(),/缺失旧角色|废弃 User/);
    await btn('确认导入').tap();await page.getByText('导入完成；旧脚本状态和原人设未改动。').waitFor();
    const download=page.waitForEvent('download');await btn('导出条目库').tap();
    assert.match((await download).suggestedFilename(),/persona-tweaker-library/);
    await page.locator('input[type=file]').setInputFiles({name:'测试.json',mimeType:'application/json',buffer:Buffer.from('[]')});
    await page.getByText('导入预览 · 测试.json').waitFor();await btn('取消预览').tap();
    await btn('恢复上次导入前配置').tap();await page.getByText('已恢复导入前配置。').waitFor();
    await page.evaluate(()=>fixture.switchToOther());
    await page.getByText('角色、聊天或 User 已切换，请重新载入再修改。').waitFor();
    await btn('重新载入当前范围').tap();await page.getByText(/牧羊人/).waitFor();
    await btn('角色 / 群组').tap();
    await btn('添加补丁').tap();await trigger.tap();
    assert.equal(await picker.getByText('已绑定当前角色 / 群组',{exact:true}).count(),0);
    await btn('返回列表').tap();
    for(const width of [320,390]) {
      await page.setViewportSize({width,height:770});
      assert.ok(await page.locator('.ptw-body').evaluate(x=>x.scrollWidth<=x.clientWidth+1));
    }
    await btn('关闭人设微调').tap();await page.locator('.ptw-dialog').waitFor({state:'detached'});
    await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
    await page.setViewportSize({width:1080,height:890});
    await page.evaluate(()=>{document.body.classList.add('dark');fixture.restoreScope();fixture.open();});
    await page.getByText(/钟楼守夜人/).waitFor();
    await snap('persona-tweaker-desktop-dark');
    await btn('关闭人设微调').tap();await page.locator('.ptw-dialog').waitFor({state:'detached'});
    await page.evaluate(()=>{fixture.switchToGroup();fixture.open();});
    await page.getByText('群组补丁',{exact:true}).waitFor();
    await btn('添加补丁').tap();await trigger.tap();
    assert.match(await choices().nth(2).textContent(),/秋季跑团/);
    await snap('persona-picker-desktop-dark');
    await btn('返回列表').tap();
    await add('队员备注','append','守夜小队。');
    assert.ok(await page.evaluate(()=>fixture.store.get().data.groups['gate-1'].patches.some(row=>row.patch.label==='队员备注')));
    // Generic work() must not trap the dialog or require holding a UI node alive.
    await page.evaluate(()=>fixture.hold(true));
    await btn('添加补丁').tap();
    await page.getByLabel('补丁标签').fill('后台保存');
    await page.getByLabel('补丁正文',{exact:true}).fill('这是合成测试。');
    await btn('保存补丁').tap();
    await page.waitForFunction(()=>fixture.store.getPersistence().pending);
    await btn('当前存档').tap();
    assert.equal(await btn('当前存档').getAttribute('aria-current'),'page');
    await btn('关闭人设微调').tap();
    await page.locator('.ptw-dialog').waitFor({state:'detached'});
    await page.evaluate(()=>fixture.open());
    await page.getByText('上一次修改还在保存，可以先查看其他标签页。').waitFor();
    await page.evaluate(()=>fixture.hold(false));
    await page.getByText('保存已完成。',{exact:true}).waitFor();
    await page.getByText('后台保存',{exact:true}).waitFor();
    assert.deepEqual(failures,[]);

    console.log('PASS: browser (320 / 390 / 1080px, searchable picker, native identity scopes, five operations, regex preview, ordering, scoped Users, transfer, branch, library, failed save, import review, backup recovery, stale scope, light/dark).');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
