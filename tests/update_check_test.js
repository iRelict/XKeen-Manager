// Manual stable-release check in the 1.7 settings drawer. No external traffic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const root = 'opt/share/www/xkeen-manager/';
const script = fs.readFileSync(root+'updates.js','utf8');
const expected = 'update.cgi?manual';

for (const page of ['index.html','index-v140.html']) {
    const html = fs.readFileSync(root+page,'utf8');
    const imports = Array.from(html.matchAll(/<script src="([^"?]+)/g), m=>m[1]);
    assert(imports.includes('updates.js') && imports.indexOf('updates.js')<imports.indexOf('panel.js'));
    assert.match(html,/class="manager-version">v\d+\.\d+\.\d+(?:-dev\d+|-rc\.\d+)?</);
}

function checker(locale) {
    const requests=[];
    let next;
    const context = {
        AbortSignal,
        fetch: async (url, opts) => {
            requests.push({url,opts});
            if (next instanceof Error) throw next;
            const status=next.status || 200;
            return {ok:status===200,status,json:async()=>next};
        }
    };
    vm.createContext(context);
    vm.runInContext(script,context);
    assert.equal(requests.length,0,'no update request on startup');
    const translate=(ru,en)=>locale==='en'?en:ru;
    return async (reply, current='v1.7.0')=>{
        next=typeof reply==='string'?{tag_name:reply}:reply;
        const before=requests.length;
        try {
            return (await context.xkmCheckRelease(current,translate)).message;
        } finally {
            assert.equal(requests.length,before+1);
            const {url,opts}=requests.at(-1);
            assert.equal(url,expected);
            assert.equal(opts.headers['X-XKeen-Manager'],'1');
            assert.equal(opts.cache,'no-store');
            assert.ok(opts.signal instanceof AbortSignal);
        }
    };
}

// Resume a pending install after a reload and advance the polling clock locally.
async function followUpdate(locale, timeout, loaded='v2.4.2') {
    let now=0, progress, reloaded=false, job='test';
    const messages=[],alerts=[],session=new Map();
    const context={
        AbortSignal, Date:{now:()=>now},
        setTimeout(resolve,ms){now+=ms;resolve()},
        localStorage:{
            getItem:key=>key==='xkm.release.job'?job:null,
            removeItem(key){assert.equal(key,'xkm.release.job');job=null}
        },
        sessionStorage:{
            getItem:key=>session.get(key),
            setItem:(key,value)=>session.set(key,value),
            removeItem:key=>session.delete(key)
        },
        xkmDialog:{alert:text=>alerts.push(text)},
        location:{reload(){reloaded=true}},
        document:{createElement:()=>({
            replaceChildren(child){progress=child},
            scrollIntoView(){}
        })},
        fetch:async url=>{
            if(url==='update.cgi?daily')return {ok:true,json:async()=>({tag_name:loaded})};
            assert.equal(url,'update.cgi?status');
            assert.equal(job,'test');
            messages.push(progress.textContent);
            const stage=timeout ? (now<=120000?'waiting':'busy') :
                now<=120000?'downloading':now<=240000?'waiting':now<=315000?'installing':'done';
            return {ok:true,json:async()=>({job,stage,tag:'v2.4.2'})};
        }
    };
    vm.createContext(context);
    vm.runInContext(script,context);
    context.xkmUpdates('v2.4.1',(ru,en)=>locale==='en'?en:ru,{after(){}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(job,null);
    assert.deepEqual(alerts,[]);
    assert.equal(reloaded,!timeout);
    assert(messages.some(s=>s.includes(locale==='en'?'Manager busy':'Менеджер занят')));
    if(timeout){
        assert.match(progress.textContent,locale==='en'?/two minutes/:/две минуты/);
        assert.equal(session.size,0);
        return;
    }
    assert.match(progress.textContent,locale==='en'?/Updated/:/Обновление установлено/);
    for(let i=0;i<2;i++){
        context.xkmUpdates(loaded,(ru,en)=>locale==='en'?en:ru,{after(){}});
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(alerts.length,1);
        assert.equal(session.size,0);
    }
    if(loaded==='v2.4.2')assert.match(alerts[0],locale==='en'?/successfully updated to version 2\.4\.2/:/успешно обновлён до версии 2\.4\.2/);
    else assert.match(alerts[0],locale==='en'?/differs/:/не совпадает/);
}

(async()=>{
    for (const locale of ['ru','en']) {
        await followUpdate(locale,false);
        await followUpdate(locale,false,'v2.4.1');
        await followUpdate(locale,true);
        const check=checker(locale);
        const newer=locale==='en'?/Update available/:/Доступно обновление/;
        const none=locale==='en'?/No newer release/:/Новых версий нет/;
        for (const tag of ['v1.7.0','1.6.99','v1.6.18']) assert.match(await check(tag),none);
        for (const tag of ['v1.7.1','1.10.0','v2.0.0']) {
            const result=await check(tag);
            assert.match(result,newer);
            assert.ok(result.includes(tag));
        }
        assert.match(await check('v1.7.10','v1.7.11'),none);
        for (const local of ['v2.0.0-dev11','v2.0.0-rc.1']) {
            assert.match(await check('v2.0.0',local),newer);
            assert.match(await check('v2.0.1',local),newer);
            assert.match(await check('v1.9.9',local),none);
        }
        assert.match(await check('v2.0.0','v2.0.0'),none);
        for (const installed of ['v2.4.1','v2.4.2']) assert.match(await check('v2.4.3',installed),newer);
        assert.match(await check('v2.4.3','v2.4.3'),none);
        assert.match(await check('v2.4.2','v2.4.1'),newer);
        assert.match(await check('v2.4.2','v2.4.2'),none);
        assert.match(await check('v2.4.1','v2.4.0'),newer);
        assert.match(await check('v2.4.1','v2.4.1'),none);
        assert.match(await check('v2.2.1','v1.7.2'),newer);
        assert.match(await check('v2.2.1','v2.2.1-rc.1'),newer);
        assert.match(await check('v2.2.1','v2.2.1'),none);
        assert.match(await check('v2.2.1','v2.3.1-rc.1'),none);
        assert.match(await check('v2.3.1','v2.3.1-rc.1'),newer);
        assert.match(await check('v2.3.1','v2.3.1'),none);
        const invalid=locale==='en'?/determine the version/:/определить версию/;
        for (const data of [{},'v1.8.0-rc.2','v2.0.0/../','v1.2','v1.01.4',{tag_name:'v2.0.0',draft:true},
                {tag_name:'v3.0.0',prerelease:true}, {tag_name:'v1.7.9007199254740992'}]) {
            await assert.rejects(check(data),invalid);
        }
        await assert.rejects(check(new Error('offline')),/GitHub/);
        await assert.rejects(check({status:429}),/GitHub · HTTP 429/);
        await assert.rejects(check({status:503}),/GitHub · HTTP 503/);
        assert.match(await check('v1.7.1'),newer);
    }
    console.log('PASS settings: manual stable releases, RU/EN, numeric comparison, error and retry');
})().catch(err=>{console.error(err);process.exitCode=1;});
