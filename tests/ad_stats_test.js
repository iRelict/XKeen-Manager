const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = 'opt/share/www/xkeen-manager/';
const script = fs.readFileSync(root + 'routing-v140.js', 'utf8');
const from = script.indexOf('    const adStats = ');
const to = script.indexOf('    selectors.append(', from);
assert(from > 0 && to > from);
let visibility, watch, timer, calls = 0;
const panel = {append(node) { this.stats = node; }};
const document = {
    hidden: false,
    createElement() { return {style:{}, setAttribute(){}, append(...items) {this.items = items;}}; },
    createTextNode(value) {return value;},
    addEventListener(event, callback) { if (event === 'visibilitychange') visibility = callback; }
};
let data = {active:true,hits:0,since:1798308961};
class IntersectionObserver {
    constructor(callback) { watch = callback; }
    observe(element) {assert.equal(element, panel);}
}
const context = {
    adsCard:panel, window:{IntersectionObserver}, IntersectionObserver, document, AbortController,
    xkmT:key=>key, setTimeout(fn,delay){ if (delay === 15000) timer=fn; return fn; },
    clearTimeout(id){ if (id === timer) timer=null; },
    xkmDialog:{confirm:async()=>false},
    fetch:async (url,options)=>{
        assert.equal(url,'ad-stats.cgi');
        if (options.method==='POST') {
            assert.equal(options.headers['X-XKeen-Manager'],'1');
            assert.deepEqual(JSON.parse(options.body),{reset:true,since:data.since});
            if (context.error) return {ok:false};
            data={active:true,hits:0,since:data.since+60};
        }
        ++calls;
        return {ok:true,json:async()=>data};
    }
};
async function visible(value) {
    watch([{isIntersecting:value}]);
    await new Promise(resolve=>setImmediate(resolve));
}
(async ()=>{
    vm.runInNewContext(script.slice(from, to),context);
    assert.equal(calls,0);
    await visible(true);
    assert.equal(panel.stats.hidden,false);
    assert.equal(panel.stats.items[0].textContent,'0');
    data.hits=47;
    await timer();
    assert.equal(panel.stats.items[0].textContent,'47');
    const reset = panel.stats.items[3];
    assert.equal(reset.type,'button');
    await reset.onclick();
    assert.equal(calls,2);
    context.xkmDialog.confirm=async()=>true;
    context.error=true;
    await reset.onclick();
    assert.equal(panel.stats.items[0].textContent,'47');
    assert(!panel.stats.items[4].hidden);
    context.error=false;
    await Promise.all([reset.onclick(),reset.onclick()]);
    assert.equal(calls,3);
    assert.equal(panel.stats.items[0].textContent,'0');
    assert(panel.stats.items[4].hidden);
    assert(!reset.disabled);
    document.hidden=true;
    await visibility();
    assert.equal(calls,3);
    assert(!timer);
    document.hidden=false;
    data={active:false};
    await visibility();
    assert(panel.stats.hidden);
    assert(!timer);
    data={active:false, hits:47, since:1798308961};
    await visible(false);
    assert.equal(calls,4);
    await visible(true);
    assert(!panel.stats.hidden);
    assert.equal(panel.stats.items[0].textContent,'47');
    assert(panel.stats.items[2].textContent.includes('ad_stats_paused'));
    assert(timer, 'paused totals can resume while the routing tab stays open');
    data={active:true, hits:48, since:1798308961};
    await timer();
    assert.equal(panel.stats.items[0].textContent,'48');
    assert(panel.stats.items[2].textContent.includes('ad_stats_since'));
    await visible(false);
    assert(!timer);
    console.log('PASS persistent hits, hidden tab, inactive collector');
})().catch(err=>{console.error(err);process.exitCode=1;});
