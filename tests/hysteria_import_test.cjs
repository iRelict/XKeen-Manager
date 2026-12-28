const assert=require('node:assert/strict');
const fs=require('node:fs');
const parse=new Function('document','xkmT',fs.readFileSync('opt/share/www/xkeen-manager/import.js','utf8')+'\nreturn parseImport;')({documentElement:{lang:'ru'}},k=>k);
const name={value:''};
const base='hysteria2://test%40pass@127.0.0.1:8443?alpn=h3&obfs=salamander&obfs-password=test%2Bmask&security=tls&sni=';
const config=parse(base+'#Hysteria%202',true,name);
const out=config.outbounds[1],s=out.streamSettings;
assert.equal(name.value,'Hysteria 2');
assert.equal(out.settings.port,8443);
assert.equal(s.hysteriaSettings.auth,'test@pass');
assert.equal(s.finalmask.udp[0].settings.password,'test+mask');
assert.deepEqual(s.tlsSettings,{alpn:['h3']});
assert.deepEqual(parse(JSON.stringify(config),true),config);
const alt=parse('hy2://user:pass@[::1]/?sni=test.invalid',true,{}).outbounds[1];
assert.equal(alt.settings.port,443);
assert.equal(alt.settings.address,'::1');
assert.equal(alt.streamSettings.hysteriaSettings.auth,'user:pass');
assert.equal(alt.streamSettings.tlsSettings.serverName,'test.invalid');
for(const invalid of ['&sni=x','&insecure=1','&pinSHA256=00','&unknown=1'])
    assert.throws(()=>parse(base+invalid,true),e=>!e.message.includes('pass'));
for(const invalid of ['hy2://x@host:100-200','hy2://x@host?obfs=salamander','hy2://x@host?alpn=h2'])
    assert.throws(()=>parse(invalid,true));
const pin='ab'.repeat(32);
assert.equal(parse(base+'&pinSHA256='+pin,true).outbounds[1].streamSettings.tlsSettings.pinnedPeerCertSha256,pin);
assert.throws(()=>parse(JSON.stringify({outbounds:[...config.outbounds,out]}),true));
assert.throws(()=>parse(JSON.stringify({...out,proxySettings:{tag:'direct'}}),true));
assert.throws(()=>parse(JSON.stringify({...out,streamSettings:{...s,tlsSettings:{allowInsecure:true}}}),true));
if(process.argv[2]==='--fixture')console.log(JSON.stringify(config));
else console.log('Hysteria 2 import OK');
