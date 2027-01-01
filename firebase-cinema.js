const el = id => document.getElementById(id);
const params = new URL(location.href).searchParams;
let room = params.get('room');
let host = false;
let active = false, cursor = 0, snapshot, sampledAt;
let source = '', video, yt, hls, loaded = false, lastSent, pending = Promise.resolve();
let ytReady;
const say = text => { el('status').textContent = text; };
const note = text => { el('notice').textContent = text; };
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
    const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';setTimeout(()=>{if(!window.YT?.Player){ytReady=null;reject(Error('YouTube не отвечает.'));}},12000);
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
    if(video){if(video.readyState>=2)video.currentTime=target;} else yt?.seekTo(target,true);
  }
  if(snapshot.playing && !cur.playing){
    if(video) video.play().catch(()=>{el('resume').hidden=false;});
    else yt?.playVideo();
  } else if(!snapshot.playing && cur.playing){
    if(video) video.pause(); else yt?.pauseVideo();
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
    if(!/\.m3u8$/i.test(u.pathname)||v.canPlayType('application/vnd.apple.mpegurl')) v.src=u.href;
    else if(await loadHls() && source===raw && window.Hls?.isSupported()){
      hls=new Hls();hls.on(Hls.Events.ERROR,(_,data)=>{if(data.fatal)say('Ошибка потока: '+data.details);});
      hls.loadSource(u.href);hls.attachMedia(v);
    }else say('Этот браузер не поддерживает поток.');
  }
}
function drawMessages(result){
  for(const m of result.messages){
    addChatMessage(m);
    el('log').scrollTop=el('log').scrollHeight;
  }
  cursor=result.last;
}
el('join').textContent=room?'Присоединиться к просмотру':'Создать комнату';
el('nick').value=localStorage.getItem('cinema.nick')||'';
function visitKey(){return 'cinema.visit.'+room;}
function openHall(roomMembers) {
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
  subscribeHall();
}
el('join').onclick=async()=>{
  el('join').disabled=true;
  try{
    if (!selected || !el('nick').value.trim()) throw Error('Введи ник и выбери кресло.');
    if(!room){
      const res=await api('create',{});room=res.id;host=res.host;

    }
    const admission = await lounge('join',{nick:el('nick').value.trim(),avatar,seat:selected});
    localStorage.setItem('cinema.nick',el('nick').value.trim());
    openHall(admission.members);
  }catch(e){note(readableError(e));connectionStatus();}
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


const faces = [];
const emojis = ['❤️','😂','😍','😮','😢','😱','👏','🔥','🍿','👍','😈'];
const ticket = sessionStorage.getItem('cinema.ticket') || crypto.randomUUID();
sessionStorage.setItem('cinema.ticket',ticket);
let avatar = (localStorage.getItem('cinema.avatar') || '').startsWith('data:image/jpeg;base64,') ? localStorage.getItem('cinema.avatar') : '';
el('attendance').open = !matchMedia('(max-width:740px)').matches;
let selected = 0, firstCursor = 0, members = [];
const BASE_SEATS=20, SEATS_PER_ROW=5, MAX_SEATS=100;
let seatCapacity=BASE_SEATS;

function portrait(value){
  if (value?.startsWith('data:image/jpeg;base64,')){
    const img = document.createElement('img');img.className='avatar';img.alt='';img.src=value;return img;
  }
  const span=document.createElement('span');span.className='avatar';span.textContent='';span.style.background='#795331';return span;
}
function showAvatar(){el('preview').replaceChildren();if(avatar)el('preview').append(portrait(avatar));}
showAvatar();
el('photo').onchange=async()=>{
  const file=el('photo').files[0];if(!file)return;
  try{
    const img=await createImageBitmap(file);
    const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
    const side=Math.min(img.width,img.height);
    canvas.getContext('2d').drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,64,64);img.close();
    avatar=canvas.toDataURL('image/jpeg',0.76);localStorage.setItem('cinema.avatar',avatar);showAvatar();
  }catch{note('Не удалось прочитать картинку. Выбери JPG или PNG.');}
};
// Preserve the highest occupied or selected row, even after an earlier seat is released.
function expandedCapacity(previous, occupied, selection=0){
  const highest=Math.max(BASE_SEATS,selection,...occupied);
  let capacity=Math.min(MAX_SEATS,Math.max(previous,Math.ceil(highest/SEATS_PER_ROW)*SEATS_PER_ROW));
  if(capacity<MAX_SEATS && occupied.size===capacity)capacity+=SEATS_PER_ROW;
  return capacity;
}
function drawSeats(){
  const grid=el('seats'),top=grid.scrollTop;
  const occupied=new Map(members.map(g=>[g.seat,g]));
  seatCapacity=expandedCapacity(seatCapacity,new Set(occupied.keys()),selected);
  grid.replaceChildren();
  for(let n=1;n<=seatCapacity;n++){
    const guest=occupied.get(n),btn=document.createElement('button'),label=document.createElement('small');
    btn.textContent=String(n);label.textContent=guest?.nick||'Свободно';btn.append(label);
    btn.disabled=Boolean(guest&&!guest.mine);btn.setAttribute('aria-pressed',String(n===selected));
    btn.onclick=()=>{selected=n;drawSeats();};grid.append(btn);
  }
  grid.scrollTop=top;
  const hint=el('seat-info');
  if(hint){
    const free=seatCapacity-occupied.size;
    hint.textContent=free===0?'Все места заняты.':`Свободно: ${free} из ${seatCapacity}.`;
  }
}
function renderMembers(next){
  const changed=JSON.stringify(next)!==JSON.stringify(members);members=next;
  if(!active&&changed){
    if(members.some(g=>g.seat===selected&&!g.mine))selected=0;
    if(!selected)selected=members.find(g=>g.mine)?.seat||0;
    drawSeats();
  }
  if(!changed && el('guests').childElementCount)return;
  const previous=el('target').value;
  el('count').textContent='В зале · '+members.length;
  el('guests').replaceChildren();el('target').replaceChildren(new Option('Выбери зрителя',''));
  for(const g of members){
    const li=document.createElement('li');li.append(portrait(g.avatar));const nick=document.createElement(g.mine?'span':'button');nick.className='guest-nick';nick.textContent=g.nick;if(!g.mine){nick.type='button';nick.title='Передать предмет';nick.onclick=()=>{el('target').value=String(g.seat);document.querySelector('.treats').open=true;};}li.append(' ',nick,' · место '+g.seat+(g.leader?' · ведущий':''));el('guests').append(li);
    if(!g.mine)el('target').add(new Option(g.nick+' · '+g.seat,String(g.seat)));
  }
  el('target').value=previous;
}
el('gifts').onclick=async e=>{
  const btn=e.target.closest('button'), g=members.find(x=>x.seat===Number(el('target').value));
  if(!btn)return;if(!g){note('Выбери получателя по нику.');return;}
  btn.disabled=true;
  try{await lounge('gift',{seat:g.seat,recipient:g.nick,item:btn.dataset.item});note('Передано: '+g.nick);}
  catch(err){note(err.message);}finally{btn.disabled=false;}
};
function addChatMessage(m){
  const row=document.createElement('section'),name=document.createElement('strong');row.dataset.uid=m.uid||'';
  name.textContent=m.nick;const bubble=document.createElement('span');bubble.className='bubble';bubble.textContent=m.body;const gift=String(m.body).match(/^(?:🥤\s*Кола|🍿\s*Попкорн|🕶️?\s*3D-очки)\s*→\s*(.+)$/u);if(gift){const item=m.body.includes('Попкорн')?'попкорн':m.body.includes('Кола')?'колу':'3D-очки';row.classList.add('gift-action');bubble.textContent=m.nick+' передает '+gift[1]+' '+item;}else{row.append(portrait(m.avatar),name);}const line=document.createElement('div');line.className='message-line';line.append(bubble);row.append(line);
  const controls=document.createElement('div'), totals=document.createElement('span'), menu=document.createElement('details'),summary=document.createElement('summary');
  controls.className='reactions';totals.id='reactions-'+m.id;summary.textContent='☺';summary.title='Добавить реакцию';summary.ariaLabel='Добавить реакцию';menu.append(summary);
  const picker=document.createElement('div');picker.className='reaction-picker';for(const emoji of emojis)picker.append(reactionButton(m.id,emoji,menu));menu.append(picker);menu.addEventListener('toggle',()=>{if(!menu.open)return;for(const other of document.querySelectorAll('#log .reactions details[open]'))if(other!==menu)other.open=false;const r=summary.getBoundingClientRect();picker.style.left=Math.max(8,Math.min(r.right-picker.offsetWidth,innerWidth-picker.offsetWidth-8))+'px';picker.style.top=Math.max(8,r.top-picker.offsetHeight-5)+'px';});
  controls.append(totals,menu);line.append(controls);el('log').append(row);
}
function reactionButton(id,emoji,menu){
  const btn=document.createElement('button');btn.textContent=emoji;
  btn.onclick=async()=>{btn.disabled=true;try{
    const data=await lounge('react',{id,emoji,since:firstCursor});renderReactions(data.reactions);if(menu)menu.open=false;
  }catch(e){note(e.message);}finally{btn.disabled=false;}};
  return btn;
}
function renderReactions(rows){
  for(const span of document.querySelectorAll('[id^="reactions-"]')){
    const list=rows.filter(r=>'reactions-'+r.id===span.id);
    const signature=JSON.stringify(list);if(span.dataset.signature===signature)continue;
    span.dataset.signature=signature;span.replaceChildren();
    for(const r of list){const btn=reactionButton(r.id,r.emoji);btn.textContent+=' '+r.n;btn.setAttribute('aria-pressed',String(r.mine));if(r.names?.length){
      btn.title=r.names.join(', ');
      btn.setAttribute('aria-label',r.emoji+' · '+btn.title);
    }
    span.append(btn);}
  }
}
el('leave').onclick=async()=>{try{await lounge('leave');sessionStorage.removeItem(visitKey());location.reload();}catch(e){note(readableError(e));}};


function dismissReactions(target){
  for(const menu of document.querySelectorAll('#log .reactions details[open]')){
    if(!target || !menu.contains(target))menu.open=false;
  }
}
document.addEventListener('pointerdown',event=>dismissReactions(event.target));
document.addEventListener('focusin',event=>dismissReactions(event.target));
document.addEventListener('keydown',event=>{if(event.key==='Escape')dismissReactions(null);});


let hlsLoad;
function loadHls(){if(window.Hls)return Promise.resolve(true);if(!hlsLoad)hlsLoad=new Promise(resolve=>{
 const script=document.createElement('script'),timer=setTimeout(()=>resolve(false),10000);
 script.src='https://cdn.jsdelivr.net/npm/hls.js@1.6.13/dist/hls.min.js';
 script.onload=()=>{clearTimeout(timer);resolve(Boolean(window.Hls));};
 script.onerror=()=>{clearTimeout(timer);resolve(false);};document.head.append(script);
 });return hlsLoad;}

/* Firebase test build: client config identifies the project; Security Rules authorize all writes. */
import {initializeApp} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {initializeAuth,browserSessionPersistence,signInAnonymously} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {getDatabase,ref,get,set,update,remove,push,onValue,onChildAdded,query,limitToLast,runTransaction,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js";
const firebaseConfig = {
  apiKey: "AIzaSyD2Boc8v92qkPrpMhpQ7tNaj3Qby2qTnUA",
  authDomain: "cinema-firebase-f62e4.firebaseapp.com",
  databaseURL: "https://cinema-firebase-f62e4-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "cinema-firebase-f62e4",
  storageBucket: "cinema-firebase-f62e4.firebasestorage.app",
  messagingSenderId: "450591343793",
  appId: "1:450591343793:web:461415ca82f579b4280e90"
};
const app=initializeApp(firebaseConfig);
const auth=initializeAuth(app,{persistence:browserSessionPersistence});
const db=getDatabase(app);
let uid=null,owner=null,connected=false,clockOffset=0,rawSeats={},profiles={},roomReactionData={},unsubscribeRoom=[],heartbeatTimer=null,heartbeatBusy=false,alignmentTimer=null,joinedSeat=null,roomStarted=false,starting=false;
const LEASE=60000;
const now=()=>Date.now()+clockOffset;
const rref=(path="")=>ref(db,"cinemaRooms/"+room+(path?"/"+path:""));
const bounded=(p,ms=12000)=>{let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Нет ответа от Firebase. Проверь связь и попробуй снова.")),ms)})]).finally(()=>clearTimeout(timer));};
const validRoom=id=>typeof id==="string"&&/^[a-f0-9]{32}$/.test(id);
const validSeat=n=>Number.isInteger(Number(n))&&Number(n)>=1&&Number(n)<=MAX_SEATS;
function readableError(e){const code=String(e?.code||"").toLowerCase();if(code.includes("operation-not-allowed"))return "В Firebase отключён анонимный вход.";if(code.includes("permission_denied")||code.includes("permission-denied")||String(e?.message).includes("PERMISSION_DENIED"))return "Операция запрещена правилами базы или место уже занято. Обнови зал.";if(code.includes("network-request-failed"))return "Не удалось подключиться к Firebase Auth.";return e?.message||"Ошибка связи с Firebase.";}
function requireOnline(){if(!uid||!connected)throw Error("Нет связи с Firebase. Дождись восстановления подключения.");}
function waitConnected(){if(connected)return Promise.resolve();let stop=()=>{},timer;return new Promise((resolve,reject)=>{stop=onValue(ref(db,".info/connected"),s=>{if(s.val()===true){connected=true;resolve();}});timer=setTimeout(()=>reject(Error("Нет соединения с Firebase Realtime Database.")),12000);}).finally(()=>{clearTimeout(timer);stop();});}
function leaseAlive(seat){return seat&&typeof seat.lastSeen==="number"&&seat.lastSeen>now()-LEASE;}
function currentMembers(){
  return Object.entries(rawSeats||{}).filter(([seat,v])=>validSeat(seat)&&leaseAlive(v)).map(([seat,v])=>{
    const p=profiles[v.uid]||{};return {seat:Number(seat),uid:v.uid,nick:p.nick||"Зритель",avatar:p.avatar||"",mine:v.uid===uid,leader:v.uid===owner};
  }).sort((a,b)=>a.seat-b.seat);
}
function showMembers(){renderMembers(currentMembers());}
function connectionStatus(){
  if(!connected&&uid)note("Связь потеряна. Переподключаемся…");
  else if(connected){if(el("notice").dataset.network){note("Связь восстановлена.");delete el("notice").dataset.network;}}
  if(!connected)el("notice").dataset.network="1";
  if(!active)el("join").disabled=starting||!uid||!connected||Boolean(room&&!roomStarted);
}
onValue(ref(db,".info/serverTimeOffset"),s=>{clockOffset=Number(s.val())||0;});
onValue(ref(db,".info/connected"),s=>{
  connected=s.val()===true;connectionStatus();
  if(connected&&active){void renewLease();}
});
function roomError(e){note(readableError(e));}
async function watchRoom(){
  unsubscribeRoom.forEach(off=>off());unsubscribeRoom=[];roomStarted=false;
  if(!validRoom(room))throw Error("Некорректная ссылка на Firebase-зал. Создай новую комнату.");
  const [o,p,s]=await bounded(Promise.all([get(rref("owner")),get(rref("profiles")),get(rref("seats"))]));
  owner=o.val();if(!owner)throw Error("Зал не найден. Попроси ведущего прислать новую ссылку.");
  host=owner===uid;profiles=p.val()||{};rawSeats=s.val()||{};roomStarted=true;showMembers();
  unsubscribeRoom.push(onValue(rref("profiles"),snap=>{profiles=snap.val()||{};showMembers();updateMessageAvatars();renderReactions(aggregateReactions());},roomError));
  unsubscribeRoom.push(onValue(rref("seats"),snap=>{rawSeats=snap.val()||{};showMembers();},roomError));
  connectionStatus();
}
async function createRoom(){
  requireOnline();const nextRoom=crypto.randomUUID().replaceAll("-","");await bounded(set(ref(db,"cinemaRooms/"+nextRoom+"/owner"),uid));room=nextRoom;owner=uid;host=true;
  history.replaceState(null,"","?room="+room);await watchRoom();return {id:room,host:true};
}
async function claimSeat(p){
  requireOnline();if(!validSeat(p.seat)||!String(p.nick).trim())throw Error("Введи ник и выбери кресло.");
  const seat=String(Number(p.seat)),nick=String(p.nick).trim().slice(0,40);
  let img=typeof p.avatar==="string"&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.avatar)&&p.avatar.length<=24000?p.avatar:"";
  const cur=(await bounded(get(rref("seats")))).val()||{};
  if(leaseAlive(cur[seat])&&cur[seat].uid!==uid)throw Error("Это место уже занято. Выбери другое.");
  const edits={["profiles/"+uid]:{nick,avatar:img},["seats/"+seat]:{uid,lastSeen:serverTimestamp()},["members/"+uid]:seat};
  for(const [key,val] of Object.entries(cur))if(key!==seat&&val?.uid===uid)edits["seats/"+key]=null;
  try{await bounded(update(rref(),edits));}catch(e){throw Error(readableError(e));}
  joinedSeat=seat;sessionStorage.setItem("firebase.visit."+room,JSON.stringify({seat:Number(seat),nick,avatar:img}));
  profiles[uid]={nick,avatar:img};rawSeats={...cur,[seat]:{uid,lastSeen:now()}};for(const [key,val] of Object.entries(rawSeats))if(key!==seat&&val?.uid===uid)delete rawSeats[key];
  return {members:currentMembers()};
}
async function renewLease(){
  if(!active||!joinedSeat||!connected||heartbeatBusy)return;
  heartbeatBusy=true;
  try{await bounded(update(rref("seats/"+joinedSeat),{lastSeen:serverTimestamp()}),10000);}
  catch(e){if(!connected)return;try{
    const seat=(await bounded(get(rref("seats/"+joinedSeat)),5000)).val();
    if(seat?.uid!==uid){
      if(!leaseAlive(seat)){const saved=JSON.parse(sessionStorage.getItem("firebase.visit."+room)||"null");if(saved){await claimSeat(saved);return;}}
      sessionStorage.removeItem("firebase.visit."+room);
      note("Твоё место больше не закреплено. Выбери место заново.");setTimeout(()=>location.reload(),1500);
    }else note(readableError(e));
  }catch(err){note(readableError(err));}}
  finally{heartbeatBusy=false;}
}
async function leaveRoom(){
  requireOnline();const edits={["members/"+uid]:null};
  if(joinedSeat&&rawSeats[joinedSeat]?.uid===uid)edits["seats/"+joinedSeat]=null;
  await bounded(update(rref(),edits));sessionStorage.removeItem("firebase.visit."+room);joinedSeat=null;active=false;clearInterval(heartbeatTimer);
}
function updateMessageAvatars(){for(const row of el("log").querySelectorAll("section[data-uid]")){if(row.classList.contains("gift-action"))continue;const p=profiles[row.dataset.uid];if(!p)continue;const old=row.querySelector(".avatar");if(old?.dataset.photo!==p.avatar){const pic=portrait(p.avatar);pic.dataset.photo=p.avatar||"";if(old)old.replaceWith(pic);else row.prepend(pic);}}}
const emojiKeys=["heart","laugh","love","wow","cry","shout","clap","fire","popcorn","like","devil"];
function aggregateReactions(){
  const rows=[];for(const [id,byUser] of Object.entries(roomReactionData||{})){
    const map=new Map();for(const [who,emojiMap] of Object.entries(byUser||{}))for(const [key,value] of Object.entries(emojiMap||{})){
      if(value!==true)continue;const i=emojiKeys.indexOf(key);if(i<0)continue;let row=map.get(key);if(!row){row={id,emoji:emojis[i],n:0,mine:false,names:[]};map.set(key,row);}
      row.n++;if(who===uid)row.mine=true;row.names.push(profiles[who]?.nick||"Зритель");
    }rows.push(...map.values());
  }return rows;
}
async function lounge(op,p={}){
  if(op==="join")return claimSeat(p);
  requireOnline();
  if(op==="leave"){await leaveRoom();return {};}
  if(op==="chat"||op==="gift"){
    let body=String(p.body||"").trim();if(op==="gift"){
      const g=currentMembers().find(x=>x.seat===Number(p.seat)&&x.uid!==uid);if(!g)throw Error("Получатель уже покинул зал.");
      const gifts={cola:"🥤 Кола",popcorn:"🍿 Попкорн",glasses:"🕶️ 3D-очки"};if(!gifts[p.item])throw Error("Неверный предмет.");body=gifts[p.item]+" → "+g.nick;
    }
    if(!body||body.length>1000)throw Error("Сообщение должно содержать от 1 до 1000 символов.");
    const nick=profiles[uid]?.nick||el("nick").value.trim();
    await bounded(set(push(rref("messages")),{uid,nick,body,ts:serverTimestamp()}));return {};
  }
  if(op==="react"){
    const key=emojiKeys[emojis.indexOf(p.emoji)];if(!key||!/^[A-Za-z0-9_-]+$/.test(String(p.id)))throw Error("Неверная реакция.");
    const node=rref("reactions/"+p.id+"/"+uid+"/"+key);
    const result=await bounded(runTransaction(node,current=>current===true?null:true,{applyLocally:false}));
    if(!result.committed)throw Error("Реакция не сохранена.");
    const userMap=((roomReactionData[p.id]||={})[uid]||={});if(result.snapshot.val()===true)userMap[key]=true;else delete userMap[key];
    return {reactions:aggregateReactions()};
  }
  throw Error("Неизвестная операция");
}
async function api(action,data){
  if(action==="create")return createRoom();
  if(action==="state"){requireOnline();if(!host)throw Error("Видео может менять только ведущий.");await bounded(set(rref("state"),{url:data.url,pos:Number(data.pos)||0,playing:Boolean(data.playing),stamp:serverTimestamp()}));return {};}
  throw Error("Неизвестная операция");
}
let messageSeen=new Set(),playbackQueue=Promise.resolve();
function subscribeHall(){
  heartbeatTimer=setInterval(()=>{showMembers();void renewLease();},15000);
  const localTimer=setInterval(()=>{if(active){showMembers();if(snapshot){if(host)publish();else align();}}},1200);
  alignmentTimer=localTimer;
  onValue(rref("state"),s=>{
    const state=s.val();if(!state)return;
    const pos=Number(state.pos)||0;snapshot={...state,pos:pos+(state.playing?Math.max(0,now()-state.stamp)/1000:0)};sampledAt=performance.now();
    const target=state.url;
    if(target&&source!==target&&(!host||!source)){playbackQueue=playbackQueue.then(async()=>{if(snapshot?.url===target&&source!==target)await mount(target,true);}).catch(e=>say(readableError(e)));}
    else if(!host)align();
  },roomError);
  onChildAdded(query(rref("messages"),limitToLast(300)),s=>{
    if(messageSeen.has(s.key))return;messageSeen.add(s.key);const m=s.val();if(!m)return;
    const log=el("log"),follow=log.scrollHeight-log.scrollTop-log.clientHeight<48;
    addChatMessage({id:s.key,uid:m.uid,nick:m.nick,avatar:profiles[m.uid]?.avatar||"",body:m.body});
    if(follow)log.scrollTop=log.scrollHeight;renderReactions(aggregateReactions());
  },roomError);
  onValue(rref("reactions"),s=>{roomReactionData=s.val()||{};renderReactions(aggregateReactions());},roomError);
}
async function boot(){
  starting=true;el("join").disabled=true;drawSeats();note("Подключаемся к Firebase…");
  try{
    await bounded(auth.authStateReady());if(!auth.currentUser)await bounded(signInAnonymously(auth));uid=auth.currentUser.uid;await waitConnected();
    if(room){
      await watchRoom();
      const saved=JSON.parse(sessionStorage.getItem("firebase.visit."+room)||"null");
      if(saved&&validSeat(saved.seat)&&typeof saved.nick==="string"){
        selected=saved.seat;el("nick").value=saved.nick;avatar=saved.avatar||"";showAvatar();drawSeats();
        try{const admission=await claimSeat(saved);openHall(admission.members);}catch(e){note(readableError(e));}
      }
    }
    if(!active&&connected&&(!room||roomStarted))note("");
  }catch(e){note(readableError(e)+" Обнови страницу для повторной попытки.");}
  finally{starting=false;connectionStatus();}
}

boot();
setInterval(()=>{if(!active&&roomStarted)showMembers();},5000);
