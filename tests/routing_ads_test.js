const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const js=fs.readFileSync('opt/share/www/xkeen-manager/routing-v140.js','utf8');
const from=js.indexOf('    function defaultAdRefs(');
const to=js.indexOf('    async function ',from);
assert(from>0&&to>from)
const code=js.slice(from,to);
const toggle=js.match(/adsSelect\.onchange = \(\) => \{[^}]+\};/)[0];
const on=js.match(/adsSelect.add\(new Option\(xkmT\("routing_ads_yes"\), '([^']+)'/)[1];
const ctl=vm.runInNewContext('const adsSelect={},updateButtons=()=>{};'+code+'\n'+toggle+'\n({renderAdCategories,defaultAdRefs,adsSelect,read:()=>[...selectedAdRefs]})');
const v=['category-ads','category-ads-all','category-ads-and-telemetry','category-ads-ir'].map(c=>'ext:geosite_v2fly.dat:'+c);
const l='ext:geosite_xkm_loyalsoldier-geosite.dat:category-ads-all';
const expected=[l,v[1],v[2]];
function same(r,exp){assert.deepEqual([...r].sort(),[...exp].sort())}
same(ctl.defaultAdRefs(v),v.slice(1,3));
same(ctl.defaultAdRefs([v[0],v[3]]),[]);
same(ctl.defaultAdRefs([l]),[l]);
same(ctl.defaultAdRefs([]),[]);
same(ctl.defaultAdRefs([l,...v]),expected);
same(ctl.defaultAdRefs([...v,l]),expected);
same(ctl.defaultAdRefs([l,...v].map(x=>x.replace('geosite_v2fly.dat','geosite_xkm_v2fly-geosite.dat'))),expected.map(x=>x.replace('geosite_v2fly.dat','geosite_xkm_v2fly-geosite.dat')));
ctl.renderAdCategories({adCategories:[...v,l]},{ads:v});
same(ctl.read(),v);
ctl.adsSelect.value='';ctl.adsSelect.onchange();same(ctl.read(),[]);
ctl.adsSelect.value=on;ctl.adsSelect.onchange();same(ctl.read(),expected);
ctl.renderAdCategories({adCategories:[...v,l]},{ads:expected});
same(ctl.read(),expected);
ctl.adsSelect.value='';ctl.adsSelect.onchange();same(ctl.read(),[]);
console.log('PASS default, aliases, fallback, old profile, ads OFF/ON/OFF');
