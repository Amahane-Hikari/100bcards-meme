import { readFileSync } from 'node:fs';

// The game is patched after the upstream data and gameplay patches have run.
export function patchWorkshop(html, replaceOnce) {
  const patch = (label, before, after) => {
    html = replaceOnce(html, before, after, "Workshop: " + label);
  };

  // Identities, snapshots and artwork.
  patch("native and custom person ID checks",
    `const supportedPersonId=id=>id===BUFFETT_ID||(id>=1&&id<=TOTAL);`,
    `const nativePersonId=id=>id===BUFFETT_ID||(id>=1&&id<=TOTAL);
const supportedPersonId=id=>nativePersonId(id)||customCards.has(id);`,
  );
  patch("initialize the registry before loading save keys",
    `// Hand-authored biographies keyed by the existing person ID.`,
    `const CUSTOM_STORE='100b-custom-cards-v1',customCore=window.HBCustomCore;
const customCards=new Map();
let customRaw=null,nextCustomId=customCore?.ID_BASE+1;
function nextRegistryId(cards,next){
  const minimum=Math.max(customCore.ID_BASE,...cards.map(card=>card.id))+1;
  return Number.isInteger(next)&&next>=minimum&&next<=customCore.ID_MAX+1?next:minimum;
}
try{
  customRaw=localStorage.getItem(CUSTOM_STORE);
  const raw=JSON.parse(customRaw);
  const {cards}=customCore.normalizeRegistry(raw,ABILITY_INDEX_BY_NAME);
  for(const card of cards)customCards.set(card.id,card);
  nextCustomId=nextRegistryId(cards,raw?.nextId);
}catch{}
const idFromKey=key=>Number(key.split(':')[0]);
const isCustomKey=key=>customCore?.isCustomId(idFromKey(key))===true;
// Hand-authored biographies keyed by the existing person ID.`,
  );
  patch("dispatch custom snapshots",
    `  const {id,birth,month,profile,life}=identity;`,
    `  if(identity.custom)return customSnapshot(identity);
  const {id,birth,month,profile,life}=identity;`,
  );
  patch("resolve custom identities",
    `  const base=baseIdentityOf(id),sp=SPECIAL_PEOPLE[id];`,
    `  const custom=customCards.get(id);
  if(custom){
    const birth=custom.birthYear,region=custom.region;
    return {id,custom,name:custom.name,birth,month:0,birthMonth:birth*12,maxAge:custom.age,
      life:custom.life,region:'',place:region,female:custom.female,profile:'modern'};
  }
  const base=baseIdentityOf(id),sp=SPECIAL_PEOPLE[id];`,
  );
  patch("build custom snapshots",
    `function drawSnapshot(identity){`,
    `function customSnapshot(identity){
  const {custom,birth,life}=identity,{age,tier}=custom;
  const attributes=ATTRIBUTES.map(({name},i)=>{
    const score=custom.attr[i],rank=rankForScore(score);
    return {name,score,rank,scoreRank:rank,tier:tierForRank(rank)};
  });
  const tags=custom.tags.map(([name,tier],i)=>({
    i:ABILITY_INDEX_BY_NAME.get(name),tier,rank:Math.max(1,Math.floor(RARITIES[tier].threshold*(.3-i*.02))),
  }));
  const x=tier===0?N_SCORE_X[49]:tier===4?TIER_X[4]*.4:Math.sqrt(TIER_X[tier]*TIER_X[tier+1]);
  return {...identity,age,tier,x,score:scoreForX(x),year:birth+Math.floor(age/12),
    remaining:life===null?null:life-age,nation:custom.region,era:'',role:custom.role,
    wish:custom.wish,wishId:0,attributes,tags,art:'modern'};
}
function drawSnapshot(identity){`,
  );
  patch("preserve authored wishes",
    `  if(historicalProfile(person.id)||person.id===CHIANG_ID||person.wishId===WU_ZETIAN_EMPRESS_WISH.id)return person;`,
    `  if(person.custom||historicalProfile(person.id)||person.id===CHIANG_ID||person.wishId===WU_ZETIAN_EMPRESS_WISH.id)return person;`,
  );
  patch("cache custom portraits",
    `let pxTimer=0;`,
    `const customPortraits=new Map();
let pxTimer=0;`,
  );
  patch("draw custom photos and pixel art",
    `function portrait(canvas,p){
  const key=\`\${p.id}:\${p.age}\`;let scene=portraitCache.get(key);
  if(!scene){scene=pxBuild(p);cachePut(portraitCache,key,scene,mobileRender?48:120);}
  pxPaint(canvas,scene,performance.now()/1000);
  if(motion.matches)return;`,
    `function drawCustomPortrait(canvas,p){
  let cached=customPortraits.get(p.id);
  if(!cached||cached.data!==p.custom.image.data){
    const data=p.custom.image.data,image=new Image();
    const ready=new Promise(resolve=>{
      image.onload=()=>resolve(image);image.onerror=()=>resolve(null);
      image.src=data;
    });
    cached=cachePut(customPortraits,p.id,{data,ready},48);
  }
  return cached.ready.then(image=>{
    if(!image){pxPaint(canvas,pxBuild(p),0);return;}
    const ctx=canvas.getContext('2d');
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.imageSmoothingEnabled=p.custom.image.mode==='photo';
    if(ctx.imageSmoothingEnabled)canvas.style.imageRendering='auto';
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
  });
}
function portrait(canvas,p,{still=false}={}){
  if(p.custom?.image)return drawCustomPortrait(canvas,p);
  const key=\`\${p.id}:\${p.age}\`;let scene=portraitCache.get(key);
  if(!scene){scene=pxBuild(p);cachePut(portraitCache,key,scene,mobileRender?48:120);}
  pxPaint(canvas,scene,still?0:performance.now()/1000);
  if(still||motion.matches)return;`,
  );

  // Save validation, draw state and persistence.
  patch("exclude custom cards from owned draw stages",
    `  return new Set(Array.isArray(keys)?keys.filter(validKey):[]);`,
    `  return new Set(Array.isArray(keys)?keys.filter(key=>validKey(key)&&!isCustomKey(key)):[]);`,
  );
  patch("validate keys against the registry",
    `let storageIssue=false;
let hadArchiveSave=false;
function validKey(key){
  if(typeof key!=='string'||!/^\\d{1,12}:\\d{1,4}$/.test(key))return false;
  const [id,age]=key.split(':').map(Number);`,
    `const saveListeners=new Set(),reloadListeners=new Set();
let storageIssue=false;
let hadArchiveSave=false;
let saveRaw=null;
let archiveNeedsRepair=false;
let archiveStale=false,reloadWhenVisible=false,archiveReloading=false,archiveWatchReady=false;
function validKey(key,registry=customCards){
  if(typeof key!=='string'||!/^\\d{1,12}:\\d{1,4}$/.test(key))return false;
  const [id,age]=key.split(':').map(Number);
  if(isCustomKey(key))return registry.has(id)&&key===\`\${id}:\${registry.get(id).age}\`;`,
  );
  patch("validate complete pack identifiers",
    `  if(!Object.hasOwn(PACK_KINDS,kind))return false;
  return PACK_KINDS[kind].famous?cards==='1'&&extra===undefined:
    [1,3,5,10].includes(Number(cards));`,
    `  if(extra!==undefined||!/^[A-Za-z][A-Za-z0-9]*$/.test(kind)||!Object.hasOwn(PACK_KINDS,kind))return false;
  return (PACK_KINDS[kind].famous||kind==='acg')?cards==='1':['1','3','5','10'].includes(cards);`,
  );
  patch("reject custom keys in packs",
    `  return Array.isArray(keys)&&[1,5].includes(keys.length)&&keys.every(validKey);`,
    `  return Array.isArray(keys)&&[1,5].includes(keys.length)&&keys.every(key=>validKey(key)&&!isCustomKey(key));`,
  );
  patch("load custom keys and derive native wish history",
    `function load(){
  const fresh={keys:[],favorites:[],pending:null,draws:0,sound:true,guideSeen:false,wishHistory:[],cardWishes:{},drama:dramaState(),packs:{'base:1':BASE_START},baseLimited:true,chests:0,pity:{off:false,boost:0},pitySR:{off:false,boost:0},urPity:0,currentPack:'base:1',market:null,gifted:[],pastLives:{},nameOverrides:{},freeUsed:[],giftDay:null,trophy:null,level:{lv:1,charge:0},parked:{}};
  try{
    const raw=JSON.parse(localStorage.getItem(STORE));
    if(!raw)return fresh;
    const keys=Array.isArray(raw.keys)?[...new Set(raw.keys.filter(validKey))]:[];
    const present=new Set(keys);
    const favorites=Array.isArray(raw.favorites)?[...new Set(raw.favorites.filter(key=>present.has(key)))]:[];
    const validWish=id=>Number.isInteger(id)&&id>=0&&id<WISH_BY_ID.length;
    const cardWishes=Object.fromEntries(Object.entries(raw.cardWishes??{}).filter(([key,id])=>present.has(key)&&validWish(id)&&id>0));
    const wishHistory=Array.isArray(raw.wishHistory)?raw.wishHistory.slice(-RECENT_WISH_LIMIT).map(id=>validWish(id)?id:0):
      keys.slice(-RECENT_WISH_LIMIT).map(key=>applyWish(loadPerson(key),cardWishes[key]).wishId);`,
    `function load(rawSave,registry=customCards){
  const checking=rawSave!==undefined;
  const fresh={keys:[],favorites:[],pending:null,draws:0,sound:true,guideSeen:false,wishHistory:[],cardWishes:{},drama:dramaState(),packs:{'base:1':BASE_START},baseLimited:true,chests:0,pity:{off:false,boost:0},pitySR:{off:false,boost:0},urPity:0,currentPack:'base:1',market:null,gifted:[],pastLives:{},nameOverrides:{},freeUsed:[],giftDay:null,trophy:null,level:{lv:1,charge:0},parked:{}};
  try{
    const raw=checking?rawSave:JSON.parse(saveRaw=localStorage.getItem(STORE));
    if(checking)validateArchive(raw,registry);
    if(!raw)return fresh;
    const keys=Array.isArray(raw.keys)?[...new Set(raw.keys.filter(key=>validKey(key,registry)))]:[];
    const nativeKeys=keys.filter(key=>!isCustomKey(key));
    const present=new Set(keys);
    const favorites=new Set(Array.isArray(raw.favorites)?raw.favorites.filter(key=>present.has(key)):[]);
    if(!checking&&Array.isArray(raw.keys)){
      for(const card of registry.values()){
        const key=\`\${card.id}:\${card.age}\`;
        if(card.owned===true&&!present.has(key)){
          keys.push(key);present.add(key);archiveNeedsRepair=true;
          if(card.fav===true)favorites.add(key);
        }
        if(card.owned!==present.has(key)||card.fav===undefined)archiveNeedsRepair=true;
      }
    }
    const validWish=id=>Number.isInteger(id)&&id>=0&&id<WISH_BY_ID.length;
    const cardWishes=Object.fromEntries(Object.entries(raw.cardWishes??{}).filter(([key,id])=>present.has(key)&&validWish(id)&&id>0));
    const wishHistory=Array.isArray(raw.wishHistory)?raw.wishHistory.slice(-RECENT_WISH_LIMIT).map(id=>validWish(id)?id:0):
      nativeKeys.slice(-RECENT_WISH_LIMIT).map(key=>applyWish(loadPerson(key),cardWishes[key]).wishId);`,
  );
  patch("compute UR pity from native cards",
    `    const urPity=readUrPity(raw.urPity,keys,gifted);`,
    `    const urPity=readUrPity(raw.urPity,nativeKeys,gifted);`,
  );
  patch("screen drama queue keys before reading their IDs",
    `  return Array.isArray(keys)?keys.filter(key=>{const id=Number(String(key).split(':')[0]);return validKey(key)&&historicalById.has(id)&&!ACG_IDS.has(id);}):[];`,
    `  return Array.isArray(keys)?keys.filter(key=>{
    if(!validKey(key))return false;
    const id=idFromKey(key);
    return historicalById.has(id)&&!ACG_IDS.has(id);
  }):[];`,
  );
  patch("restore pre-drawn packs independently of current draw conditions",
    `    // a pre-drawn pack keeps all of its cards, so neither a reload nor a detour can redraw it
    const readPending=p=>validPack(p?.cards)?{cards:p.cards.slice(0,1),queue:validDramaQueue(p.queue),name:typeof p.name==='string'?p.name.slice(0,20):undefined,wishId:p.wishId,pack:validPackKey(p.pack)?p.pack:'base:1',
      rest:Array.isArray(p.rest)&&p.rest.length<10&&p.rest.every(c=>c&&validPack([c.key])&&Number.isInteger(c.tier))?p.rest.map(c=>({key:c.key,wishId:c.wishId,queue:validDramaQueue(c.queue),tier:c.tier})):undefined}:null;
    let pending=readPending(raw.pending);
    const parked=Object.fromEntries(Object.entries(raw.parked&&typeof raw.parked==='object'?raw.parked:{}).filter(([k])=>validPackKey(k)).map(([k,p])=>[k,readPending(p)]).filter(([,p])=>p).slice(0,80));
    if(pending){
      const person=availableWish(applyWish(loadPerson(pending.cards[0]),pending.wishId),new Set(wishHistory));
      pending.wishId=person.wishId;
      if(!pending.rest&&packCards(pending.pack)<=1)pending.rest=[];
      if(!packKind(pending.pack).famous&&dramaScore(person)<requiredDrama(drama)&&!pending.rest?.length){
        const carried=pending.queue.concat(person.historical?pending.cards:[]);
        drama.queue=[...new Set([...drama.queue,...carried])];
        pending=null;
      }
    }`,
    `    // Pre-drawn packs have already passed the draw rules, even if the player's state has since changed.
    const readPending=(p,slot)=>{
      if(!validPack(p?.cards))return null;
      const {pack=slot??BASIC_PACK,queue=[],wishId}=p;
      if(!validPackKey(pack)||(slot!==undefined&&pack!==slot)||!Array.isArray(queue))return null;
      // The old five-key format keeps its first key. An omitted tail uses the legacy draw-on-claim path.
      const tailSize=packCards(pack)-1;
      const {rest=tailSize===0?[]:undefined}=p;
      if(rest!==undefined&&(!Array.isArray(rest)||rest.length!==tailSize||
        !rest.every(card=>card&&validPack([card.key])&&Array.isArray(card.queue)&&
          Number.isInteger(card.tier)&&card.tier>=0&&card.tier<RARITIES.length)))return null;
      if(p.name!==undefined&&(typeof p.name!=='string'||p.name.length>20))return null;
      const person=loadPerson(p.cards[0]);
      const restored=validWish(wishId)&&applyWish(person,wishId).wishId===wishId
        ? wishId : availableWish(person,new Set(wishHistory)).wishId;
      return {...p,cards:p.cards.slice(0,1),pack,queue:validDramaQueue(queue),
        rest:rest?.map(card=>({...card,queue:validDramaQueue(card.queue)})),wishId:restored};
    };
    const pending=readPending(raw.pending);
    const parked=Object.fromEntries(Object.entries(raw.parked&&typeof raw.parked==='object'?raw.parked:{}).filter(([k])=>validPackKey(k)).map(([k,p])=>[k,readPending(p,k)]).filter(([,p])=>p));`,
  );
  patch("publish successful saves and exclude custom keys from pity",
    `    hadArchiveSave=typeof raw==='object'&&!Array.isArray(raw);
    return {keys,favorites,wishHistory,cardWishes,pending,draws:Number.isSafeInteger(raw.draws)&&raw.draws>=0?raw.draws:0,sound:raw.sound!==false,guideSeen:raw.guideSeen===true,drama,packs,currentPack,market,gifted,pastLives,nameOverrides,freeUsed,giftDay,trophy,level,parked,baseLimited:true,chests:Number.isSafeInteger(raw.chests)&&raw.chests>=0?raw.chests:0,pity:readPity(raw.pity,.8,keys),pitySR:readPity(raw.pitySR,.5,keys),urPity};
  }catch{
    storageIssue=true;
    return fresh;
  }
}
let save=load();
const isNamesakeCard=key=>Object.hasOwn(save.nameOverrides,key);
const loadCollectedPerson=key=>{const person=applyWish(loadPerson(key),save.cardWishes[key]),name=save.nameOverrides?.[key];return name?{...person,name}:person;};
function storeSave(){
  try{localStorage.setItem(STORE,JSON.stringify(save));storageIssue=false;}
  catch{storageIssue=true;}`,
    `    if(!checking)hadArchiveSave=typeof raw==='object'&&!Array.isArray(raw);
    return {keys,favorites:[...favorites],wishHistory,cardWishes,pending,draws:Number.isSafeInteger(raw.draws)&&raw.draws>=0?raw.draws:0,sound:raw.sound!==false,guideSeen:raw.guideSeen===true,drama,packs,currentPack,market,gifted,pastLives,nameOverrides,freeUsed,giftDay,trophy,level,parked,baseLimited:true,chests:Number.isSafeInteger(raw.chests)&&raw.chests>=0?raw.chests:0,pity:readPity(raw.pity,.8,nativeKeys),pitySR:readPity(raw.pitySR,.5,nativeKeys),urPity};
  }catch(error){
    if(checking)throw error;
    storageIssue=true;
    return fresh;
  }
}
let save=load();
const initialMarket=structuredClone(save.market);
const isNamesakeCard=key=>Object.hasOwn(save.nameOverrides,key);
const loadCollectedPerson=key=>{const person=applyWish(loadPerson(key),save.cardWishes[key]),name=save.nameOverrides?.[key];return name&&!person.custom?{...person,name}:person;};
function notifySaved(value){
  if(!saveListeners.size)return;
  const snapshot=structuredClone(value);
  for(const cb of [...saveListeners]){
    try{Promise.resolve(cb(structuredClone(snapshot))).catch(()=>{});}catch{}
  }
}
function storeSave(){
  try{
    if(!persistArchive(save))return false;
    storageIssue=false;
  }
  catch{storageIssue=true;return false;}
  notifySaved(save);
  return true;`,
  );

  patch("assign market pack identifiers through the DOM",
    `    return \`<div class="offer shelf-\${shelfOf(key)}\${kind.famous?' famous-offer':''}\${taken?' taken':''}" style="--i:\${i}"><div class="offer-pack"><canvas data-mini="\${key}" aria-hidden="true"></canvas></div><div class="offer-name">\${kind.name}</div><button type="button" class="claim" data-claim="\${i}" \${taken?'disabled':''}>\${taken?'已领取':'领取'}</button></div>\`;
  }).join('');
  grid.querySelectorAll('[data-mini]').forEach((c,i)=>mountMiniPack(c,c.dataset.mini,i*1.3,i%2?.06:-.06));`,
    `    return \`<div class="offer shelf-\${shelfOf(key)}\${kind.famous?' famous-offer':''}\${taken?' taken':''}" style="--i:\${i}"><div class="offer-pack"><canvas data-mini aria-hidden="true"></canvas></div><div class="offer-name">\${kind.name}</div><button type="button" class="claim" data-claim="\${i}" \${taken?'disabled':''}>\${taken?'已领取':'领取'}</button></div>\`;
  }).join('');
  grid.querySelectorAll('[data-mini]').forEach((c,i)=>{
    const key=state.offers[i];c.dataset.mini=key;mountMiniPack(c,key,i*1.3,i%2?.06:-.06);
  });`,
  );
  patch("assign tray pack identifiers through the DOM",
    `      slot.innerHTML=\`<span class="tray-art"><canvas data-mini="\${key}" aria-hidden="true"></canvas></span><b class="tray-count"></b>\`;`,
    `      slot.innerHTML='<span class="tray-art"><canvas data-mini aria-hidden="true"></canvas></span><b class="tray-count"></b>';
      slot.querySelector('canvas').dataset.mini=key;`,
  );

  // Translations and card details.
  patch("skip custom text in translation",
    `  if((node.nodeType===1?node:node.parentElement)?.closest('#binderSort'))return;`,
    `  if((node.nodeType===1?node:node.parentElement)?.closest('#binderSort,[translate="no"]'))return;`,
  );
  patch("skip custom attributes in translation",
    `  if(el.id==='binderSort')return;`,
    `  if(el.closest('#binderSort,[translate="no"]'))return;`,
  );
  patch("skip custom subtrees in translation",
    `const I18N_SKIP={acceptNode:n=>n.nodeName==='SCRIPT'||n.nodeName==='STYLE'||n.id==='binderSort'?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT};`,
    `const I18N_SKIP={acceptNode:n=>n.nodeName==='SCRIPT'||n.nodeName==='STYLE'||n.matches?.('#binderSort,[translate="no"]')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT};`,
  );
  patch("render custom regions",
    `  return \`<bdi>出生于\${safe(p.nation||p.place)}</bdi>\`;`,
    `  if(p.custom)return \`<bdi translate="no">\${LANG==='en'?'Born in ':'出生于'}\${safe(p.custom.region||'—')}</bdi>\`;
  return \`<bdi>出生于\${safe(p.nation||p.place)}</bdi>\`;`,
  );
  patch("track the custom binder filter",
    `const BINDER_PAGE=20;`,
    `let binderCustom=false;
const BINDER_PAGE=20;`,
  );
  patch("ignore custom cards when detecting a new player",
    `  {const fresh=!save.draws&&!save.keys.length,body=document.body.classList; // a new player's home fills in two seconds after the first pack opens`,
    `  {const fresh=!save.draws&&!save.keys.some(key=>!isCustomKey(key)),body=document.body.classList; // a new player's home fills in two seconds after the first pack opens`,
  );
  patch("use the authored name",
    `  if((LANG==='zh'||LANG==='zh-Hant')&&p.profile==='japan'&&!p.historical&&p.name!==save.nameOverrides?.[personKey(p)]){`,
    `  if(p.custom)return LANG==='en'&&p.custom.latin?p.custom.latin:p.name;
  if((LANG==='zh'||LANG==='zh-Hant')&&p.profile==='japan'&&!p.historical&&p.name!==save.nameOverrides?.[personKey(p)]){`,
  );
  patch("render custom card details and actions",
    `  const role=p.role?' · '+safe(p.role):'';
  const grade=RARITIES[p.tier].key;
  cardStage.className='card-stage '+grade+(reveal?'':' lit')+(quick?' batch-rarity':'');
  card.className=\`card rarity-frame \${grade}\${reveal?' hold':''}\${quick?' batch-flip':''}\`;
  renderCardStack(source==='home'&&revealTotal>1?revealTotal:0,reveal);
  card.innerHTML=\`<div class="card-body">\${[1,2,3].map(z=>\`<i class="edge" style="--z:-\${z}px"></i>\`).join('')}\${reveal&&p.tier?'<div class="card-back" aria-hidden="true"></div>':''}<div class="card-inner">\${reveal&&p.tier===4?'<div class="foil-skin" aria-hidden="true"><i></i></div>':''}\${p.tier===3?\`<div class="twinkles" aria-hidden="true">\${'<i></i>'.repeat(11)}</div>\`:''}\${p.tier===4?\`<div class="ur-motes" aria-hidden="true">\${UR_MOTES}</div>\`:''}<div class="portrait"><canvas width="672" height="352" aria-hidden="true"></canvas><div class="portrait-meta">\${serial(p)}</div></div>
    <div class="record"><div class="record-content"><div class="name-row"><span class="rarity name-grade \${grade}">\${grade}</span><h2 id="personName" tabindex="-1">\${safe(nameOf(p))}</h2><span class="card-score" aria-label="\${p.score} 分">\${p.score}</span></div><p class="origin"><span>\${birthLabel(p)}出生</span> · \${origin}<br>\${calendar(p.year)} · \${p.female?'女':'男'}\${role}</p>
    <dl class="life"><div><dt>抽到时</dt><dd>\${formatAge(p.age)}</dd></div><div><dt>还能活</dt><dd>\${lifeKnown?ageApprox+formatRemaining(p.remaining):'—'}</dd></div><div class="life-span \${lifeTier?'rare-life '+lifeRarity:''}"><dt><button type="button" class="life-rank-trigger" data-life-rank aria-label="一生寿命，查看寿命排名">一生寿命\${badge(lifeTier)}</button></dt><dd>\${lifeKnown?ageApprox+formatAge(p.life):'未详'}</dd></div></dl>
    \${lifeKnown?\`<div class="life-line \${lifeTier?lifeRarity:''}" role="progressbar" aria-label="已度过的寿命" aria-valuenow="\${Math.round(100*p.age/p.life)}"><i style="width:\${(100*p.age/p.life).toFixed(2)}%"></i></div>\`: ''}
    \${p.wish?\`<p class="wish"><b>此时的愿望</b>「\${safe(p.wish)}」</p>\`:''}
    \${radarMarkup(p.attributes)}
    <div class="tags-heading"><strong>天赋</strong></div>\${tags?\`<div class="tag-row\${shown===2?' two':''}">\${tags}</div>\`:\`<p class="no-rare">无</p>\`}</div></div></div></div>\`;
  if(LANG!=='zh')trNode(card);
  if(reveal&&p.tier)prepareCardBackArt();
  const portraitBox=card.querySelector('.portrait'),baseCanvas=portraitBox.querySelector('canvas');
  portrait(baseCanvas,p);
  byId('resultBackLabel').textContent=source==='binder'?'返回图鉴':source==='gift'?'返回':'返回开包';
  updateAgain(source);
  ctaRow.hidden=source==='binder'||source==='gift'||batchOpening;
  card.inert=batchOpening;
  byId('favoriteButton').disabled=batchOpening;
  byId('shareRow').hidden=source!=='binder'||isNamesakeCard(personKey(p));`,
    `  const role=p.role?' · '+(p.custom?\`<span translate="no">\${safe(p.role)}</span>\`:safe(p.role)):'';
  const grade=RARITIES[p.tier].key;
  cardStage.className='card-stage '+grade+(reveal?'':' lit')+(quick?' batch-rarity':'');
  card.className=\`card rarity-frame \${grade}\${reveal?' hold':''}\${quick?' batch-flip':''}\`;
  renderCardStack(source==='home'&&revealTotal>1?revealTotal:0,reveal);
  card.innerHTML=\`<div class="card-body">\${[1,2,3].map(z=>\`<i class="edge" style="--z:-\${z}px"></i>\`).join('')}\${reveal&&p.tier?'<div class="card-back" aria-hidden="true"></div>':''}<div class="card-inner">\${reveal&&p.tier===4?'<div class="foil-skin" aria-hidden="true"><i></i></div>':''}\${p.tier===3?\`<div class="twinkles" aria-hidden="true">\${'<i></i>'.repeat(11)}</div>\`:''}\${p.tier===4?\`<div class="ur-motes" aria-hidden="true">\${UR_MOTES}</div>\`:''}<div class="portrait"><canvas width="672" height="352" aria-hidden="true"></canvas><div class="portrait-meta">\${serial(p)}</div></div>
    <div class="record"><div class="record-content"><div class="name-row"><span class="rarity name-grade \${grade}">\${grade}</span><h2 id="personName" tabindex="-1"\${p.custom?' translate="no"':''}>\${safe(nameOf(p))}</h2><span class="card-score" aria-label="\${p.score} 分">\${p.score}</span></div><p class="origin"><span>\${birthLabel(p)}出生</span> · \${origin}<br>\${calendar(p.year)} · \${p.female?'女':'男'}\${role}</p>
    <dl class="life"><div><dt>抽到时</dt><dd>\${formatAge(p.age)}</dd></div><div><dt>还能活</dt><dd>\${lifeKnown?ageApprox+formatRemaining(p.remaining):'—'}</dd></div><div class="life-span \${lifeTier?'rare-life '+lifeRarity:''}"><dt><button type="button" class="life-rank-trigger" data-life-rank aria-label="一生寿命，查看寿命排名">一生寿命\${badge(lifeTier)}</button></dt><dd>\${lifeKnown?ageApprox+formatAge(p.life):'未详'}</dd></div></dl>
    \${lifeKnown?\`<div class="life-line \${lifeTier?lifeRarity:''}" role="progressbar" aria-label="已度过的寿命" aria-valuenow="\${p.life?Math.round(100*p.age/p.life):0}"><i style="width:\${p.life?(100*p.age/p.life).toFixed(2):0}%"></i></div>\`: ''}
    \${p.wish?\`<p class="wish"><b>此时的愿望</b>\${p.custom?\`<span translate="no">「\${safe(p.wish)}」</span>\`:\`「\${safe(p.wish)}」\`}</p>\`:''}
    \${radarMarkup(p.attributes)}
    <div class="tags-heading"><strong>天赋</strong></div>\${tags?\`<div class="tag-row\${shown===2?' two':''}">\${tags}</div>\`:\`<p class="no-rare">无</p>\`}</div></div></div></div>\`;
  if(LANG!=='zh')trNode(card);
  if(reveal&&p.tier)prepareCardBackArt();
  const portraitBox=card.querySelector('.portrait'),baseCanvas=portraitBox.querySelector('canvas');
  if(p.custom)portraitBox.insertAdjacentHTML('beforeend','<span class="hb-custom-badge">自制</span>');
  portrait(baseCanvas,p);
  byId('resultBackLabel').textContent=source==='binder'?'返回图鉴':source==='gift'?'返回':'返回开包';
  updateAgain(source);
  ctaRow.hidden=source==='binder'||source==='gift'||batchOpening;
  card.inert=batchOpening;
  byId('favoriteButton').disabled=batchOpening;
  byId('shareRow').hidden=source!=='binder'||!p.custom&&isNamesakeCard(personKey(p));
  shareButton.hidden=!!p.custom;
  for(const id of ['hb-edit-card','hb-share-card']){
    const button=byId(id);
    button.hidden=!p.custom;
    button.dataset.id=p.custom?p.id:'';
  }`,
  );

  // Draw and binder behavior.
  patch("ignore custom names and keys in ordinary draws",
    `  const recentNames=new Set(save.keys.slice(-99).map(item=>identityOf(Number(item.split(':')[0])).name));
  if(!save.draws&&!save.keys.length){ // a new player's very first card is always an N`,
    `  const nativeKeys=save.keys.filter(key=>!isCustomKey(key));
  const recentNames=new Set(nativeKeys.slice(-99).map(item=>identityOf(idFromKey(item)).name));
  if(!save.draws&&!nativeKeys.length){ // a new player's very first card is always an N`,
  );
  patch("filter the binder to custom cards",
    `  if(binderTier!==null)keys=keys.filter(key=>keyTier(key)===binderTier);`,
    `  if(binderCustom)keys=keys.filter(isCustomKey);
  if(binderTier!==null)keys=keys.filter(key=>keyTier(key)===binderTier);`,
  );
  patch("update binder tab state",
    `  byId('allTab').setAttribute('aria-pressed',String(!binderFilter));
  byId('favoritesTab').setAttribute('aria-pressed',String(binderFilter));`,
    `  byId('allTab').setAttribute('aria-pressed',String(!binderFilter&&!binderCustom));
  byId('favoritesTab').setAttribute('aria-pressed',String(binderFilter));
  byId('hb-custom-tab').setAttribute('aria-pressed',String(binderCustom));`,
  );
  patch("mark custom cards in the binder",
    `        <span class="thumb"><canvas width="336" height="176" aria-hidden="true"></canvas></span>
        <span class="binder-meta"><strong>\${safe(nameOf(p))}</strong><small>\${birthplaceMarkup(p)} · <span>\${Math.floor(p.age/12)||p.age}\${p.age>=12?'岁':'个月'}</span></small></span>`,
    `        <span class="thumb"><canvas width="336" height="176" aria-hidden="true"></canvas>\${p.custom?'<span class="hb-custom-badge">自制</span>':''}</span>
        <span class="binder-meta"><strong\${p.custom?' translate="no"':''}>\${safe(nameOf(p))}</strong><small>\${birthplaceMarkup(p)} · <span>\${Math.floor(p.age/12)||p.age}\${p.age>=12?'岁':'个月'}</span></small></span>`,
  );
  patch("reset the custom binder filter",
    `byId('allTab').addEventListener('click',()=>{sfx('tick');binderFilter=false;binderPage=0;renderBinder();});
byId('favoritesTab').addEventListener('click',()=>{sfx('tick');binderFilter=true;binderPage=0;renderBinder();});`,
    `byId('allTab').addEventListener('click',()=>{sfx('tick');binderFilter=false;binderCustom=false;binderPage=0;renderBinder();});
byId('favoritesTab').addEventListener('click',()=>{sfx('tick');binderFilter=true;binderCustom=false;binderPage=0;renderBinder();});`,
  );

  // Gift and trophy isolation.
  patch("reject custom IDs in gift codes",
    `    if(!supportedPersonId(id)||wish>=WISH_BY_ID.length)return null;`,
    `    if(!nativePersonId(id)||wish>=WISH_BY_ID.length)return null;`,
  );
  patch("accept pre-rendered artwork in share images",
    `function giftPicture(person,code,displayName=tr(nameOf(person))){`,
    `function giftPicture(person,code,displayName=tr(nameOf(person)),art=null){`,
  );
  patch("render custom share images without codes",
    `  const art=document.createElement('canvas');pxPaint(art,pxBuild(person),0);
  g.fillStyle='#ffffff';g.fillRect(40,36,520,280);
  g.imageSmoothingEnabled=false;g.drawImage(art,48,44,504,264);
  g.strokeStyle=dark;g.lineWidth=4;g.strokeRect(46,42,508,268);
  g.textAlign='center';g.textBaseline='middle';
  g.shadowColor=light?'#00000055':'transparent';g.shadowBlur=light?6:0;g.shadowOffsetY=light?2:0;
  g.fillStyle=light?'#ffffff':'#231c3a';g.font=\`800 40px \${F}\`;g.fillText(displayName,GIFT_W/2,358,500);
  g.font=\`900 30px \${F}\`;g.fillText(\`\${RARITIES[tier].key} · \${person.score}\`,GIFT_W/2,408);
  g.shadowColor='transparent';g.shadowBlur=0;g.shadowOffsetY=0;`,
    `  if(!art){art=document.createElement('canvas');pxPaint(art,pxBuild(person),0);}
  g.fillStyle='#ffffff';g.fillRect(40,36,520,280);
  g.imageSmoothingEnabled=person.custom?.image?.mode==='photo';g.drawImage(art,48,44,504,264);
  g.strokeStyle=dark;g.lineWidth=4;g.strokeRect(46,42,508,268);
  g.textAlign='center';g.textBaseline='middle';
  g.shadowColor=light?'#00000055':'transparent';g.shadowBlur=light?6:0;g.shadowOffsetY=light?2:0;
  g.fillStyle=light?'#ffffff':'#231c3a';g.font=\`800 40px \${F}\`;g.fillText(displayName,GIFT_W/2,358,500);
  g.font=\`900 30px \${F}\`;g.fillText(\`\${RARITIES[tier].key} · \${person.score}\`,GIFT_W/2,408);
  g.shadowColor='transparent';g.shadowBlur=0;g.shadowOffsetY=0;
  if(person.custom){g.font=\`700 24px \${F}\`;g.fillText(tr('自制'),GIFT_W/2,474);return c;}`,
  );
  patch("guard the native gift action",
    `  if(!viewed)return;
  const key=personKey(viewed);`,
    `  if(!viewed||viewed.custom)return;
  const key=personKey(viewed);`,
  );
  patch("count native cards in trophies",
    `  {id:'cards',name:'收藏',goal:n=>\`拥有 \${n} 张卡\`,steps:[[50,TW],[300,TB],[1000,TP],[2500,TO],[3600,TX]],value:s=>save.keys.length},`,
    `  {id:'cards',name:'收藏',goal:n=>\`拥有 \${n} 张卡\`,steps:[[50,TW],[300,TB],[1000,TP],[2500,TO],[3600,TX]],value:s=>s.cards},`,
  );
  patch("count native favorites in trophies",
    `  {id:'fav',name:'心头好',goal:n=>\`收藏 \${n} 张卡\`,steps:[[5,TW],[20,TB],[50,TP],[100,TO],[120,TX]],value:s=>save.favorites.length},`,
    `  {id:'fav',name:'心头好',goal:n=>\`收藏 \${n} 张卡\`,steps:[[5,TW],[20,TB],[50,TP],[100,TO],[120,TX]],value:s=>save.favorites.filter(key=>!isCustomKey(key)).length},`,
  );
  patch("exclude custom cards from trophy stats",
    `  const s={tiers:[0,0,0,0,0],attr:[0,0,0,0,0,0],famous:0,old:0,now:0,elders:0,century:0,babies:0,gifted:0,genius:0,peak:0,hex:0,total:0};
  const places=new Map(),roles=new Set(),talents=new Set(),eras=[0,0,0,0,0];
  for(const key of save.keys){`,
    `  const s={cards:0,tiers:[0,0,0,0,0],attr:[0,0,0,0,0,0],famous:0,old:0,now:0,elders:0,century:0,babies:0,gifted:0,genius:0,peak:0,hex:0,total:0};
  const places=new Map(),roles=new Set(),talents=new Set(),eras=[0,0,0,0,0];
  for(const key of save.keys){
    if(isCustomKey(key))continue;
    s.cards++;`,
  );
  patch("retain the saved first draw at startup",
    `if(!save.draws&&!save.keys.length&&pending&&pending.tier>0&&!packKind(save.currentPack).famous){pending=null;save.pending=null;createPending();}`,
    '',
  );

  // Backup and workshop bridge.
  patch("add the archive refresh dialog",
    '<dialog id="dialog" aria-labelledby="dialogTitle">',
    `<dialog id="hb-archive-stale" role="alertdialog" translate="no" closedby="none" aria-labelledby="hb-stale-title" aria-describedby="hb-stale-detail">
  <div class="dialog-head"><h2 id="hb-stale-title"></h2></div>
  <div class="dialog-body"><p id="hb-stale-detail" aria-live="polite"></p><div class="hb-actions">
    <button type="button" class="hb-button hb-primary" id="hb-stale-reload" autofocus></button>
    <button type="button" class="hb-button hb-primary" id="hb-stale-export" hidden></button>
    <button type="button" class="hb-button hb-danger" id="hb-stale-discard" hidden></button>
  </div></div>
</dialog>
<dialog id="dialog" aria-labelledby="dialogTitle">`,
  );
  patch("add the backup action",
    `  </nav>\`);`,
    `    <button type="button" class="about-nav" id="hb-backup"><span class="about-nav-icon">\${icon('file')}</span><span>存档备份</span><span class="about-chevron" aria-hidden="true">›</span></button>
  </nav>\`);`,
  );
  patch("notify extensions when the shared dialog changes",
    `  dialog.scrollTop=0;
}
function rankPanel(`,
    `  dialog.scrollTop=0;
  dialog.dispatchEvent(new Event('hb-dialog-open'));
}
function rankPanel(`,
  );
  patch("expose the workshop bridge",
    `})();
</script>`,
    `// Workshop and backup bridge. Definitions are loaded before the archive's card keys.
function closeDialog(){
  dialogBack=null;
  dialog.close();
}
function customError(zh,en){
  return new Error(LANG==='en'?en:zh);
}
const badCard=()=>customError('自制卡数据无效。','Invalid custom card data.');
const badBackup=()=>customError('存档格式无效。','Invalid archive format.');
const staleArchiveError=()=>customError('存档已在其他标签页更新，请刷新后重试。','Your save was updated in another tab. Reload and try again.');
function validateArchive(raw,registry){
  if(!Array.isArray(raw?.keys)||raw.keys.some(key=>!validKey(key,registry)))throw badBackup();
  const validPackMap=map=>map&&typeof map==='object'&&!Array.isArray(map)&&Object.keys(map).every(validPackKey);
  if(raw.packs!==undefined&&!validPackMap(raw.packs))throw badBackup();
  if(raw.currentPack!==undefined&&!validPackKey(raw.currentPack))throw badBackup();
  const offers=raw.market?.offers;
  if(raw.market!=null&&(!Array.isArray(offers)||offers.length!==6||!offers.every(validPackKey)))throw badBackup();
  const validPendingPack=pending=>pending?.pack===undefined||validPackKey(pending.pack);
  if(!validPendingPack(raw.pending))throw badBackup();
  if(raw.parked!==undefined&&(!validPackMap(raw.parked)||!Object.values(raw.parked).every(validPendingPack)))throw badBackup();
}
function reloadArchive(){
  if(archiveReloading)return;
  archiveReloading=true;
  location.reload();
}
let staleDraftStatus;
function stashBeforeReload(){
  try{
    for(const listener of reloadListeners){
      const result=listener();
      if(result===false||result===null)return result;
    }
    return true;
  }catch{return false;}
}
function reloadStaleArchive(){
  if(archiveReloading)return;
  staleDraftStatus=stashBeforeReload();
  if(staleDraftStatus===true){reloadArchive();return;}
  if(staleDraftStatus===false)reloadWhenVisible=false;
  showStaleArchive(true);
}
function showStaleArchive(update=false){
  const dialog=byId('hb-archive-stale');
  if(document.hidden&&!dialog.open)return;
  if(!document.hidden&&reloadWhenVisible&&staleDraftStatus!==null){reloadStaleArchive();return;}
  if(dialog.open&&!update)return;
  const draftFailed=staleDraftStatus===false,draftPending=staleDraftStatus===null;
  const en=LANG==='en';
  dialog.lang=LANG;
  byId('hb-stale-title').textContent=en?'Save updated in another tab':'存档已在其他标签页更新';
  byId('hb-stale-detail').textContent=draftFailed
    ?en?'Your latest workshop draft could not be saved. Export the draft or discard it to reload.':'最新的工坊草稿暂存失败。你可以导出草稿，或放弃草稿后刷新。'
    :draftPending
      ?en?'Processing the workshop image. You can reload once the draft is saved.':'正在处理工坊图片，草稿暂存完成后可以刷新。'
      :byId('hb-editor')
      ?en?'Reload to continue. This tab will first try to save your workshop draft.':'刷新前，此标签页会先尝试暂存工坊草稿。'
      :en?'Reload this page to continue with the latest save.':'刷新页面后可从最新存档继续。';
  byId('hb-stale-reload').textContent=en?'Reload':'刷新';
  byId('hb-stale-export').textContent=en?'Export draft':'导出草稿';
  byId('hb-stale-discard').textContent=en?'Discard draft and reload':'放弃草稿并刷新';
  byId('hb-stale-reload').hidden=draftFailed;
  byId('hb-stale-reload').disabled=draftPending;
  byId('hb-stale-export').hidden=byId('hb-stale-discard').hidden=!draftFailed;
  if(!dialog.open)dialog.showModal();
  if(draftFailed)byId('hb-stale-export').focus();
}
function markArchiveStale(){
  if(archiveStale)return;
  archiveStale=true;
  reloadWhenVisible=document.hidden;
}
function isStale(){
  if(archiveReloading)return true;
  if(!archiveStale){
    try{
      // A write can reach storage before the other tab's storage event runs here.
      if(localStorage.getItem(STORE)!==saveRaw||localStorage.getItem(CUSTOM_STORE)!==customRaw)markArchiveStale();
    }catch{storageIssue=true;return true;}
  }
  if(archiveStale&&archiveWatchReady)showStaleArchive();
  return archiveStale;
}
function watchArchive(){
  const staleDialog=byId('hb-archive-stale');
  staleDialog.addEventListener('cancel',event=>event.preventDefault());
  byId('hb-stale-reload').addEventListener('click',reloadStaleArchive);
  document.addEventListener('hb-draft-settled',event=>{
    if(staleDraftStatus!==null)return;
    staleDraftStatus=event.detail;
    if(staleDraftStatus===false)reloadWhenVisible=false;
    showStaleArchive(true);
  });
  byId('hb-stale-discard').addEventListener('click',()=>{
    const en=LANG==='en';
    if(!confirm(en?'Discard your workshop draft and reload?':'确定放弃工坊草稿并刷新吗？'))return;
    staleDialog.dispatchEvent(new Event('hb-discard-draft'));
    reloadArchive();
  });
  addEventListener('storage',event=>{
    if(event.storageArea!==localStorage)return;
    if(event.key===STORE||event.key===CUSTOM_STORE)markArchiveStale();
    if(archiveStale||event.key===null)isStale();
  });
  document.addEventListener('visibilitychange',isStale);
  addEventListener('pageshow',event=>{if(event.persisted)isStale();});
  archiveWatchReady=true;
  if(!isStale()&&archiveNeedsRepair)storeSave();
}
function writeArchiveEntries(entries){
  if(isStale())return false;
  const written=[];
  const expected=new Map([[STORE,saveRaw],[CUSTOM_STORE,customRaw]]);
  let conflict=false,failed=false;
  try{
    for(const [key,value] of entries){
      const old=localStorage.getItem(key);
      if(expected.has(key)&&old!==expected.get(key)){conflict=true;break;}
      if(old===value)continue;
      localStorage.setItem(key,value);
      written.push([key,old,value]);
      if(expected.has(key))expected.set(key,value);
    }
    if(!conflict)conflict=[...expected].some(([key,value])=>localStorage.getItem(key)!==value);
  }catch{failed=true;}
  if(conflict||failed){
    let restored=true;
    for(const [key,old,value] of written.reverse()){
      try{
        // Leave a newer value from another tab in place.
        if(localStorage.getItem(key)!==value){conflict=true;continue;}
        if(old===null)localStorage.removeItem(key);else localStorage.setItem(key,old);
      }
      catch{restored=false;}
    }
    if(conflict){markArchiveStale();isStale();}
    if(!restored)throw customError('保存失败，浏览器也未能恢复旧数据。','Storage write and rollback both failed.');
    if(!failed)return false;
    throw customError('写入失败，请检查浏览器存储空间或设置。','Could not write to browser storage. Check its settings or free space.');
  }
  for(const [key,value] of entries){
    if(key===STORE)saveRaw=value;
    if(key===CUSTOM_STORE)customRaw=value;
  }
  return true;
}
function registryWithOwnership(archive,registry){
  const keys=new Set(archive.keys),favorites=new Set(archive.favorites);
  return [...registry.values()].map(card=>{
    const key=\`\${card.id}:\${card.age}\`,owned=keys.has(key);
    const fav=owned&&favorites.has(key);
    return card.owned===owned&&card.fav===fav?card:{...card,owned,fav};
  });
}
function persistArchive(archive,registry=customCards,nextId=nextCustomId){
  const cards=registryWithOwnership(archive,registry),entries=[];
  const registryChanged=registry!==customCards||cards.some(card=>customCards.get(card.id)!==card);
  if(registryChanged){
    entries.push([CUSTOM_STORE,JSON.stringify({v:1,cards,nextId})]);
  }
  entries.push([STORE,JSON.stringify(archive)]);
  if(!writeArchiveEntries(entries))return false;
  if(registryChanged){
    customCards.clear();
    for(const card of cards)customCards.set(card.id,card);
  }
  nextCustomId=nextId;
  archiveNeedsRepair=false;
  return true;
}
function replaceSave(raw,{custom,language}={}){
  if(!raw||!Array.isArray(raw.keys)||raw.keys.some(key=>typeof key!=='string'))throw badBackup();
  const stored=JSON.stringify(raw);
  if(stored.length>24*1024*1024)throw badBackup();
  const copy=JSON.parse(stored),entries=[];
  let registry=customCards;
  if(custom!==undefined){
    if(custom?.v!==1||!Array.isArray(custom.cards)||custom.cards.length>customCore.MAX_CARDS)throw badBackup();
    const {cards}=customCore.normalizeRegistry(custom,ABILITY_INDEX_BY_NAME);
    if(cards.length!==custom.cards.length)throw badBackup();
    registry=new Map(cards.map(card=>[card.id,card]));
  }
  if(language!==undefined){
    if(!LANGS.some(([code])=>code===language))throw badBackup();
    entries.push([LANG_KEY,language]);
  }
  let loaded;
  try{loaded=load(copy,registry);}catch{throw badBackup();}
  const cards=registryWithOwnership(loaded,registry);
  if(custom!==undefined||cards.some(card=>customCards.get(card.id)!==card)){
    entries.unshift([CUSTOM_STORE,JSON.stringify({v:1,cards,nextId:nextRegistryId(cards,custom?.nextId??nextCustomId)})]);
  }
  entries.push([STORE,stored]);
  if(stashBeforeReload()!==true)throw customError('无法暂存工坊草稿，存档未恢复。','Could not save the workshop draft. The archive was not restored.');
  if(!writeArchiveEntries(entries))throw staleArchiveError();
  notifySaved(loaded);
  reloadArchive();
}
function migrateCustomKeys(id,newKey){
  const matches=key=>idFromKey(key)===id;
  const replace=keys=>[...new Set(keys.flatMap(key=>matches(key)?newKey?[newKey]:[]:[key]))];
  const remap=values=>Object.fromEntries(Object.entries(values).flatMap(([key,value])=>
    matches(key)?newKey?[[newKey,value]]:[]:[[key,value]]));
  const keys=replace(save.keys);
  if(newKey&&!keys.includes(newKey))keys.push(newKey);
  return {...save,keys,favorites:replace(save.favorites),gifted:replace(save.gifted),
    cardWishes:remap(save.cardWishes),pastLives:remap(save.pastLives),nameOverrides:remap(save.nameOverrides)};
}
function commitCustom(id,card){
  const registry=new Map(customCards),selected=viewed?.id===id&&screen==='result';
  if(card)registry.set(id,card);else registry.delete(id);
  const key=card?\`\${id}:\${card.age}\`:null;
  const nextSave=migrateCustomKeys(id,key),nextId=Math.max(nextCustomId,id+1);
  if(!persistArchive(nextSave,registry,nextId))return false;
  save=nextSave;storageIssue=false;
  for(const cache of [binderStats,portraitCache]){
    for(const cachedKey of cache.keys())if(idFromKey(cachedKey)===id)cache.delete(cachedKey);
  }
  customPortraits.delete(id);
  notifySaved(nextSave);
  if(selected){
    if(card)renderPerson(loadCollectedPerson(key),'binder');else showBinder();
  }else if(screen==='binder')renderBinder();
  counters();
  return true;
}
function upsertCustom(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw badCard();
  const editing=input.id!==undefined&&input.id!==null;
  const previous=editing?customCards.get(input.id):null;
  if(editing&&!previous)throw badCard();
  if(!editing&&customCards.size>=customCore.MAX_CARDS){
    throw customError('自制卡已达 200 张。','The 200-card limit has been reached.');
  }
  const now=Date.now(),id=previous?.id??nextCustomId;
  if(!customCore.isCustomId(id))throw customError('自制卡编号已用完。','Custom card IDs have been exhausted.');
  const card=customCore.normalizeCard({...input,created:previous?.created??now},ABILITY_INDEX_BY_NAME,{id,now});
  if(!card)throw badCard();
  if(!commitCustom(id,card))throw staleArchiveError();
  return structuredClone(card);
}
async function importCustom(code){
  const input=await customCore.importCode(code,ABILITY_INDEX_BY_NAME);
  if(!input)throw badCard();
  const original=customRaw,cards=[...customCards.values()];
  const hashes=await Promise.all([input,...cards].map(card=>customCore.hashCard(card)));
  const content=customCore.contentKey(input);
  const existing=original===customRaw
    ?cards.find((card,i)=>hashes[i+1]===hashes[0]&&customCore.contentKey(card)===content)
    :[...customCards.values()].find(card=>customCore.contentKey(card)===content);
  if(existing){
    if(!save.keys.includes(\`\${existing.id}:\${existing.age}\`)&&!commitCustom(existing.id,existing))throw staleArchiveError();
    return structuredClone(existing);
  }
  return upsertCustom({...input,id:undefined});
}
async function exportCustom(input){
  const source=typeof input==='number'?customCards.get(input):input;
  const card=source&&customCore.normalizeCard(source,ABILITY_INDEX_BY_NAME,{id:customCore.ID_BASE+1,now:Date.now()});
  const code=card&&await customCore.exportCode(card,ABILITY_INDEX_BY_NAME);
  if(!code)throw badCard();
  return code;
}
function exportCustomPack(ids,title=''){
  const list=Array.isArray(ids)&&ids.length
    ?ids.map(id=>customCards.get(Number(id))).filter(Boolean)
    :[...customCards.values()];
  if(!list.length)throw customError('请先选择至少一张自制卡。','Select at least one custom card.');
  const pack=customCore.exportPack(list,ABILITY_INDEX_BY_NAME,{title});
  if(!pack)throw badCard();
  return JSON.stringify(pack,null,2);
}
function importCustomPack(raw){
  const parsed=customCore.importPack(raw,ABILITY_INDEX_BY_NAME);
  if(!parsed)throw customError('这不是有效的自制卡包合集文件。','This is not a valid custom card pack file.');
  const registry=new Map(customCards);
  const byContent=new Map([...registry.values()].map(card=>[customCore.contentKey(card),card]));
  const now=Date.now();
  let nextId=nextCustomId;
  const added=[],skipped=[];
  const keys=[...save.keys];
  const keySet=new Set(keys);
  for(const item of parsed.cards){
    const ck=customCore.contentKey(item);
    const existing=byContent.get(ck);
    if(existing){
      const eKey=\`\${existing.id}:\${existing.age}\`;
      if(!keySet.has(eKey)){keys.push(eKey);keySet.add(eKey);}
      skipped.push(structuredClone(existing));
      continue;
    }
    if(registry.size>=customCore.MAX_CARDS){
      throw customError(\`自制卡总数不能超过 \${customCore.MAX_CARDS} 张。\`,\`Total custom cards cannot exceed \${customCore.MAX_CARDS}.\`);
    }
    if(!customCore.isCustomId(nextId)){
      throw customError('自制卡编号已用完。','Custom card IDs have been exhausted.');
    }
    const id=nextId++;
    const card=customCore.normalizeCard({...item,created:now},ABILITY_INDEX_BY_NAME,{id,now});
    if(!card)throw badCard();
    registry.set(id,card);
    byContent.set(ck,card);
    const key=\`\${id}:\${card.age}\`;
    if(!keySet.has(key)){keys.push(key);keySet.add(key);}
    added.push(structuredClone(card));
  }
  const nextSave={...save,keys};
  if(!persistArchive(nextSave,registry,nextId))throw staleArchiveError();
  save=nextSave;storageIssue=false;
  for(const cache of [binderStats,portraitCache,typeof binderSearchMemo!=='undefined'?binderSearchMemo:null])cache?.clear();
  customPortraits.clear();
  notifySaved(nextSave);
  if(screen==='binder')renderBinder();
  counters();
  return {title:parsed.title,added:added.length,skipped:skipped.length,total:parsed.cards.length,cards:[...added,...skipped]};
}
async function shareCustomImage(id){
  const card=customCards.get(id);
  if(!card)throw badCard();
  const person=loadPerson(\`\${id}:\${card.age}\`),art=document.createElement('canvas');
  art.width=336;art.height=176;
  await portrait(art,person,{still:true});
  return giftPicture(person,null,nameOf(person),art).toDataURL('image/png');
}
function publicStats(){
  const gifted=new Set(save.gifted),memes=new Set(),acgs=new Set(),weights=[1,3,10,40,200];
  const stats={cards:0,score:0,level:save.level.lv,meme:0,acg:0,ur:0,ssr:0};
  for(const key of save.keys){
    if(gifted.has(key)||isCustomKey(key))continue;
    const tier=keyTier(key),id=idFromKey(key);
    stats.cards++;stats.score+=weights[tier];
    if(tier===4)stats.ur++;
    if(tier===3)stats.ssr++;
    if(MEME_IDS.has(id))memes.add(id);
    if(ACG_IDS.has(id))acgs.add(id);
  }
  stats.meme=memes.size;
  stats.acg=acgs.size;
  return stats;
}
const customSnapshotData=()=>structuredClone({v:1,cards:[...customCards.values()],nextId:nextCustomId});
function exportBackup(){
  const created=new Date().toISOString();
  const data={v:1,created,save,custom:customSnapshotData(),language:LANG};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;link.download='100b-backup-'+created.slice(0,10)+'.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function summarizeSave(raw){
  const keys=Array.isArray(raw?.keys)?raw.keys.filter(key=>typeof key==='string'):[];
  const memes=new Set(keys.map(idFromKey).filter(id=>MEME_IDS.has(id)));
  const acgs=new Set(keys.map(idFromKey).filter(id=>ACG_IDS.has(id)));
  return {cards:keys.length,level:raw?.level?.lv??1,meme:memes.size,acg:acgs.size};
}
Object.assign(I18N.en.words,{
  '＋ 自制卡牌':'+ Custom card','自制':'Custom','编辑':'Edit',
  '分享自制卡代码':'Share custom card code','存档备份':'Save backup',
});
byId('binderTitle').insertAdjacentHTML('afterend','<button type="button" class="hb-workshop-entry" id="hb-workshop">＋ 自制卡牌</button>');
byId('allTab').parentElement.insertAdjacentHTML('beforeend','<button type="button" id="hb-custom-tab" aria-pressed="false">自制</button>');
byId('hb-custom-tab').addEventListener('click',()=>{sfx('tick');binderFilter=false;binderCustom=true;binderPage=0;renderBinder();});
shareButton.insertAdjacentHTML('afterend','<button type="button" id="hb-edit-card" class="share-button" hidden>编辑</button><button type="button" id="hb-share-card" class="share-button" hidden>分享自制卡代码</button>');
window.HB=Object.freeze({
  version:'1.0.0',getSave:()=>structuredClone(save),storeSave,replaceSave,openDialog,closeDialog,exportBackup,summarizeSave,
  isStale,getInitialMarket:()=>structuredClone(initialMarket),
  onBeforeReload(cb){
    if(typeof cb!=='function')throw new TypeError('onBeforeReload requires a function');
    reloadListeners.add(cb);
    return ()=>reloadListeners.delete(cb);
  },
  onSave(cb){
    if(typeof cb!=='function')throw new TypeError('onSave requires a function');
    saveListeners.add(cb);
    return ()=>saveListeners.delete(cb);
  },
  custom:Object.freeze({
    list:()=>structuredClone([...customCards.values()]),get:id=>structuredClone(customCards.get(id)??null),snapshot:customSnapshotData,
    upsert:upsertCustom,remove(id){if(!customCards.has(id))return false;if(!commitCustom(id,null))throw staleArchiveError();return true;},
    exportCode:exportCustom,importCode:importCustom,exportPack:exportCustomPack,importPack:importCustomPack,shareImage:shareCustomImage,
  }),
  stats:publicStats,language:()=>LANG,attributes:()=>ATTRIBUTES.map(({name})=>tr(name)),
  abilities:()=>ABILITIES.map(({name})=>({name,label:tr(name)})),
  rankForScore(score){
    const rank=rankForScore(clamp(Number(score)||0,0,199));
    return {rank,tier:tierForRank(rank)};
  },
  showCard(id){
    const card=customCards.get(id);
    if(!card)throw badCard();
    renderPerson(loadCollectedPerson(\`\${id}:\${card.age}\`),'binder');
  },
});
watchArchive();

})();
</script>`,
  );
  return html;
}

const favicon = "<link rel=\"icon\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='6' y='3' width='21' height='27' rx='4' fill='%23b48cf1'/%3E%3Crect x='3' y='1' width='21' height='27' rx='4' fill='%23fff8e8' stroke='%235c3886' stroke-width='2'/%3E%3Cpath d='M13.5 6l2.2 5.7 5.8 2.3-5.8 2.2-2.2 5.8-2.2-5.8-5.8-2.2 5.8-2.3z' fill='%237840bd'/%3E%3C/svg%3E\">";

const readExtension = name => readFileSync(new URL(`../../site/ext/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const classicScript = source => `<script>\n${source.replace(/<\/script/gi, '<\\/script')}\n</script>`;

export function inlineWorkshopAssets(html, replaceOnce) {
  const css = readExtension('ext.css');
  const core = classicScript(readExtension('custom-core.js'));
  const head = `${favicon}\n<style>\n${css}</style>\n${core}\n</head>`;
  html = replaceOnce(html, '</head>', head, 'Inline workshop styles, favicon and registry core');

  // Preserve the native module sources for Node tests. In the offline page, the
  // editor gets the pixelate export from a private scope, as with the module import.
  const pixelate = readExtension('pixelate.js').replace(/^export (?=(const|function) )/gm, '');
  let workshop = replaceOnce(readExtension('workshop.js'),
    "import { pixelate } from './pixelate.js';\n", '', 'Workshop pixelation import');
  workshop = replaceOnce(workshop,
    `      const created = new Date().toISOString();
      const data = {
        v: 1, created, save: HB.getSave(), custom: { v: 1, cards: HB.custom.list() }, language: HB.language(),
      };
      download(\`100b-backup-\${created.slice(0, 10)}.json\`, new Blob([JSON.stringify(data)], { type: 'application/json' }));`,
    '      HB.exportBackup();', 'Share the backup exporter with cloud restore');
  const editor = classicScript(`(() => {\nconst pixelate = (() => {\n${pixelate}\nreturn pixelate;\n})();\n${workshop}\n})();`);
  const sync = classicScript(readExtension('sync.js'));
  return replaceOnce(html, '</script>\n</body>', `</script>\n${editor}\n${sync}\n</body>`, 'Inline workshop editor and cloud sync after HB');
}

