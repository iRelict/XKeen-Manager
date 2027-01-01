// Optional offline browser regression test. Run from the repository root with
// Playwright on the Node search path and Chromium installed. To use the local
// Edge browser, set XKM_BROWSER_CHANNEL=msedge. No router or credentials needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const www = path.resolve(__dirname, '../opt/share/www/xkeen-manager');
const origin = 'https://router.test/';
const link = 'vless://12345678-1234-4234-8234-0123456789ab@vpn.invalid:443?security=tls&sni=vpn.invalid&type=tcp';

async function assertSaved(button) {
    assert(await button.isDisabled(),String(button));
    const color=await button.evaluate(async el=>{
        await Promise.allSettled(el.getAnimations().map(a=>a.finished));
        return getComputedStyle(el).backgroundColor;
    });
    assert.equal(color,'rgb(48, 56, 67)',String(button));
}

async function testSaveButtons(page) {
    const url=origin+'failover-notifications.cgi';
    const settings={writable:true,routerName:'Home',interfaces:['eth1'],
        telegram:{enabled:true,chat_id:'12345',hasSecret:true},
        smtp:{enabled:true,host:'mail.test',port:587,interface:'',tls:'starttls',hasSecret:true,
            username:'demo',from:'a@mail.test',to:'b@mail.test'}};
    let reject=true, writes=0;
    const intercept=async route=>{
        if(route.request().method()==='POST'){
            writes++;
            if(reject)return route.fulfill({status:409,json:{code:'notification_busy'}});
            const {channel,token,password,...body}=route.request().postDataJSON();
            if(channel)Object.assign(settings[channel],body);
            else Object.assign(settings,body);
        }
        await route.fulfill({json:settings});
    };
    await page.route(url,intercept);
    await page.goto(origin+'index.html?xkm-language=ru');
    await page.locator('.tile17').nth(1).click();
    const box=page.locator('dialog[open] .xkm-notifications');
    const forms=box.locator('form'), tg=forms.first(), smtp=forms.last();
    const save=tg.locator('button[type=submit]'), mail=smtp.locator('button[type=submit]');
    const chat=tg.locator('input[name=chat_id]');
    await chat.waitFor();
    await assertSaved(save);
    await assertSaved(mail);
    const device=box.locator('.device17 input'), name=box.locator('.device17+button');
    await assertSaved(name);
    await device.fill('Work');
    assert(await name.isEnabled());
    await device.fill('Home ');
    await assertSaved(name);
    const zone=box.locator('select[name=utcOffsetMinutes]');
    assert.equal(await zone.inputValue(),'0');
    const previewOffset=minutes=>zone.evaluate((el,detail)=>el.dispatchEvent(new CustomEvent('previewoffset',{detail})),minutes);
    await previewOffset(345);
    assert.equal(await zone.inputValue(),'345');
    await previewOffset(900);
    assert.equal(await zone.inputValue(),'345');
    await zone.selectOption('180');
    assert(await name.isEnabled());
    assert(await tg.locator('.notification-test').isDisabled());
    assert(await smtp.locator('.notification-test').isDisabled());
    await zone.selectOption('0');
    await assertSaved(name);
    await zone.selectOption('180');
    await name.click();
    await box.locator('.device17 select:enabled').waitFor();
    assert(await name.isEnabled());
    assert.equal(settings.utcOffsetMinutes,undefined);
    reject=false;
    await name.click();
    await tg.locator('.notification-test:enabled').waitFor();
    await assertSaved(name);
    assert.equal(settings.utcOffsetMinutes,180);
    assert.equal(settings.routerName,'Home');
    reject=true;
    await chat.fill('54321');
    assert(await save.isEnabled());
    assert(await tg.locator('.notification-test').isDisabled());
    await chat.fill('12345');
    await assertSaved(save);
    await chat.fill('45678');
    await save.click();
    await tg.locator('[data-error]').waitFor();
    assert(await save.isEnabled());
    reject=false;
    await save.click();
    await tg.locator('.notification-test:enabled').waitFor();
    await assertSaved(save);
    await tg.locator('[name=token]').fill('new-test-value');
    assert(await save.isEnabled());
    await tg.locator('[name=token]').fill('');
    await assertSaved(save);
    await box.locator('.tabs17 button').last().click();
    await assertSaved(mail);
    await smtp.locator('[name=port]').fill('465');
    assert(await mail.isEnabled());
    await smtp.locator('[name=port]').fill('587');
    await assertSaved(mail);
    await smtp.locator('[name=tls]').selectOption('implicit');
    assert(await mail.isEnabled());
    await mail.click();
    await smtp.locator('.notification-test:enabled').waitFor();
    await assertSaved(mail);
    await device.fill('Work');
    await name.click();
    await box.locator('.device17 input:enabled').waitFor();
    await assertSaved(name);
    assert.equal(writes,6);
    assert.equal(settings.utcOffsetMinutes,180);
    await page.unroute(url,intercept);
    await page.keyboard.press('Escape');
    await page.evaluate(()=>document.querySelector('#ul-add').click());
    const list=page.locator('#ul-save');
    await assertSaved(list);
    await page.evaluate(()=>{
        const field=document.querySelector('#ul-name');
        field.value='Test';field.dispatchEvent(new Event('input'));
    });
    assert(await list.isEnabled());
    console.log('PASS save buttons, Telegram and SMTP, retry, revert, device name, list');
}

async function testOrder(page, responses, sent) {
    const original = responses['profiles.cgi'];
    responses['profiles.cgi'] = [...original,...Array.from({length:10},(_,i)=>({
        ...original[1],name:'id'+i,title:'Profile '+i
    }))];
    const start = sent.length;
    let reject = false;
    await page.route(origin+'metadata.cgi', async route=>{
        const req = route.request();
        const data = req.postDataJSON();
        sent.push(['metadata.cgi',data]);
        if (reject) return route.fulfill({status:409,json:{message:'order rejected'}});
        const list = responses['profiles.cgi'];
        responses['profiles.cgi'] = data.order.map(name=>list.find(p=>p.name===name));
        await route.fulfill({json:{ok:true}});
    });
    const grips = page.locator('#profiles .order-grip');
    const active = page.locator('#profiles tr.active .order-grip');
    const numbers = Array.from({length:12},(_,i)=>String(i+1));
    async function check(position) {
        await page.waitForFunction(n=>!moving && document.querySelector('#profiles tr.active .order-grip span')?.textContent===n,position);
        assert.equal(await page.locator('#profiles tr.active').getAttribute('data-profile'),'A');
        assert.deepEqual(await grips.locator('span').allTextContents(),numbers);
    }
    async function begin(direction = 1) {
        await active.evaluate(el=>el.scrollIntoView({block:'center'}));
        const box = await active.boundingBox();
        await page.mouse.move(box.x+10,box.y+15);
        await page.mouse.down();
        await page.mouse.move(box.x+10,box.y+15+105*direction,{steps:5});
        await page.locator('.profile-drag-label').waitFor();
    }
    await page.setViewportSize({width:1150,height:670});
    await page.goto(origin+'index.html?xkm-language=ru');
    await check('1');
    const tags = name=>page.locator('#profiles tr[data-profile="'+name+'"] .profile-tags span');
    await page.locator('#profiles tr[data-profile="B"] .xkm-failover-role').waitFor();
    assert.deepEqual(await tags('A').allTextContents(),['VLESS','TCP','REALITY']);
    assert.deepEqual(await tags('B').allTextContents(),['Hysteria 2','QUIC','TLS','Salamander']);
    assert.equal(await page.locator('#profiles .profile-tags + .xkm-failover-role').count(),2);
    await page.evaluate(async()=>{
        const rows = [...document.querySelectorAll('#profiles tr')].map(r=>r.profileData);
        await updateRows(rows.map(p=>p.name==='B'?{...p,tags:{...p.tags,salamander:false}}:p));
    });
    assert.deepEqual(await tags('B').allTextContents(),['Hysteria 2','QUIC','TLS']);
    await begin();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await active.click();
    await check('1');
    assert.equal(sent.length,start);
    await begin();
    await page.mouse.move(110,665);
    await page.locator('#profiles tr:last-child.insert-after').waitFor();
    await page.mouse.up();
    await check('12');
    assert.deepEqual(sent.slice(start),[['metadata.cgi',{action:'order',order:['B',...Array.from({length:10},(_,i)=>'id'+i),'A']}]]);
    await page.reload();
    await check('12');
    await begin(-1);
    await page.mouse.move(110,80);
    await page.locator('#profiles tr:first-child.insert-before').waitFor();
    await page.mouse.up();
    await check('1');
    await page.setViewportSize({width:375,height:844});
    await begin();
    const target = await page.locator('#profiles tr').nth(1).boundingBox();
    await page.mouse.move(target.x+36,target.y+target.height*0.75);
    await page.mouse.up();
    await check('2');
    reject = true;
    await active.press('ArrowUp');
    await page.getByText(/order rejected/).waitFor();
    await page.keyboard.press('Escape');
    await check('2');
    assert.deepEqual(sent.slice(start).map(([name])=>name),Array(4).fill('metadata.cgi'));
    await page.unroute(origin+'metadata.cgi');
    responses['profiles.cgi'] = original;
    console.log('PASS profile numbers, drag, scroll, cancel, reload, keyboard, rejected order');
}

async function testSwitch(page, responses) {
    const original = responses['profiles.cgi'];
    const target = page.locator('#profiles tr[data-profile="B"]');
    const button = target.locator('.profile-connect');
    const notice = page.locator('.vpn-notice');
    const hero = page.locator('.hero17');
    function nextRequest(file) {
        return new Promise(resolve=>page.route(origin+file, route=>resolve(route),{times:1}));
    }
    await page.setViewportSize({width:1150,height:800});
    await page.goto(origin+'index.html?xkm-language=ru');
    await button.waitFor();
    const beforeCheck = original[1].check;
    const update = async (available,hits,rounds)=>{
        original[1].check={available,checked_at:Math.floor(Date.now()/1000)};
        original[1].stability=hits===null?null:{hits,rounds,at:Math.floor(Date.now()/1000)};
        await page.evaluate(async()=>updateRows(await readProfiles()));
    };
    for(const phase of ['early','applying','checking','retry']){
        const next=nextRequest('control.cgi');
        const live=['early','applying'].includes(phase)?null:nextRequest('check.cgi');
        await button.click();
        const connect=await next;
        const cancel=target.getByRole('button',{name:'Отменить'});
        if(!live){
            const stop=nextRequest('control.cgi');
            await cancel.click();
            const signal=await stop;
            const {requestId}=connect.request().postDataJSON();
            assert.match(requestId,/^[a-f0-9]{32}$/);
            assert.deepEqual(signal.request().postDataJSON(),{action:'cancelPending',name:'B',requestId});
            await signal.fulfill({json:{}});
            if(phase==='early'){
                await connect.fulfill({json:{cancelled:true}});
                await notice.getByText('Отменено до перезапуска VPN').waitFor();
                assert(await button.isEnabled());
                continue;
            }
        }
        const undo=nextRequest('control.cgi');
        responses['profiles.cgi']=original.map(p=>({...p,active:p.name==='B'}));
        await connect.fulfill({json:{undo:phase}});
        if(live){
            const pending=await live;
            if(phase==='retry'){
                await pending.fulfill({json:{retryToken:'retry1',retry:1}});
                await notice.getByText(/Повторная проверка/).waitFor();
            }
            await cancel.click();
        }
        const revert=await undo;
        assert.deepEqual(revert.request().postDataJSON(),{name:'B',action:'cancel',undo:phase});
        assert(await cancel.isHidden());
        responses['profiles.cgi']=original;
        await revert.fulfill({json:{}});
        await notice.getByText(/Отменено/).waitFor();
        assert.equal(await page.locator('#profiles tr.active').getAttribute('data-profile'),'A');
        assert(await button.isEnabled());
    }
    console.log('PASS cancellation during apply, pending live fetch and retry wait');
    await update(false,null);
    assert(await button.isEnabled());
    await page.evaluate(()=>{setVpnTransition({name:'A',message:'test',button:'wait'});setVpnTransition(null)});
    assert(await button.isEnabled());
    await page.reload();
    await button.waitFor();
    assert(await button.isEnabled());
    await target.locator('button.plain17').last().click();
    await page.locator('dialog[open] .profileTabs17 button').nth(1).click();
    await page.locator('dialog[open] .stabilityButton17:enabled').waitFor();
    await page.keyboard.press('Escape');
    await update(true,null);
    assert(await button.isEnabled());
    for (const rounds of [[2,2,2],[2,3,2],[3,3,2]]) {
        await update(false,rounds.reduce((a,b)=>a+b),rounds);
        assert(await button.isEnabled());
        assert.match(await target.innerText(),/Доступен/);
    }
    await update(true,6,[3,3,0]);
    assert(await button.isEnabled());
    await update(false,4,[3,1,0]);
    await page.reload();
    await button.waitFor();
    assert(await button.isEnabled());
    await target.locator('button.plain17').last().click();
    assert.equal(await page.locator('dialog[open] .profileTabs17 button').first().getAttribute('aria-pressed'),'true');
    await page.keyboard.press('Escape');
    await update(true,4,[3,1,0]);
    assert(await button.isEnabled());
    assert.match(await target.innerText(),/4 из 9/);
    await target.locator('button.plain17').last().click();
    await page.locator('dialog[open] .profileTabs17 button').nth(1).click();
    await page.locator('dialog[open] .profileTabs17 button').nth(2).click();
    await page.locator('.checkHistory17 .scoreRow17').filter({hasText:/4 из 9/}).waitFor();
    await page.locator('dialog[open] .drawerHead17 .back17').click();
    await page.locator('.lastTest17').filter({hasText:/4 из 9/}).waitFor();
    await page.keyboard.press('Escape');
    await update(true,0);
    assert(await button.isEnabled());
    await update(false,9);
    assert(await button.isEnabled());
    original[1].check.checked_at-=30;
    await page.evaluate(async()=>updateRows(await readProfiles()));
    assert(await button.isEnabled());
    await update(true,9);
    assert(await button.isEnabled());
    original[1].check=beforeCheck;
    delete original[1].stability;
    await update(false,0,[0,0,0]);
    assert(await button.isEnabled());
    await button.evaluate(el=>el.scrollIntoView({block:'center'}));
    const control = nextRequest('control.cgi'), probe = nextRequest('check.cgi');
    await button.click();
    const start = await control;
    const {requestId,...params}=start.request().postDataJSON();
    assert.match(requestId,/^[a-f0-9]{32}$/);
    assert.deepEqual(params,{action:'connect',name:'B',allowUndo:true});
    original[1].check=beforeCheck;
    delete original[1].stability;
    assert.equal(await target.locator('.vpn-phase').innerText(),'Подключаем VPN…');
    assert.equal(await button.innerText(),'Подключение');
    assert.equal(await button.evaluate(el=>getComputedStyle(el).opacity),'1');
    assert.equal(await page.locator('#profiles .profile-connect:enabled').count(),0);
    assert.equal(await hero.locator('.number17').innerText(),'Beta');
    assert.equal(await notice.locator('strong').innerText(),'Beta');
    const box = await notice.boundingBox(), selected = await target.boundingBox();
    assert(box.y+box.height<=selected.y || box.y>=selected.y+selected.height);
    assert.equal(await page.locator('#profiles tr.vpn-pending').count(),1);
    await page.evaluate(()=>loadProfiles());
    assert(await button.isDisabled());
    responses['profiles.cgi'] = original.map(p=>({...p,active:p.name==='B'}));
    await start.fulfill({json:{}});
    const check = await probe;
    assert.deepEqual(check.request().postDataJSON(),{name:'B',series:true,afterConnect:true});
    assert.equal(await target.locator('.vpn-phase').innerText(),'Проверяем связь…');
    assert.equal(await notice.locator('span').innerText(),'Проверяем связь…');
    const checked_at = Math.floor(Date.now()/1000);
    responses['profiles.cgi'][1].check = {available:true,latency:60,checked_at};
    const next = nextRequest('check.cgi');
    await check.fulfill({status:409,json:{code:'live_not_ready',message:'Проверка рабочего Xray недоступна'}});
    const repeated = await next;
    assert.deepEqual(repeated.request().postDataJSON(),{name:'B',series:true,afterConnect:true});
    assert.equal(await page.locator('dialog[open]').count(),0);
    assert(await button.isDisabled());
    await repeated.fulfill({json:{available:true}});
    await page.locator('.vpn-notice[data-state=online]').waitFor();
    assert.equal(await page.locator('.vpn-pending').count(),0);
    assert.equal(await button.innerText(),'Отключить');
    assert(await button.isEnabled());
    assert.equal(await target.getAttribute('data-health'),'online');

    const reconnect=target.getByRole('button',{name:'Переподключить'});
    assert.equal(await hero.locator('.renewVpn17').count(),0);
    assert.equal(await page.locator('#profiles .renewVpn17').count(),1);
    const top=await reconnect.boundingBox(), bottom=await button.boundingBox();
    assert(top.y+top.height<=bottom.y && top.width===bottom.width);
    await reconnect.waitFor();
    assert(await reconnect.isEnabled());
    const renew=nextRequest('control.cgi'), live=nextRequest('check.cgi');
    await reconnect.click();
    const reconnectRequest=await renew;
    const {requestId:renewId,...renewParams}=reconnectRequest.request().postDataJSON();
    assert.match(renewId,/^[a-f0-9]{32}$/);
    assert.deepEqual(renewParams,{action:'reconnect',name:'B'});
    assert(await target.locator('.renewVpn17').isHidden());
    assert(await button.isDisabled());
    await notice.getByText('Переподключаем VPN…').waitFor();
    await reconnectRequest.fulfill({json:{}});
    const recheck=await live;
    assert.deepEqual(recheck.request().postDataJSON(),{name:'B',series:true,afterConnect:true});
    await recheck.fulfill({json:{available:true}});
    await notice.getByText('VPN переподключён').waitFor();
    assert(await reconnect.isEnabled());
    assert.equal(await button.innerText(),'Отключить');
    console.log('PASS connect at 0/9 and reconnect current profile with a live check');
    const restarting=nextRequest('control.cgi'), ping=nextRequest('check.cgi');
    await reconnect.click();
    await (await restarting).fulfill({json:{}});
    await ping;
    await target.getByRole('button',{name:'Отменить'}).click();
    await notice.getByText('VPN уже перезапущен. Проверка остановлена').waitFor();
    assert(await reconnect.isEnabled());
    const disconnect = nextRequest('control.cgi');
    await button.click();
    const stop = await disconnect;
    assert.deepEqual(stop.request().postDataJSON(),{action:'disconnect',name:'B'});
    assert.equal(await target.locator('.vpn-phase').innerText(),'Отключаем VPN…');
    responses['profiles.cgi'] = original.map(p=>({...p,active:false}));
    await stop.fulfill({json:{}});
    await page.locator('.vpn-notice[data-state=off]').waitFor();
    assert(await target.locator('.renewVpn17').isHidden());
    assert.equal(await page.locator('#profiles .active').count(),0);

    await page.setViewportSize({width:375,height:844});
    const connect = nextRequest('control.cgi'), unavailable = nextRequest('check.cgi');
    await button.click();
    const retry = await connect;
    assert(await notice.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
    responses['profiles.cgi'][1].active = true;
    responses['profiles.cgi'][1].check = {available:false,checked_at};
    await retry.fulfill({json:{}});
    await (await unavailable).fulfill({json:{available:false}});
    await notice.getByText('Профиль активен, но VPN недоступен').waitFor();
    assert(await reconnect.isEnabled());
    await reconnect.scrollIntoViewIfNeeded();
    assert(await reconnect.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
    assert.equal(await target.getAttribute('data-health'),'offline');
    const failed = nextRequest('control.cgi');
    await page.locator('#profiles tr[data-profile="A"] .profile-connect').click();
    await (await failed).fulfill({status:409,json:{message:'switch rejected'}});
    await page.getByText(/switch rejected/).waitFor();
    assert.equal(await page.locator('.vpn-pending').count(),0);
    assert.equal(await page.locator('#profiles tr.active').getAttribute('data-profile'),'B');
    await page.keyboard.press('Escape');
    assert(await button.isEnabled());
    const waitControl = nextRequest('control.cgi');
    let attempts = 0;
    await page.route(origin+'check.cgi',route=>{
        attempts++;
        return route.fulfill({status:409,json:{code:'live_not_ready',message:'Проверка рабочего Xray недоступна'}});
    });
    await page.locator('#profiles tr[data-profile="A"] .profile-connect').click();
    responses['profiles.cgi'] = original.map(p=>({...p,check:null}));
    await (await waitControl).fulfill({json:{}});
    await notice.getByText(/Xray не готов/).waitFor({timeout:15000});
    assert.equal(attempts,6);
    assert.equal(await page.locator('dialog[open]').count(),0);
    assert.equal(await page.locator('#profiles tr.active').getAttribute('data-health'),'unknown');
    assert(await button.isEnabled());
    await page.unroute(origin+'check.cgi');
    console.log('PASS delayed Xray readiness and retry limit without false status');
    responses['profiles.cgi'] = original;
    console.log('PASS switching progress, reload, live check, disconnect, unavailable and rejected switch');
}

async function testCheckAndReserve(page) {
    await page.goto(origin+'index.html?xkm-language=ru');
    const active = page.locator('#profiles .disconnect');
    await active.waitFor();
    assert.equal(await active.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(182, 50, 67)');
    const button = page.locator('.toolbar [data-i18n="check_all"]');
    const phase = page.locator('#profiles .probing .vpn-phase');
    const notice = page.locator('.vpn-notice');
    const next = () => new Promise(resolve=>page.route(origin+'check.cgi',route=>resolve(route),{times:1}));
    const payload={scope:'stability',revision:'rev',run:'sample',
        targets:Array.from({length:3},()=>({ok:true,ms:25,bytes:0}))};
    let pending = next();
    await button.click();
    for(const [index,name] of ['A','B'].entries()){
        for(let round=1;round<=3;round++){
            const request=await pending;
            assert.deepEqual(request.request().postDataJSON(),{name,diagnostic:'stability',round,run:round===1?'':'sample'});
            assert((await phase.innerText()).includes('Проверяем · '+(index+1)+'/2'));
            assert((await phase.innerText()).includes('Серия '+round+'/3'));
            assert.equal(await notice.locator('strong').innerText(),index?'Beta':'Alpha');
            if(index===0||round!==3)pending=next();
            await request.fulfill({json:payload});
        }
    }
    await phase.waitFor({state:'detached'});
    await notice.waitFor({state:'hidden'});
    const cancel = next();
    await button.click();
    const inFlight = await cancel;
    assert.equal(inFlight.request().postDataJSON().round,1);
    await button.click();
    await inFlight.fulfill({json:payload});
    await phase.waitFor({state:'detached'});
    await notice.waitFor({state:'hidden'});
    await page.locator('.tile17').first().click();
    const fields = page.locator('dialog[open] .xkm-failover-fields');
    const strategy = fields.locator('select[name=strategy]');
    const reserve = fields.locator('select[name=reserve]');
    await reserve.waitFor();
    assert.equal(await strategy.inputValue(),'fixed');
    await strategy.selectOption('fastest');
    assert(await reserve.isHidden());
    await strategy.selectOption('fixed');
    assert.equal(await reserve.inputValue(),'B');
    await strategy.selectOption('fastest');
    let body;
    const respond = route=>{
        if(route.request().method()!=='POST')return route.fallback();
        body=route.request().postDataJSON();
        return route.fulfill({json:{config:body,status:{code:'searching'}}});
    };
    await page.route(origin+'failover.cgi',respond);
    await fields.locator('button[type=submit]').click();
    await page.waitForFunction(()=>document.querySelector('.xkm-failover').dataset.strategy==='fastest');
    assert.deepEqual(body,{enabled:true,autoReturn:true,primary:'A',reserve:'',strategy:'fastest'});
    assert.equal(await page.locator('#profiles [data-failover-role=reserve]').count(),0);
    await fields.locator('select[name=strategy]:enabled').waitFor();
    await assertSaved(fields.locator('button[type=submit]'));
    const backupSwitch=fields.locator('.xkm-failover-toggle').first();
    const returnSwitch=fields.locator('button[name=autoReturn]');
    const returnNote=fields.locator('.failover-help');
    await returnSwitch.click();
    await returnNote.waitFor({state:'hidden'});
    assert.equal(body.enabled,true);
    assert.equal(body.autoReturn,false);
    await backupSwitch.click();
    await fields.locator('button[name=autoReturn]:disabled').waitFor();
    assert.equal(body.enabled,false);
    await backupSwitch.click();
    await fields.locator('button[name=autoReturn]:enabled').waitFor();
    assert.equal(body.enabled,true);
    assert.equal(await returnSwitch.getAttribute('aria-pressed'),'false');
    await returnSwitch.click();
    await returnNote.waitFor();
    assert.equal(body.autoReturn,true);
    await page.unroute(origin+'failover.cgi',respond);
    console.log('PASS disconnect colour, live batch progress and fastest strategy');
}

async function testPreferredPair(page,responses) {
    const original=responses['profiles.cgi'], previous=responses['failover.cgi'];
    const actions=[];
    responses['profiles.cgi']=[...original.map(p=>({...p})), ...['C','D'].map(name=>({...original[1],name,title:'Server '+name}))];
    let reject=true;
    const intercept=async route=>{
        const req=route.request();
        if(req.method()!=='POST')return route.fallback();
        const file=new URL(req.url()).pathname.slice(1), body=req.postDataJSON();
        actions.push([file,body]);
        let result={};
        if(file==='failover.cgi'){
            if(reject)return route.fulfill({status:409,json:{message:'conflict'}});
            responses[file]=result={config:body,status:null};
        }else if(file==='metadata.cgi'){
            responses['profiles.cgi']=body.order.map(id=>responses['profiles.cgi'].find(p=>p.name===id));
        }else if(file==='control.cgi'){
            for(const p of responses['profiles.cgi'])p.active=p.name===body.name;
        }else if(file==='check.cgi'){
            const p=responses['profiles.cgi'].find(p=>p.name===body.name);
            p.check={available:true,latency:20,checked_at:Math.floor(Date.now()/1000)};
            result={available:true};
        }
        await route.fulfill({json:result});
    };
    const files=['failover.cgi','control.cgi','metadata.cgi','check.cgi'];
    for(const f of files)await page.route(origin+f,intercept);
    await page.setViewportSize({width:1360,height:940});
    await page.goto(origin+'index.html?xkm-language=ru');
    const tile=page.locator('.tile17').first(), form=page.locator('dialog[open] .xkm-failover');
    const strategy=form.locator('select[name=strategy]'), save=form.locator('button[type=submit]');
    await tile.click();
    await form.locator('select[name=strategy]:enabled').waitFor();
    assert.deepEqual(await strategy.locator('option').allTextContents(),[
        'Только выбранный резервный VPN','Сначала резерв, затем VPN с минимальной задержкой',
        'Доступный VPN с минимальной задержкой'
    ]);
    await assertSaved(save);
    await strategy.selectOption('fastest');
    assert(await save.isEnabled());
    await strategy.selectOption('fixed');
    await assertSaved(save);
    await strategy.selectOption('preferred');
    await form.locator('select[name=primary]').selectOption('D');
    await form.locator('select[name=reserve]').selectOption('C');
    assert.match(await form.locator('.strategy-help').innerText(),/резерв.*задержки/);
    assert.equal(actions.length,0);
    await save.click();
    await form.getByText(/conflict/).waitFor();
    assert.deepEqual(actions.map(a=>a[0]),['failover.cgi']);
    assert(await save.isEnabled());
    reject=false;
    await save.click();
    await page.locator('.vpn-notice[data-state=online]').waitFor();
    assert.deepEqual(actions.slice(1).map(a=>a[0]),['failover.cgi','metadata.cgi','control.cgi','check.cgi']);
    assert.deepEqual(actions[1][1],{enabled:true,autoReturn:true,primary:'D',reserve:'C',strategy:'preferred'});
    assert.deepEqual(actions[2][1].order,['D','C','A','B']);
    assert.equal(actions[3][1].name,'D');
    assert.equal(actions[3][1].action,'connect');
    const main=page.locator('#profiles tr:first-child[data-failover-role=primary].active');
    await main.waitFor();
    assert.equal(await main.getAttribute('data-profile'),'D');
    assert.equal(await page.locator('#profiles tr:nth-child(2) .xkm-failover-role').innerText(),'Резервный VPN');
    assert(await main.locator('.name').evaluate(el=>parseFloat(getComputedStyle(el).paddingLeft)>=6));
    assert(await main.locator('.xkm-failover-role').evaluate(el=>+getComputedStyle(el).fontWeight>=600));
    await tile.click();
    await form.locator('select[name=strategy]:enabled').waitFor();
    await assertSaved(save);
    await save.evaluate(el=>el.form.requestSubmit());
    assert.equal(actions.length,5);
    await page.setViewportSize({width:375,height:844});
    const label=form.locator('.strategy-choice>span');
    for(const mode of ['fixed','fastest','preferred']){
        await strategy.selectOption(mode);
        assert.equal(await label.innerText(),await strategy.locator('option:checked').innerText());
        assert(await label.evaluate(el=>el.clientHeight>=el.scrollHeight && el.clientWidth>=el.scrollWidth));
    }
    await assertSaved(save);
    assert(await page.locator('dialog[open]').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await page.keyboard.press('Escape');
    for(const f of files)await page.unroute(origin+f,intercept);
    responses['profiles.cgi']=original;
    responses['failover.cgi']=previous;
    console.log('PASS preferred pair, failed save, automatic order, activation, no duplicate restart');
}

async function testLogPeriod(page,log,responses,calls) {
    const original=responses['recovery-log.cgi'];
    const range=log.locator('.logPeriod17 select'),from=log.locator('.logPeriod17 input').first(),to=log.locator('.logPeriod17 input').last();
    const refresh=log.getByRole('button',{name:/^(Обновить|Refresh)$/});
    const rows=log.locator('article'),counts=log.locator('.recoveryTotals17 strong');
    assert.equal(await range.inputValue(),'total');
    assert(await from.isHidden());
    const starts=await page.evaluate(()=>{
        window.savedNow=Date.now;
        Date.now=()=>+new Date('2027-01-02T02:00:00');
        return ['2026-12-03T23:59','2026-12-04T00:00','2026-12-27T00:00','2026-12-28T00:00',
            '2027-01-01T00:00','2027-01-01T01:29:59','2027-01-01T01:30','2027-01-01T02:00','2027-01-02T00:00']
            .map(d=>Date.parse(d)/1000);
    });
    try {
        responses['recovery-log.cgi']={...original,totals:{A:{incidents:11}},
            events:[original.events.find(e=>e.name==='B'),...starts.map(start=>({name:'A',start,end:start+15,status:'restored',restarts:0}))]};
        await refresh.click();
        await log.locator('.logProfile17:enabled').waitFor();
        const before=calls.filter(f=>f==='recovery-log.cgi').length;
        for(const [id,n] of [['today',1],['last24',2],['week',6],['last7',7],['month',5],['last30',8],['total',9]]){
            await range.selectOption(id);
            assert.equal(await rows.count(),n,id);
            assert.deepEqual(await counts.allTextContents(),[String(n),String(n)]);
        }
        await range.selectOption('custom');
        await from.fill('2027-01-01T01:30');
        assert.equal(await rows.count(),3);
        assert.match(await log.locator('.probeSummary17').innerText(),/9 (из|of) 11/);
        assert.match(await log.locator('.incidentFilter17 small').innerText(),/3 (из|of) 3/);
        assert(await page.locator('dialog[open]').evaluate(e=>e.scrollWidth<=e.clientWidth));
        await from.fill('');
        assert.equal(await rows.count(),0);
        assert(await log.locator('p.warn17').isVisible());
        await from.fill('2027-01-03T00:00');
        assert(await log.locator('p.warn17').isVisible());
        await from.fill('2027-01-01T01:30');
        await log.locator('.logProfile17').selectOption('B');
        assert.equal(await rows.count(),0);
        assert.equal(await counts.count(),0);
        assert.match(await log.innerText(),/За выбранный период|No incidents recorded for this period/);
        await log.locator('.logProfile17').selectOption('A');
        assert.equal(await rows.count(),3);
        assert.equal(calls.filter(f=>f==='recovery-log.cgi').length,before);
        await refresh.click();
        await log.locator('.logProfile17:enabled').waitFor();
        assert.equal(await from.inputValue(),'2027-01-01T01:30');
        assert.equal(await rows.count(),3);
        const reopen=async()=>{
            await page.locator('dialog[open] .drawerHead17 .back17').click();
            await page.locator('dialog[open] .outageButton17').click();
            await log.locator('.logProfile17:enabled').waitFor();
            await log.locator('.logProfile17').selectOption('A');
        };
        await reopen();
        assert.equal(await range.inputValue(),'custom');
        assert.equal(await from.inputValue(),'2027-01-01T01:30');
        assert.equal(await rows.count(),3);
        await to.fill('2027-01-01T01:29');
        assert(await log.locator('p.warn17').isVisible());
        await to.fill('2027-01-01T01:30');
        assert.equal(await rows.count(),1);
        await from.fill('2027-01-01T00:00');
        await to.fill('2027-01-01T01:29');
        assert.equal(await rows.count(),2); // Includes 01:29:59.
        await reopen();
        assert.equal(await to.inputValue(),'2027-01-01T01:29');
        assert.equal(await rows.count(),2);
        await to.fill('');
        assert.equal(await rows.count(),5);
        await from.fill('2027-01-01T01:30');
        await range.selectOption('last24');
        await reopen();
        assert.equal(await range.inputValue(),'last24');
        assert.equal(await rows.count(),2);
        await range.selectOption('custom');
        assert.equal(await from.inputValue(),'2027-01-01T01:30');
        assert.equal(await to.inputValue(),'');
        assert.equal(await rows.count(),3);
        await range.selectOption('total');
        await reopen();
        assert.equal(await range.inputValue(),'total');
        assert.equal(await rows.count(),9);
    } finally {
        responses['recovery-log.cgi']=original;
        await page.evaluate(()=>{Date.now=window.savedNow;delete window.savedNow});
    }
}

async function run(browser) {
    const page = await browser.newPage({locale:'ru-RU',serviceWorkers:'block'});
    page.setDefaultTimeout(7500);
    const errors = [], calls = [], external = [], sent = [];
    let release = {tag_name:'v1.7.2'};
    page.on('pageerror', error => errors.push(error.message));
    const ref='ext:geosite_refilter.dat:refilter', available=[ref,'ext:geosite_v2fly.dat:whatsapp','ext:geoip_zkeenip.dat:telegram'];
    let probeState='ready';
    const live={enabled:[ref],options:{mode:'selective',asnEnabled:false},custom:{vpnDomains:[],directDomains:[],vpnIPs:[],directIPs:[],blockDomains:[],blockIPs:[]}};
    const responses={
        'update.cgi?daily':{tag_name:'v1.7.0'},
        'recovery-log.cgi':{
            since:1701000000,profiles:[{name:'A',title:'Alpha'},{name:'B',title:'Beta'}],
            totals:{A:{incidents:4,restored:1,restarts:2},B:{incidents:1,restored:0,restarts:0}},
            events:[{name:'B',start:1701005000,end:null,failed:1,status:'retrying',restarts:0},
                    {name:'A',start:1701002200,status:'switched',backup:'B',end:1701002260,backupAt:1701002260,
                     follow:'returned',firstReply:1701002380,probes:6,answers:6,confirmedAt:1701002980,returnedAt:1701002985},
                    {name:'A',start:1701001100,end:1701001160,status:'switched'},
                    {name:'A',start:1701000800,end:1701000820,status:'interrupted'},
                    {name:'A',start:1701000300,end:1701000362,failed:3,status:'restored',restarts:1}]
        },
        'monitor.cgi':{model:'KN-1011',wan:'eth0',protocol:'vless',age:8000,uptime:200000,session:'1234',counters:{up:1,down:2},server:'edge.example.org:443',ip:'192.0.2.1'},
        'configs.cgi':{config:{outbounds:[{protocol:'vless'}]}},
        'profiles.cgi':['Alpha','Beta'].map((title,i)=>({name:i?'B':'A',title,active:i===0,comment:'',
            tags:i?{protocol:'Hysteria 2',transport:'QUIC',security:'TLS',salamander:true}
                  :{protocol:'VLESS',transport:'TCP',security:'REALITY'},check:{available:true,history:[],latency:48}})),
        'traffic.cgi':{date:'2026-12-27',weekStart:'2026-12-21',last7Start:'2026-12-21',last30Start:'2026-11-28',hours:{'10':{down:1,up:0}},
            profiles:{A:{today:{down:1,up:0},week:{down:3,up:0},last7:{down:3,up:0},month:{down:6,up:0},last30:{down:10,up:0},total:{down:10,up:0}}},
            days:{'2026-11-30':{down:4,up:0},'2026-12-04':{down:3,up:0},'2026-12-26':{down:2,up:0},'2026-12-27':{down:1,up:0}}},'autocheck.cgi':{enabled:true,managed:true,interval:60},
        'routing-v140.cgi':{...live,available,rules:[],catalog:available.map(ref=>({ref,name:ref.split(':')[2],kind:'domain'})),adCategories:[],assignments:{vpn:[ref],direct:[],block:[],ads:[]}},
        'routing-profiles-v140.cgi':{profiles:[]},'user-lists-v140.cgi':{lists:[]},'sources-v140.cgi':{installed:[]},
        'failover.cgi':{config:{enabled:true,autoReturn:true,primary:'A',reserve:'B'},status:{code:'primary_healthy'}},
        'failover-notifications.cgi':{writable:true,telegram:{enabled:true},smtp:{enabled:false},interfaces:[]},
        'failover-notifications.cgi?summary':{telegram:{enabled:true},smtp:{enabled:false}},'first-run.cgi?profiles':[],'first-run.cgi':{ok:true},
        'ad-stats.cgi':{active:true,hits:15,since:1798308961}
    };

    await page.route('**/*',async route=>{
        const req=route.request(), url=new URL(req.url());
        if (url.pathname.endsWith('/update.cgi') && url.search==='?manual') {
            external.push(url.href);
            return route.fulfill({status:release.status||200, json:release,
                headers:{'Access-Control-Allow-Origin':'*'}});
        }
        if (url.origin!==new URL(origin).origin) return route.abort();
        const file=url.pathname.split('/').pop()||'index.html';
        if (/^[\w.-]+\.(html|js|css|png)$/.test(file) && fs.existsSync(path.join(www,file))) {
            return route.fulfill({path:path.join(www,file)});
        }
        const name=file+url.search;
        calls.push(name);
        if (req.method()==='POST') sent.push([name,req.postDataJSON()]);
        if(file==='autocheck.cgi'&&req.method()==='POST'){
            const body=req.postDataJSON();
            if(typeof body==='number')responses[file].enabled=!!body;
            else responses[file].interval=body.interval;
        }
        if(file==='metadata.cgi'&&req.method()==='POST'){
            const data=req.postDataJSON();
            if(data.field==='reconnect')responses['profiles.cgi'].find(p=>p.name===data.name).reconnect=data.value;
        }
        if(file==='live.cgi'){
            if(req.method()==='GET')return route.fulfill({json:{state:probeState}});
            const data=req.postDataJSON();
            if(data.action==='validate')return route.fulfill({json:{state:'validated'}});
            assert.deepEqual(data,{action:'apply',confirmed:true});
            probeState='ready';
            return route.fulfill({json:{state:probeState}});
        }
        if(file==='check.cgi'&&req.postDataJSON().diagnostic){
            const scope=req.postDataJSON().diagnostic;
            if(scope==='stability'){
                if(busyOnce&&req.postDataJSON().round===2){
                    busyOnce=false;
                    return route.fulfill({status:409,json:{code:'probe_busy'}});
                }
                if(req.postDataJSON().round===1)stabilityStep=0;
                const n=stabilityStep++;
                assert.equal(req.postDataJSON().round,n+1);
                assert.equal(req.postDataJSON().run,n?'sample':'');
                const hits=Math.max(0,stabilityHits-n*3);
                const targets=['www.gstatic.com','speed.cloudflare.com','github.com'].map((host,i)=>({
                    host,ok:i<hits,bytes:i<hits&&i===1?524288:0,ms:410,http:i<hits?'200':'000',reason:i<hits?'':'timeout'
                }));
                if(stabilityHits===6||stabilityHits===7){
                    for(const t of targets)Object.assign(t,{ok:true,reason:'',http:'200'});
                    if(stabilityHits===6||n!==1)Object.assign(targets[1],{ok:false,http:'403',bytes:4096,reason:'http'});
                }
                return route.fulfill({json:{scope,targets,run:'sample',revision:stabilityChange&&n?'changed':'original'}});
            }
            return route.fulfill({json:{scope,targets:[
                {host:'www.gstatic.com',ok:true,http:'204',ms:122,reason:''},
                {host:'api.ipify.org',ok:false,http:'000',ms:8000,reason:'timeout'}
            ]}});
        }
        if (file==='certificate.cgi') return route.fulfill({
            body:Buffer.from([48,...Array(155).fill(0)]),contentType:'application/pkix-cert'
        });
        return route.fulfill({json:responses[name]||responses[file]||{}});
    });

    await testSaveButtons(page);
    await testOrder(page, responses, sent);
    await testSwitch(page, responses);
    await testCheckAndReserve(page);
    await testPreferredPair(page,responses);
    await page.goto(origin+'first-run.html');
    await page.locator('#link').fill(link);
    const submitted=page.waitForRequest(req=>req.method()==='POST' && req.url()===origin+'first-run.cgi');
    await page.locator('#start').click();
    const profile=(await submitted).postDataJSON();
    assert.equal(profile.name,'VPN-1');
    assert.equal(profile.config.outbounds[1].settings.address,'vpn.invalid');

    let stabilityHits,stabilityStep,stabilityChange,busyOnce=true;
    const cards=page.locator('.tile17 small');
    const channel=page.locator('dialog[open] .notification-channels form').first();
    for (const [file,lang,width,enabled,auto,telegram,smtp] of [
        ['index.html','ru',1360,true,true,true,false],
        ['index-v140.html','en',375,false,false,false,true],
        ['index.html','ru',375,true,false,true,true],
        ['index.html','en',1360,false,false,false,false]
    ]) {
        await page.setViewportSize({width,height:844});
        const en=lang==='en';
        const before=external.length, first=calls.length;
        Object.assign(responses['failover.cgi'].config,{enabled,autoReturn:auto});
        const switches={telegram:{enabled:telegram},smtp:{enabled:smtp}};
        responses['failover-notifications.cgi?summary']=switches;
        Object.assign(responses['failover-notifications.cgi'],switches);
        responses['profiles.cgi'][0].reconnect='off';
        responses['profiles.cgi'][1].reconnect='normal';
        await page.goto(origin+file+'?xkm-language='+lang);
        const off=en?'Off':'Выключено';
        await page.waitForFunction(off=>{
            const [fail,note]=document.querySelectorAll('.tile17 small');
            return fail && (fail.textContent.includes('Alpha')||fail.textContent===off)
                && note && (note.textContent===off||note.textContent.includes('SMTP')||note.textContent==='Telegram');
        },off);
        await page.waitForSelector('.auto17[aria-pressed=true]');
        assert.equal(await page.locator('#autoMinutes,.interval17').count(),0);
        const info=page.getByRole('button',{name:en?'How automatic checks work':'Как работает автопроверка'});
        const help=page.locator('dialog.autoHelp17[open]');
        const autoPosts=()=>sent.filter(([file])=>file==='autocheck.cgi').length;
        if(width===375){
            const [checkBox,refreshBox]=await Promise.all(['[data-i18n="check_all"]','button:last-child'].map(
                sel=>page.locator('.toolbar > '+sel).boundingBox()));
            assert.ok(Math.abs(checkBox.y-refreshBox.y)<2);
        }
        const beforeHelp=autoPosts();
        await info.click();
        assert.deepEqual(await help.locator('dd').allTextContents(),en?
            ['Once an hour','Every minute','Before switching','Every 2 minutes']:
            ['Раз в час','Каждую минуту','Перед переключением','Каждые 2 минуты']);
        assert.ok(await help.evaluate(el=>el.scrollWidth<=el.clientWidth));
        assert.ok((await help.innerText()).includes(en?'3 seconds':'3 секунды'));
        await page.keyboard.press('Escape');
        await help.waitFor({state:'hidden'});
        assert.equal(autoPosts(),beforeHelp);
        assert.equal(await info.evaluate(el=>document.activeElement===el),true);
        await page.locator('.auto17').click();
        await page.waitForSelector('.auto17[aria-pressed=false]');
        await info.click();
        assert.equal(await help.locator('dd').first().textContent(),en?'Off':'Обход выключен');
        await help.getByRole('button',{name:en?'Close':'Закрыть'}).click();
        await page.locator('.auto17').click();
        await page.waitForSelector('.auto17[aria-pressed=true]');
        assert.equal(responses['autocheck.cgi'].interval,60);
        assert.equal(autoPosts(),beforeHelp+2);
        for(const [managed,interval,expected] of [
            [true,15,en?'Every 15 min':'Каждые 15 мин'],
            [false,15,en?'Custom cron schedule':'По расписанию cron'],
            [true,60,en?'Once an hour':'Раз в час']
        ]){
            Object.assign(responses['autocheck.cgi'],{managed,interval});
            await page.evaluate(()=>window.dispatchEvent(new Event('xkm-auto-refresh')));
            await page.waitForSelector('.auto17[data-schedule="'+(managed?interval:'cron')+'"]');
            await info.click();
            assert.equal(await help.locator('dd').first().textContent(),expected);
            await page.keyboard.press('Escape');
        }
        const rowB=page.locator('#profiles tr').nth(1);
        const statusTexts=await rowB.evaluate(row=>{
            const saved=row.profileData;
            const repaint=hits=>{
                const check={available:true,checked_at:Math.floor(Date.now()/1000),scope:'fresh'};
                paintCheck(row,{...saved,check,stability:{hits,at:check.checked_at,latency:88}});
                return row.dataset.healthLabel;
            };
            const labels=[9,4,0].map(repaint);
            paintCheck(row,saved);
            return labels;
        });
        assert.deepEqual(statusTexts,en?['Stable','Unstable','Unreachable']:['Стабилен','Нестабилен','Недоступен']);
        // The primary lost its live session, then failed separate return probes.
        const outcomes=await rowB.evaluate(row=>{
            const saved=row.profileData,now=Math.floor(Date.now()/1000);
            const render=(scope,available,offset,hits=9)=>{
                const check={scope,available,checked_at:now-5,latency:available?314:null};
                const stability={at:check.checked_at+offset,hits,latency:1822};
                paintCheck(row,{...saved,active:false,check,stability});
                return [row.dataset.health,row.dataset.healthLabel,row.cells[5].textContent,
                    row.cells[3].querySelector('small')?.textContent];
            };
            const list=[render('live',false,-3100),render('fresh',false,-3000),render('fresh',false,-1),
                render('fresh',true,-3000,0),render('fresh',false,0),render('fresh',false,1)];
            paintCheck(row,saved);
            return list;
        });
        for(const [state,label,delay,stamp] of outcomes.slice(0,3)){
            assert.deepEqual([state,label,delay],['offline',en?'Unreachable':'Недоступен','—']);
            assert(stamp.startsWith(en?'Last check · ':'Последняя проверка · '));
        }
        assert.deepEqual(outcomes[3].slice(0,2),['online',en?'Reachable':'Доступен']);
        assert.match(outcomes[3][2],/^314/);
        for(const [state,label,delay] of outcomes.slice(4)){
            assert.deepEqual([state,label],['online',en?'Stable':'Стабилен']);
            assert.equal(delay.replace(/\D/g,''),'1822');
        }
        const alpha=responses['profiles.cgi'][0],oldCheck=alpha.check;
        const activeLabels=await page.locator('#profiles tr.active').evaluate(row=>{
            const saved=row.profileData;
            const now=Math.floor(Date.now()/1000);
            paintCheck(row,{...saved,active:true,check:{available:true,checked_at:now,scope:'live',latency:340},
                stability:{hits:0,rounds:[0,0,0],at:now-3100}});
            const labels=Array.from(row.querySelectorAll('td small'),x=>x.textContent);
            paintCheck(row,saved);
            return labels;
        });
        assert(activeLabels.some(s=>s.includes(en?'Stability test · 0 of 9':'Тест стабильности · 0 из 9')));
        assert(activeLabels.some(s=>s.startsWith(en?'Live VPN · ':'Рабочий VPN · ')));
        alpha.stability={at:1701000000,hits:9,history:[
            {at:1701000000,hits:4,rounds:[3,1,0],retries:5,hourly:true},
            {at:1701000100,hits:9,rounds:[3,3,3],retries:0,hourly:false}]};
        const beforeHistory=sent.length;
        await page.locator('#profiles tr').first().locator('button.plain17').last().click();
        const tabs=page.locator('dialog[open] .profileTabs17 button');
        assert.equal(await tabs.count(),3);
        assert.equal(await tabs.first().getAttribute('aria-pressed'),'true');
        assert(!(await page.locator('dialog[open] .diagnose17').isVisible()));
        const editName=page.locator('dialog[open] .profileForm17 input').first();
        await editName.fill('Draft');
        await tabs.nth(2).click();
        const history=page.locator('dialog[open] .checkHistory17');
        await history.locator('.scoreRow17').nth(1).waitFor();
        assert.equal(await history.locator('table').count(),0);
        assert.match(await history.locator('.scoreRow17').first().innerText(),/9 (из|of) 9/);
        assert.match(await history.locator('.scoreRow17').last().innerText(),/3\/3.*1\/3.*0\/3/);
        assert.match(await history.locator('.scoreRow17').last().innerText(),/По расписанию|Scheduled/);
        delete alpha.stability;
        assert(await page.locator('dialog[open]').evaluate(e=>e.scrollWidth<=e.clientWidth));
        assert.equal(sent.length,beforeHistory);
        alpha.check=oldCheck;
        await page.locator('dialog[open] .drawerHead17 .back17').click();
        assert.equal(await tabs.first().getAttribute('aria-pressed'),'true');
        assert.equal(await editName.inputValue(),'Draft');
        await page.keyboard.press('Escape');
        await page.locator('#profiles tr').nth(1).locator('button.plain17').last().click();
        const footer=page.locator('dialog[open] .profileFooter17');
        assert.equal(await footer.locator('button').count(),2);
        assert.equal(await page.locator('.profileForm17 select[name=reconnect]').count(),0);
        await footer.locator('.delete').click();
        await page.locator('dialog.xkm-message-dialog[open]').waitFor();
        await page.keyboard.press('Escape');
        await footer.locator('.config17').click();
        await page.locator('dialog[open] #editor-cancel').waitFor();
        const json=page.locator('#config-text:not([readonly])');
        await json.waitFor();
        const originalJson=await json.inputValue();
        await assertSaved(page.locator('#editor-save'));
        await json.fill('{}');
        assert(await page.locator('#editor-save').isEnabled());
        await json.fill(originalJson);
        await assertSaved(page.locator('#editor-save'));
        await page.locator('dialog[open].xkm-modal .back17').click();
        await footer.waitFor();
        const unchanged=sent.length;
        const metaSave=page.locator('.profileForm17 button.primary');
        await assertSaved(metaSave);
        const oldName=await editName.inputValue();
        await editName.fill('Edited');
        assert(await metaSave.isEnabled());
        await editName.fill(oldName);
        await assertSaved(metaSave);
        await editName.fill('Edited');
        await metaSave.click();
        await footer.waitFor({state:'hidden'});
        assert(!sent.slice(unchanged).some(([f,p])=>f==='live.cgi'||p?.field==='reconnect'));
        assert.equal(responses['profiles.cgi'][1].reconnect,'normal');
        await page.locator('#profiles tr').first().locator('button.plain17').last().click();
        await tabs.nth(1).click();
        assert.equal(await page.locator('.profileChecks17 button').count(),1);
        const stability=page.locator('dialog[open] .stability17');
        const beforeStability=sent.length;
        for(const [hits,label] of [[9,en?'Stable':'Стабилен'],[6,en?'Available':'Доступен'],[7,en?'Available':'Доступен'],[2,en?'Unstable':'Нестабилен'],[0,en?'Unavailable':'Недоступен'],[-1,en?'Test incomplete':'Проверка не завершена']]){
            stabilityStep=0;stabilityHits=hits;stabilityChange=hits<0;
            const expectWait=busyOnce;
            if(hits===9)await page.locator('dialog[open] .stabilityButton17').click();
            else await stability.getByRole('button',{name:en?'Run again':'Повторить проверку'}).click();
            if(expectWait)await stability.getByText('Идёт другая проверка. Серия 2/3 начнётся автоматически…').waitFor();
            await stability.getByRole('status').filter({hasText:label}).waitFor();
            assert.equal(stabilityStep,hits<0?2:3);
            if(hits===6||hits===7){
                assert.match(await stability.getByRole('status').innerText(),new RegExp(hits+' (из|of) 9'));
                assert.match(await stability.innerText(),/Cloudflare · HTTP 403/);
            }
            assert.equal(await stability.locator('section').count(),hits<0?1:3);
            assert(await page.locator('dialog[open]').evaluate(e=>e.scrollWidth<=e.clientWidth));
        }
        assert(!sent.slice(beforeStability).some(([f])=>f==='control.cgi'));
        await page.locator('dialog[open] .drawerHead17 .back17').click();
        assert.equal(await tabs.nth(1).getAttribute('aria-pressed'),'true');
        await tabs.first().click();
        const form=page.locator('dialog[open] .profileForm17');
        assert.equal(await form.locator('select[name=reconnect]').count(),0);
        const initial=sent.length;
        await assertSaved(form.locator('button.primary'));
        await page.keyboard.press('Escape');
        await form.waitFor({state:'hidden'});
        assert(!sent.slice(initial).some(([f,p])=>f==='live.cgi'||p?.field==='reconnect'));
        await page.locator('.tile17').first().click();
        const switching=page.locator('dialog[open] .xkm-failover');
        await switching.locator('select[name=strategy]:enabled').waitFor();
        assert.equal(await switching.locator('.profileTabs17,select[name=reconnect]').count(),0);
        const switchesInDrawer=switching.locator('.xkm-failover-toggle');
        assert.equal(await switchesInDrawer.count(),2);
        assert.equal(await switchesInDrawer.first().getAttribute('aria-pressed'),String(enabled));
        assert.equal(await switchesInDrawer.last().isDisabled(),!enabled);
        assert.equal(await switching.locator('.failover-help').isVisible(),enabled&&auto);
        assert.doesNotMatch(await switching.innerText(),/Xray|пяти|five|минут|minutes/i);
        assert(await page.locator('dialog[open]').evaluate(e=>e.scrollWidth<=e.clientWidth));
        await page.keyboard.press('Escape');
        await page.getByRole('button',{name:en?'Panel settings':'Настройки панели',exact:true}).click();
        const restartSettings=page.getByRole('button',{name:en?'Xray restart on failure':'Перезапуск Xray при сбое',exact:true});
        await restartSettings.click();
        const recovery=page.locator('dialog[open] .recoveryPane17');
        const profile=recovery.locator('select[name=recoveryProfile]');
        const mode=recovery.locator('select[name=reconnect]');
        await mode.waitFor();
        assert.equal(await profile.inputValue(),'A');
        assert.equal(await mode.inputValue(),'off');
        assert(await recovery.locator('button.primary').isDisabled());
        await profile.selectOption('B');
        assert.equal(await mode.inputValue(),'normal');
        assert.match(await recovery.innerText(),/один раз|once/i);
        await page.locator('dialog[open] .drawerHead17 .back17').click();
        await restartSettings.click();
        await mode.waitFor();
        await profile.selectOption('A');
        await mode.selectOption('persistent');
        assert(await page.locator('dialog[open]').evaluate(e=>e.scrollWidth<=e.clientWidth));
        const prior=sent.length;
        if(width===375){
            probeState='missing';
            await recovery.locator('button.primary').click();
            const confirm=page.locator('dialog.xkm-message-dialog[open]');
            await confirm.waitFor();
            assert.match(await confirm.textContent(),/127[.]0[.]0[.]1/);
            await page.keyboard.press('Escape');
            await recovery.locator('button.primary:enabled').waitFor();
            assert.deepEqual(sent.slice(prior),[['live.cgi',{action:'validate'}]]);
            await recovery.locator('button.primary').click();
            await confirm.locator('.primary').click();
        }else await recovery.locator('button.primary').click();
        await recovery.getByRole('status').filter({hasText:en?'Recovery mode saved':'Режим сохранён'}).waitFor();
        assert.equal(responses['profiles.cgi'][1].reconnect,'normal');
        await page.keyboard.press('Escape');
        assert(!sent.slice(initial).some(([file])=>file==='failover.cgi'));
        assert.deepEqual(sent.slice(prior).map(([file,data])=>data.action),
                         width===375?['validate','validate','apply','set']:['set']);
        assert.deepEqual(sent.filter(([f])=>f==='metadata.cgi').at(-1)[1],{action:'set',name:'A',field:'reconnect',value:'persistent'});
        await page.locator('#profiles tr').first().locator('button.plain17').last().click();
        await tabs.nth(2).click();
        await page.locator('dialog[open] .historyButton17').click();
        await page.locator('dialog[open] .recoverLog17 article').first().waitFor();
        assert.equal(await page.locator('dialog[open] .recoverLog17 .logProfile17').inputValue(),'A');
        assert(await page.locator('dialog[open] .recoverLog17 .logProfile17').isHidden());
        await page.locator('dialog[open] .incidentFilter17 select').selectOption('restored');
        assert.equal(await page.locator('dialog[open] .recoverLog17 article').count(),1);
        assert.match(await page.locator('dialog[open] .recoverLog17 article').innerText(),/00:01:02/);
        await page.locator('dialog[open] .drawerHead17 .back17').click();
        assert.equal(await tabs.nth(2).getAttribute('aria-pressed'),'true');
        await page.keyboard.press('Escape');
        const labels=await cards.allTextContents();
        assert.equal(labels[0].includes('Alpha') && labels[0].includes('Beta'),enabled);
        assert.equal(/Автовозврат|Auto-return/i.test(labels[0]),auto);
        assert.equal(labels[1].includes('Telegram'),telegram);
        assert.equal(labels[1].includes('SMTP'),smtp);
        assert.equal(external.length,before);
        assert(!calls.slice(first).includes('failover-notifications.cgi'));

        assert.deepEqual(await page.locator('.xkm-traffic select option').evaluateAll(xs=>xs.map(x=>x.value)),['today','week','last7','month','last30','total']);
        assert.equal(await page.locator('.xkm-traffic option[value=week]').textContent(),en?'Current week':'Текущая неделя');
        const usage=page.locator('.flow17');
        const checkPeriod=async (value,amount,start,count)=>{
            await usage.locator('select').selectOption(value);
            assert.ok((await usage.locator('.number17').textContent()).startsWith(String(amount)+' '));
            assert.ok((await usage.locator('.usage-dates17').textContent()).startsWith(start));
            assert.equal(await usage.locator('.plot17>div').count(),count);
            assert.equal(await page.locator('#profiles tr').first().locator('[data-traffic-profile] div').last().textContent(),await usage.locator('.number17').textContent());
        };
        await checkPeriod('today',1,'27.12.2026',24);
        await checkPeriod('week',3,'21.12.2026',7);
        assert.equal(await usage.locator('option[value=last7]').textContent(),en?'Last 7 days':'Последние 7 дней');
        await checkPeriod('last7',3,'21.12.2026',7);
        await checkPeriod('month',6,'01.12.2026',31);
        assert.equal(await usage.locator('.no-sample17').count(),24);
        assert.equal(await usage.locator('.plot17 .future17').count(),4);
        await checkPeriod('last30',10,'28.11.2026',30);
        await checkPeriod('total',10,'30.11.2026',28);
        const old=responses['traffic.cgi'];
        const {days,profiles}=old;
        const four=Object.fromEntries([28,29,30,31].map(d=>['2026-12-'+d,{down:d-27,up:0}]));
        const yearEnd={...old,date:'2026-12-31',weekStart:'2026-12-28',last7Start:'2026-12-25',last30Start:'2026-12-02',
                       days:four,profiles:{A:{...profiles.A,days:four,week:profiles.A.total,last7:profiles.A.total,month:profiles.A.total}}};
        responses['traffic.cgi']=yearEnd;
        await page.evaluate(()=>window.refreshTrafficNow());
        const checkScale=async(value,start,end,n,first)=>{
            await checkPeriod(value,10,start,n);
            assert.equal(await usage.locator('.usage-dates17 span').textContent(),start+' – '+end);
            const columns=await usage.locator('.plot17>div').evaluateAll(cols=>cols.map(c=>[c.title.slice(0,5),c.childElementCount]));
            assert.deepEqual(columns.filter(c=>c[1]).map(c=>c[0]),['28.12','29.12','30.12','31.12']);
            assert.equal(columns.findIndex(c=>c[1]),first);
            assert.equal(columns[0][0],start.slice(0,5));
            assert.equal(columns.at(-1)[0],end.slice(0,5));
            const ticks=await usage.locator('.usage-axis17 span').allTextContents();
            assert.equal(ticks.length,n);
            assert.equal(ticks[0],start.slice(0,5));
            assert.equal(ticks.at(-1),end.slice(0,5));
            if(n<=7)assert.deepEqual(ticks,columns.map(c=>c[0]));
            assert(await usage.locator('.history17').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
            const positions=await usage.locator('.usage-axis17 span').evaluateAll(ticks=>ticks.filter(t=>t.textContent).map(t=>{
                const r=document.createRange();r.selectNodeContents(t);
                const {left,right}=r.getBoundingClientRect();return {left,right};
            }));
            assert(positions.every((p,i)=>!i||positions[i-1].right<p.left),'Traffic date labels must not overlap');
        };
        await checkScale('week','28.12.2026','03.01.2027',7,0);
        assert.equal(await usage.locator('.plot17 .future17').count(),3);
        await checkScale('last7','25.12.2026','31.12.2026',7,3);
        assert.equal(await usage.locator('.no-sample17').count(),3);
        await checkScale('month','01.12.2026','31.12.2026',31,27);
        await checkScale('last30','02.12.2026','31.12.2026',30,26);
        await checkScale('total','28.12.2026','31.12.2026',4,0);
        responses['traffic.cgi']=old;
        await page.evaluate(()=>window.refreshTrafficNow());
        if (width===1360 && enabled) {
            responses['traffic.cgi']={...old,days:{'2026-12-26':days['2026-12-26'],'2026-12-27':days['2026-12-27']},
                profiles:{A:{...profiles.A,month:profiles.A.week,total:profiles.A.week}}};
            await page.evaluate(()=>window.refreshTrafficNow());
            await checkPeriod('week',3,'21.12.2026',7);
            assert.equal(await usage.locator('.no-sample17').count(),5);
            await checkPeriod('month',3,'01.12.2026',31);
            assert.equal(await usage.locator('.usage-dates17 small').textContent(),'Данные с 26.12.2026');
            await checkPeriod('total',3,'26.12.2026',2);
            responses['traffic.cgi']={...old,date:'2028-02-02',days:{},profiles:{A:{month:{down:0,up:0}}}};
            await page.evaluate(()=>window.refreshTrafficNow());
            await checkPeriod('month',0,'01.02.2028',29);
            assert.equal(await usage.locator('.plot17>div>div').count(),0);
            assert.equal(await usage.locator('.plot17 .future17').count(),27);
            responses['traffic.cgi']={...old,days:{'2026-09-10':{down:9,up:0},'2026-12-27':{down:1,up:0}}};
            await page.evaluate(()=>window.refreshTrafficNow());
            await checkPeriod('total',10,'10.09.2026',4);
            assert.equal(await usage.locator('.no-sample17').count(),2);
            assert.deepEqual(await usage.locator('.usage-axis17 span').allTextContents(),['09.2026','10.2026','11.2026','12.2026']);
            const history={'2026-12-28':{down:90,up:0},'2026-12-29':{down:1,up:1},'2027-01-04':{down:2,up:1}};
            responses['traffic.cgi']={...old,date:'2027-01-04',weekStart:'2027-01-04',last7Start:'2026-12-29',days:history,
                profiles:{A:{...profiles.A,days:history,week:{down:2,up:1},last7:{down:3,up:2}}}};
            await page.evaluate(()=>window.refreshTrafficNow());
            await checkPeriod('week',3,'04.01.2027',7);
            await checkPeriod('last7',5,'29.12.2026',7);
            await usage.getByRole('button',{name:/Статистика/}).click();
            const daily=page.locator('.days17');
            await daily.locator('table').waitFor();
            for(const profile of ['', 'A']){
                await daily.locator('select').first().selectOption(profile);
                await daily.locator('select').last().selectOption('week');
                assert.equal(await daily.locator('.plot17>div').count(),7);
                assert.equal(await daily.locator('.plot17 .future17').count(),6);
                await daily.locator('select').last().selectOption('last7');
                const rows=await daily.locator('table').innerText();
                assert.match(rows,/2026-12-29/);
                assert.doesNotMatch(rows,/2026-12-28/);
                assert.match(rows,/2027-01-04/);
                await daily.getByText('По неделям').click();
                assert.equal(await daily.locator('.period-link17').count(),2);
                assert.match(await daily.locator('tr').last().innerText(),/92 Б/);
                await daily.getByText('По месяцам').click();
                assert.equal(await daily.locator('.period-link17').count(),2);
                await daily.locator('.period-link17').last().click();
                assert.match(await daily.locator('table').innerText(),/2026-12-28/);
                assert.doesNotMatch(await daily.locator('table').innerText(),/2027-01-04/);
                assert.equal(await daily.locator('.plot17>div').count(),31);
                assert.equal(await daily.locator('.plot17>div>div').count(),2);
                await daily.locator('select').last().selectOption('last7');
            }
            await page.keyboard.press('Escape');
            responses['traffic.cgi']=old;
        }
        const liveCard=page.locator('.fail-live17');
        assert.equal(await liveCard.isVisible(),enabled);
        if(enabled && auto){
            const vpn=page.locator('.details17 .ip17');
            await vpn.locator('button').click();
            await vpn.getByText('192.0.2.1').waitFor();
            const tab=detail=>page.evaluate(detail=>document.dispatchEvent(new CustomEvent('xkm:tab',{detail})),detail);
            await page.evaluate(()=>{
                Object.defineProperty(document,'hidden',{value:true,configurable:true});
                document.dispatchEvent(new Event('visibilitychange'));
                delete document.hidden;
            });
            await tab('routing');
            assert.ok((await vpn.textContent()).includes('192.0.2.1'));
            for(const [status,msg] of [
                [{code:'primary_failed',failures:1,limit:3},'1/3'],
                [{code:'switched'},'Резерв активен'],
                [{code:'recovering',successes:2,recoveryLimit:6},'2/6'],
                [{code:'returned'},'Основной VPN активен']
            ]){
                responses['failover.cgi'].status=status;
                await tab('vpn');
                await page.waitForFunction(msg=>document.querySelector('.fail-live17').textContent.includes(msg),msg);
            }
            assert.ok((await vpn.textContent()).includes('192.0.2.1'));
            responses['monitor.cgi'].session='5678';
            await tab('vpn');
            await vpn.getByText('Показать IP').waitFor();
        }
        await page.locator('.tile17').nth(1).click();
        await channel.waitFor({state:'attached'});
        const zone=page.getByLabel(en?'Time zone for Telegram and email':'Часовой пояс для Telegram и почты');
        assert.equal(await zone.locator('option[value="180"]').textContent(),en?'UTC+03:00 · Moscow':'UTC+03:00 · Москва');
        assert(await zone.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
        assert.equal(calls.slice(first).filter(x=>x==='failover-notifications.cgi').length,1);
        if (telegram && !smtp) {
            responses['failover-notifications.cgi'].telegram.enabled=false;
            await channel.locator('button[aria-pressed]').first().click();
            await page.waitForFunction(off=>document.querySelectorAll('.tile17 small')[1].textContent===off,off);
            assert.deepEqual(sent.at(-1),['failover-notifications.cgi',{channel:'telegram',enabled:false}]);
        }
        await page.keyboard.press('Escape');
        await page.getByRole('button',{name:en?'Panel settings':'Настройки панели',exact:true}).click();
        const deviceName=page.locator('dialog[open] .deviceName17');
        await deviceName.locator('button').click();
        await assertSaved(deviceName.locator('button.primary'));
        await deviceName.locator('input').fill('Дом <Giga>');
        await deviceName.locator('button.primary').click();
        await deviceName.locator('.deviceTitle17').filter({hasText:'Дом <Giga>'}).waitFor();
        assert.equal(await page.locator('.host17').textContent(),'Дом <Giga>');
        assert.deepEqual(sent.at(-1),['failover-notifications.cgi',{routerName:'Дом <Giga>'}]);
        await deviceName.locator('button').click();
        await deviceName.locator('input').fill('');
        await deviceName.locator('button.primary').click();
        await deviceName.locator('.deviceTitle17').filter({hasText:'KN-1011'}).waitFor();
        const journalButton=page.getByRole('button',{name:en?'Event log':'Журнал событий',exact:true});
        assert.equal(await journalButton.count(),0);
        await page.keyboard.press('Escape');
        await page.locator('.tile17').first().click();
        const primaryChoice=switching.locator('select[name=primary]');
        await primaryChoice.selectOption('B');
        const priorJournal=sent.length;
        const log=page.locator('dialog[open] .recoverLog17');
        {
        const history=responses['recovery-log.cgi'],base=1701000000;
        const change=(name,backup,sec)=>({name,backup,start:base+sec-20,backupAt:base+sec,end:base+sec,status:'switched',follow:'stopped',stoppedAt:base+sec});
        responses['recovery-log.cgi']={...history,pair:{primary:'B',reserve:'A'},events:[
            change('C','D',300),change('B','C',200),
            {...change('A','B',100),follow:'returned',stoppedAt:null,returnedAt:base+500,answers:6,probes:8}],
            transitions:[{from:'C',to:'D',fromTitle:'IT-GARAGE DE',toTitle:'HomeServer-H2',role:'temporary',kind:'backup',at:base+300},
              {from:'D',fromTitle:'HomeServer-H2',to:'A',toTitle:'Alpha',role:'primary',kind:'return',at:base+500}]};
        await journalButton.click();
        await log.locator('.vpnStream17').waitFor();
        const items=log.locator('.vpnEvent17');
        assert.equal(await log.locator('.logProfile17').inputValue(),'');
        assert.deepEqual(await log.locator('.vpnCounts17 strong').allTextContents(),['3','4','1']);
        assert.deepEqual(await items.evaluateAll(rs=>rs.map(r=>r.dataset.kind)),['return','backup','failed','backup','failed','backup','failed']);
        assert.match(await items.first().innerText(),/HomeServer-H2 → Alpha/);
        assert.match(await items.first().innerText(),/00:06:40/);
        assert.match(await items.nth(1).innerText(),/00:03:20/);
        assert.match(await items.nth(2).innerText(),/IT-GARAGE DE/);
        assert.match(await items.nth(2).innerText(),/00:01:20/);
        assert.match(await items.nth(3).innerText(),/Временный резерв|Temporary backup/);
        if(process.env.XKM_TIMELINE_PREVIEW&&!en)await page.locator('dialog[open]').screenshot({path:process.env.XKM_TIMELINE_PREVIEW+width+'.png'});
        await items.first().locator('summary').click();
        assert.match(await items.first().innerText(),/6 (из|of) 8/);
        assert(await page.locator('dialog[open]').evaluate(e=>e.scrollWidth<=e.clientWidth));
        await log.locator('.vpnOrder17').click();
        assert.equal(await items.first().getAttribute('data-kind'),'failed');
        responses['recovery-log.cgi']={...history,events:[change('B','A',500),{...change('A','B',100),follow:'returned',returnedAt:base+500}]};
        await log.getByRole('button',{name:en?'Refresh':'Обновить',exact:true}).click();
        await log.locator('.logProfile17:enabled').waitFor();
        assert.equal(await items.count(),4);
        assert.equal(await items.last().getAttribute('data-kind'),'return');
        responses['recovery-log.cgi']=history;
        }
        await log.getByRole('button',{name:en?'Refresh':'Обновить',exact:true}).click();
        await log.locator('.logProfile17:enabled').waitFor();
        await log.locator('.logProfile17').selectOption('A');
        await log.locator('article').first().waitFor();
        assert.deepEqual(await log.locator('.logProfile17 option').allTextContents(),[en?'All VPNs':'Все VPN','Alpha','Beta']);
        assert.equal(await log.locator('.logProfile17').inputValue(),'A');
        const incidents=log.locator('article');
        assert.equal(await incidents.count(),4);
        assert.match(await incidents.first().innerText(),/00:12:05/);
        assert.match(await incidents.first().innerText(),/3 (мин|min) 0/);
        assert.match(await incidents.first().innerText(),/Beta/);
        await incidents.nth(1).locator('button').click();
        assert.match(await incidents.nth(1).innerText(),/старой записи|older entry/);
        await incidents.last().locator('button').click();
        assert.match(await incidents.last().innerText(),/00:01:02/);
        assert.deepEqual(await log.locator('.recoveryTotals17 strong').allTextContents(),['4','1','2','1']);
        const eventFilter=log.getByRole('combobox',{name:en?'Event type':'Тип события'});
        const beforeFiltering=calls.filter(f=>f==='recovery-log.cgi').length;
        assert.equal(await eventFilter.inputValue(),'all');
        assert(await eventFilter.evaluate(el=>el.clientWidth>200));
        assert.match(await eventFilter.locator('option[value=switched]').innerText(),/\(2\)/);
        await eventFilter.selectOption('switched');
        assert.equal(await incidents.count(),2);
        assert.match(await incidents.first().innerText(),/00:12:05/);
        await eventFilter.selectOption('legacy');
        assert.equal(await incidents.count(),1);
        assert.match(await incidents.locator('b.blue17').innerText(),/нет данных о возврате|no return data/);
        assert.match(await incidents.innerText(),/00:01:00/);
        await eventFilter.selectOption('unknown');
        assert.equal(await incidents.count(),1);
        assert.match(await incidents.innerText(),/не зафиксировал|Neither recovery/);
        assert.equal(await incidents.locator('.warn17').count(),0);
        await eventFilter.selectOption('restart');
        assert.match(await incidents.innerText(),/00:01:02/);
        await eventFilter.selectOption('all');
        assert.equal(await incidents.count(),4);
        await eventFilter.selectOption('returned');
        assert.equal(await incidents.count(),1);
        assert.match(await incidents.innerText(),/00:12:05/);
        assert.match(await log.locator('.incidentFilter17 small').innerText(),/1 (из|of) 4/);
        assert.equal(await log.locator('.recoveryTotals17 strong').first().innerText(),'4');
        assert.equal(calls.filter(f=>f==='recovery-log.cgi').length,beforeFiltering);
        assert(await page.locator('dialog[open]').evaluate(e=>e.scrollWidth<=e.clientWidth));
        assert.equal(await page.getByRole('button',{name:en?'Panel session':'Сеанс панели',exact:true}).count(),0);
        const refreshLog=log.getByRole('button',{name:en?'Refresh':'Обновить',exact:true});
        const callsBefore=calls.length;
        await refreshLog.click();
        await log.locator('.logRefresh17').filter({hasText:/Новых событий нет|No new events/}).waitFor();
        assert(calls.slice(callsBefore).includes('recovery-log.cgi'));
        assert.equal(await eventFilter.inputValue(),'returned');
        assert.equal(await incidents.count(),1);
        const beta=responses['profiles.cgi'][1],savedCheck=beta.check;
        beta.check={available:true,checked_at:1701000550,scope:'fresh',history:[{ms:null,at:1701000500},{ms:421,at:1701000550}]};
        await log.locator('.logProfile17').selectOption('B');
        assert.equal(await eventFilter.inputValue(),'all');
        await eventFilter.selectOption('pending');
        assert.match(await incidents.innerText(),/Сбой продолжается|Outage in progress/);
        await refreshLog.click();
        await log.locator('.probeSummary17').filter({hasText:'Beta'}).waitFor();
        assert.deepEqual(await log.locator('.recoveryTotals17 strong').allTextContents(),['1','1']);
        beta.check=savedCheck;
        beta.reconnect='off';
        await refreshLog.click();
        await log.locator('.logProfile17:enabled').waitFor();
        assert.equal(await log.locator('.logProfile17').inputValue(),'B');
        await page.route(origin+'recovery-log.cgi',r=>r.fulfill({status:503,json:{}}),{times:1});
        await refreshLog.click();
        await log.locator('.logRefresh17.warn17').waitFor();
        assert.equal(await log.locator('article').count(),1);
        responses['profiles.cgi'][0].reconnect='off';
        await refreshLog.click();
        await log.locator('.logProfile17:enabled').waitFor();
        assert.deepEqual(await log.locator('.logProfile17 option').allTextContents(),[en?'All VPNs':'Все VPN','Alpha','Beta']);
        assert.equal(await log.locator('article').count(),1);
        await page.locator('dialog[open] .drawerHead17 .back17').click();
        await journalButton.waitFor();
        assert.equal(await primaryChoice.inputValue(),'B');
        assert.equal(sent.length,priorJournal);
        await journalButton.click();
        await log.locator('.logProfile17:enabled').waitFor();
        await log.locator('.logProfile17').selectOption('A');
        await testLogPeriod(page,log,responses,calls);
        await page.keyboard.press('Escape');
        await page.locator('.tile17').first().click();
        await page.waitForFunction(()=>document.querySelector('dialog[open] select[name=primary]')?.value==='A');
        await page.keyboard.press('Escape');
        const beforeSettings=calls.length;
        await page.getByRole('button',{name:en?'Panel settings':'Настройки панели',exact:true}).click();
        const installed=fs.readFileSync(path.join(www,file),'utf8').match(/class="manager-version">([^<]+)/)[1];
        assert((await page.locator('dialog[open]').innerText()).includes(installed));
        assert(!calls.slice(first).includes('certificate.cgi'));
        await page.locator('#ca-open').click();
        await page.locator('#ca-get:enabled').waitFor();
        assert.match(await page.locator('#ca-sha').innerText(),/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/);
        assert(await page.locator('#ca-info').evaluate(e=>e.scrollWidth<=e.clientWidth));
        await page.locator('#ca-close').click();
        await page.locator('#ca-info').waitFor({state:'hidden'});
        assert(await page.locator('dialog[open]').evaluate(e=>e.scrollWidth<=e.clientWidth));
        assert.equal(await page.locator('.prefs17 .probeCard17').count(),0);
        const xrayLine=page.locator('.prefs17 .between17').filter({hasText:en?'Xray uptime':'Сеанс Xray'});
        await xrayLine.locator('b').filter({hasText:/^02:\d\d:\d\d$/}).waitFor();
        assert.doesNotMatch(await page.locator('.prefs17').innerText(),/Проверка рабочего Xray|Running Xray checks/i);
        assert(!calls.slice(beforeSettings).includes('live.cgi'));
        const check=page.getByRole('button',{name:en?'Check for updates':'Проверить обновления',exact:true});
        for (const item of [{status:429},{tag_name:'v1.7.2'}]) {
            release=item;
            await check.click();
            await page.waitForFunction(value=>document.querySelector('dialog[open] .versionCard17 [role=status]').textContent.includes(value),
                String(item.status||item.tag_name));
            assert(await check.isEnabled());
            assert(await page.locator('.versionCard17').evaluate(e=>e.scrollWidth<=e.clientWidth && e.querySelector('strong span').textContent.startsWith('v')));
            assert.equal(await page.locator('.transfer17 button').count(),2);
        }
        assert.equal(external.length,before+2);
        assert.equal(calls.slice(first).filter(name=>name==='certificate.cgi').length,1);
        assert.deepEqual(errors,[]);
        console.log('PASS',file,lang,width,'tiles, notifications, certificate, update check');
    }
    await page.keyboard.press('Escape');
    assert(!calls.includes('ad-stats.cgi'));
    await page.locator('.xkm-nav button').nth(1).click();
    const stats=page.locator('.xkm-ad-stats');
    await stats.evaluate(el=>el.parentElement.scrollIntoView({block:'center'}));
    await stats.waitFor({state:'visible'});
    assert.equal(await stats.locator('strong').innerText(),'15');
    const post=sent.length, reset=stats.getByRole('button');
    await reset.click();
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({state:'hidden'});
    assert.equal(sent.length,post);
    await reset.click();
    const since=responses['ad-stats.cgi'].since;
    responses['ad-stats.cgi']={active:true,hits:0,since:since+60};
    await page.locator('dialog[open] button.primary').last().click();
    await page.waitForFunction(()=>document.querySelector('.xkm-ad-stats strong').textContent==='0');
    assert.equal(sent.length,post+1);
    assert.deepEqual(sent.at(-1),['ad-stats.cgi',{reset:true,since}]);
    assert.deepEqual(errors,[]);
    const ru='ext:geoip_v2fly.dat:ru', priv='ext:geoip_v2fly.dat:private';
    const rule=(outbound,...sources)=>({outbound,sources,tag:''});
    const routing=responses['routing-v140.cgi'];
    routing.rules=[rule('direct',priv),rule('vless-reality',ref),rule('direct',ru)];
    const db={file:'geoip_v2fly.dat',kind:'ip',aliases:[],size:1024,modified:12345};
    responses['sources-v140.cgi'].installed=[{...db,categories:[ru,priv].map(ref=>({ref,category:ref.split(':')[2],system:true}))}];
    const busyRef='ext:geoip_v2fly.dat:google',freeRef='ext:geoip_v2fly.dat:telegram';
    responses['sources-v140.cgi'].installed[0].categories.push(...[busyRef,freeRef].map(ref=>({ref,category:ref.split(':')[2],removable:true})));
    const owners=responses['routing-profiles-v140.cgi'];
    owners.profiles=[{id:'one',name:'тест',enabled:[busyRef]},{id:'two',name:'Second',assignments:{direct:[busyRef]}}];
    await page.locator('.xkm-nav button').nth(2).click();
    const badge=page.locator('#source-rows .category-item');
    await page.waitForFunction(()=>document.querySelectorAll('#source-rows .category-item[data-state=direct]').length===2);
    const lockedBadge=badge.filter({hasText:'google'}),freeBadge=badge.filter({hasText:'telegram'});
    const lock=lockedBadge.locator('.categoryLock17');
    const removeLinked=lockedBadge.locator('.category-remove');
    await removeLinked.waitFor();
    assert.equal(await badge.locator('.gold17').count(),2);
    assert(await freeBadge.locator('.category-remove').isVisible());
    const beforeLock=sent.length;
    await removeLinked.click();
    assert.match(await page.locator('#xkm-dialog-message').innerText(),/google.*geoip_v2fly.dat.*тест.*Second/);
    await page.keyboard.press('Escape');
    assert.equal(sent.length,beforeLock);
    await removeLinked.click();
    await page.locator('dialog[open] button.primary').last().click();
    await page.waitForFunction(()=>document.querySelector('.category-remove:not(:disabled)'));
    assert.deepEqual(sent.at(-1),['category-edit-v140.cgi',{action:'remove-linked',ref:busyRef,confirmed:true,owners:[{id:'one',name:'тест'},{id:'two',name:'Second'}]}]);
    const prevEnabled=routing.enabled;
    routing.enabled=[busyRef];owners.profiles=[];
    await page.evaluate(()=>window.panelUI.sources());
    assert.match(await lock.getAttribute('title'),/current route|Применить настройки/);
    routing.enabled=prevEnabled;
    responses['routing-profiles-v140.cgi']={};
    await page.evaluate(()=>window.panelUI.sources());
    assert.match(await lock.getAttribute('title'),/Refresh|Обновите/);
    responses['routing-profiles-v140.cgi']=owners;
    await page.evaluate(()=>window.panelUI.sources());
    assert(await lockedBadge.locator('.category-remove').isVisible());
    assert.equal(await badge.locator('.categoryLock17').count(),0);
    console.log('PASS profile and route locks, dialog, unknown and unlocked states');
    const colors=await page.locator('#source-rows .category-item[data-state=direct]').evaluateAll(items=>items.map(e=>getComputedStyle(e).backgroundColor));
    assert.deepEqual(colors,['rgb(27, 50, 81)','rgb(27, 50, 81)']);
    const states=await page.evaluate(({ru,priv,ref})=>{
        const routes={options:{mode:'foreign'},enabled:[ru],sourceAliases:{'alias.dat':'real.dat'},rules:[
            {outbound:'direct',sources:['ext:alias.dat:RU']},
            {outbound:'vless-reality',sources:[ref,'ext:real.dat:ru']},
            {outbound:'xkm-category-block',sources:[ru]},
            {outbound:'other',sources:['ext:other.dat:foo']}
        ]};
        const map=window.xkmCategoryStatus.active(routes);
        return [ru,priv,ref,'ext:real.dat:ru','ext:other.dat:foo'].map(k=>map.get(k)||'inactive');
    },{ru,priv,ref});
    assert.deepEqual(states,['block','inactive','vpn','direct','unknown']);
    assert.deepEqual(errors,[]);
    console.log('PASS live category colors, aliases and rule order');
    console.log('PASS first run, hidden counter, reset cancellation and confirmation');

    responses['guard.cgi']={mode:'off',ready:false,paused:false};
    await page.goto(origin+'index.html?xkm-language=ru');
    const toggle=page.locator('.guard17 input');
    await page.locator('.guard17 select').selectOption('strict');
    assert.match(await page.locator('#guard-hint').innerText(),/раз в минуту/);
    await toggle.click();
    assert.doesNotMatch(await page.locator('#xkm-dialog-message').innerText(),/\?/);
    assert.equal(await page.locator('dialog[open] button.primary').last().innerText(),'Включить');
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('.guard17 input').disabled);
    assert.equal(await toggle.isChecked(),false);
    await toggle.click();
    responses['guard.cgi']={mode:'strict',ready:true,paused:false};
    await page.locator('dialog[open] button.primary').last().click();
    await page.locator('.guard17[data-tone=on] input:enabled').waitFor();
    assert.deepEqual(sent.at(-1),['guard.cgi',{mode:'strict'}]);
    responses['guard.cgi'].ready=false;
    await page.evaluate(()=>window.refreshGuard());
    await page.locator('.guard17[data-tone=error]').waitFor();
    console.log('PASS KillSwitch cancel, strict mode and missing rules');

    const updatePage=origin+'index.html?xkm-language=ru';
    const notice=page.locator('section.release17').first();
    const panelTag=fs.readFileSync(path.join(www,'index.html'),'utf8').match(/class="manager-version">([^<]+)/)[1];
    const futureTag=patch=>'v'+(Number(panelTag.slice(1).split('.')[0])+1)+'.0.'+patch;
    const testRelease={tag_name:futureTag(0),digest:'sha256:'+'a'.repeat(64),body:'## Изменения\n\n- **VPN**\n- <img> Исправления'};
    responses['update.cgi?daily']=testRelease;
    await page.goto(updatePage);
    await notice.waitFor();
    assert.equal(await notice.locator('img').count(),0);
    assert.equal(await notice.locator('.releaseNotes17 h4').innerText(),'Изменения');
    assert.equal(await notice.locator('.releaseNotes17 li strong').innerText(),'VPN');
    assert.match(await notice.innerText(),/<img> Исправления/);
    await notice.locator('.primary').click();
    await page.locator('dialog[open] button.primary').last().waitFor();
    await page.keyboard.press('Escape');
    await notice.getByText('Напомнить позже').click();
    await page.reload();
    await page.waitForTimeout(300);
    assert.equal(await notice.isVisible(),false);
    testRelease.tag_name=futureTag(1);
    await page.reload();
    await notice.getByText('Пропустить версию').click();
    await page.reload();
    await page.waitForTimeout(300);
    assert.equal(await notice.isVisible(),false);
    assert.equal(sent.filter(([file])=>file==='update.cgi').length,0);
    testRelease.tag_name=futureTag(2);
    responses['update.cgi']={job:'test-id'};
    responses['update.cgi?status']={job:'test-id',stage:'rolledback'};
    await page.reload();
    await notice.locator('.primary').click();
    await page.locator('dialog[open] button.primary').last().click();
    await notice.getByText(/Предыдущая версия восстановлена/).waitFor();
    assert.deepEqual(sent.filter(([file])=>file==='update.cgi'),[['update.cgi',{tag:futureTag(2),digest:'a'.repeat(64),confirmed:true}]]);
    responses['update.cgi?daily']={tag_name:'v1.7.0'};
    responses['update.cgi?status']={job:'test-id',stage:'done',tag:panelTag};
    const success=page.locator('dialog[open].xkm-message-dialog');
    for(const job of ['test-id','']){
        // Resume an installation, then simulate a reload from a pre-fix panel.
        await page.evaluate(value=>localStorage.setItem('xkm.release.job',value),job);
        await page.reload();
        await success.getByText('XKeen Manager успешно обновлён до версии '+panelTag.slice(1)+'.').waitFor();
        await success.getByRole('button',{name:'OK'}).click();
        await page.reload();
        await page.waitForLoadState('domcontentloaded');
        assert.equal(await success.count(),0);
    }
    console.log('PASS release notes, defer, skip, explicit consent, rollback and one-time success');

    await page.goto(origin+'index.html?xkm-language=ru');
    stabilityHits=9;stabilityChange=false;
    const ids=[],createStart=sent.length;
    for(const title of ['🇩🇪 Германия 2','Польша 2']){
        await page.evaluate(()=>openAddProfile());
        await page.evaluate(({title,link})=>{
            editorText.value=link;
            newName.value=title;
            return editorSave.onclick();
        },{title,link});
        const created=sent.filter(([file,p])=>file==='configs.cgi'&&p.action==='create').at(-1)[1];
        assert.match(created.name,/^profile_[0-9a-f]{24}$/);
        ids.push(created.name);
    }
    assert.notEqual(...ids);
    await page.evaluate(()=>openAddProfile());
    await page.evaluate(()=>{
        editorText.value='hy2://test@server.invalid:8443?alpn=h3&obfs=salamander&obfs-password=testmask&sni=#Test%20HY2';
        editorText.dispatchEvent(new Event('input'));
        if(newName.value!=='Test HY2')throw Error('HY2 profile title');
        return editorSave.onclick();
    });
    const hy=sent.filter(([file,p])=>file==='configs.cgi'&&p.action==='create').at(-1)[1];
    assert.deepEqual(sent.slice(createStart).filter(([f])=>f==='check.cgi'||f==='control.cgi'),
        [...ids,hy.name].flatMap(name=>[1,2,3].map(round=>['check.cgi',{name,diagnostic:'stability',round,run:round===1?'':'sample'}])));
    assert.equal(hy.config.outbounds[1].protocol,'hysteria');
    assert.equal(hy.config.outbounds[1].streamSettings.finalmask.udp[0].settings.password,'testmask');
    await page.evaluate(()=>{
        const server={address:'example.invalid',port:443,users:[{id:'sample',flow:'vision'}]};
        const data={outbounds:[{protocol:'vless',settings:{vnext:[server]},streamSettings:{network:'tcp'}}]};
        const converted=parseImport(JSON.stringify(data),true,{}).outbounds[1];
        if(converted.settings.id!=='sample'||converted.settings.vnext||converted.streamSettings.network!=='tcp')throw Error('flat settings');
        server.users.push({id:'another'});
        try{parseImport(JSON.stringify(data),true,{})}catch(e){if(e.message.includes('vnext'))return;throw e}
        throw Error('ambiguous import');
    });
    await page.getByRole('button',{name:'Настройки панели',exact:true}).click();
    const download=page.waitForEvent('download');
    await page.getByRole('button',{name:'Экспорт настроек'}).click();
    const file=await download;
    const version=fs.readFileSync(path.join(www,'index.html'),'utf8').match(/class="manager-version">v([\d.]+)/)[1];
    assert.ok(file.suggestedFilename().startsWith('XKeen-'+version+'-'));
    const buffer=fs.readFileSync(await file.path());
    const historyCopy=JSON.parse(buffer).traffic;
    assert.deepEqual(historyCopy,{date:'2026-12-27',profiles:{A:{days:{},hours:{},total:{up:0,down:10}}}});
    responses['traffic.cgi?restore']={restored:true};
    assert.deepEqual(JSON.parse(buffer).killSwitch,{mode:'strict'});
    responses['guard.cgi']={mode:'selective',ready:true,paused:false};
    const guardWrites=()=>sent.filter(([file])=>file==='guard.cgi').length;
    const beforeGuard=guardWrites();
    await page.locator('.prefs17 input[type=file]').setInputFiles({name:'settings.json',mimeType:'application/json',buffer});
    const restoreGuard=page.getByLabel('Восстановить KillSwitch · Строгий');
    assert.equal(await restoreGuard.isChecked(),false);
    await page.getByRole('button',{name:'Начать импорт'}).click();
    await page.getByText(/Ошибок 0/).waitFor();
    assert.deepEqual(sent.filter(([file,p])=>file==='configs.cgi'&&p.action==='restore-meta').map(([,p])=>p.title),['Alpha','Beta']);
    assert.equal(guardWrites(),beforeGuard);
    await page.goto(origin+'index.html?xkm-language=ru');
    await page.getByRole('button',{name:'Настройки панели',exact:true}).click();
    await page.locator('.prefs17 input[type=file]').setInputFiles({name:'settings.json',mimeType:'application/json',buffer});
    assert.equal(sent.some(([file])=>file==='traffic.cgi?restore'),false);
    await page.getByLabel('Статистика трафика VPN').check();
    await restoreGuard.check();
    await page.getByRole('button',{name:'Начать импорт'}).click();
    await page.locator('#xkm-dialog-message').getByText(/Строгий режим/).or(page.locator('#xkm-dialog-message').filter({hasText:'Строгий режим'})).first().waitFor();
    assert.equal(guardWrites(),beforeGuard);
    responses['guard.cgi']={mode:'strict',ready:true,paused:false};
    await page.locator('dialog[open] button.primary').last().click();
    await page.getByText(/Ошибок 0/).waitFor();
    assert.deepEqual(sent.filter(([file])=>file==='traffic.cgi?restore'),[['traffic.cgi?restore',historyCopy]]);
    assert.equal(guardWrites(),beforeGuard+1);
    assert.deepEqual(sent.filter(([file])=>file==='guard.cgi').at(-1)[1],{mode:'strict'});
    const openBackup=async data=>{
        await page.goto(origin+'index.html?xkm-language=ru');
        await page.getByRole('button',{name:'Настройки панели',exact:true}).click();
        await page.locator('.prefs17 input[type=file]').setInputFiles({
            name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
        await page.getByRole('button',{name:'Начать импорт'}).waitFor();
    };
    const legacy=JSON.parse(buffer);
    delete legacy.traffic;
    await openBackup(legacy);
    assert.equal(await page.getByLabel('Статистика трафика VPN').count(),0);
    const conflict=JSON.parse(buffer);
    conflict.vpn[0].config.outbounds[0].tag='other';
    await openBackup(conflict);
    await page.getByLabel('VPN-профили · 2').uncheck();
    await page.getByLabel('Статистика трафика VPN').check();
    await page.getByRole('button',{name:'Начать импорт'}).click();
    await page.getByText(/Нет совпадения VPN/).waitFor();
    assert.equal(sent.filter(([file])=>file==='traffic.cgi?restore').length,1);
    console.log('PASS distinct IDs, VLESS migration, filename, metadata, traffic, legacy and conflicts');

    // Drive the real dashboard with a simulated router clock and visibility.
    const active = responses['profiles.cgi'][0];
    const failover = responses['failover.cgi'].config;
    failover.enabled = false;
    active.dashboardProbeAllowed = true;
    active.serverTime = 1800000000;
    active.check = null;
    let probes = 0;
    let complete;
    await page.route(origin+'check.cgi', async route => {
        probes++;
        assert.deepEqual(route.request().postDataJSON(), {name:responses['profiles.cgi'].find(p=>p.active).name,dashboard:true,series:true});
        await new Promise(resolve => { complete = resolve; });
        const target = responses['profiles.cgi'].find(p=>p.active);
        target.check = {available:false, latency:null, checked_at:target.serverTime};
        await route.fulfill({json:{available:false}});
    });
    await page.clock.install();
    const firstProbe = page.waitForRequest(origin+'check.cgi');
    await page.goto(origin+'index.html?xkm-language=ru');
    await firstProbe;
    const health = state => page.locator('#profiles tr.active[data-health='+state+']').waitFor();
    await health('checking');
    await page.getByText('VPN · Проверяем…',{exact:true}).waitFor();
    assert.equal(probes,1);
    complete();
    await health('offline');
    await page.getByText('VPN недоступен',{exact:true}).waitFor();
    await page.waitForFunction(()=>!statusRefreshing);
    const visibility = hidden => page.evaluate(value => {
        Object.defineProperty(document,'hidden',{configurable:true,value});
        document.dispatchEvent(new Event('visibilitychange'));
    },hidden);
    await visibility(true);
    active.serverTime += 20;
    await visibility(false);
    await page.waitForFunction(()=>!statusRefreshing);
    assert.equal(probes,1);
    active.serverTime += 40;
    const second = page.waitForRequest(origin+'check.cgi');
    await page.clock.fastForward(41000);
    await second;
    await health('checking');
    assert.equal(probes,2);
    complete();
    await health('offline');
    await page.waitForFunction(()=>!statusRefreshing);
    await visibility(true);
    active.serverTime += 120;
    await page.clock.fastForward(120000);
    assert.equal(probes,2);
    await health('unknown');
    const resumed = page.waitForRequest(origin+'check.cgi');
    await visibility(false);
    await resumed;
    await health('checking');
    assert.equal(probes,3);
    complete();
    await health('offline');
    await page.waitForFunction(()=>!statusRefreshing);
    await visibility(true);
    failover.enabled = true;
    active.dashboardProbeAllowed = false;
    active.check = {available:true,latency:35,checked_at:active.serverTime,scope:'live',
        session:responses['monitor.cgi'].session,live_since:active.serverTime-3650};
    await visibility(false);
    await health('online');
    await page.getByText('VPN подключён',{exact:true}).waitFor();
    await page.waitForFunction(()=>!statusRefreshing);
    const vpnTimer=page.locator('.vpnAge17');
    await vpnTimer.filter({hasText:/^01:00:5[0-9]$/}).waitFor();
    const card=page.locator('.hero17');
    assert.match(await card.innerText(),/Время работы с последнего подключения/);
    assert.doesNotMatch(await card.innerText(),/Xray|Проверка ·/);
    assert.match(await card.locator('.latency17').innerText(),/Задержка · 35/);
    await page.clock.fastForward(2000);
    assert.match(await vpnTimer.innerText(),/01:00:5[2-9]/);
    active.serverTime += 120;
    await page.clock.fastForward(120000);
    await health('unknown');
    assert.equal(await vpnTimer.innerText(),'—');
    await page.waitForFunction(()=>!statusRefreshing);
    assert.equal(probes,3);

    // Manually selected reserve: cron still checks A. B was healthy on connect.
    active.active = false;
    const reserve = responses['profiles.cgi'][1];
    Object.assign(reserve,{active:true, dashboardProbeAllowed:true,serverTime:active.serverTime,
        check:{available:true,latency:25,checked_at:active.serverTime}});
    await page.evaluate(()=>loadProfiles());
    await health('online');
    assert.equal(await vpnTimer.innerText(),'—');
    reserve.serverTime += 61;
    const reserveProbe = page.waitForRequest(origin+'check.cgi');
    await page.clock.fastForward(61000);
    await reserveProbe;
    await health('checking');
    complete();
    await health('offline');
    await page.getByText('VPN недоступен',{exact:true}).waitFor();
    assert.equal(probes,4);
    assert.deepEqual(errors,[]);
    console.log('PASS active probe, status, visibility, freshness and failover');
}

(async()=>{
    const browser=await chromium.launch({channel:process.env.XKM_BROWSER_CHANNEL,headless:true});
    try { await run(browser); } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
