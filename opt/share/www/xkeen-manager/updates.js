// The router caches the automatic check across devices. A manual check bypasses it.
async function xkmCheckRelease(installed, translate, manual=true) {
    const unavailable = translate('Не удалось определить версию.', 'Could not determine the version.');
    function parse(tag,local=false) {
        const match = typeof tag==='string' && /^v?(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})(-(?:dev|rc\.)\d{1,8})?$/.exec(tag);
        if (!match || (!local && match[4])) throw Error(unavailable);
        return {parts:match.slice(1,4).map(Number),preview:!!match[4]};
    }
    const {parts:current,preview}=parse(installed,true);
    let response;
    try {
        response=await fetch('update.cgi?'+(manual?'manual':'daily'),{
            headers:{'X-XKeen-Manager':'1'}, cache:'no-store',signal:AbortSignal.timeout(25000)
        });
    } catch {
        throw Error(translate('Не удалось связаться с GitHub. Повторите попытку.', 'Could not reach GitHub. Try again.'));
    }
    if (!response.ok) throw Error('GitHub · HTTP '+response.status);
    const release=await response.json().catch(()=>null);
    if (!release || release.draft || release.prerelease) throw Error(unavailable);
    const latest=parse(release.tag_name).parts;
    const index=latest.findIndex((value,i)=>value!==current[i]);
    const newer=index<0 ? preview : latest[index]>current[index];
    const message=newer?translate('Доступно обновление','Update available'):translate('Новых версий нет','No newer release');
    return {newer, message:message+' · GitHub '+release.tag_name, tag:release.tag_name,
        notes:typeof release.body==='string'?release.body.trim():'',
        digest:/^sha256:[a-f0-9]{64}$/.test(release.digest)?release.digest.slice(7):''};
}

function xkmUpdates(installed,T,anchor,request) {
    const box=document.createElement('section');
    box.className='release17';
    box.hidden=true;
    anchor.after(box);
    const key='xkm.release.';
    const get=name=>{try{return localStorage.getItem(key+name)}catch{return null}};
    const save=(name,value)=>{try{localStorage.setItem(key+name,value)}catch{}};
    const clearJob=()=>{try{localStorage.removeItem(key+'job')}catch{}};
    let busy=false, revision=0, settingsBox;
    function element(tag,value,cls=''){
        const el=document.createElement(tag);
        el.className=cls;
        el.textContent=value;
        return el;
    }
    function formatNotes(notes){
        const root=element('div','','releaseNotes17');
        let list;
        for(const raw of notes.split(/\r?\n/)){
            const line=raw.trim();
            if(!line){list=null;continue}
            const heading=line.match(/^#{1,6}\s+/);
            const bullet=line.match(/^(?:[-*+]|\d+\.)\s+/);
            const item=element(heading?'h4':bullet?'li':'p','');
            if(bullet){
                const tag=/^\d/.test(line)?'ol':'ul';
                if(list?.localName!==tag){list=element(tag,'');root.append(list)}
                list.append(item);
            }else{
                list=null;
                root.append(item);
            }
            const content=line.slice((heading||bullet)?.[0].length||0);
            for(const part of content.split(/(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/g)){
                if(part.startsWith('**')&&part.endsWith('**')&&part.length>4)item.append(element('strong',part.slice(2,-2)));
                else if(part.startsWith('\x60')&&part.endsWith('\x60')&&part.length>2)item.append(element('code',part.slice(1,-1)));
                else item.append(part);
            }
        }
        return root;
    }
    function hide(){
        box.hidden=true;
        if(settingsBox)settingsBox.hidden=true;
    }
    function show(container,release){
        const {tag,notes,digest}=release;
        const title=element('strong',T('Обновление XKeen Manager','XKeen Manager update'));
        const version=element('span',installed+' → '+tag,'releaseVersion17');
        const details=element('details','');
        details.open=true;
        details.append(element('summary',T('Что нового','What’s new')),
            formatNotes(notes||T('Автор не добавил описание выпуска.','No release notes provided.')));
        const link=element('a',T('Открыть выпуск на GitHub ↗','View release on GitHub ↗'));
        link.href='https://github.com/iRelict/XKeen-Manager/releases/tag/'+encodeURIComponent(tag);
        link.target='_blank';
        link.rel='noopener noreferrer';
        const buttons=element('div','','releaseActions17');
        function button(label,fn,cls){
            const b=element('button',label,cls);
            b.type='button';
            b.onclick=fn;
            buttons.append(b);
            return b;
        }
        const install=button(T('Установить обновление','Install update'),async()=>{
            if(busy)return;
            busy=true;
            install.disabled=true;
            try{
                if(!await xkmDialog.confirm(T(
                    'Установить '+tag+' вместо '+installed+'? Панель создаст резервную копию и проверит установку. Сохраните изменения перед перезагрузкой страницы.',
                    'Install '+tag+' over '+installed+'? The panel will back up files and verify installation. Save your changes before the page reloads.'),
                    T('Установить','Install')))return;
                const data=await request('update.cgi',{tag,digest,confirmed:true});
                if(!data.job)throw Error();
                save('job',data.job);
                await follow(data.job);
            }catch(e){
                await xkmDialog.alert(e.status===409?T('Обновление уже выполняется.','Update already running.'):
                    T('Не удалось подтвердить запуск. Проверьте состояние панели.','Could not confirm startup. Check panel status.'));
            }finally{busy=false;install.disabled=false}
        },'primary');
        const secure=location.protocol==='https:';
        install.disabled=!secure||!digest;
        button(T('Напомнить позже','Remind me later'),()=>{
            save('later',tag);save('until',String(Date.now()+86400000));hide();
        });
        button(T('Пропустить версию','Skip version'),()=>{save('skip',tag);hide()});
        container.replaceChildren(title,version,details,link,buttons);
        if(install.disabled)container.append(element('small',!secure?
            T('Откройте панель по HTTPS для установки.','Use HTTPS to install.'):
            T('Нет проверяемого пакета для этой версии.','No verifiable package for this release.')));
        container.hidden=false;
    }
    function showSuccess(tag){
        const version=tag.replace(/^v/,'');
        return xkmDialog.alert(T(
            'XKeen Manager успешно обновлён до версии '+version+'.',
            'XKeen Manager was successfully updated to version '+version+'.'));
    }
    async function status(){
        const r=await fetch('update.cgi?status',{headers:{'X-XKeen-Manager':'1'},cache:'no-store',signal:AbortSignal.timeout(8000)});
        if(!r.ok)throw Error();
        return r.json();
    }
    async function reportResult(pending){
        let tag;
        try{
            tag=sessionStorage.getItem(key+'completed');
            sessionStorage.removeItem(key+'completed');
        }catch{}
        if(tag){
            if(tag===installed)await showSuccess(tag);
            else await xkmDialog.alert(T(
                'Версия панели после обновления не совпадает с ожидаемой. Обновите страницу и проверьте версию.',
                'The loaded panel version differs from the expected update. Reload the page and check the version.'));
        }else if(pending===''){
            // Older panels cleared the job to an empty string immediately before reloading.
            clearJob();
            if(performance.getEntriesByType('navigation')[0]?.type!=='reload')return;
            const state=await status();
            if(state?.job && state.stage==='done' && state.tag===installed)await showSuccess(installed);
        }
    }
    async function follow(job){
        const progress=element('p','','releaseProgress17');
        progress.role='status';
        const stages={
            checking:T('Проверяем выпуск…','Verifying release…'),
            downloading:T('Скачиваем пакет и проверяем SHA-256…','Downloading and checking SHA-256…'),
            waiting:T('Менеджер занят. Установка продолжится автоматически, как только он освободится…','Manager busy. Installation will continue automatically when it is free…'),
            installing:T('Создаём копию и устанавливаем обновление…','Backing up and installing…'),
            busy:T('Менеджер занят уже две минуты. Обновление не началось. Повторите попытку позже.','The manager has been busy for two minutes. Installation did not start. Try again later.'),
            integrity:T('Проверка пакета не пройдена. Установка отменена.','Package verification failed. Installation cancelled.'),
            rolledback:T('Ошибка установки. Предыдущая версия восстановлена.','Installation failed. Previous version restored.'),
            recovery:T('Откат не завершён. Проверьте /opt/var/log/xkm-update.log через SSH.','Rollback incomplete. Check /opt/var/log/xkm-update.log over SSH.'),
            failed:T('Обновление не установлено. Проверьте журнал /opt/var/log/xkm-update.log.','Update failed. Check /opt/var/log/xkm-update.log.'),
            done:T('Обновление установлено. Перезагружаем панель…','Updated. Reloading panel…')
        };
        progress.textContent=stages.checking;
        if(settingsBox)settingsBox.hidden=true;
        settingsBox?.closest('dialog[open]')?.close();
        box.replaceChildren(progress);box.hidden=false;
        box.scrollIntoView({block:'nearest'});
        // Allow two extra minutes for the installer to acquire both locks.
        const deadline=Date.now()+420000;
        while(Date.now()<deadline){
            await new Promise(resolve=>setTimeout(resolve,1500));
            let state;
            try{state=await status()}catch{continue}
            if(state?.job!==job||!Object.hasOwn(stages,state.stage))continue;
            if(state.stage==='done' && !/^v\d+\.\d+\.\d+$/.test(state.tag))continue;
            progress.textContent=stages[state.stage];
            if(['checking','downloading','waiting','installing'].includes(state.stage))continue;
            clearJob();
            if(state.stage==='done'){
                try{sessionStorage.setItem(key+'completed',state.tag)}
                catch{await showSuccess(state.tag)}
                location.reload();
            }
            return;
        }
        clearJob();
        progress.textContent=T('Нет ответа. Обновите страницу для проверки состояния.','No response. Reload to check progress.');
    }
    async function check(target){
        if(busy)return T('Идёт обновление','Update in progress');
        const seq=++revision;
        const data=await xkmCheckRelease(installed,T,!!target);
        if(seq!==revision||busy)return data.message;
        hide();
        if(data.newer){
            if(target){settingsBox=target;show(target,data)}
            else if(get('skip')!==data.tag && !(get('later')===data.tag&&Number(get('until'))>Date.now()))show(box,data);
        }
        return data.message;
    }
    const pending=get('job');
    if(pending){
        busy=true;
        follow(pending).finally(()=>{busy=false});
    }else{
        reportResult(pending).catch(()=>{});
        check().catch(()=>{});
    }
    return check;
}
