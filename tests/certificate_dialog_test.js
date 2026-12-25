// Static guide plus dynamic download. No browser settings, host requests or live CA.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const root='opt/share/www/xkeen-manager/';
const doc=fs.readFileSync(root+'index.html','utf8');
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
        let anchor;
        const sandbox = {document:{getElementById:id=>ids[id],createElement:tag=>{
            const item=new Element();
            if(tag==='a')anchor=item;
            return item;
        }}, xkmLocale:()=>locale,location:{protocol:'https:'},URL,Blob,
        fetch:async(path,options)=>{
            assert.equal(path,'certificate.cgi');
            assert.equal(options.headers['X-XKeen-Manager'],'1');
            return {ok:true,headers:{get:()=> 'application/pkix-cert'},
                arrayBuffer:async()=>new Uint8Array([48,...Array(155).fill(0)]).buffer};
        }};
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
        await ids['ca-open'].onclick();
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
        ids['ca-info'].onclose();
        assert.equal(ids['ca-get'].disabled,true);
    }
    console.log("PASS certificate dialog: RU/EN, SSH, one Windows import, browser help links and matching filename");
})().catch(err=>{console.error(err);process.exitCode=1;});
