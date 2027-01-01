// Execute both production scripts with collapsed sections and async CGI fixtures.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = 'opt/share/www/xkeen-manager/';
const scripts = ['failover.js', 'failover-notifications.js'].map(file => fs.readFileSync(root + file, 'utf8'));
class Element {
    constructor() {
        this.dataset = {};
        this.value = '';
        this.children = [];
        this.nodes = new Map();
        this.elements = {namedItem: name => this.querySelector(name)};
        this.open = false;
        this.classList = {add(){},remove(){},toggle(){}};
    }
    querySelector(s) {
        if (!this.nodes.has(s)) this.nodes.set(s,new Element());
        return this.nodes.get(s);
    }
    querySelectorAll(){return [];}
    replaceChildren(...items){this.children=items;}
    add(option){this.children.push(option);}
    append(...items){this.children.push(...items);}
    before(){}
    setAttribute(){}
    removeAttribute(){}
    addEventListener(){}
    get options(){return this.children;}
    get selectedOptions(){return this.children.filter(option=>option.value===this.value);}
    get nextElementSibling(){return this.querySelector('sibling');}
}
(async () => {
    for (const [enabled,autoReturn,telegram,smtp] of [
        [false,false,false,false],[false,true,false,false],[true,false,true,false],[true,true,false,true],[true,true,true,true]
    ]) {
        const document = new Element();
        const panels = [];
        document.head = new Element();
        document.createElement = tag => {
            const item = new Element();
            if (tag==='details') panels.push(item);
            return item;
        };
        document.querySelector = s => s==='.xkm-failover' ? panels[0] : new Element();
        const calls = [];
        const context = {
            document, xkmT:id=>id, xkmApiMessage:s=>s, xkmLocale:()=> 'ru-RU',
            location:{protocol:'https:'}, setInterval(){},
            MutationObserver:class { observe(){} }, // The cards stay collapsed throughout this fixture.
            Option:function(label,value){this.text=label;this.value=value;},
            fetch:async (url, options) => {
                calls.push(url);
                if (url.includes('notifications')) {
                    assert.equal(options.method, 'GET');
                    assert.equal(options.cache, 'no-store');
                }
                const data = {
                    'failover.cgi':{config:{enabled,autoReturn,primary:'A',reserve:'B'},status:{code:'normal'}},
                    'profiles.cgi':[{name:'A'},{name:'B'}],
                    'failover-notifications.cgi?summary':{telegram:{enabled:telegram},smtp:{enabled:smtp}}
                };
                assert.ok(data[url],url);
                return {ok:true,json:async()=>data[url]};
            }
        };
        context.window=context;
        vm.createContext(context);
        for (const script of scripts) vm.runInContext(script,context);
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(panels.length, 2);
        const [failover, notifications] = panels;
        assert(!failover.open && !notifications.open);
        assert.equal(failover.querySelector('[role="status"]').textContent, '');
        assert.equal(failover.dataset.enabled, String(enabled));
        assert.equal(failover.dataset.strategy, 'fixed');
        assert.equal(failover.querySelector('.reserve-choice').hidden, false);
        assert.equal(failover.dataset.autoReturn, String(enabled && autoReturn));
        const channels = [];
        if (telegram) channels.push('notification_telegram');
        if (smtp) channels.push('notification_smtp');
        assert.equal(notifications.dataset.channels, channels.join(' · '));
        assert.deepEqual(calls.sort(), ['failover-notifications.cgi?summary','failover.cgi','profiles.cgi']);
    }
    console.log('PASS saved flags for collapsed reservation/auto-return and Telegram/email');
})().catch(err=>{console.error(err); process.exitCode=1;});
