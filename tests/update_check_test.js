// Offline release checks. No external requests or credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const root = 'opt/share/www/xkeen-manager/';
const script = fs.readFileSync(root+'updates.js','utf8');
const html = fs.readFileSync(root+'index.html','utf8');
const base = 'https://github.com/iRelict/XKeen-Manager/releases';
function storage() {
    const data = new Map();
    return {getItem:key=>data.get(key) ?? null, setItem:(key,value)=>data.set(key,value)};
}
function panel(current, language='ru', localStorage, initial) {
    const ids = {};
    for (const id of ['info','check','link','result','title','close','mode','icon','auto','auto-label']) {
        assert(html.includes('id="release-'+id+'"'));
        ids['release-'+id] = {setAttribute(k,v){this[k]=v;},showModal(){this.open=true;}};
    }
    const button = ids['release-check'];
    const link = ids['release-link'];
    link.href = base;
    button.querySelector = () => ({textContent:current});
    const calls = [];
    button.classList = {toggle(name,on){button[name]=on;}};
    let reply=initial;
    const document = {getElementById:id=>ids[id],addEventListener(name,fn){this[name]=fn;}};
    vm.runInNewContext(script,{
        document,localStorage,xkmLocale:()=>language,
        AbortController,setTimeout,clearTimeout,
        fetch:async(url,options)=>{
            calls.push(url);
            assert.equal(options.credentials,'omit');
            assert.equal(options.referrerPolicy,'no-referrer');
            assert.match(url,/^https:\/\/api\.github\.com\/repos\/iRelict\/XKeen-Manager\/releases\?per_page=100$/);
            if(reply instanceof Error) throw reply;
            return reply;
        }
    });
    const manual = async data=>{
        reply=Array.isArray(data)?{ok:true,status:200,json:async()=>data}:data;
        const before=calls.length;
        const active=button.onclick();
        await button.onclick();
        await active;
        assert.equal(calls.length,before+1);
        assert(!button.disabled);
        return [ids['release-result'].textContent,link.href];
    };
    return Object.assign(manual,{ids,button,calls,document});

}
function entry(tag_name,draft=false,prerelease=tag_name.includes('-rc.')) {
    return {tag_name,draft,prerelease,html_url:'https://example.invalid'};
}
(async()=>{
    const check=panel('v1.6.18-rc.3');
    const shipped = entry('v1.6.18-rc.6', false, false);
    const candidate = panel(shipped.tag_name, 'en');
    assert.equal((await check([shipped]))[1], base+'/tag/'+shipped.tag_name);
    assert.match((await candidate([shipped,entry('v1.6.18-rc.8')]))[0], /No newer/);
    const adCounter=entry('v1.6.18-rc.8');
    assert.equal((await panel('v1.6.18-rc.7')([adCounter]))[1],base+'/tag/'+adCounter.tag_name);
    assert.equal((await candidate([shipped,entry('v1.6.18')]))[1], base+'/tag/v1.6.18');
    const ignore=[entry('v2.0.0',true),entry('v1.6.19-rand'),entry('v3.0.0',false,true),entry('v1.6.18-rc.4/../../'),entry('v1.6.17')];
    assert.match((await check([...ignore,entry('v1.6.18-rc.3')]))[0],/Новых версий нет/);
    assert.equal((await check([entry('v1.6.18-rc.10'),entry('v1.6.18-rc.4'),...ignore]))[1],base+'/tag/v1.6.18-rc.10');
    assert.equal((await check([entry('v1.6.18-rc.12'),entry('v1.6.18')]))[1],base+'/tag/v1.6.18');
    assert.deepEqual(await check(new Error('offline')),['Не удалось проверить обновления. Проверьте доступ к GitHub или откройте список выпусков.',base]);
    assert.match((await check({status:429}))[0],/лимит/);
    const stable=panel('v1.6.18','en');
    assert.match((await stable([entry('v1.7.0-rc.1')]))[0],/No matching/);
    assert.match((await stable([entry('v1.6.18'),entry('v1.7.0-rc.1')]))[0],/No newer/);
    assert.equal((await stable([entry('v1.6.19'),entry('v1.6.110')]))[1],base+'/tag/v1.6.110');
    const store=storage();
    const available={ok:true,status:200,json:async()=>[entry('v1.6.19')]};
    const open=()=>panel('v1.6.18','ru',store,available);
    const first=open();
    assert.equal(first.calls.length,1);
    assert(!first.ids['release-info'].open);
    await first.button.onclick(); // Share the pending startup check.
    assert.equal(first.calls.length,1);
    assert.equal(first.button.available,true);
    assert.equal(first.ids['release-link'].href,base+'/tag/v1.6.19');
    const again=open();
    assert.equal(again.calls.length,0);
    assert.equal(again.ids['release-icon'].textContent,'↑');
    assert(!again.ids['release-info'].open);
    await again([entry('v1.6.18')]);
    assert.equal(again.button.available,false);
    assert.equal(open().button.available,false);
    const toggle=again.ids['release-auto'];
    toggle.checked=false;
    toggle.onchange();
    const off=panel('v1.6.19','en',store,available);
    assert.equal(off.calls.length,0);
    assert.equal(off.ids['release-auto'].checked,false);
    assert.match((await off([entry('v1.6.20')]))[0],/Stable release/);
    toggle.checked=true;
    toggle.onchange();
    assert.equal(open().calls.length,1);
    const offline=storage();
    const failed=panel('v1.6.18','ru',offline,new Error('offline'));
    await new Promise(resolve=>setImmediate(resolve));
    assert(!failed.ids['release-info'].open);
    assert.equal(panel('v1.6.18','ru',offline).calls.length,0);
    await failed([entry('v1.6.18')]);
    const tab=panel('v1.6.18','ru',offline,available);
    const old=JSON.parse(offline.getItem('xkm.release.last'));
    old.time-=86400001;
    offline.setItem('xkm.release.last',JSON.stringify(old));
    tab.document.hidden=true;
    tab.document.visibilitychange();
    assert.equal(tab.calls.length,0);
    tab.document.hidden=false;
    tab.document.visibilitychange();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(tab.calls.length,1);
    assert.equal(tab.button.available,true);
    assert(!tab.ids['release-info'].open);
    tab.document.visibilitychange();
    assert.equal(tab.calls.length,1);
    const blocked=panel('v1.6.18','ru',{getItem(){throw new Error('storage blocked');}});
    assert.equal(blocked.calls.length,0);
    assert.equal(blocked.ids['release-auto'].disabled,true);
    await blocked([entry('v1.6.19')]);
    assert.equal(blocked.button.available,true);
    console.log('PASS RU/EN update checks: automatic, manual, cache, expiry, opt-out, stable/RC, errors and retry');
})().catch(err=>{console.error(err);process.exitCode=1;});
