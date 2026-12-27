// Static guide plus dynamic download. No browser settings, host requests or live CA.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const root='opt/share/www/xkeen-manager/';
const doc=fs.readFileSync(root+'index.html','utf8');
const {webcrypto,createHash}=require('node:crypto');
for(const page of ['index.html','index-v140.html']){
    const html=fs.readFileSync(root+page,'utf8');
    assert.match(html,/<script src="certificate\.js\?/);
    assert.match(html,/<dialog [^>]*id="ca-info"[^>]*aria-labelledby="ca-title"/);
    assert.match(html,/openssl x509 .*?-fingerprint -sha256/);
}
const src=fs.readFileSync(root+'certificate.js','utf8');
class Element {
    constructor(){this.textContent='';this.children=[];}
    append(...children){this.children.push(...children);}
    after(help){this.help=help;}
    showModal(){this.open=true;}
    click(){this.clicked=true;}
}
(async()=>{
    for (const locale of ['ru-RU','en-US']) {
        const ids=Object.fromEntries([...doc.matchAll(/\bid="(ca-[a-z]+)"/g)].map(([,id])=>[id,new Element()]));
        let anchor,requests=0;
        const fixture = Uint8Array.from([48,...Array(155).fill(0)]);
        const fingerprint = createHash('sha256').update(fixture).digest('hex').match(/../g).join(':').toUpperCase();
        const sandbox = {document:{getElementById:id=>ids[id],createElement:tag=>{
            const item=new Element();
            if(tag==='a')anchor=item;
            return item;
        }}, xkmLocale:()=>locale,location:{protocol:'https:'},URL,Blob,
        fetch:async(path,options)=>{
            ++requests;
            assert.equal(path,'certificate.cgi');
            assert.equal(options.credentials,'same-origin');
            assert.equal(options.redirect,'error');
            assert.equal(options.cache,'no-store');
            assert.equal(options.headers['X-XKeen-Manager'],'1');
            return {ok:true,headers:{get:()=> 'application/pkix-cert'},
                arrayBuffer:async()=>fixture.buffer};
        }};
        sandbox.crypto=webcrypto;
        sandbox.window=sandbox;
        vm.runInNewContext(src,sandbox);
        const guide=ids['ca-guide'];
        const copy=[ids['ca-intro'],...guide.children].map(node=>node.textContent).join(' ');
        assert.match(copy,/Windows/);
        assert.match(copy,/SSH/);
        assert.match(copy,/Firefox 120/);
        assert.doesNotMatch(copy,/Firefox:|Firefox only:|Импортировать|[?]?Browser settings →/);
        const links=guide.help.children.filter(item=>item.href);
        assert.deepEqual(links.map(a=>a.textContent),['Google Chrome','Firefox']);
        assert.deepEqual(links.map(a=>new URL(a.href).host),['chromium.googlesource.com','support.mozilla.org']);
        for(const a of links) {
            assert.equal(a.target,'_blank');
            assert.ok(a.rel.includes('noopener'));
            assert.ok(a.href.startsWith('https://'));
        }
        assert.equal(requests,0);
        await ids['ca-open'].onclick();
        assert.equal(requests,1);
        assert.equal(ids['ca-sha'].textContent,fingerprint);
        assert.equal(ids['ca-sha'].hidden,false);
        assert.equal(ids['ca-get'].disabled,false);
        ids['ca-get'].onclick();
        assert.equal(anchor.download,'XKeen-Manager-CA.cer');
        const hashCmd = guide.children[0].children[0].textContent;
        const importCmd = guide.children[1].children[0].textContent;
        const file = '"$env:USERPROFILE\\Downloads\\XKeen-Manager-CA.cer"';
        assert(file.endsWith(anchor.download + '"'));
        assert.equal(hashCmd, 'Get-FileHash -LiteralPath ' + file + ' -Algorithm SHA256 | Select-Object -ExpandProperty Hash');
        assert.equal(importCmd, 'certutil.exe -user -addstore Root ' + file);
        assert.match(guide.children[1].textContent, /Только если отпечатки совпали|Only if the fingerprints match/);
        ids['ca-info'].open=false;
        ids['ca-info'].onclose();
        assert(ids['ca-sha'].hidden);
        sandbox.fetch=async()=>({ok:true,headers:{get:()=> 'text/html'}});
        await ids['ca-open'].onclick();
        assert(ids['ca-sha'].hidden);
        assert.equal(ids['ca-get'].disabled,true);
    }
    console.log("PASS certificate dialog: RU/EN, SSH, one Windows import, browser help links and matching filename");
})().catch(err=>{console.error(err);process.exitCode=1;});
