// Execute both production scripts with collapsed sections and async CGI fixtures.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = 'opt/share/www/xkeen-manager/';
const scripts = ['failover.js', 'failover-notifications.js'].map(file => fs.readFileSync(root + file, 'utf8'));
class Element {
    constructor() {
        this.dataset = {};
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
}
(async () => {
    for (const [enabled,autoReturn,telegram,smtp] of [
        [false,false,false,false],[true,false,true,false],[true,true,false,true],[true,true,true,true]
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
        const context = {
            document, xkmT:id=>id, xkmApiMessage:s=>s, xkmLocale:()=> 'ru-RU',
            location:{protocol:'https:'}, setInterval(){},
            Option:function(label,value){this.text=label;this.value=value;},
            fetch:async url => {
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
        const values = panels.map(p => {
            assert.equal(p.open,false);
            return p.querySelector('summary .xkm-flags').children.map(item=>item.textContent);
        });
        assert.deepEqual(values, [
            [...(enabled?['failover_on_badge']:[]), ...(enabled&&autoReturn?['return_badge']:[])],
            [...(telegram?['telegram_badge']:[]), ...(smtp?['email_badge']:[])]
        ]);
    }
    console.log('PASS saved flags for collapsed reservation/auto-return and Telegram/email');
})().catch(err=>{console.error(err); process.exitCode=1;});
