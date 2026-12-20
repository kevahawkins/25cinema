const el = id => document.getElementById(id);
const params = new URL(location.href).searchParams;
let room = params.get('room');
let host = room && sessionStorage.getItem('host.' + room);
let active = false, cursor = null, snapshot, sampledAt;
let source = '', video, yt, hls, loaded = false, lastSent, pending = Promise.resolve();
let ytReady;
const say = text => { el('status').textContent = text; };
const note = text => { el('notice').textContent = text; };
async function api(action, data) {
  const config = window.cinemaConfig;
  if (!config?.url || !config.key) throw Error('Совместные комнаты будут доступны после подключения базы. Одиночный просмотр уже доступен на главной.');
  const [operation, query] = action.split('?');
  const after = new URLSearchParams(query).get('after');
  const response = await fetch(config.url + '/rest/v1/rpc/cinema_request', {
    method: 'POST',
    headers: {'Content-Type':'application/json', apikey:config.key},
    body: JSON.stringify({op:operation, rid:room, secret:host || null, payload:data || {}, after_id:after === null ? null : Number(after)})
  });
  if (!response.ok) throw Error('Не удалось связаться с комнатой (' + response.status + ').');
  return response.json();
}
function ytId(url) {
  const h=url.hostname.replace(/^(www|m|music)\./,''), p=url.pathname.split('/').filter(Boolean);
  if(!['youtube.com','youtu.be','youtube-nocookie.com'].includes(h)) return null;
  const id=h==='youtu.be'?p[0]:p[0]==='watch'?url.searchParams.get('v'):['live','shorts','embed'].includes(p[0])?p[1]:'';
  if(!/^[a-zA-Z0-9_-]{11}$/.test(id||'')) throw Error('Нужна ссылка на отдельное видео YouTube.');
  return id;
}
function youtubeAPI(){
  if(!ytReady) ytReady = new Promise((resolve,reject)=>{
    window.onYouTubeIframeAPIReady=resolve;
    const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';
    script.onerror=()=>{ytReady=null;reject(Error('Не удалось загрузить YouTube.'));};
    document.head.append(script);
  });
  return ytReady;
}
function readPlayer(){
  return {pos:video ? video.currentTime : yt?.getCurrentTime?.()||0,
    playing:video ? !video.paused && !video.ended : [1,3].includes(yt?.getPlayerState?.())};
}
function publish(force=false){
  if(!host || !loaded) return;
  const current=readPlayer(), now=performance.now();
  if(!force && lastSent && current.playing===lastSent.playing &&
    Math.abs(current.pos-lastSent.pos-(lastSent.playing?(now-lastSent.at)/1000:0))<1.2) return;
  lastSent={...current,at:now};
  const data={url:source,...current};
  pending=pending.then(()=>api('state',data)).catch(e=>{lastSent=null;note(e.message);});
}
function align(){
  if(!snapshot || !loaded || source!==snapshot.url) return;
  const elapsed=snapshot.playing ? (performance.now()-sampledAt)/1000 : 0;
  const target=Math.max(0,snapshot.pos+elapsed), cur=readPlayer();
  if(Math.abs(cur.pos-target)>(snapshot.playing?1.6:0.25)){
    if(video) video.currentTime=target; else yt.seekTo(target,true);
  }
  if(snapshot.playing && !cur.playing){
    if(video) video.play().catch(()=>{el('resume').hidden=false;});
    else yt.playVideo();
  } else if(!snapshot.playing && cur.playing){
    if(video) video.pause(); else yt.pauseVideo();
  }
}
async function mount(raw,restore){
  const u=new URL(raw);
  if(u.protocol!=='https:') throw Error('Нужна ссылка с https://.');
  const id=ytId(u);
  loaded=false;lastSent=null;
  hls?.destroy();yt?.destroy();if(video){video.pause();video.removeAttribute('src');video.load();}
  hls=null;yt=null;video=null;source=raw;
  const screen=el('screen');screen.replaceChildren();say('Загружаем видео…');
  const ready=()=>{
    if(source!==raw) return;
    loaded=true;
    if(restore) align(); else publish(true);
    say(host?'Управляй просмотром в плеере.':'Просмотр синхронизирован с ведущим.');
  };
  if(id){
    await youtubeAPI();if(source!==raw) return;
    const node=document.createElement('div');screen.append(node);
    yt=new YT.Player(node,{videoId:id,playerVars:{playsinline:1,controls:host?1:0,origin:location.origin},events:{
      onReady:ready,onStateChange:()=>{if(host) publish();},onAutoplayBlocked:()=>{el('resume').hidden=false;},
      onError:()=>say('YouTube не смог воспроизвести это видео в комнате.')
    }});
  }else{
    const v=document.createElement('video');video=v;v.controls=true;v.playsInline=true;v.preload='auto';screen.append(v);
    v.onloadedmetadata=ready;
    for(const event of ['play','pause','seeked','ended']) v.addEventListener(event,()=>{if(v===video && host)publish();});
    v.onplaying=()=>{el('resume').hidden=true;};
    v.onerror=()=>say('Источник не открыл видео на этом устройстве. Проверь доступность ссылки.');
    if(/\.mp4$/i.test(u.pathname)||v.canPlayType('application/vnd.apple.mpegurl')) v.src=u.href;
    else if(window.Hls?.isSupported()){
      hls=new Hls();hls.on(Hls.Events.ERROR,(_,data)=>{if(data.fatal)say('Ошибка потока: '+data.details);});
      hls.loadSource(u.href);hls.attachMedia(v);
    }else say('Этот браузер не поддерживает поток.');
  }
}
function drawMessages(result){
  for(const m of result.messages){
    addChatMessage(m);
    visitMessages.push(m);
    el('log').scrollTop=el('log').scrollHeight;
  }
  cursor=result.last;
  if(result.messages.length) saveVisit();
}
async function poll(){
  try{
    const start=performance.now();
    const res=await api('state'+(cursor===null?'':'?after='+cursor));
    const received=performance.now();
    if (cursor === null) {
  cursor = res.last;
  firstCursor = cursor;
  saveVisit();
} else {
  drawMessages(res);
}
    snapshot={...res.room,pos:res.room.pos+(res.room.playing?(res.now-res.room.stamp)/1000:0)};
    sampledAt=(start+received)/2;
    if(snapshot.url && source!==snapshot.url && (!host||!source)) await mount(snapshot.url,true);
    else if(!host) align(); else publish();
    if(el('notice').dataset.offline){note('Связь восстановлена.');delete el('notice').dataset.offline;}
  }catch(e){note(e.message);el('notice').dataset.offline='1';}
  finally{if(active)setTimeout(poll,1200);}
}
el('join').textContent=room?'Присоединиться к просмотру':'Создать комнату';
el('nick').value=localStorage.getItem('cinema.nick')||'';
let visitMessages=[];
function visitKey(){return 'cinema.visit.'+room;}
function saveVisit(){
  try{sessionStorage.setItem(visitKey(),JSON.stringify({cursor,firstCursor,messages:visitMessages}));}
  catch{ /* Storage quota: retry replay from the last saved cursor on reload. */ }
}
function openHall(roomMembers, returning=false) {
  if(returning && !active){
    try{
      const saved=JSON.parse(sessionStorage.getItem(visitKey()));
      if(saved && Array.isArray(saved.messages)){
        cursor=saved.cursor; firstCursor=saved.firstCursor; visitMessages=saved.messages;
        visitMessages.forEach(addChatMessage);
      }
    }catch{}
  }
  if (active) return;
  active = true;

  el('lobby').hidden = true;
  document.querySelector('main').hidden = false;
  renderMembers(roomMembers);
  note('');

  el('role').textContent = host ? 'Ведущий' : 'Зритель';
  el('join').hidden = true;
  el('source').hidden = !host;
  el('invite').hidden = false;
  el('send').disabled = false;

  say(host
    ? 'Добавь видео, затем отправь ссылку на комнату.'
    : 'Ожидаем видео ведущего.');
  poll();
}
el('join').onclick=async()=>{
  el('join').disabled=true;
  try{
    if (!selected || !el('nick').value.trim()) throw Error('Введи ник и выбери кресло.');
    if(!room){
      const res=await api('create',{});room=res.id;host=res.host;
      sessionStorage.setItem('host.'+room,host);history.replaceState(null,'','?room='+room);
    }
    const admission = await lounge('join',{nick:el('nick').value.trim(),avatar,seat:selected});
    localStorage.setItem('cinema.nick',el('nick').value.trim());
    openHall(admission.members);
  }catch(e){note(e.message);el('join').disabled=false;}
};
el('source').onsubmit=async e=>{
  e.preventDefault();try{await mount(el('url').value.trim(),false);}catch(err){say(err.message);}
};
el('invite').onclick=async()=>{
  try{await navigator.clipboard.writeText(location.href);note('Ссылка на комнату скопирована.');}
  catch{note(location.href);}
};
el('resume').onclick=()=>{
  if(video) video.play().then(()=>{el('resume').hidden=true;}).catch(()=>say('Нажми ▶ внутри плеера.'));
  else if(yt){yt.playVideo();el('resume').hidden=true;}
};
el('chat').onsubmit=async e=>{
  e.preventDefault();const nick=el('nick').value.trim(), body=el('msg').value.trim();
  if(!nick || !body){note('Введи имя и сообщение.');return;}
  el('send').disabled=true;
  try{await lounge('chat',{body});localStorage.setItem('cinema.nick',nick);el('msg').value='';}
  catch(err){note(err.message);}finally{el('send').disabled=false;}
};

el('msg').addEventListener('keydown',event=>{
  if(event.key!=='Enter'||event.shiftKey||event.isComposing||event.keyCode===229)return;
  event.preventDefault();
  if(!event.repeat && !el('send').disabled && el('msg').value.trim())el('chat').requestSubmit();
});
function setCinemaView(enabled){
  document.body.classList.toggle('cinema-view',enabled);
  el('view-mode').setAttribute('aria-pressed',String(enabled));
  el('view-mode').textContent=enabled?'В зал':'Кино + чат';
}
el('view-mode').onclick=()=>setCinemaView(!document.body.classList.contains('cinema-view'));
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!document.fullscreenElement&&!document.querySelector('.reactions details[open]'))setCinemaView(false);
});
