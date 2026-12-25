// Offline release checks. No external requests or credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const root = 'opt/share/www/xkeen-manager/';
const script = fs.readFileSync(root+'updates.js','utf8');
const html = fs.readFileSync(root+'index.html','utf8');
const base = 'https://github.com/iRelict/XKeen-Manager/releases';
function panel(current, language='ru') {
    const ids = {};
    for (const id of ['info','check','link','result','title','close','mode']) {
        assert(html.includes('id="release-'+id+'"'));
        ids['release-'+id] = {setAttribute(k,v){this[k]=v;},showModal(){this.open=true;}};
    }
    const button = ids['release-check'];
    const link = ids['release-link'];
    link.href = base;
    button.querySelector = () => ({textContent:current});
    const calls = [];
    let reply;
    vm.runInNewContext(script,{
        document:{getElementById:id=>ids[id]},xkmLocale:()=>language,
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
    assert.equal(calls.length,0);
    return async data=>{
        reply=Array.isArray(data)?{ok:true,status:200,json:async()=>data}:data;
        const before=calls.length;
        const active=button.onclick();
        await button.onclick();
        await active;
        assert.equal(calls.length,before+1);
        assert.equal(button.disabled,false);
        return [ids['release-result'].textContent,link.href];
    };
}
function entry(tag_name,draft=false,prerelease=tag_name.includes('-rc.')) {
    return {tag_name,draft,prerelease,html_url:'https://example.invalid'};
}
(async()=>{
    const check=panel('v1.6.18-rc.3');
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
    console.log('PASS RU/EN update checks: no startup request, stable/RC, draft, ordering, fixed links, rate limit, offline and retry');
})().catch(err=>{console.error(err);process.exitCode=1;});
