const faces = [];
const emojis = ['❤️','😂','😍','😮','😢','😱','👏','🔥','🍿','👍','😈'];
const ticket = sessionStorage.getItem('cinema.ticket') || crypto.randomUUID();
sessionStorage.setItem('cinema.ticket',ticket);
let avatar = (localStorage.getItem('cinema.avatar') || '').startsWith('data:image/jpeg;base64,') ? localStorage.getItem('cinema.avatar') : '';
el('attendance').open = !matchMedia('(max-width:740px)').matches;
let selected = 0, firstCursor = 0, members = [];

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
    avatar=canvas.toDataURL('image/jpeg',0.76);showAvatar();
  }catch{note('Не удалось прочитать картинку. Выбери JPG или PNG.');}
};
async function lounge(op,p={}){
  const res=await fetch(window.cinemaConfig.url+'/rest/v1/rpc/cinema_lounge',{
    method:'POST',headers:{apikey:window.cinemaConfig.key,'Content-Type':'application/json'},
    body:JSON.stringify({rid:room,ticket,op,p})
  });
  const result=await res.json();
  if(!res.ok)throw Error(result.message||'Нет связи с залом.');
  return result;
}
function drawSeats(){
  el('seats').replaceChildren();
  for(let n=1;n<=20;n++){
    const guest=members.find(g=>g.seat===n),btn=document.createElement('button'),label=document.createElement('small');
    btn.textContent=String(n);label.textContent=guest?.nick||'Свободно';btn.append(label);
    btn.disabled=Boolean(guest&&!guest.mine);btn.setAttribute('aria-pressed',String(n===selected));
    btn.onclick=()=>{selected=n;drawSeats();};el('seats').append(btn);
  }
}
function renderMembers(next){
    const returning = next.find(g => g.mine);
  const navigation = performance.getEntriesByType('navigation')[0];

  if (!active && !el('join').disabled &&
      navigation?.type === 'reload' && returning) {
    selected = returning.seat;
    el('nick').value = returning.nick;
    avatar = returning.avatar || '';
    openHall(next,true);
    return;
  }
  const changed=JSON.stringify(next)!==JSON.stringify(members);members=next;
  if(!active){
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
  const row=document.createElement('section'),name=document.createElement('strong');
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
    if(list.some(r=>r.names?.length)){
      const authors=document.createElement('details'), label=document.createElement('summary');
      label.textContent='Кто реагировал';authors.append(label);
      for(const r of list){const entry=document.createElement('div');entry.textContent=r.emoji+' '+(r.names||[]).join(', ');authors.append(entry);}
      span.append(authors);
    }
    for(const r of list){const btn=reactionButton(r.id,r.emoji);btn.textContent+=' '+r.n;btn.setAttribute('aria-pressed',String(r.mine));if(r.names?.length){
      btn.title=r.names.join(', ');
      btn.setAttribute('aria-label',r.emoji+' · '+btn.title);
    }
    span.append(btn);}
  }
}
async function refresh(){
  try{
    if(room){
      const res=await lounge(active?'presence':'seats',{since:firstCursor});renderMembers(res.members);
      if(res.reactions)renderReactions(res.reactions);
      if(active)localStorage.setItem('cinema.avatar',avatar);
    }
  }catch(e){note(e.message);if(active&&e.message==='Выбери место заново')location.reload();}
  finally{setTimeout(refresh,active?3000:2500);}
}
el('leave').onclick=async()=>{try{await lounge('leave');sessionStorage.removeItem(visitKey());location.reload();}catch(e){note(e.message);}};
drawSeats();refresh();

function dismissReactions(target){
  for(const menu of document.querySelectorAll('#log .reactions details[open]')){
    if(!target || !menu.contains(target))menu.open=false;
  }
}
document.addEventListener('pointerdown',event=>dismissReactions(event.target));
document.addEventListener('focusin',event=>dismissReactions(event.target));
document.addEventListener('keydown',event=>{if(event.key==='Escape')dismissReactions(null);});
