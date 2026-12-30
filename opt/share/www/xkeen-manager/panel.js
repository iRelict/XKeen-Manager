// 1.7 presentation. Keep the 1.6.18 form controls and request handlers as the source of truth.
(() => {
'use strict';
const q=(s,p=document)=>p.querySelector(s), all=(s,p=document)=>Array.from(p.querySelectorAll(s));
const text=(ru,en)=>document.documentElement.lang==='ru'?ru:en;
const node=(tag,cls='',value='')=>{const el=document.createElement(tag);el.className=cls;el.textContent=value;return el};
const action=(title,fn,cls='')=>{const el=node('button',cls,title);el.type='button';el.onclick=fn;return el};

const icon=(d)=>{const s=document.createElementNS('http://www.w3.org/2000/svg','svg');
 s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');
 const path=document.createElementNS(s.namespaceURI,'path');path.setAttribute('d',d);s.append(path);return s};
const glyphs=['M12 2 3 6v6q0 6 9 10 9-4 9-10V6z M8 12l3 3 5-6','M5 8v8m0-8a3 3 0 1 1 .01 0M5 16a3 3 0 1 1-.01 0M5 15q0-4 5-4h5q4 0 4-3m0 0a3 3 0 1 1 .01 0','M3 6a9 4 0 1 0 18 0 9 4 0 1 0-18 0v12a9 4 0 0 0 18 0V6M3 12a9 4 0 0 0 18 0','M3 7h3m6 0h9M6 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 17h9m6 0h3m-9 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0','M3 7h17l-4-4M4 17h17M8 21l-4-4 4-4','M4 17h16l-2-4V9a6 6 0 1 0-12 0v4zM10 21h4'];
const header=q('header'),vpn=q('#xkm-vpn'),statusNode=q('#status'),meter=q('.xkm-traffic'),table=q('.table-wrap',vpn);
const managerVersion=q('.manager-version',header).textContent.trim();
const certificate=q('#ca-open',header);
document.body.classList.add('x17');
document.head.append(q('link[href^="panel.css"]'));
const brand=node('h1','brand17','XKeen');brand.prepend(icon('M1 3h6l16 18h-6zM17 3h6l-7 8-3-3zM8 13l3 3-4 5H1z'));brand.append(node('span','','Manager'));
const tools=node('div','row17'),pref=action('',settings,'plain17');pref.append(icon(glyphs[3]));pref.title=text('Настройки панели','Panel settings');pref.setAttribute('aria-label',pref.title);
const host=node('span','host17',location.hostname);tools.append(host,q('.language-picker'),pref);
const nav=q('.xkm-nav');all('button',nav).forEach((b,i)=>b.prepend(icon(glyphs[i])));
header.replaceChildren(brand,nav,tools);
const dashboard=node('div','pair17'),connection=node('section','box17 hero17'),flow=node('section','box17 flow17');
const art=document.createElementNS('http://www.w3.org/2000/svg','svg');
art.setAttribute('viewBox','0 0 560 180');art.setAttribute('preserveAspectRatio','none');art.classList.add('wave17');art.setAttribute('aria-hidden','true');
for(let i=0;i<38;i++){
 const path=document.createElementNS(art.namespaceURI,'path');
 path.setAttribute('d',`M120 ${200+i} C250 ${205-i*4} 275 ${39+i*5} 390 ${106+i*2} S510 ${22+i*3} 600 ${17+i*3}`);
 path.setAttribute('opacity',.45-i*.009);art.append(path);
}
const activeLabel=node('div','row17 mint17'),activeName=node('div','number17'),activeInfo=node('div','row17 muted17');
connection.append(art,activeLabel,activeName,activeInfo);
const stats=node('div','number17'),breakdown=node('div','row17'),ratio=node('div','ratio17');
const oldSummary=q('span',meter),period=q('select',meter);
meter.replaceChildren(node('span','',text('Трафик VPN','VPN traffic')),period,oldSummary);
const chartBox=node('div','history17');
const usageLine=node('div','usage-line17'),spanDates=node('div','usage-dates17');
usageLine.append(stats,spanDates);
flow.append(meter,usageLine,ratio,breakdown,chartBox);
function periodStart(data,range){
 if(range==='today')return data.date;
 if(range==='week')return data.weekStart;
 if(range==='last7')return data.last7Start;
 if(range==='last30')return data.last30Start;
 if(range==='archive')return data.archiveStart;
 if(range==='month')return data.date.slice(0,8)+'01';
 return Object.keys(data.days||{}).sort()[0];
}
function periodCaption(data,range){
 spanDates.replaceChildren();
 if(!data?.date)return;
 const format=d=>d.split('-').reverse().join('.');
 const start=periodStart(data,range),end=data.date;
 const first=Object.keys(data.days||{}).sort()[0];
 if(!start)return;
 const dates=start===end?format(end):format(start)+' – '+format(end);
 spanDates.append(node('span','',dates));
 if(first && first>start && first<=end)
  spanDates.append(node('small','',text('Данные с ','Data since ')+format(first)));
}
function drawUsage(box,data,source,range){
 box.replaceChildren();
 if(!data?.date)return;
 const hourly=range==='today',values=(hourly?source?.hours:source?.days)||{};
 let dates;
 if(hourly)dates=Array.from({length:24},(_,i)=>String(i).padStart(2,'0'));
 else if(range==='total')dates=Object.keys(values).sort();
 else {
  const start=Date.parse(periodStart(data,range)),end=Date.parse(data.date);
  dates=[];
  for(let d=start;d<=end && dates.length<31;d+=86400000)
   dates.push(new Date(d).toISOString().slice(0,10));
 }
 // Keep calendar gaps between samples, but do not reserve columns before recording began.
 const first=dates.findIndex(k=>values[k]!=null);
 if(first>0)dates=dates.slice(first);
 const sums=dates.map(k=>(values[k]?.down||0)+(values[k]?.up||0));
 const max=sums.reduce((a,b)=>Math.max(a,b),0);
 if(!max){box.textContent=text('Нет данных за период','No samples for this period');return}
 const plot=node('div','plot17'),axis=node('div','between17');
 const label=k=>hourly?k+':00':k.split('-').reverse().join('.');
 const bytes=n=>{let i=0;while(n>=1000&&i<4){i++;n/=1000}return n.toLocaleString(xkmLocale(),{maximumFractionDigits:2})+' '+xkmT(['b','kb','mb','gb','tb'][i])};
 dates.forEach((k,i)=>{
  const col=node('div'),bar=node('div');
  col.title=label(k)+(values[k]?'  ↓ '+bytes(values[k].down)+'  ↑ '+bytes(values[k].up):' —');
  if(!hourly&&!values[k]){
   col.className='no-sample17';
   col.title=label(k)+text(' · Нет данных',' · No data');
  }
  if(sums[i]){
   bar.style.height=Math.max(3,100*sums[i]/max)+'%';
   bar.style.background='linear-gradient(to top,#64dec0 '+100*values[k].down/sums[i]+'%,#93bcff 0)';
   col.append(bar);
  }
  plot.append(col);
 });
 if(dates.length<=4){
  // Align each short label with its bar, starting in the leftmost slot.
  axis.className='short-axis17';
  plot.style.width=axis.style.width=dates.length*25+'%';
  for(const k of dates)axis.append(node('span','',hourly?label(k):label(k).slice(0,5)));
 }else{
  for(const k of [dates[0],dates[Math.floor(dates.length/2)],dates.at(-1)])axis.append(node('span','',label(k)));
 }
 box.append(plot,axis);
}
dashboard.append(connection,flow);
const tiles=node('div','tiles17'),toolbar=q('.toolbar',vpn),[add,check,refresh,auto]=all('button',toolbar);
const fail=q('.xkm-failover'),notify=q('.xkm-notifications');
const heading=node('h2','page17',xkmT('vpn_profiles'));
const counter=node('span','count17'),title=node('h3','',xkmT('profiles'));title.append(counter);
const bar=node('div','bar17');bar.append(title,toolbar);
const shell=node('div','box17 list17');shell.append(bar,table);
const drawer=node('dialog','drawer17');document.body.append(drawer);
let opened;
function openDrawer(label,content){
 if(drawer.open)drawer.close();
 const close=action('×',()=>drawer.close(),'plain17');close.setAttribute('aria-label',xkmT('close'));
 const head=node('div','between17');head.append(node('h2','',label),close);
 drawer.replaceChildren(head,content);drawer.setAttribute('aria-label',label);
 opened=content;if(content.tagName==='DETAILS')content.open=true;
 drawer.showModal();drawer.scrollTop=0;
}
let outsideDown=false;
function onBackdrop(event){
 const r=drawer.getBoundingClientRect();
 return event.target===drawer && (event.clientX<r.left||event.clientX>=r.right||event.clientY<r.top||event.clientY>=r.bottom);
}
drawer.addEventListener('pointerdown',e=>{outsideDown=e.button===0&&onBackdrop(e)});
drawer.addEventListener('click',e=>{
 if(outsideDown&&onBackdrop(e))drawer.close();
 outsideDown=false;
});
drawer.addEventListener('close',()=>{if(!drawer.open&&opened?.tagName==='DETAILS')opened.open=false});
function tile(i,label,content,subtitle){
 const b=action('',()=>openDrawer(label,content),'tile17'),t=node('span','',label);
 t.append(subtitle);b.append(icon(glyphs[i]),t,icon('M9 6l6 6-6 6'));return b;
}
const failText=node('small'),noteText=node('small');
const failLive=node('span','fail-live17');
failLive.setAttribute('aria-live','polite');
function showFailover(role){
 const s=fail.liveStatus;
 const code=s?.code;
 let message='',tone='warn';
 if(fail.dataset.enabled==='true'){
  if(code==='primary_failed'){
   message=text('Переход на резерв · сбоев ','Failover · failed checks ')+s.failures+'/'+s.limit;
  }else if(code==='searching'){
   message=xkmT('failover_status_searching');
  }else if(code==='recovering'){
   message=text('Резерв активен · возврат на основной ','Backup active · primary recovery ')+s.successes+'/'+s.recoveryLimit;
  }else if(code==='recovery_failed'){
   message=text('Резерв активен · основной недоступен','Backup active · primary unreachable');
  }else if(code==='recovery_error'){
   message=text('Резерв активен · ошибка проверки','Backup active · check failed');
  }else if(code==='reserve_active'){
   message=text('Резерв активен · возврат вручную','Backup active · manual return');
  }else if(code==='switched'){
   message=text('Резерв активен','Backup VPN active');
  }else if(code==='primary_healthy'||code==='returned'){
   message=text('Основной VPN активен','Primary VPN active');tone='ok';
  }else if(code==='unavailable'){
   message=text('Статус недоступен','Status unavailable');tone='error';
  }else if(code&&code!=='waiting_primary'){
   message=xkmT('failover_status_'+code);tone='error';
  }else if(role==='reserve')message=text('Резерв активен','Backup VPN active');
  else if(role==='primary'){message=text('Основной VPN активен','Primary VPN active');tone='ok'}
  else message=xkmT(code?'failover_status_waiting_primary':'failover_waiting_job');
 }
 if(failLive.textContent!==message)failLive.textContent=message;
 failLive.dataset.tone=tone;
 failLive.hidden=!message;
}
const failDefault=text('Настройки переключения','Switching settings');
const noteDefault=text('Настройки каналов','Channel settings');
const offLabel=text('Выключено','Off');
function showChannels(){
 const channels=notify.dataset.channels;
 noteText.textContent=channels===undefined?noteDefault:channels||offLabel;
}
new MutationObserver(showChannels).observe(notify,{attributes:true,attributeFilter:['data-channels']});
showChannels();
notify.remove();fail.remove();
const notifyNav=node('div','tabs17');q('.notification-channels',notify).before(notifyNav);
let channel=0;
function selectChannel(i){
 channel=i;all('form',q('.notification-channels',notify)).forEach((f,j)=>f.hidden=i!==j);
 all('button',notifyNav).forEach((b,j)=>b.classList.toggle('on17',j===i));
}
['Telegram',xkmT('notification_smtp')].forEach((t,i)=>notifyNav.append(action(t,()=>selectChannel(i))));
new MutationObserver(()=>selectChannel(channel)).observe(q('.notification-channels',notify),{childList:true});
tiles.append(tile(4,xkmT('failover_title'),fail,failText),tile(5,text('Уведомления','Notifications'),notify,noteText),add);
failText.before(failLive);
const guardBox=node('section','guard17');
const guardToggle=node('input'),guardLabel=node('label','between17');
guardToggle.type='checkbox';
guardToggle.setAttribute('role','switch');
guardToggle.disabled=true;
guardLabel.append('KillSwitch',guardToggle);
const guardMode=node('select'),guardStatus=node('small');
guardMode.setAttribute('aria-label',text('Режим KillSwitch','KillSwitch mode'));
guardMode.add(new Option(text('Выборочный','Selective'),'selective'));
guardMode.add(new Option(text('Строгий','Strict'),'strict'));
guardStatus.setAttribute('role','status');
const guardHint=node('small','guard-hint17');
guardHint.id='guard-hint';
guardMode.setAttribute('aria-describedby',guardHint.id);
guardToggle.setAttribute('aria-describedby',guardHint.id);
const validGuardMode=mode=>['off','selective','strict'].includes(mode);
function guardExplain(){guardHint.textContent=guardDescription(guardMode.value)}
function guardDescription(mode){
 return mode==='strict'
  ? text('При отключении VPN или неудачной проверке блокируется и прямой выход в интернет. Проверка раз в минуту, даже при закрытой панели.','Disconnecting or failing a VPN check also blocks direct internet access. Checks run every minute, even with the panel closed.')
  : text('Без VPN сайты из списка VPN блокируются. Сайты с прямым маршрутом остаются доступны.','Without VPN, sites routed through it are blocked. Direct routes stay available.');
}
guardExplain();
guardBox.append(guardLabel,guardMode,guardHint,guardStatus);
tiles.insertBefore(guardBox,add);
let guardBusy=false,guardState;
function renderGuard(data){
 const known=data && validGuardMode(data.mode);
 const enabled=known && data.mode!=='off';
 guardState=known?data:null;
 guardToggle.checked=!!enabled;
 guardToggle.indeterminate=!known;
 guardToggle.disabled=guardBusy||!known;
 guardMode.disabled=guardBusy||!known||data.paused;
 if(enabled)guardMode.value=data.mode;
 guardExplain();
 guardBox.dataset.tone=!known||enabled&&(!data.ready||data.tripped)?'error':enabled?'on':'off';
 guardStatus.textContent=!known?text('Статус неизвестен','Status unknown'):
   !enabled?text('Выключен','Off'):
   !data.ready?text('Правила не подтверждены','Rules not verified'):
   data.paused?text('VPN отключён · блокировка','VPN disconnected · blocking'):
   data.tripped?text('Нет подтверждения связи · интернет заблокирован','VPN unverified · internet blocked'):
   text('Правила установлены','Rules installed');
}
async function readGuard(){
 if(guardBusy||document.hidden)return;
 guardBusy=true;
 let data;
 try{data=await request17('guard.cgi')}catch{}
 guardBusy=false;
 renderGuard(data);
}
function guardNotice(mode){
 return mode==='off'?text('Защита KillSwitch будет выключена. При отключении VPN устройства смогут выходить в интернет через провайдера.','KillSwitch will be disabled. Devices can use the ISP directly when VPN disconnects.'):
   (mode==='strict'?text('Строгий режим. ','Strict mode. '):text('Выборочный режим. ','Selective mode. '))+
   guardDescription(mode)+
   (mode==='strict'?text(' До обнаружения сбоя прямой доступ сохраняется. Если свежей проверки нет, доступ откроется после успешной проверки.','Direct access continues until a failure is detected. If no fresh result exists, access opens after a successful check.'):'')+
   text(' Настройка действует на устройства в обеих политиках XKeen. Доступ к панели роутера сохраняется.','The setting applies to devices in both XKeen policies. The router panel remains accessible.');
}
async function changeGuard(){
 if(!guardState||guardBusy)return;
 if(guardToggle.checked&&!q('#profiles tr.active')){
  renderGuard(guardState);
  await xkmDialog.alert(text('Для включения KillSwitch подключите VPN.','Connect a VPN before enabling KillSwitch.'));
  return;
 }
 const mode=guardToggle.checked?guardMode.value:'off';
 const label=mode==='off'?text('Выключить','Disable'):
    guardState.mode==='off'?text('Включить','Enable'):text('Применить','Apply');
 guardBusy=true;
 renderGuard(guardState);
 try{
  if(await xkmDialog.confirm(guardNotice(mode),label)){
   const data=await request17('guard.cgi',{mode});
   renderGuard(data);
   await loadProfiles();
  }
 }catch{
  await xkmDialog.alert(text('Не удалось подтвердить правила KillSwitch. Проверьте подключение и поддержку обеих версий IP.','Cannot verify KillSwitch rules. Check the VPN and support for both IP versions.'));
 }finally{guardBusy=false;await readGuard()}
}
guardToggle.onchange=changeGuard;
guardMode.onchange=()=>{guardExplain();if(guardToggle.checked)changeGuard()};
window.refreshGuard=readGuard;
document.addEventListener('visibilitychange',readGuard);
document.addEventListener('xkm-probe-finished',()=>{if(guardState?.mode==='strict')readGuard()});
setInterval(readGuard,60000);
setTimeout(readGuard,0);
const autoTitle=text('Как работает автопроверка','How automatic checks work');
function showAutoHelp(){
 const dialog=node('dialog','xkm-modal autoHelp17');
 const heading=node('h2','',autoTitle);
 heading.id='autoHelpTitle';
 dialog.setAttribute('aria-labelledby',heading.id);
 const schedule=auto.dataset.schedule;
 let period=text('Расписание пока недоступно','Schedule unavailable');
 if(auto.getAttribute('aria-pressed')==='false')period=text('Обход выключен','Off');
 else if(schedule==='cron')period=text('По расписанию cron','Custom cron schedule');
 else if(schedule==='60')period=text('Раз в час','Once an hour');
 else if(schedule)period=text('Каждые '+schedule+' мин','Every '+schedule+' min');
 const list=node('dl');
 function row(label,value){list.append(node('dt','',label),node('dd','',value))}
 row(text('Все профили','All profiles'),period);
 row(text('Основной VPN при резервировании','Primary VPN with failover'),text('Каждую минуту','Every minute'));
 row(text('Резервный VPN','Backup VPN'),text('Перед переключением','Before switching'));
 row(text('Основной VPN при автовозврате','Primary VPN for auto-return'),text('Каждые 2 минуты','Every 2 minutes'));
 const close=action(xkmT('close'),()=>dialog.close(),'primary');
 const actions=node('div','xkm-dialog-actions');
 actions.append(close);
 dialog.append(heading,list,
  node('p','',text('Если профиль не отвечает при обходе, менеджер повторяет проверку через 3 секунды и при необходимости ещё раз через 5 секунд.','If a profile does not respond during a sweep, the manager retries after 3 seconds, then after another 5 seconds if needed.')),
  node('p','',text('Чтобы проверить один профиль сейчас, откройте его меню «⋯» и выберите «Проверить».','To check one profile now, open its ⋯ menu and select “Check”.')),
  node('p','muted17',text('Переключатель «Автопроверка» управляет только общим обходом. Резервирование работает независимо.','The automatic checks switch only controls scheduled checks of all profiles. Failover runs independently.')),actions);
 dialog.onclose=()=>dialog.remove();
 document.body.append(dialog);
 dialog.showModal();
}
const autoInfo=action('',showAutoHelp,'plain17 autoInfo17');
autoInfo.title=autoTitle;
autoInfo.setAttribute('aria-label',autoTitle);
autoInfo.setAttribute('aria-haspopup','dialog');
autoInfo.append(icon('M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 11v6 M12 7v2'));
const autoGroup=node('div','autoGroup17');
auto.classList.add('auto17');
autoGroup.append(auto,autoInfo);
toolbar.replaceChildren(autoGroup,check,refresh);
refresh.title=refresh.textContent;refresh.textContent='↻';refresh.setAttribute('aria-label',refresh.title);
vpn.replaceChildren(heading,dashboard,tiles,statusNode,shell);
const footer=node('footer','between17');footer.append(node('span','','XKeen Manager · '+managerVersion),node('span','',location.host));document.body.append(footer);
// Preliminary checks only. The CGI and Xray remain authoritative on save.
const result=node('small','muted17');result.role='status';
function inspectConfig(format){
 if(configBusy || editorText.readOnly)return;
 try{
  if(format){
   const value=JSON.parse(editorText.value);
   editorText.value=JSON.stringify(value,null,4);
   editorText.dispatchEvent(new Event('input',{bubbles:true}));
   if(typeof refreshJsonHighlight==='function')refreshJsonHighlight();
  }
  const value=parseImport(editorText.value,!editingProfile, newName);
  if(!Array.isArray(value?.outbounds)||!value.outbounds.length||
     value.outbounds.some(o=>typeof o?.protocol!=='string'||!o.protocol.trim()))
   throw Error(text('Проверьте outbounds и protocol','Check outbounds and protocol'));
  result.textContent=text('Структура проверена. Xray проверит конфигурацию при сохранении.','Structure checked. Xray will validate on save.');
 }catch(e){result.textContent=e.message}
}
const format=action(text('Форматировать JSON','Format JSON'),()=>inspectConfig(true));
const validate=action(text('Проверить структуру','Check structure'),()=>inspectConfig(false));
q('.editor-buttons').prepend(format,validate);editorMessage.after(result);
editorSave.addEventListener('click',()=>{result.textContent=''});
const editorState=()=>{result.textContent='';format.hidden=validate.hidden=editorText.readOnly||dialog.classList.contains("link17")};
editorText.addEventListener('input',editorState);fileInput.addEventListener('change',editorState);
new MutationObserver(editorState).observe(editorText,{attributes:true,attributeFilter:['readonly']});
new MutationObserver(editorState).observe(editorText.closest('dialog'),{attributes:true,attributeFilter:['open']});
const method17=node('div','tabs17 method17');
const linkTab=action(text('Ссылка VLESS / Hysteria 2','VLESS / Hysteria 2 link'),()=>setImport17(true));
const jsonTab=action(text('JSON или файл','JSON or file'),()=>setImport17(false));
method17.append(linkTab,jsonTab);newFields.before(method17);
const inputLabel=node('label','',text('Ссылка подключения','Connection link'));
inputLabel.htmlFor=editorText.id;highlightWrapper.before(inputLabel);
const drafts17=['',''];
function setImport17(link,reset=false){
 if(!reset)drafts17[+dialog.classList.contains('link17')]=editorText.value;
 dialog.classList.toggle('link17',link);
 linkTab.setAttribute('aria-pressed',String(link));jsonTab.setAttribute('aria-pressed',String(!link));
 inputLabel.textContent=link?text('Ссылка подключения','Connection link'):text('Конфигурация JSON','JSON configuration');
 fileInput.hidden=q('#json-file-label').hidden=link;
 if(!link)fileInput.value='';
 editorText.placeholder=link?'vless://… · hysteria2://… · hy2://…': '{ "outbounds": […] }';
 editorText.value=drafts17[+link];editorMessage.textContent='';editorState();refreshJsonHighlight();
 if(!reset)editorText.focus();
}
window.prepareImport17=adding=>{
 drafts17.fill('');method17.hidden=inputLabel.hidden=!adding;
 dialog.classList.toggle('add17',adding);
 setImport17(adding,true);
};
editorText.addEventListener('input',()=>{
 if(editingProfile||!dialog.classList.contains('link17'))return;
 const value=editorText.value.trim();
 if(value.startsWith('{')){drafts17[0]=value;setImport17(false);return}
 if(!newName.value.trim()&&/^(vless|hy2|hysteria2):\/\//i.test(value)){
  try{const u=new URL(value);newName.value=(decodeURIComponent(u.hash.slice(1))||u.hostname).slice(0,120)}catch{}
 }
});
dialog.addEventListener('close',()=>{drafts17.fill('');editorText.value='';refreshJsonHighlight()});
function profile(row,p){
 const more=action('•••',()=>editRow(row,row.profileData||p),'plain17');
 more.setAttribute('aria-label',text('Действия профиля','Profile actions')+' '+p.title);
 row.cells[9].append(more);row.profileData=p;
 const title=q('.name',row);
 title.title=text('Название профиля','Profile name');
 row.cells[6].querySelector('input').setAttribute('aria-label',xkmT('comment'));
}
function probeLabels17(){
 return {
  timeout:text('Тайм-аут','Timeout'),connect:text('Ошибка подключения','Connection failed'),
  handshake:text('Xray не дождался ответа','Xray timed out waiting for a response'),
  auth:text('Ошибка авторизации','Authentication failed'),certificate:text('Ошибка сертификата','Certificate error'),
  tls:text('Ошибка TLS','TLS error'),transfer:text('Передача прервана','Transfer interrupted'),
  body:text('Некорректный ответ','Invalid response'),http:text('Неожиданный ответ','Unexpected response')
 };
}
function stability17(profile,back){
 const title=text('Проверить стабильность','Check stability');
 const box=node('div','actions17 diagnostics17 stability17'),list=node('div');
 const status=node('strong'),note=node('small','muted17'),labels=probeLabels17();
 const again=action(text('Повторить проверку','Run again'),run);
 const exit=action(text('Назад','Back'),back);
 const visible=()=>drawer.open&&box.isConnected;
 status.setAttribute('role','status');
 box.append(node('strong','',profile.title||profile.name),
  node('small','muted17',text(
   'Три серии через отдельный Xray. В каждой проверяем короткий ответ, загрузку 512 КиБ и ещё одно подключение. Расход около 1,6 МиБ. Активный VPN и резервирование не меняются.',
   'Three rounds with separate Xray processes. Each tests a short response, a 512 KiB download and another connection. Uses about 1.6 MiB. Active VPN and failover stay unchanged.')),
  status,note,again,exit,list);
 openDrawer(title,box);
 function render(round,targets){
  const card=node('section');
  const hits=targets.filter(t=>t.ok).length;
  card.append(node('strong','',text('Серия ','Round ')+round+' · '+hits+'/3'));
  for(const t of targets){
   const line=node('div'),load=t.host==='speed.cloudflare.com';
   const label=load?'Cloudflare · '+Math.floor(t.bytes/1024)+text(' КиБ',' KiB'):t.host;
   const why=t.ok?'':(labels[t.reason]||text('Ошибка','Failed'));
   const code=t.http==='000'||t.ok?'':'HTTP '+t.http;
   line.append(node('span','',label),node('span',t.ok?'pass17':'warn17',
    [why,code,t.ms+text(' мс',' ms')].filter(Boolean).join(' · ')));
   card.append(line);
  }
  list.append(card);
  return hits;
 }
 async function run(){
  again.hidden=true;again.disabled=true;list.replaceChildren();drawer.scrollTop=0;
  status.className='';
  note.textContent=text('Если закрыть окно, следующие серии не запустятся.','Closing this window skips the remaining rounds.');
  let count=0,revision,runId='';
  try{
   for(let round=1;round<=3;round++){
    if(!visible())return;
    status.textContent=text('Серия ','Round ')+round+'/3…'+(round===1?'':' · '+text('Успешно ','Passed ')+count+'/'+((round-1)*3));
    const data=await request17('check.cgi',{name:profile.name,diagnostic:'stability',round,run:runId},AbortSignal.timeout(55000));
    // The router commits the final round even if the drawer was just closed.
    if(round===3)await refreshCheckStatuses();
    if(!visible())return;
    if(data.scope!=='stability'||!data.revision||data.targets?.length!==3||
       !data.targets.every(t=>typeof t.ok==='boolean'&&Number.isFinite(t.ms)&&Number.isFinite(t.bytes)))
     throw Error(text('Обновите серверную часть панели','Update the panel backend'));
    if(revision&&data.revision!==revision)throw Error(text('Профиль изменился. Повторите проверку.','Profile changed. Run the test again.'));
    revision=data.revision;
    runId=data.run;
    count+=render(round,data.targets);
   }
   status.className=count===9?'pass17':count?'warn17':'fail17';
   status.textContent=(count===9?text('Стабилен','Stable'):count?text('Нестабилен','Unstable'):text('Недоступен','Unavailable'))+
    ' · '+count+'/9 '+text('успешных запросов','requests passed');
   note.textContent=text('Оценка относится к этой проверке. Ошибка одного сайта может повлиять на результат.',
    'This result applies to this test. A problem with one site can affect the outcome.');
  }catch(e){
   if(!visible())return;
   status.textContent=text('Проверка не завершена','Test incomplete');
   note.textContent=e.name==='TimeoutError'?text('Панель не ответила вовремя.','The panel timed out.'):e.message;
  }finally{again.disabled=false;again.hidden=false}
 }
 run();
}
function diagnose17(profile,back){
 const title=text('Диагностика подключения','Connection diagnostics');
 const box=node('div','actions17 diagnostics17'),progress=node('strong'),list=node('div');
 const visible=()=>drawer.open&&box.isConnected;
 const labels=probeLabels17();
 progress.setAttribute('role','status');
 const button=action(text('Повторить диагностику','Run again'),run);
 box.append(node('strong','',profile.title||profile.name),
  node('small','muted17',text('Два HTTPS-запроса за попытку. Каждый новый запуск использует отдельный Xray. Профиль и резервирование не меняются.',
  'Two HTTPS requests per attempt. Each new start uses a separate Xray process. Profile and failover settings stay unchanged.')),progress,button,action(text('Назад','Back'),back),list);
 openDrawer(title,box);
 async function probe(scope,label){
  const card=node('section'),heading=node('strong','',label);
  card.append(heading);list.append(card);
  progress.textContent=label+'…';
  let data;
  for(let retry=0;visible();retry++){
   try{data=await request17('check.cgi',{name:profile.name,diagnostic:scope});break}
   catch(e){
    if(e.status===409&&e.message==='Проверка VPN уже выполняется'&&retry<14){
     progress.textContent=text('Ожидание другой проверки…','Waiting for another check…');
     await new Promise(resolve=>setTimeout(resolve,2000));continue;
    }
    card.append(node('small','',e.message));return null;
   }
  }
  if(!visible())return null;
  if(data.scope!==scope||data.targets?.length!==2){
   card.append(node('small','',text('Обновите серверную часть панели','Update the panel backend')));return null;
  }
  for(const t of data.targets){
   const line=node('div'),http=t.http==='000'?'':'HTTP '+t.http;
   line.append(node('span','',t.host),node('span',t.ok?'pass17':'warn17',
    [t.ok?'':labels[t.reason],http,t.ms+text(' мс',' ms')].filter(Boolean).join(' · ')));
   card.append(line);
  }
  const count=data.targets.filter(t=>t.ok).length;
  heading.textContent+=' · '+count+'/2';
  return count;
 }
 async function run(){
  button.disabled=true;list.replaceChildren();
  try{
   if(profile.active)await probe('live',text('Рабочий Xray','Running Xray'));
   const scores=[];
   for(let i=1;i<=3&&visible();i++){
    scores.push(await probe('fresh',text('Новый запуск ','New start ')+i));
    if(scores.at(-1)===null)break;
   }
   if(!visible())return;
   const hits=scores.filter(n=>n>0).length;
   progress.textContent=scores.includes(null)?text('Серия не завершена','Series incomplete'):
    text('Новые запуски с ответом хотя бы от одного сайта','New starts with at least one successful response')+' · '+hits+'/3';
  }finally{button.disabled=false}
 }
 run();
}
async function setupLive17(out){
 const errors={
  busy:text('Роутер занят. Повторите через минуту.','Router busy. Try again in a minute.'),
  conflict:text('Порт 18087 или 18088 занят. Настройки не изменены.','Port 18087 or 18088 is busy. Settings unchanged.'),
  invalid_config:text('Проверьте конфигурацию Xray и правила маршрутизации. Настройку применить не удалось.','Check Xray configuration and routing rules. Setup could not be applied.'),
  inactive:text('Входы настроены, но рабочий Xray их не открыл. Проверьте порты 18087 и 18088.','Configured, but the running Xray has not opened the listeners. Check ports 18087 and 18088.'),
  rolledback:text('Проверка после запуска не прошла. Прежняя маршрутизация восстановлена.','Startup check failed. Previous routing restored.'),
  rollback_failed:text('Ошибка отката. Проверьте маршрутизацию и состояние Xray.','Rollback failed. Check routing and Xray status.')
 };
 const request=async payload=>{
  try{return (await request17('live.cgi',payload)).state}
  catch(e){throw Error(errors[e.state]||text('Не удалось проверить состояние Xray.','Could not check Xray status.'))}
 };
 out.textContent=text('Проверяем настройки Xray…','Checking Xray configuration…');
 let state=await request();
 if(state==='missing')state=await request({action:'validate'});
 if(state==='validated'){
  if(!out.isConnected)return false;
  const yes=await xkmDialog.confirm(text(
   'Настроить проверку рабочего Xray для всех профилей? Менеджер добавит два локальных входа на 127.0.0.1 для HTTPS-запросов через VPN. Если Xray запущен, он перезапустится и связь ненадолго прервётся. Выключенный VPN останется выключенным.',
   'Set up running Xray checks for all profiles? Manager will add two listeners on 127.0.0.1 for HTTPS probes through the VPN. A running Xray will restart, briefly interrupting connections. A stopped VPN will stay off.'),
   text('Настроить','Set up'));
  if(!yes||!out.isConnected){out.textContent=text('Настройка отменена.','Setup cancelled.');return false}
  out.textContent=text('Применяем настройки и проверяем Xray…','Applying settings and verifying Xray…');
  state=await request({action:'apply',confirmed:true});
 }
 if(!['prepared','ready'].includes(state))throw Error(text('Настройка проверки Xray не подтверждена.','Xray probe setup was not confirmed.'));
 out.textContent=state==='ready'?text('Проверка рабочего Xray настроена.','Running Xray checks are configured.'):
  text('Проверка настроена и заработает при запуске Xray.','Checks will be available when Xray starts.');
 return true;
}
async function checkHistory17(profile,content){
 const title=text('История проверок','Check history');
 content.textContent=text('Загрузка…','Loading…');
 let current;
 try{
  current=(await readProfiles()).find(p=>p.name===profile.name);
 }catch{
  content.textContent=text('Не удалось загрузить историю проверок.','Could not load check history.');
  return;
 }
 if(!content.isConnected)return;
 const items=current?.check?.history||[];
 if(!items.length){
  content.textContent=text('Сохранённых проверок пока нет.','No saved checks yet.');
  return;
 }
 const table=node('table');
 table.setAttribute('aria-label',title);
 const head=table.createTHead().insertRow();
 for(const label of [text('Время','Time'),text('Результат','Result'),text('Попытки','Attempts'),xkmT('latency')]){
  const th=node('th','',label);th.scope='col';head.append(th);
 }
 const body=table.createTBody();
 const clock=new Intl.DateTimeFormat(xkmLocale(),{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
 const date=new Intl.DateTimeFormat(xkmLocale(),{day:'2-digit',month:'2-digit',year:'2-digit'});
 for(const item of [...items].reverse()){
  const when=new Date(item.at*1000),ok=Number.isFinite(item.ms),row=body.insertRow();
  row.insertCell().append(clock.format(when),node('small','muted17',date.format(when)));
  const result=row.insertCell();
  result.className=ok?'mint17':'failed17';
  result.textContent=xkmT(ok?'reachable':'unreachable');
  const attempts=row.insertCell();
  attempts.textContent=item.single?'1':item.attempts?item.attempts+'/3':'—';
  if(item.attempts>1)attempts.className=ok?'retried17':'failed17';
  row.insertCell().textContent=ok?xkmNumber(item.ms)+xkmT('ms'):'—';
 }
 content.replaceChildren(table);
 if(items.some(h=>!h.attempts))content.append(node('small','muted17',
  text('Прочерк в графе «Попытки» означает, что число попыток не сохранялось.','A dash in Attempts means the count was not recorded.')));
}
function editRow(row,p){
 const root=node('div','profileMenu17'),tabs=node('div','profileTabs17');
 const box=node('div','actions17 profileForm17'),checks=node('div','profileChecks17'),history=node('div','checkHistory17');
 const table=node('div'),why=node('small','checkReason17');
 const current=()=>all('#profiles tr').find(r=>r.dataset.profile===p.name);
 const latest=()=>current()?.profileData||p;
 const panes=[box,checks,history];
 const captions=[text('Профиль','Profile'),text('Проверки','Checks'),text('История','History')];
 function select(index){
  panes.forEach((pane,i)=>{
   pane.hidden=i!==index;
   tabs.children[i].setAttribute('aria-pressed',String(i===index));
  });
  drawer.scrollTop=0;
  if(index===1){
   const profile=latest(),block=connectBlock(profile);
   why.hidden=!block;
   why.textContent=block==='stability'&&profile.check?.available===false
    ?text('Для подключения нужны успешные проверки доступности и стабильности (9 из 9).','Pass both availability and stability (9 of 9) to enable Connect.')
    :block==='stability'
    ?text('Для подключения пройдите проверку стабильности (9 из 9).','Pass all nine stability requests to enable Connect.')
    :text('Для подключения повторите проверку доступности.','Check availability again to enable Connect.');
  }
  if(index===2)checkHistory17(p,table);
 }
 function show(index){
  openDrawer(p.title||p.name,root);
  select(index);
 }
 captions.forEach((label,i)=>tabs.append(action(label,()=>select(i))));
 root.append(tabs,...panes);
 const field=(k,original)=>{
 const label=node('label','',k),el=original.cloneNode();el.value=original.value;el.readOnly=false;
 label.append(el);box.append(label);return el};
 const a=q('.name',row),b=q('input',row.cells[6]),name=field(xkmT('profile_name'),a),comment=field(xkmT('comment'),b);
 const recoveryLabel=node('label','',text('Автовосстановление VPN','VPN auto-recovery'));
 const recovery=node('select'),help=node('small','muted17');
 recovery.name='reconnect';
 const choices=[
  ['off',text('Выключено','Off'),''],
  ['normal',text('До 5 попыток','Up to 5 attempts'),text('После пяти неудач останется мониторинг.','Monitoring continues after five failures.')],
  ['persistent',text('До восстановления','Until restored'),text('Повторять, пока профиль активен.','Retry while this profile is active.')]
 ];
 for(const [key,label] of choices)recovery.add(new Option(label,key));
 recovery.value=p.reconnect||'off';
 recovery.onchange=()=>{
  help.hidden=recovery.value==='off';
  help.textContent=choices[recovery.selectedIndex][2]+text(' Перезапуск Xray может ненадолго прервать связь.','Restarting Xray can briefly interrupt connections.');
 };
 recovery.onchange();recoveryLabel.append(recovery);box.append(recoveryLabel,help);
 const save=action(xkmT('save'),async()=>{
 if(!name.value.trim())return name.focus();
 save.disabled=name.disabled=comment.disabled=recovery.disabled=true;
 try{
 if(recovery.value!=='off'){
  try{if(!await setupLive17(help))return}
  catch(e){help.textContent=e.message;return}
 }
 for(const [input,orig,field] of [[name,a,'title'],[comment,b,'comment']]){
 if(input.value!==orig.value)await metadataRequest({action:'set',name:p.name,field,value:input.value});
 }
 if(recovery.value!==(p.reconnect||'off'))await metadataRequest({action:'set',name:p.name,field:'reconnect',value:recovery.value});
 drawer.close();await loadProfiles();
 }catch(e){drawer.close();await xkmDialog.alert(xkmT('save_error')+e.message);await loadProfiles()}
 finally{save.disabled=name.disabled=comment.disabled=recovery.disabled=false}
 },'primary');
 const footer=node('div','profileFooter17');
 function originalAction(i,label,cls){
  const btn=action(label,()=>{
   const original=current()?.cells[i].querySelector('button');
   if(!original||original.disabled)return;
   drawer.close();original.click();
  },cls);
  btn.disabled=q('button',row.cells[i]).disabled;
  return btn;
 }
 footer.append(originalAction(7,p.active?text('Просмотр JSON','View JSON'):text('Изменить JSON','Edit JSON'),'config17'));
 if(!p.active)footer.append(originalAction(10,xkmT('delete'),'delete'));
 box.append(save,footer);

 function option(btn,caption,hint){
  const line=node('span');
  line.append(node('strong','',caption),node('small','muted17',hint));
  btn.classList.add('profileOption17');
  btn.replaceChildren(line,icon('M9 6l6 6-6 6'));
  return btn;
 }
 const quick=text('Проверить доступность','Check availability');
 checks.append(why,
  option(originalAction(8,quick,'quickCheck17'),quick,
   text('Обновить статус и задержку в списке VPN.','Update status and latency in the VPN list.')),
  option(action('',()=>stability17(latest(),()=>show(1)),'stabilityButton17'),
   text('Проверить стабильность','Check stability'),
   text('Если сайты открываются через раз. 9 запросов, около 1,6 МиБ.','For intermittent issues. 9 requests, about 1.6 MiB.')),
  option(action('',()=>diagnose17(latest(),()=>show(1)),'diagnose17'),
   text('Диагностика подключения','Connection diagnostics'),
   text('Посмотреть ошибки и время ответа по каждому сайту.','See errors and response times for each site.')));
 if(['normal','persistent'].includes(p.reconnect))history.append(
   action(text('Журнал восстановления','Recovery history'),()=>log17(p.name,()=>show(2)),'historyButton17'));
 history.append(node('strong','',text('История проверок','Check history')),table);
 show(connectBlock(p)?1:0);
}
function sync(){
 const rows=all('#profiles tr'),current=rows.find(r=>r.classList.contains('active'));
 showFailover(current?.dataset.failoverRole);
 counter.textContent=rows.length;
 const main=rows.find(r=>r.dataset.failoverRole==='primary'),backup=rows.find(r=>r.dataset.failoverRole==='reserve');
 const target=backup?q('.name',backup).value:fail.dataset.strategy==='fastest'?xkmT('failover_fastest'):'';
 const pair=main&&target?q('.name',main).value+' → '+target:'';
 if(fail.dataset.enabled==='true'){
  const label=pair||text('Включено','On');
  const auto=fail.dataset.autoReturn==='true'?text('Автовозврат','Auto-return'):'';
  failText.textContent=[label, auto].filter(Boolean).join(' · ');
 }else{
  failText.textContent=fail.dataset.enabled==='false'?offLabel:failDefault;
 }
 connection.classList.toggle('vpn-pending',!!vpnTransition);
 if(vpnTransition){
  activeLabel.style.color='var(--blue)';
  activeLabel.replaceChildren(node('span','vpn-phase',vpnTransition.message));
  activeName.textContent=vpnTransition.title;
  activeInfo.replaceChildren();
  return;
 }
 const health = current?.dataset.health;
 let description = text('VPN отключён','VPN disconnected');
 if(current){
  if(health==='online') description=text('VPN подключён','VPN connected');
  else if(health==='offline') description=text('VPN недоступен','VPN unreachable');
  else description='VPN · '+current.dataset.healthLabel;
 }
 activeLabel.style.color=current?q('.dot',current.cells[3]).style.backgroundColor:'var(--muted)';
 activeLabel.replaceChildren(icon(glyphs[0]),node('span','',description));
 activeName.textContent=current?q('.name',current).value:'—';
 activeInfo.replaceChildren();
 if(current){
 const badge=q('.xkm-failover-role',current);
 if(badge)activeInfo.append(node('span','pill17',badge.textContent));
 activeInfo.append(node('span','',xkmT('latency')+' · '+current.cells[5].textContent));
 const checked=q('small:not(.recovery-status)',current.cells[3]);
 if(checked)activeInfo.append(node('span','',text('Проверка · ','Checked · ')+checked.textContent));
 const note=q('input',current.cells[6]).value;if(note)activeInfo.append(node('span','',note));
 }
}
new MutationObserver(sync).observe(q('#profiles'),{attributes:true,attributeFilter:['data-failover-role'],childList:true,subtree:true});
new MutationObserver(sync).observe(fail,{attributes:true,attributeFilter:['data-enabled','data-auto-return','data-live','data-strategy']});
q('#profiles').addEventListener('change',sync);
function traffic(){
 drawUsage(chartBox,window.xkmUsage,window.xkmUsage,period.value);
 const {total,sent,received}=meter.dataset;
 periodCaption(total && window.xkmUsage,period.value);
 stats.textContent=total||oldSummary.textContent;
 stats.title=oldSummary.title;
 breakdown.replaceChildren();ratio.replaceChildren();
 if(!total)return;
 breakdown.append(node('span','mint17','↓ '+received),node('span','blue17','↑ '+sent));
 const percent=Number(meter.dataset.ratio);
 if(Number.isFinite(percent)){const bar=node('div');bar.style.width=percent+'%';ratio.append(bar)}
}
new MutationObserver(traffic).observe(oldSummary,{childList:true});

const route=q('#routingDialog'),category=q('.routing-source-categories',route),custom=q('.routing-custom-grid',route).parentElement,asn=q('.xkm-asn',route);
const columnRow=category.parentElement;
q('.xkm-routing-actions',route).after(q('.routing-fixed',route));
const tabs=node('div','tabs17');columnRow.before(tabs);
const titles=[xkmT('source_categories'),text('Свои домены','Custom domains'),text('Свои IP-адреса','Custom IPs'),'ASN'];
const buttons=titles.map((t,i)=>action(t,()=>tab(i)));tabs.append(...buttons);
function tab(i){
 buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
 category.hidden=i!==0;columnRow.hidden=i===3;custom.hidden=i!==1&&i!==2;asn.hidden=i!==3;
 all('[data-field]',custom).forEach(f=>f.hidden=!f.dataset.field.endsWith(i===1?'Domains':'IPs'));
}
tab(0);
const profileSelect=q('.routing-profile-select',route);
function profiles(){
 profileSelect.hidden=!Array.from(profileSelect.options).some(o=>o.value);
}
new MutationObserver(profiles).observe(profileSelect,{childList:true});
const modeNote=node('small','delta17'),adsNote=node('small','delta17');
q('.xkm-mode-choices',route).after(modeNote);
q('.xkm-ads-choices',route).after(adsNote);
const adsList=q('.xkm-ad-sources',route),adDetails=node('details','ad17');
adDetails.open=true;adsList.before(adDetails);adDetails.append(node('summary','',text('Категории блокировки','Blocklists')),adsList);
const search=node('input','filter17');search.type='search';search.placeholder=xkmT('source_categories');search.setAttribute('aria-label',text('Поиск категории','Search categories'));search.placeholder=search.getAttribute('aria-label');
const catHead=node('div','between17');
const catHeading=q('h3',category);
catHeading.before(catHead);catHead.append(catHeading,search,action(xkmT('sources')+' →',()=>window.xkmNavigate('sources'),'plain17'));
function filter(){
 const term=search.value.toLowerCase().trim();
 for(const group of all('.routing-source-group',category)){
 const rows=all('.routing-option',group).filter(r=>!r.hidden);
 for(const r of rows)r.classList.toggle('filtered17',!!term&&!(r.title+' '+r.firstElementChild.textContent).toLowerCase().includes(term));
 group.classList.toggle('filtered17',rows.every(r=>r.classList.contains('filtered17')));
 }
}
search.oninput=filter;
// Display order is local. Never reorder the assignment arrays sent to Xray.
function groups(){
 for(const parent of all('.routing-domains,.routing-ips',category)){
 const key='xkm.display.'+parent.className;
 let order=[];try{const a=JSON.parse(localStorage.getItem(key));if(Array.isArray(a))order=a}catch{}
 const list=all('.routing-source-group',parent).filter(g=>!g.hidden);
 const names=new Map(list.map(g=>[g,q('h4',g).textContent]));
 const rank=g=>order.includes(names.get(g))?order.indexOf(names.get(g)):Infinity;
 list.sort((a,b)=>rank(a)-rank(b));
 function arrange(){
 list.forEach((g,i)=>{
 g.style.order=i;
 const heading=q('h4',g);heading.replaceChildren();
 for(const d of [-1,1]){
 const b=action(d===1?'↓':'↑',()=>{
 [list[i],list[i+d]]=[list[i+d],list[i]];
 try{localStorage.setItem(key,JSON.stringify(list.map(item=>names.get(item))))}catch{}
 arrange();
 },'plain17');
 b.disabled=!list[i+d];b.title=text('Порядок отображения','Display order');heading.append(b)
 }
 heading.append(node('span','',names.get(g)),action(xkmT('source')+' ↗',()=>window.xkmOpenSource(q('select',g).dataset.source),'plain17'));
 })
 }
 arrange();
 }
 filter()
}
function routing({draft,state,fields,sameList,adsChoices,modeChoices,asnPanel,sourceGrid}){
 const delta=[all('.assignment-change',sourceGrid).length,0,0,asnPanel.classList.contains('routing-draft-change')?1:0];
 for(const [key,el] of Object.entries(fields)){
 const diff=!!state&&(!sameList(draft.custom[key]||[],state.custom?.[key]||[])||!!draft.custom.disabled?.includes(key)!==!!state.custom?.disabled?.includes(key));
 el.closest('[data-field]').classList.toggle('modified17',diff);
 if(diff)delta[key.endsWith('IPs')?2:1]++;
 }
 buttons.forEach((b,i)=>{
 b.textContent=titles[i];
 if(delta[i])b.append(node('span','diff17',text('Изменения','Changes')+(i===3?'':' · '+delta[i])))
 });
 modeNote.textContent=modeChoices.classList.contains('routing-draft-change')?
 text('Режим сменится на ','Switching to ')+xkmT(draft.options.mode==='foreign'?'all_foreign_traffic':'selective'):'';
 adsNote.textContent=adsChoices.classList.contains('routing-draft-change')?
 (draft.assignments.ads?.length?text('Блокировка рекламы будет включена','Ad blocking will turn on'):text('Блокировка рекламы будет отключена','Ad blocking will turn off')):'';
 profiles()
}
const sourcePage=q('#xkm-sources'),lists=q('#ul-add',sourcePage)?.closest('section');
const moduleTabs=node('div','tabs17');
const dbSearch=node('input','filter17');dbSearch.type='search';dbSearch.placeholder=text('Поиск базы или категории','Search database or category');dbSearch.setAttribute('aria-label',dbSearch.placeholder);
const legend=q('.source-routing-hint',sourcePage);
q('strong',legend).textContent=text('Маршрут категории','Category route');
const link=q('button',legend);link.before(xkmCategoryStatus.badge('inactive'),node('small','gold17',text('◆ Системная','◆ System')));
const lockIcon=()=>icon('M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3');
const lockLegend=node('small','lockLegend17',text('Используется','In use'));
lockLegend.prepend(lockIcon());link.before(lockLegend);
const dbTable=q('.table-wrap',sourcePage);
const searchEmpty=node('p','muted17',text('Среди установленных баз и добавленных категорий совпадений нет','No matching installed databases or registered categories'));
searchEmpty.hidden=true;dbTable.before(searchEmpty);
dbSearch.placeholder=text('Фильтр баз и добавленных категорий','Filter databases and added categories');
if(lists){
 moduleTabs.classList.add('dbbar17');
 moduleTabs.append(action(text('Базы данных','Databases'),()=>sourceTab(0)),action(xkmT('custom_lists'),()=>sourceTab(1)),dbSearch,q('#source-refresh'));
 q('.source-header',sourcePage).after(moduleTabs);
 sourceTab(0);
}
function sourceTab(i){
 if(!lists)return;
 all('button',moduleTabs).forEach((b,k)=>b.setAttribute('aria-pressed',String(i===k)));
 for(const n of [dbSearch,q("#source-refresh"),legend,dbTable,dbTable.nextElementSibling,q(":scope > h3",sourcePage)])if(n&&n!==lists)n.hidden=!!i;
 lists.hidden=!i;if(i)searchEmpty.hidden=true;
 if(!i){dbSearch.value='';filterDatabases()}
}
function filterDatabases(){
 const term=dbSearch.value.trim().toLowerCase();
 let count=0;
 for(const row of all('#source-rows tr')){
  const match=!term||row.cells[0].textContent.toLowerCase().includes(term);
  const items=all('.category-item',row);
  for(const item of items){
   const code=item.dataset.ref.split(':').pop().toLowerCase();
   item.hidden=!match&&!code.includes(term);
  }
  row.hidden=!match&&!items.some(el=>!el.hidden);
  if(!row.hidden)count++;
 }
 searchEmpty.hidden=!term||!!count;
}
dbSearch.oninput=filterDatabases;
q('.source-routing-link').addEventListener('click',()=>{search.value='';filter()});
let sourceRevision=0;
function categoryReason(item,reason,unknown=false){
 const remove=q('.category-remove',item);
 if(!remove)return;
 remove.disabled=!!reason;
 if(!reason)return;
 const message=item.dataset.ref.split(':').pop()+' — '+reason;
 const info=action('',()=>xkmDialog.alert(message),'categoryLock17');
 info.append(unknown?icon('M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0 M12 8v.1 M12 12v4'):lockIcon());
 info.title=reason;
 info.setAttribute('aria-label',message);
 info.setAttribute('aria-haspopup','dialog');
 item.title+=' · '+reason;
 item.append(info);
}
async function sources(){
 const revision=++sourceRevision;
 filterDatabases();
 for(const a of all('#source-rows .source-repository')){a.title=a.textContent;a.textContent=text('Репозиторий ↗','Repository ↗')}
 const items=all('#source-rows .category-item');
 for(const item of items){
  item.dataset.baseTitle??=item.title;
  item.title=item.dataset.baseTitle;
  q('.categoryLock17',item)?.remove();
  const note=q('.category-system-note',item);
  if(note){item.title+=' · '+note.textContent;if(!q('.gold17',item))item.prepend(node('span','gold17','◆'))}
  const remove=q('.category-remove',item);
  if(remove){remove.title=xkmT('source_remove_category');remove.textContent='×';remove.disabled=true}
 }
 const unavailable=text('Не удалось проверить маршруты и профили. Обновите список.','Could not check routes and profiles. Refresh the list.');
 try{
  const [data,presets]=await Promise.all([request17('routing-v140.cgi'),request17('routing-profiles-v140.cgi').catch(()=>null)]);
  if(revision!==sourceRevision)return;
  const map=xkmCategoryStatus.active(data);
  const refs=o=>new Set([...(o.enabled||[]),...Object.values(o.assignments||{}).flat()].map(s=>s.toLowerCase()));
  const live=refs(data),owners=new Map();
  for(const profile of presets?.profiles||[]){
   for(const ref of refs(profile)){
    if(!owners.has(ref))owners.set(ref,[]);
    owners.get(ref).push({id:profile.id,name:profile.name});
   }
  }
  for(const el of items){
   const ref=el.dataset.ref.toLowerCase();
   const state=map.get(ref)||'inactive';
   const reasons=[];
   if(live.has(ref)||state!=='inactive')reasons.push(text('Отключите категорию в разделе «Маршрутизация» и нажмите «Применить настройки».','Disable this category in the current route and apply the settings.'));
   const profiles=owners.get(ref)||[];
   const names=profiles.map(p=>p.name);
   if(names.length){
    const label=names.length===1?text('Используется в профиле ','Used by profile '):text('Используется в профилях ','Used by profiles ');
    reasons.push(label+names.map(n=>text('«'+n+'»','“'+n+'”')).join(', ')+'.');
   }
   const unknown=!Array.isArray(presets?.profiles);
   if(unknown)reasons.push(unavailable);
   const remove=q('.category-remove',el);
   if(remove)remove.profileOwners=[];
   if(remove&&!unknown&&!live.has(ref)&&state==='inactive'&&profiles.length){
    remove.profileOwners=profiles;
    remove.disabled=false;
    remove.title=reasons.join(' ')+' '+text('Убрать из профилей и каталога','Remove from profiles and catalog');
    el.title+=' · '+remove.title;
   }else categoryReason(el,reasons.join(' '),unknown&&!live.has(ref)&&state==='inactive');
   el.dataset.state=state;el.title+=' · '+xkmCategoryStatus.badge(state).textContent;
  }
 }catch{
  if(revision===sourceRevision)for(const el of items){el.dataset.state='unknown';categoryReason(el,unavailable,true)}
 }
}

// Live dashboard. The IP probes and release lookup run only on explicit request.
const T=text, missing=T('Недоступно','Unavailable'), lang=document.documentElement.lang;
const pageStart=performance.now(), elapsed=()=>Math.floor((performance.now()-pageStart)/1000);
function duration(n){
 if(!Number.isFinite(n))return '—';
 return (n>=86400?Math.floor(n/86400)+T(' д. ',' d '):'')+[Math.floor(n/3600)%24,Math.floor(n/60)%60,n%60].map(v=>String(v).padStart(2,'0')).join(':');
}
async function request17(path,payload,signal){
 const res=await fetch(path,{cache:'no-store',signal,method:payload===undefined?'GET':'POST',
  headers:{'X-XKeen-Manager':'1','Content-Type':'application/json'},
  body:typeof payload==='string'?payload:JSON.stringify(payload)});
 const data=await res.json();
 if(!res.ok)throw Object.assign(Error(data.message||data.code||missing+' · '+res.status),{status:res.status,state:data.state});
 return data;
}
function address(kind){
 const box=node('span','row17 ip17'),value=node('span','','•••.•••.•••.•••');
 const show=T('Показать IP','Show IP'),hide=T('Скрыть IP','Hide IP');
 let rev=0;
 const reset=()=>{rev++;value.textContent='•••.•••.•••.•••';btn.textContent=show;btn.disabled=false};
 const btn=action(show,async()=>{
  if(btn.textContent===hide)return reset();
  const id=++rev;btn.disabled=true;value.textContent='…';
  try{let data;
   for(let pass=0;pass<2;pass++){
    try{data=await request17('monitor.cgi?'+kind,{});break}
    catch(e){if(pass||![409,503].includes(e.status))throw e;await new Promise(r=>setTimeout(r,1100));if(id!==rev)return}
   }
   if(id!==rev)return;
   if(!data.ip)throw Error();value.textContent=data.ip;btn.textContent=hide;
  }catch(e){if(id===rev){value.textContent=missing+(e.status?' · '+e.status:'');btn.textContent=T('Повторить','Retry')}}finally{if(id===rev)btn.disabled=false}
 },'plain17');
 btn.title=T('Запрос внешнего адреса через api.ipify.org','Query public address via api.ipify.org');
 if(kind==='vpn')box.append(node('span','muted17','IP VPN'));
 box.append(value,btn);box.reset=reset;return box;
}
const vpnAddress=address('vpn'),vpnAge=node('span'),protocol=node('span','pill17'),speeds=node('span','row17'),chart=node('canvas','spark17');
chart.width=260;chart.height=66;
const details17=node('div','details17'),meta17=node('div','between17'),speed17=node('div','between17');
meta17.append(vpnAddress,vpnAge);speed17.append(speeds,chart);const endpoint=node('span','server17');
details17.append(endpoint,meta17,speed17);connection.append(details17);activeName.after(protocol);
let device={},last=null,stamp=0,key17='',session17=null,reading=false,settingsTimers;
function time17(){
 const diff=elapsed()-stamp;
 vpnAge.textContent='Xray · '+duration(device.age==null?null:device.age+diff);
 vpnAge.title=T('Время работы процесса Xray','Xray process uptime');
 if(settingsTimers){
  settingsTimers.router.textContent=duration(device.uptime==null?null:device.uptime+diff);
  settingsTimers.page.textContent=duration(elapsed());
  settingsTimers.vpn.textContent=details17.hidden?'—':vpnAge.textContent;
 }
}
function draw17(row){
 const check=row?.profileData?.check;
 const pts=check?.history|| (check?[{ms:check.latency}]:[]);
 const ctx=chart.getContext('2d');ctx.clearRect(0,0,260,66);
 const values=pts.map(p=>p.ms).filter(Number.isFinite),max=Math.max(...values,1);
 chart.title=T('Задержка последних проверок, мс','Recent latency checks, ms')+' · '+(pts.map(p=>(p.ms??'×')+(p.attempts>1?' ('+p.attempts+'/3)':'')).join(' / ')||'—');
 chart.setAttribute('aria-label',chart.title);chart.hidden=!pts.length;
 ctx.lineWidth=3;ctx.strokeStyle='#6be4bd';let prev;
 pts.forEach(({ms},i)=>{
  const x=6+248*i/Math.max(1,pts.length-1),y=58-50*(ms||0)/max;
  if(prev&&ms!=null){ctx.beginPath();ctx.moveTo(...prev);ctx.lineTo(x,y);ctx.stroke()}
  ctx.fillStyle=ms==null?'#ff8b96':'#6be4bd';ctx.beginPath();ctx.arc(x,y,4,0,7);ctx.fill();
  prev=ms==null?null:[x,y];
 });
}
function active17(){
 const row=q('#profiles tr.active'),id=row?.dataset.profile||'';
 details17.hidden=protocol.hidden=!row;
 if(key17!==id){key17=id;session17=null;endpoint.textContent='';vpnAddress.reset();last=null;protocol.textContent='';speeds.textContent='—';device.age=null;time17()}
 draw17(row);
}
new MutationObserver(active17).observe(q('#profiles'),{childList:true,subtree:true});
async function sample17(){
 if(reading||document.hidden||vpn.hidden)return;
 reading=true;
 try{
  const profile=key17;
  const data=await request17('monitor.cgi'+(!device.model&&!device.info?'?info':''));
  if(profile!==key17)return;
  if(data.uptime==null)throw Error();
  const now=performance.now();
  if(session17!==null&&session17!==data.session){vpnAddress.reset();refreshCheckStatuses()}
  if((data.retrying||0)!==(device.retrying||0))refreshCheckStatuses();
  session17=data.session;
  device={...device,...data,model:data.model||device.model,info:true};stamp=elapsed();time17();
  if(device.model)host.textContent=device.model;
  endpoint.textContent=data.server?T('Сервер · ','Server · ')+data.server:'';
  protocol.textContent=data.protocol==='hysteria'?'Hysteria 2':(data.protocol||'').toUpperCase();
  speeds.replaceChildren();
  if(last?.session===data.session&&last.counters&&data.counters){
   for(const [k,d,c] of [['down','↓ ','mint17'],['up','↑ ','blue17']]){
    const rate=(data.counters[k]-last.counters[k])*8/(now-last.now)/1000;
    speeds.append(node('span',c,d+(rate>=0?rate.toLocaleString(lang,{maximumFractionDigits:2}):'—')));
   }
   speeds.append(node('small','',T('Мбит/с','Mbps')));
  }else speeds.textContent='—';
  last={...data,now};
 }catch{last=null;device.age=null;time17();speeds.textContent=missing;protocol.textContent=''}
 finally{reading=false}
}
active17();sample17();setInterval(time17,1000);setInterval(sample17,5000);
document.addEventListener('xkm:tab',e=>{if(e.detail==='vpn')sample17()});
document.addEventListener('visibilitychange',()=>{if(document.hidden){last=null}else sample17()});
// Calendar arithmetic uses the router's date, independent of browser timezone.
function usagePeriods(days,today,weekly){
 const groups=new Map(),day=86400000;
 for(const [date,value] of Object.entries(days)){
  if(date>today||!/^\d{4}-\d{2}-\d{2}$/.test(date))continue;
  const at=new Date(date);
  const first=weekly?+at-((at.getUTCDay()+6)%7)*day:Date.UTC(at.getUTCFullYear(),at.getUTCMonth(),1);
  const next=weekly?first+7*day:Date.UTC(at.getUTCFullYear(),at.getUTCMonth()+1,1);
  const start=new Date(first).toISOString().slice(0,10),end=new Date(next-day).toISOString().slice(0,10);
  if(!groups.has(start))groups.set(start,{start,end,down:0,up:0,count:0,length:(next-first)/day});
  const group=groups.get(start);
  group.down+=value.down||0;group.up+=value.up||0;group.count++;
 }
 return [...groups.values()].sort((a,b)=>b.start.localeCompare(a.start));
}
const statistics=action(T('Статистика','Statistics'),async()=>{
 const panel=node('div','days17',T('Загрузка…','Loading…'));
 openDrawer(statistics.textContent,panel);
 let data;
 try{data=await request17('traffic.cgi?history')}catch{panel.textContent=missing;return}
 if(!panel.isConnected)return;
 const pick=node('select'),range=period.cloneNode(true);
 range.value=period.value;
 pick.setAttribute('aria-label',xkmT('profile'));
 pick.add(new Option(T('Все профили','All profiles'),''));
 const labels=new Map(all('#profiles tr').map(row=>[row.dataset.profile,q('.name',row).value]));
 for(const id of Object.keys(data.profiles||{}))pick.add(new Option(labels.get(id)||id,id));
 const controls=node('div','between17'),tabs=node('div','stats-tabs17'),body=node('div','stats-body17');
 controls.append(pick,range);panel.replaceChildren(tabs,controls,body);
 const titles=[T('Подробно','Details'),T('По неделям','Weekly'),T('По месяцам','Monthly')];
 let view=0,selected;
 titles.forEach((title,i)=>tabs.append(action(title,()=>{view=i;renderDays()})));
 const format=d=>d.split('-').reverse().join('.');
 const bytes=n=>{let i=0;while(n>=1000&&i<4){i++;n/=1000}return n.toLocaleString(lang,{maximumFractionDigits:2})+' '+xkmT(['b','kb','mb','gb','tb'][i])};
 function renderDays(){
  body.replaceChildren();
  [...tabs.children].forEach((button,i)=>button.setAttribute('aria-pressed',String(i===view)));
  range.hidden=!!view;
  const source=pick.value?data.profiles[pick.value]:data;
  const grid=node('table');
  const addRow=(cols,tag='td')=>{const r=node('tr');for(const col of cols)r.append(node(tag,'',col));grid.append(r);return r};
  const header=title=>addRow([title,T('Принято','Received'),T('Отправлено','Sent'),T('Всего','Total')],'th');
  if(view){
   const weekly=view===1,groups=usagePeriods(source?.days||{},data.date,weekly);
   if(!groups.length){body.append(node('p','',T('Нет записей','No records')));return}
   const peak=groups.reduce((max,g)=>Math.max(max,g.down+g.up),1);
   body.append(node('p','muted17',T('Показаны периоды с записями. Выберите период, чтобы увидеть трафик по дням.','Only periods with records are shown. Select a period for daily usage.')));
   header(weekly?T('Неделя','Week'):T('Месяц','Month'));
   for(const group of groups){
    const {start,end,down,up,count,length}=group;
    const title=weekly?format(start)+' – '+format(end):new Date(start).toLocaleDateString(lang,{month:'long',year:'numeric',timeZone:'UTC'});
    const row=addRow(['',bytes(down),bytes(up),bytes(down+up)]);
    const link=action(title,()=>{
     q('option[value=archive]',range)?.remove();
     range.add(new Option(title,'archive'));range.value='archive';
     selected=group;view=0;renderDays();panel.scrollTop=0;range.focus();
    },'period-link17');
    const current=end>=data.date;
    const note=(current?T('Сейчас · ','Current · '):'')+T('Дней с данными ','Days recorded ')+count+'/'+length;
    row.cells[0].append(link,node('small','muted17',note));
    const scale=node('span','stats-scale17');
    scale.style.width=100*(down+up)/peak+'%';
    row.cells[3].append(scale);
   }
   body.append(grid);return;
  }
  const hourly=range.value==='today',archive=range.value==='archive';
  const days={...(hourly?source?.hours:source?.days)};
  const start=archive?selected.start:periodStart(data,range.value);
  const end=archive&&selected.end<data.date?selected.end:data.date;
  const plot=node('div','history17');
  drawUsage(plot,archive?{...data,date:end,archiveStart:start}:data,source,range.value);body.append(plot);
  header(hourly?T('Час','Hour'):T('Дата','Date'));
  const dates=Object.keys(days).filter(d=>hourly||range.value==='total'||(d>=start&&d<=end)).sort().reverse();
  const total=dates.reduce((s,d)=>[s[0]+days[d].down,s[1]+days[d].up],[0,0]);
  if(hourly){
   const today=source?.days?.[data.date]||source?.today;
   if(today&&(today.down>total[0]||today.up>total[1])){
    days.unknown={down:today.down-total[0],up:today.up-total[1]};
    dates.push('unknown');total[0]=today.down;total[1]=today.up;
   }
  }
  addRow([T('Итого','Total'),bytes(total[0]),bytes(total[1]),bytes(total[0]+total[1])]);
  for(const d of dates){const {down,up}=days[d];addRow([hourly?(d==='unknown'?T('Без разбивки','Unallocated'):d+':00'):d,bytes(down),bytes(up),bytes(up+down)])}
  body.append(dates.length?grid:node('p','',T('Нет записей','No records')));
 }
 pick.onchange=range.onchange=renderDays;renderDays();
},'plain17');
flow.append(statistics);

function log17(selected='',back){
 const host=node('div','prefs17'),panel=node('div','recoverLog17'),tools=node('div'),pick=node('select'),list=node('div');
 const updated=node('small','muted17 logRefresh17');
 updated.role='status';
 pick.setAttribute('aria-label',xkmT('profile'));
 const reload=T('Обновить','Refresh'),refresh=action(reload,load);
 tools.append(pick,refresh);panel.append(tools,updated,list);
 host.append(panel,back?action(T('Назад','Back'),back):action(T('К настройкам','Settings'),settings));
 openDrawer(T('Журнал автовосстановления','Auto-recovery log'),host);
 const stamp=s=>new Date(s*1000).toLocaleString(lang,{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
 const messages={
  retrying:T('Идёт восстановление','Recovery in progress'),
  protected:T('Перезапуск отложен','Restart deferred'),
  switched:T('Профиль переключён автоматически','Automatic profile switch'),
  exhausted:T('Лимит попыток исчерпан','Attempt limit reached'),
  interrupted:T('Серия прервана','Recovery interrupted')
 };
 let data,profiles=[],previous,updatedAt='';
 const signature=()=>JSON.stringify([selected,data.totals[selected],data.events.filter(e=>e.name===selected)]);
 async function load(){
  refresh.disabled=pick.disabled=true;
  refresh.textContent=T('Загрузка…','Loading…');
  updated.textContent=T('Запрашиваем журнал с роутера…','Fetching router history…');
  updated.classList.remove('warn17');
  try{
   const [history,rows]=await Promise.all([request17('recovery-log.cgi',undefined,AbortSignal.timeout(15000)),readProfiles()]);
   if(!panel.isConnected)return;
   profiles=rows.filter(p=>['normal','persistent'].includes(p.reconnect));
   data=history;
   if(!profiles.some(p=>p.name===selected))selected=(profiles.find(p=>p.active)||profiles[0])?.name||'';
   pick.replaceChildren(...profiles.map(p=>new Option(p.title||p.name,p.name)));
   pick.hidden=!profiles.length;
   pick.value=selected;
   render();
   const current=signature();
   updatedAt=T('Обновлено в ','Updated at ')+new Date().toLocaleTimeString(lang);
   updated.textContent=updatedAt+
    (current===previous&&selected?T(' · Новых событий нет',' · No new events'):'');
   previous=current;
  }catch{
   updated.classList.add('warn17');
   updated.textContent=data?T('Не удалось обновить журнал. Показаны прежние данные.','Refresh failed. Showing previous data.'):
    T('Не удалось загрузить журнал роутера. Повторите попытку.','Could not load router history. Try again.');
  }finally{refresh.disabled=false;pick.disabled=!profiles.length;refresh.textContent=reload}
 }
 function render(){
  const profile=profiles.find(p=>p.name===selected);
  if(!profile){
   list.replaceChildren(node('p','',T('Автовосстановление выключено для всех профилей. Включить его можно в меню «•••» у нужного VPN.','Auto-recovery is off for all profiles. Enable it in the VPN’s “•••” menu.')));
   return;
  }
  const summary=node('div','recoveryTotals17'),entries=data.events.filter(e=>e.name===selected);
  const counters=data.totals[selected]||{};
  const scope=node('div','probeSummary17'),check=profile.check;
  scope.append(node('b','',profile.active?T('VPN подключён','VPN connected'):T('Профиль не подключён','Profile disconnected')));
  scope.append(node('small','muted17',profile.active?
   T('Здесь отображаются сбои активного VPN и попытки восстановления.','This log shows active VPN outages and recovery attempts.'):
   T('Автовосстановление начнётся при подключении. Отдельные проверки не меняют активный VPN и не входят в число сбоев.','Recovery starts when connected. Separate checks do not switch your VPN or count as outages.')));
  if(profile.retry)scope.append(node('small','warn17',retryLabel(profile.retry)));
  if(check?.checked_at){
   const kind=check.scope==='live'?T('Рабочий Xray','Running Xray'):T('Отдельная проверка','Separate check');
   const result=check.available?T('доступен','reachable'):T('нет ответа','no response');
   scope.append(node('small',check.available?'mint17':'warn17',kind+' · '+stamp(check.checked_at)+' · '+result+attemptSuffix(check)));
   const last=check.history?.filter(h=>h.ms===null&&h.at<check.checked_at).at(-1);
   if(check.available&&last)
    scope.append(node('small','muted17',T('Последняя проверка без ответа · ','Last check without a response · ')+stamp(last.at)));
  }
  for(const [key,text] of [['incidents',T('Сбои','Incidents')],['restored',T('Восстановлено','Recovered')],['restarts',T('Перезапуски Xray','Xray restarts')]]){
   const item=node('div');item.append(node('strong','',String(counters[key]||0)),node('small','',text));summary.append(item);
  }
  list.replaceChildren(scope,summary);
  if(data.since)list.append(node('small','muted17',T('Итого с ','Totals since ')+stamp(data.since)));
  list.append(node('small','muted17',T('Последние 200 сбоев на роутере. Время местное. Попытка №1 — первая проверка после сбоя.','Last 200 router incidents. Local time. Attempt 1 is the first check after failure.')));
  if(!entries.length)list.append(node('p','',T('Сбоев в журнале нет','No incidents recorded')));
  const utc=s=>new Date(s*1000).toISOString().slice(0,19).replace('T',' ');
  for(const e of entries){
   const row=node('article'),ok=e.status==='restored';
   const headline=ok?T('Связь восстановлена с '+e.failed+'-й попытки','Connection restored on attempt '+e.failed):messages[e.status]||missing;
   row.append(node('strong','',profile.title||profile.name),node('div',ok?'mint17':'warn17',headline));
   row.append(node('small','',T('Сбой обнаружен · ','Failure detected · ')+stamp(e.start)));
   if(e.end!=null)row.append(node('small','',(ok?T('Связь восстановлена · ','Restored · '):T('Завершено · ','Ended · '))+stamp(e.end)));
   const details=[T('Перезапуски Xray · ','Xray restarts · ')+e.restarts];
   if(e.end!=null&&e.end>=e.start)details.unshift(duration(e.end-e.start));
   details.unshift(T('Неудачных проверок · ','Failed checks · ')+e.failed);
   row.append(node('small','muted17',details.join('  /  ')));
   if(e.start)row.append(node('small','muted17','UTC · '+utc(e.start)+(e.end?' – '+utc(e.end):'')));
   list.append(row);
  }
 }
 pick.onchange=()=>{
  selected=pick.value;
  if(!data)return;
  previous=signature();
  if(!updated.classList.contains('warn17'))updated.textContent=updatedAt;
  render();
 };
 load();
}
// Copy only portable counters. Session IDs and raw Xray counters stay local.
async function trafficSnapshot(){
 const data=await request17('traffic.cgi?history');
 if(!data.date&&!Object.keys(data.profiles).length)return;
 const profiles=Object.fromEntries(Object.entries(data.profiles).map(([id,p])=>[id,{
  total:p.total,days:p.days||{},hours:p.hours||{}
 }]));
 const traffic={date:data.date,profiles};
 if(new Blob([JSON.stringify(traffic)]).size>4194304)throw Error(T('История трафика превышает 4 МБ','Traffic history exceeds 4 MB'));
 return traffic;
}
async function importTraffic(data){
 const current=await request17('profiles.cgi');
 const saved=new Map(data.vpn.map(p=>[p.name,p.config]));
 const ordered=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const profiles=Object.create(null),conflicts=[];
 for(const [id,stats] of Object.entries(data.traffic.profiles)){
  const local=current.find(p=>p.name===id);
  if(local){
   const config=saved.get(id);
   if(!config){conflicts.push(local.title);continue}
   const actual=(await request17('configs.cgi',{action:'get',name:id})).config;
   if(ordered(config)!==ordered(actual)&&ordered(normalizeVlessConfig(config))!==ordered(actual)){
    conflicts.push(local.title);continue;
   }
  }else if(saved.has(id)){conflicts.push(id);continue}
  profiles[id]=stats;
 }
 if(conflicts.length)throw Error(T('Статистика не изменена. Нет совпадения VPN для ','History unchanged. No matching VPN for ')+conflicts.join(', '));
 const result=await request17('traffic.cgi?restore',{date:data.traffic.date,profiles});
 if(!result.restored)throw Error(T('Восстановление не подтверждено','Restore not confirmed'));
 await window.reloadTrafficHistory();
}
async function snapshot17(){
 const [profiles,routes,live,lists,fail,auto,channels,guard]=await Promise.all(['profiles.cgi','routing-profiles-v140.cgi','routing-v140.cgi','user-lists-v140.cgi','failover.cgi','autocheck.cgi','failover-notifications.cgi','guard.cgi'].map(p=>request17(p)));
 if(!validGuardMode(guard?.mode))throw Error(T('Не удалось прочитать режим KillSwitch','Could not read KillSwitch mode'));
 const vpn=[];
 for(const p of profiles){
  const {config}=await request17('configs.cgi',{action:'get',name:p.name});
  if(!config?.outbounds)throw Error(p.name);
  vpn.push({name:p.name,title:p.title,comment:p.comment,reconnect:p.reconnect||"off",active:p.active,config});
 }
 const {options,custom,assignments,enabled}=live;
 const notifications={routerName:channels.routerName||'',telegram:{chat_id:channels.telegram?.chat_id||''},smtp:{}};
 for(const k of ['host','port','interface','tls','username','from','to'])notifications.smtp[k]=channels.smtp?.[k]??'';
 return {format:'xkm-1.7',traffic:await trafficSnapshot(),killSwitch:{mode:guard.mode},notifications,created:new Date().toISOString(),vpn,profiles:routes.profiles,live:{options,custom,assignments,enabled},lists:lists.lists,failover:fail.config,auto:auto.enabled,autoInterval:auto.managed?auto.interval:undefined,lang,period:period.value};
}
async function download17(){
 const json=JSON.stringify(await snapshot17()),a=node('a');
 if(new Blob([json]).size>16*1024*1024)throw Error('Max 16 MB');
 a.href=URL.createObjectURL(new Blob([json],{type:'application/json'}));
 const now=new Date();
 a.download='XKeen-'+managerVersion.replace(/^v/,'')+'-'+[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-')+'.json';
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
 return T('Экспорт завершён','Export complete');
}
function restorePreview(data){
 const error=T('Неверный формат резервной копии','Invalid backup format');
 if(data?.format!=='xkm-1.7'||![data.vpn,data.profiles,data.lists].every(Array.isArray)||
 ('killSwitch' in data&&!validGuardMode(data.killSwitch?.mode))||
 ('traffic' in data&&(!data.traffic?.profiles||typeof data.traffic.profiles!=='object'||Array.isArray(data.traffic.profiles)||typeof data.traffic.date!=='string'))||
 data.vpn.length>200||data.profiles.length>50||data.lists.length>500||
 data.vpn.some(p=>!/^[-_a-zA-Z0-9]{1,80}$/.test(p.name)||!Array.isArray(p.config?.outbounds)||typeof p.title!=='string')||
 [...data.profiles,data.live].some(r=>!r?.options||!r.custom||!Array.isArray(r.enabled))||
 data.lists.some(l=>!Array.isArray(l.entries)||typeof l.name!=='string')||data.profiles.some(r=>typeof r.name!=='string'))throw Error(error);
 const box=node('div','prefs17'),out=node('p','muted17'),choices={};
 function option(k,title,on){
  const row=node('label','between17',title),c=node('input');c.type='checkbox';c.checked=on;row.append(c);box.append(row);choices[k]=c;
 }
 option('vpn',T('VPN-профили','VPN profiles')+' · '+data.vpn.length,true);
 if(data.traffic){
  option('traffic',T('Статистика трафика VPN','VPN traffic history')+' · '+Object.keys(data.traffic.profiles).length,false);
  box.append(node('small','muted17',T('История объединится по профилям. Для совпадающих дат и часов сохраняются большие значения приёма и передачи. Для отсутствующих VPN отметьте также «VPN-профили».','History merges by profile. Overlapping days and hours retain the higher received and sent counters. For missing VPNs also select VPN profiles.')));
 }
 option('profiles',T('Профили маршрутизации','Routing profiles')+' · '+data.profiles.length,true);
 option('live',T('Действующие правила в новый профиль','Live rules as new profile'),true);
 option('lists',T('Списки','Lists')+' · '+data.lists.length,true);
 if(data.notifications)option('channels',T('Заполнить формы уведомлений без сохранения','Preview notifications without saving'),false);
 option('automation',T('Заменить резервирование и автопроверку','Replace failover and auto-check'),false);
 const mode=data.killSwitch?.mode;
 if(mode){
  const name=mode==='strict'?T('Строгий','Strict'):mode==='selective'?T('Выборочный','Selective'):T('Выключен','Off');
  option('guard',T('Восстановить KillSwitch · ','Restore KillSwitch · ')+name,false);
 }
 option('prefs',T('Язык и период статистики','Language and usage period'),false);
 box.append(node('p','muted17',T('При совпадении ID и конфигурации VPN восстанавливаются пустые названия и комментарии. Одноимённые списки и профили маршрутизации пропускаются. VPN и маршруты не переключатся. Сначала установите нужные базы. Изменения сохраняются по одному.','Matching VPN IDs and configurations restore missing names and comments. Existing lists and routing profiles are skipped. No VPN or route switch. Install required databases first. Each item is saved separately.')));
 const apply=action(T('Начать импорт','Start import'),async()=>{
  const flags=Object.fromEntries(Object.entries(choices).map(([k,c])=>[k,c.checked]));
  const errors=[];let ok=0,skip=0;
  apply.disabled=true;out.textContent='…';
  const step=async(label,fn)=>{try{out.textContent=label;await fn();ok++}catch(e){errors.push(label+' · '+e.message)}};
  try{
   if(flags.vpn&&data.vpn.some(p=>['normal','persistent'].includes(p.reconnect))&&!await setupLive17(out)){
    apply.disabled=false;return;
   }
   const [vpn,profiles,lists]=await Promise.all(['profiles.cgi','routing-profiles-v140.cgi','user-lists-v140.cgi'].map(p=>request17(p)));
   const names=new Set(vpn.map(p=>p.name));
   if(flags.vpn)for(const p of data.vpn){
    if(p.reconnect!==undefined&&!['off','normal','persistent'].includes(p.reconnect)){
     errors.push(p.title+' · '+T('Некорректный режим восстановления','Invalid recovery mode'));continue;
    }
    if(names.has(p.name)){
     try{
      const result=await request17('configs.cgi',{action:'restore-meta',name:p.name,config:p.config,title:p.title,comment:p.comment||'',reconnect:p.reconnect});
      if(result.message==='restored')ok++;else skip++;
     }catch(e){errors.push(p.title+' · '+e.message)}
     continue;
    }
    await step(p.title,async()=>{
     await request17('configs.cgi',{action:'create',name:p.name,config:normalizeVlessConfig(p.config)});
     names.add(p.name);
     for(const [field,value] of [['title',p.title],['comment',p.comment],['reconnect',p.reconnect]])if(value)await metadataRequest({action:'set',name:p.name,field,value});
    });
   }
   if(flags.vpn&&!vpn.length&&names.size)await step(T('Порядок','Order'),()=>metadataRequest({action:'order',order:[...names]}));
   if(flags.traffic)await step(T('Трафик VPN','VPN traffic'),()=>importTraffic(data));
   if(flags.lists)for(const {name,description,kind,entries} of data.lists){
    if(lists.lists.some(l=>l.name===name)){skip++;continue}
    await step(name,()=>request17('user-lists-v140.cgi',{action:'save',id:'',name,description:description||'',kind,entries}));
   }
   const routes=flags.profiles?[...data.profiles]:[];
   if(flags.live)routes.push({...data.live,name:T('Импорт','Import')+' '+String(data.created).slice(0,19)});
   for(const {name,enabled,assignments,custom,options} of routes){
    if(profiles.profiles.some(r=>r.name===name)){skip++;continue}
    await step(name,()=>request17('routing-profiles-v140.cgi',{action:'import',name,enabled,assignments,custom,options}));
   }
   if(flags.automation){
    const f=data.failover;
    if(f&&typeof f.enabled==='boolean')await step('Failover',()=>request17('failover.cgi',f));
    if(Number.isInteger(data.autoInterval))await step('Interval',()=>request17('autocheck.cgi',{interval:data.autoInterval}));
    if(typeof data.auto==='boolean')await step('Auto',()=>request17('autocheck.cgi',data.auto?'1':'0'));
    window.dispatchEvent(new Event('xkm-auto-refresh'));
   }
   if(flags.guard){
    try{
     const current=await request17('guard.cgi');
     if(!validGuardMode(current?.mode)||guardBusy)throw Error(T('Повторите попытку','Try again'));
     if(current.mode===mode&&(mode==='off'||current.ready))skip++;
     else if(current.paused||mode!=='off'&&!vpn.some(p=>p.active))
      throw Error(T('Сначала подключите VPN','Connect a VPN first'));
     else if(await xkmDialog.confirm(guardNotice(mode),mode==='off'?T('Выключить','Disable'):T('Применить','Apply'))){
      const applied=await request17('guard.cgi',{mode});
      renderGuard(applied);
      if(applied.mode!==mode||mode!=='off'&&!applied.ready)
       throw Error(T('Правила не подтверждены','Rules not verified'));
      ok++;
     }else skip++;
    }catch(e){errors.push('KillSwitch · '+e.message);await readGuard()}
   }
   if(flags.prefs){
    if(['today','month','total','week','last7','last30'].includes(data.period)){period.value=data.period;period.onchange()}
    if(['ru','en'].includes(data.lang))localStorage.setItem('xkm-language',data.lang);
   }
   await loadProfiles();
  }catch(e){errors.push(e.message)}
  out.textContent=T('Сохранено ','Saved ')+ok+T(' · Пропущено ',' · Skipped ')+skip+T(' · Ошибок ',' · Errors ')+errors.length;
  for(const msg of errors)box.append(node('p','',msg));
  if(flags.channels)box.append(action(T('Проверить уведомления','Review notifications'),()=>{
   const fill=()=>{
    if(!q('.device17 input',notify)||all('form',notify).length<2)return false;
    q('.device17 input',notify).value=String(data.notifications.routerName||'').slice(0,80);
    for(const [i,keys] of [['chat_id'],['host','port','interface','tls','username','from','to']].entries()){
     const form=all('form',notify)[i],values=data.notifications[i?'smtp':'telegram'];
     for(const k of keys){
      const input=form.elements.namedItem(k);if(!input||!values?.[k])continue;
      input.value=values[k];input.dispatchEvent(new Event('input',{bubbles:true}));
     }
     for(const secret of all('input[type=password]',form)){secret.value='';secret.required=true}
    }
    const note=q('.notification-load',notify);
    note.textContent=T('Черновик импорта. Проверьте адреса и заново введите секреты перед сохранением.','Imported draft. Verify destinations and re-enter credentials before saving.');
    return true;
   };
   openDrawer(T('Уведомления','Notifications'),notify);
   if(!fill()){const watch=new MutationObserver(()=>{if(fill())watch.disconnect()});watch.observe(notify,{childList:true,subtree:true});setTimeout(()=>watch.disconnect(),12000)}
  }));
  box.append(action(T('Перезагрузить панель','Reload panel'),reload17));
 },'primary');
 box.append(apply,out);openDrawer(T('Импорт настроек','Import settings'),box);
}
async function reload17(){
 drawer.close();
 if(await xkmDialog.confirm(T('Перезагрузить страницу? Несохранённые изменения будут потеряны.','Reload and discard unsaved changes?')))location.reload();
}
function settings(){
 const panel=node('div','prefs17'),status=node('p','muted17');status.role='status';
 function line(k,v){
  const row=node('div','between17',k),el=typeof v==='string'?node('b','',v):v;row.append(el);panel.append(row);return el;
 }
 line(T('Устройство','Device'),device.model||'—');
 line(T('Адрес панели','Panel address'),location.host);
 line(T('Интерфейс по умолчанию','Default interface'),device.wan||'—');
 line(T('Внешний IP без VPN','Public IP without VPN'),address('wan'));
 settingsTimers={router:line(T('Роутер в работе','Router uptime'),'—'),vpn:line(T('Сеанс Xray','Xray uptime'),'—'),page:line(T('Панель открыта','Panel open'),'—')};time17();
 line(T('Соединение','Connection'),location.protocol.toUpperCase().replace(':',''));
 if(location.protocol==='https:'){
  certificate.textContent=T('Сертификат HTTPS','HTTPS certificate');
  certificate.hidden=false;
  line(T('Доверие к панели','Panel trust'),certificate);
 }
 const language=q('#xkm-language'),picker=language.cloneNode(true);picker.removeAttribute('id');picker.value=language.value;
 picker.onchange=()=>{drawer.close();language.value=picker.value;language.dispatchEvent(new Event('change'))};
 line(T('Язык','Language'),picker);
 function task(title,fn,out=status){
  const btn=action(title,async()=>{
   btn.disabled=true;
   out.dataset.state='pending';
   out.textContent=out===status?'…':T('Проверяем обновления…','Checking for updates…');
   try{out.textContent=await fn();out.dataset.state='ok'}
   catch(e){out.textContent=e.message;out.dataset.state='error'}
   finally{btn.disabled=false}
  });
  return btn;
 }
 const file=node('input');file.type='file';file.accept='.json';file.hidden=true;
 file.onchange=async()=>{try{const f=file.files[0];if(!f)return;if(f.size>16*1024*1024)throw Error('Max 16 MB');restorePreview(JSON.parse(await f.text()))}catch(e){status.textContent=e.message}file.value=''};
 const releaseBox=node('section','release17');releaseBox.hidden=true;
 const updates=node('section','versionCard17'),row=node('div','versionRow17'),result=node('div','versionResult17');
 result.role='status';
 const label=node('strong','','XKeen Manager');
 label.append(node('span','',managerVersion));
 const check=task(T('Проверить обновления','Check for updates'),()=>checkUpdates(releaseBox),result);
 check.classList.add('primary');
 row.append(label,check);
 updates.append(row,result,releaseBox);
 panel.prepend(updates);
 const controls=node('div','tools17 transfer17');
 const exp=task(T('Экспорт настроек','Export settings'),download17),imp=action(T('Импорт настроек','Import settings'),()=>file.click());
 exp.disabled=imp.disabled=location.protocol!=='https:';
 controls.append(exp,imp);
 panel.append(node('strong','transferTitle17',T('Перенос настроек','Transfer settings')),controls,file,status,node('small','muted17',T('Только HTTPS. JSON содержит ключи VPN в открытом виде. Храните файл в защищённом месте. Файлы DAT, пароли уведомлений, токены и счётчик рекламы не входят в копию.','HTTPS only. JSON includes plaintext VPN credentials. Store it securely. DAT files, notification secrets and the ad counter are excluded.')));
 const details=node('details','muted17');
 details.append(node('summary','',T('Что войдёт в копию и как пройдёт импорт','Backup contents and restore behavior')));
 for(const [ru,en] of [
  ['VPN-профили с ключами, названиями и комментариями. Порядок восстановится при пустом списке. Активный VPN не переключится.','VPN profiles with credentials, titles and comments. Order is restored to an empty list. The active VPN stays unchanged.'],
  ['Статистика VPN по профилям и дням, итоги и часы текущего дня. При импорте отметьте «Статистика трафика VPN».','VPN totals, daily history by profile and today’s hourly samples. Select VPN traffic history when importing.'],
  ['Профили маршрутизации и пользовательские списки. Действующие правила можно сохранить отдельным профилем без применения.','Routing profiles and user lists. Live rules can be saved as a separate profile without applying them.'],
  ['По выбору можно заменить настройки резервирования и автопроверки, перенести язык и период статистики.','Optionally replace failover and auto-check settings, language and usage period.'],
  ['Имя роутера, ID чата Telegram и параметры SMTP заполнят формы. Введите токен и пароль и сохраните каналы вручную.','Router name, Telegram chat ID and SMTP settings fill in forms. Enter credentials and save each channel manually.'],
  ['Режим KillSwitch восстанавливается по выбору с подтверждением. Для включения подключите VPN. Сертификаты не переносятся. Нужные базы и категории установите заранее.','Restoring KillSwitch mode is optional and requires confirmation. Connect a VPN to enable it. Certificates are excluded. Install required databases and categories first.']
 ])details.append(node('p','',T(ru,en)));
 panel.append(details);
 const tools=node('div','tools17');
 tools.append(action(T('Журнал автовосстановления','Auto-recovery log'),()=>log17()),action(T('Перезагрузить панель','Reload panel'),reload17));
 panel.append(tools);
 openDrawer(pref.title,panel);
}


const checkUpdates=xkmUpdates(managerVersion,T,heading,request17);
window.panelUI={profile,sync,traffic,routing,profiles,groups,tab,sources,sourceTab};
for(const row of all('#profiles tr'))profile(row,row.profileData||{name:row.dataset.profile,active:row.classList.contains('active'),title:q('.name',row).value});
sync();traffic();
new MutationObserver(()=>{statusNode.hidden=!!q('#profiles tr')&&[xkmT('active_profile'),xkmT('no_active_profile')].some(s=>statusNode.textContent.startsWith(s))}).observe(statusNode,{childList:true});
if(q('#profiles tr'))statusNode.hidden=true;
})();
