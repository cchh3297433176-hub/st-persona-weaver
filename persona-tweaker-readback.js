/* Native SillyTavern returns settings and preset collections together. Keeping
 * decode/parse here lets the browser run it in a Worker, without passing the
 * full response or any preset/persona text back to the UI. */
export async function readPersonaTweakerSettings({headers,expected,signal,measure=()=>{}}) {
    const start=performance.now();
    const response=await fetch('/api/settings/get',{
        method:'POST',headers,cache:'no-store',body:'{}',signal,
    });
    measure('verify-headers',performance.now()-start,response.status);
    if (!response.ok) throw new Error('settings-read-failed');
    const bodyStart=performance.now();
    const body=await response.text();
    measure('verify-body',performance.now()-bodyStart,body.length);
    const parseStart=performance.now();
    const data=JSON.parse(body);
    const verified=typeof data.settings==='string'?JSON.parse(data.settings):data.settings;
    if (!verified || !verified.extension_settings || typeof verified.extension_settings!=='object')
        throw new Error('settings-response-invalid');
    const remote=verified.extension_settings['st-persona-weaver']?.personaTweaker;
    const match=JSON.stringify(remote)===expected;
    measure('verify-parse-compare',performance.now()-parseStart);
    return match?{match:true}:{match:false,remote};
}

if (typeof WorkerGlobalScope!=='undefined' && globalThis instanceof WorkerGlobalScope) {
    globalThis.onmessage=async({data})=>{
        if (data?.type!=='read') return;
        const samples=[];
        try {
            const result=await readPersonaTweakerSettings({...data,measure:(...sample)=>samples.push(sample)});
            globalThis.postMessage({type:'done',result,samples});
        } catch {
            globalThis.postMessage({type:'failed',samples});
        }
    };
    globalThis.postMessage({type:'ready'});
}
