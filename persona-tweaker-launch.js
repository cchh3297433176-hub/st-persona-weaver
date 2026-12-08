const nativeId = 'pw-persona-tweaker-native';
const panelId = 'pw-persona-tweaker-panel';
const iconMarkup = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 4v16M12 4v16M19 4v16M2 9h6m1 6h6m1-5h6"/></svg>';
let launching;
let runtimePromise;

export function initializeTweaker() {
    runtimePromise ||= import('./persona-tweaker-runtime.js')
        .then(mod => mod.initPersonaTweakerRuntime())
        .catch(() => {
            runtimePromise = null;
            // A compatibility issue here must not stop the existing generator.
            console.warn('[PW] 人设微调初始化未完成，生成器可继续使用。');
        });
    return runtimePromise;
}

export async function openTweaker() {
    if (launching) return launching;
    launching = Promise.resolve().then(async () => {
        await initializeTweaker();
        const { openPersonaTweaker } = await import('./persona-tweaker-ui.js');
        await openPersonaTweaker();
    }).catch(() => {
        globalThis.toastr?.error('无法打开人设微调，请刷新后再试。');
    }).finally(() => { launching = null; });
    return launching;
}

export function tweakerPanelButton() {
    return '<button type="button" id="' + panelId + '" class="pw-btn pw-tweaker-entry" title="角色、群聊或存档的人设补丁">' + iconMarkup + '<span>人设微调</span></button>';
}

export function mountTweakerEntry() {
    if (document.getElementById(nativeId)) return;
    const anchor = document.getElementById('persona_description');
    if (!anchor?.parentElement || !anchor.closest('#persona-management-block')) return;
    const button = document.createElement('button');
    button.id = nativeId;
    button.type = 'button';
    button.className = 'menu_button pw-tweaker-entry';
    button.title = '只调整发送给模型的人设，不改原文';
    button.innerHTML = iconMarkup + '<span>人设微调</span>';
    button.addEventListener('click', openTweaker);
    anchor.insertAdjacentElement('beforebegin', button);
}
