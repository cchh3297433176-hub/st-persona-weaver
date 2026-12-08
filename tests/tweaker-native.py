"""A real SillyTavern 1.19.1 OpenAI-compatible outgoing request, intercepted.
Use an isolated synthetic account at 127.0.0.1:18742. No provider is contacted.
"""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

origin='http://127.0.0.1:18742'
shots=Path(os.environ.get('PW_TEST_SCREENSHOTS','/tmp/pw-test-screenshots'))
shots.mkdir(exist_ok=True,parents=True)
marker='ORIGINAL_PW_NATIVE_PERSONA_01'
append='REQUEST_ONLY_FIXTURE_PATCH_02'
with sync_playwright() as playwright:
    browser=playwright.chromium.launch(headless=True,executable_path=os.environ.get('PW_TEST_CHROMIUM','/tmp/chromium'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':390,'height':844})
    page.set_default_timeout(12000)
    send=[]
    errors=[]
    page.on('pageerror',lambda error: errors.append(str(error)))
    page.on('console',lambda m: print('browser:',m.text[:230],flush=True) if m.type=='error' else None)
    page.on('response',lambda r: print('fixture resource',r.status,urlsplit(r.url).path,flush=True) if r.status>=400 else None)
    def route(req):
        url=urlsplit(req.request.url)
        if url.netloc!='127.0.0.1:18742':
            req.abort()
        elif url.path=='/api/backends/chat-completions/generate':
            send.append(req.request.post_data_json)
            req.fulfill(json={'id':'chatcmpl-fixture','model':'gpt-4o-mini','choices':[{'index':0,'message':{'role':'assistant','content':'Synthetic response only.'},'finish_reason':'stop'}]})
        elif url.path.startswith('/api/horde/'):
            req.fulfill(json=[] if url.path.endswith('/text-models') else {'ok':True})
        elif url.path=='/api/backends/chat-completions/status':
            req.fulfill(json={'data':[{'id':'gpt-4o-mini','object':'model'}]})
        else:
            req.continue_()
    page.route('**/*',route)
    page.goto(origin,wait_until='domcontentloaded')
    page.locator('.splash-screen').wait_for(state='hidden',timeout=35000)
    page.locator('#pw-persona-tweaker-native').wait_for(state='attached')
    page.evaluate("""async ({marker,append})=>{
        const native=await import('/script.js');
        const { power_user }=await import('/scripts/power-user.js');
        const people=await import('/scripts/personas.js');
        const provider=await import('/scripts/openai.js');
        const extensions=await import('/scripts/extensions.js');
        const directory='/scripts/extensions/third-party/st-persona-weaver/';
        const store=await import(directory+'persona-tweaker-store.js');
        const rt=await import(directory+'persona-tweaker-runtime.js');
        await rt.initPersonaTweakerRuntime();
        const avatar='user-default.png';
        await people.initPersona(avatar,'Fixture Player',marker,'', {position:0, depth:2, role:0, silent:true});
        await people.setUserAvatar(avatar,{toastPersonaNameChange:false});
        let current=extensions.getContext();
        if(!current.characters?.[current.characterId]?.avatar) await native.selectCharacterById(0,{switchMenu:false});
        current=extensions.getContext();
        if(!current.getCurrentChatId?.()) await native.getChat();
        power_user.persona_description = marker;
        power_user.persona_description_position = 0;
        const ctx=extensions.getContext();
        const scope=store.resolvePersonaTweakerScope(ctx,{personaId:avatar,personaName:'Fixture Player'});
        if (!scope.entityId || !scope.chatId) throw Error('synthetic account has no active card/chat');
        const blank={library:[],characters:{},groups:{},chats:{},prompted_branches:[]};
        blank.characters[scope.entityId]={patches:[{id:'fixture-binding',personaId:avatar,persona:'Fixture Player',source:'inline',patch:{
          id:'fixture-op',type:'append',enabled:true,value:append,replacement:'',use_regex:false,position:'after',label:'测试补丁',
        }}]};
        extensions.extension_settings['st-persona-weaver'] ||= {};
        extensions.extension_settings['st-persona-weaver'].personaTweaker={version:1,enabled:true,data:blank};
        native.changeMainAPI('openai');
        provider.oai_settings.chat_completion_source='openai';
        provider.oai_settings.openai_model='gpt-4o-mini';
        provider.oai_settings.stream_openai=false;
        provider.oai_settings.squash_system_messages=false;
        native.setOnlineStatus('online');
        document.querySelector('#send_textarea').value='A synthetic test message.';
        window.fixtureRun=()=>native.Generate('normal');
        window.fixtureOriginal=()=> power_user.persona_descriptions[avatar].description;
        window.fixtureSendStatuses=[];
        native.eventSource.on(native.event_types.GENERATE_AFTER_DATA, (_data,dryRun)=>{
            if (!dryRun) window.fixtureSendStatuses.push(rt.getPersonaTweakerRuntimeContext().lastStatus.code);
        });
        window.fixtureDiagnostics=()=>({
          status:rt.getPersonaTweakerRuntimeContext().lastStatus,
          scope:rt.getPersonaTweakerRuntimeContext().scope,
          cfg:extensions.extension_settings['st-persona-weaver']?.personaTweaker?.enabled,
          api:extensions.getContext().mainApi,
          pos:power_user.persona_description_position,
          roles:provider.promptManager?.messages?.getCollection?.()?.map(r=>[r.identifier,r.role]),
        });
    }""",{'marker':marker,'append':append})
    page.evaluate("() => {window.fixtureRun().catch(e=>console.error('GEN fixture',e.message));}")
    page.wait_for_function("document.querySelectorAll('#chat .mes').length>1")
    for _ in range(60):
        if send: break
        page.wait_for_timeout(200)
    assert send, 'no OpenAI-format outgoing native request'
    data=send[-1]['messages']
    if not any(append in str(m.get('content')) for m in data): print('DIAGNOSTICS',page.evaluate('window.fixtureDiagnostics()'),'outgoing',[(m.get('role'),marker in str(m.get('content'))) for m in data],flush=True)
    assert sum(append in str(m.get('content')) for m in data)==1
    assert any(marker+'\n'+append==m.get('content') for m in data),data[:3]
    assert page.evaluate("() => window.fixtureOriginal()")==marker
    print('PASS native Generate → outgoing messages, non-destructive, exact single application')
    page.evaluate("""async () => {
        await Promise.resolve();
        const ext=(await import('/scripts/extensions.js')).extension_settings;
        ext.tavern_helper={script:{enabled:{global:true},scripts:[
            {id:'565d3ac6-820f-4bc2-83a8-6ae4c5879932',enabled:true,name:'User人设微调'},
        ]}};
        document.querySelector('#send_textarea').value='Second synthetic message.';
        await window.fixtureRun();
    }""")
    assert len(send)>=2
    assert any(m.get('content')==marker for m in send[-1]['messages'])
    assert not any(append in str(m.get('content')) for m in send[-1]['messages'])
    assert 'legacy-active' in page.evaluate("() => window.fixtureSendStatuses"),page.evaluate("() => window.fixtureSendStatuses")
    print('PASS native outgoing request was not changed by the new feature when legacy was active')
    page.evaluate("document.querySelector('#pw_persona_tool_btn').click()")
    page.locator('#pw-btn-gen').wait_for()
    assert page.locator('#pw-persona-tweaker-panel').is_visible()
    assert page.locator('.pw-mode-item').count()>=2
    page.locator('#pw-persona-tweaker-panel').click()
    modal=page.locator('dialog.ptw-dialog')
    modal.wait_for()
    assert modal.evaluate("x=>getComputedStyle(x).getPropertyValue('--ptw-surface').trim()")
    page.screenshot(path=str(shots/'persona-tweaker-native-390.png'),animations='disabled')
    assert not errors,errors
    browser.close()
