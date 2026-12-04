import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,Script} from 'node:vm';
import {writeSave} from '../server/sync.js';

const html=readFileSync(new URL('../../100bcards.html',import.meta.url),'utf8');
const [goku, acgGift]=JSON.parse(readFileSync(new URL('../../data/acg.json',import.meta.url),'utf8'));
const blocks=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(blocks.length,4);
const core=new Script(blocks[0][1],{filename:'custom-core (inline)'});
const body=blocks[1][1];
const archiveStart=body.indexOf('const LEVEL_START=');
const bridgeStart=body.indexOf('// Workshop and backup bridge.');
const bridgeEnd=body.indexOf('Object.assign(I18N.en.words,{',bridgeStart);
const apiStart=body.indexOf('window.HB=Object.freeze({',bridgeEnd);
const apiEnd=body.indexOf('\n})();',apiStart);
const localeStart=body.indexOf('const localeBase=');
const localeEnd=body.indexOf('function detectLang(){',localeStart);
const goldClaimStart=body.indexOf('function readGoldClaimLevel(');
const goldClaimEnd=body.indexOf('const GOLD_CLAIM_INTERVAL=',goldClaimStart);
assert.ok(localeStart>=0&&localeEnd>localeStart);
assert.ok(apiStart>bridgeEnd&&apiEnd>apiStart);
assert.ok(goldClaimStart>=0&&goldClaimEnd>goldClaimStart);
const program=new Script(`${body.slice(0,archiveStart)}
  const LANG=archiveLanguage, LANG_KEY='archive-lang';
  ${body.slice(localeStart,localeEnd)}
  ${body.slice(goldClaimStart,goldClaimEnd)}
  const binderStats=new Map(),screen='home',viewed=null;
  const counters=()=>{},openDialog=()=>{};
  const keyTier=key=>loadPerson(key).tier;
  ${body.slice(bridgeStart,bridgeEnd)}
  ${body.slice(apiStart,apiEnd)}
  return {save:()=>save, storeSave, replaceSave, upsertCustom, commitCustom, importCustom, exportCustom,
    loadPerson, validPack, validPackKey, tierForX, publicStats, saveListeners, memes:[...MEME_IDS], portraitBuild:pxBuild,
    dramaScore, requiredDrama,
    HB:window.HB};
})();`);
const STORE='human-archive-pixel-2', CUSTOM='100b-custom-cards-v1';
const ID=100_000_100_001;
const draft={name:'<工坊测试>',birthYear:-3000,age:1463,female:true,life:1463,
  role:'设计师',region:'constructor',tier:4,attr:[0,9,60,99,151,199],tags:[['讲故事',4]],wish:'<完成>'};
const card={...draft,id:ID,created:1,updated:1};
const plain=value=>JSON.parse(JSON.stringify(value));

function openArchive(seed=new Map(),archiveLanguage='en'){
  let blockedKey=null,reloads=0,writes=0;
  let beforeRead,afterRead,backup;
  const localStorage={
    getItem(key){
      beforeRead?.(key);
      const value=seed.get(key)??null;
      afterRead?.(key);
      return value;
    },
    setItem(key,value){
      writes++;
      if(key===blockedKey)throw new Error('QuotaExceededError');
      seed.set(key,value);
    },
    removeItem(key){writes++;seed.delete(key);},
  };
  const windowEvents=new EventTarget(),document=Object.assign(new EventTarget(),{hidden:false});
  const elements=new Map(['hb-archive-stale','hb-stale-title','hb-stale-detail','hb-stale-reload','hb-stale-export','hb-stale-discard']
    .map(id=>[id,Object.assign(new EventTarget(),{focus(){}})]));
  document.getElementById=id=>elements.get(id);
  document.createElement=()=>({click(){}});
  const dialog=elements.get('hb-archive-stale');
  dialog.open=false;
  dialog.showModal=()=>{dialog.open=true;};
  const ctx=createContext({
    document,archiveLanguage,
    localStorage,location:{reload(){reloads++;}},structuredClone,
    atob,btoa,TextDecoder,TextEncoder,CompressionStream,DecompressionStream,Blob,
    URL:{createObjectURL(blob){backup=blob;return 'blob:backup';}},setTimeout:()=>0,
    navigator:{userAgent:'',platform:''},matchMedia:()=>({matches:false}),
    addEventListener:windowEvents.addEventListener.bind(windowEvents),
  });
  ctx.window=ctx;
  core.runInContext(ctx);
  return {
    archive:program.runInContext(ctx),seed,elements,dialog,block:key=>{blockedKey=key;},
    async backup(){return JSON.parse(await backup.text());},
    reloaded:()=>reloads>0,reloads:()=>reloads,writes:()=>writes,
    onRead({before,after}){beforeRead=before;afterRead=after;},
    storageEvent(key,storageArea=localStorage){
      windowEvents.dispatchEvent(Object.assign(new Event('storage'),{key,storageArea}));
    },
    setHidden(hidden){document.hidden=hidden;document.dispatchEvent(new Event('visibilitychange'));},
  };
}

test('loads validated definitions before collection keys and keeps custom cards out of packs and stats',()=>{
  const key=`${ID}:1463`, legacyKey='100000000001:600';
  const {archive}=openArchive(new Map([
    [CUSTOM,JSON.stringify({v:1,cards:[card]})],
    [STORE,JSON.stringify({keys:[legacyKey,key],favorites:[key],gifted:[legacyKey],baseLimited:true})],
  ]));
  assert.deepEqual(plain(archive.save().keys),[legacyKey,key]);
  assert.deepEqual(plain(archive.save().favorites),[key]);
  assert.equal(archive.save().urPity,0);
  assert.equal(archive.validPack([key]),false);
  assert.deepEqual(plain(archive.publicStats()),{cards:0,score:0,level:1,meme:0,acg:0,ur:0,ssr:0});
  for(let tier=0;tier<5;tier++){
    archive.upsertCustom({...card,tier});
    const person=archive.loadPerson(key);
    assert.equal(person.age,1463);
    assert.equal(person.tier,tier);
    assert.equal(archive.tierForX(person.x),tier);
    assert.doesNotThrow(()=>archive.portraitBuild(person));
  }
});

test('migrates saved references on an age edit, deduplicates codes, and cleans references on delete',async()=>{
  const oldKey=`${ID}:1463`,key=`${ID}:1462`;
  const {archive,seed}=openArchive(new Map([
    [CUSTOM,JSON.stringify({v:1,cards:[card]})],
    [STORE,JSON.stringify({keys:[oldKey],favorites:[oldKey],pastLives:{[oldKey]:'前世'},
      nameOverrides:{[oldKey]:'旧名字'},gifted:[oldKey],baseLimited:true})],
  ]));
  const updates=[];
  archive.saveListeners.add(save=>updates.push(save.keys));
  const edited=archive.upsertCustom({...card,age:1462});
  assert.deepEqual(plain(archive.save().favorites),[key]);
  assert.equal(archive.save().pastLives[key],'前世');
  assert.equal(archive.save().nameOverrides[key],'旧名字');
  const code=await archive.exportCustom(edited.id);
  assert.equal((await archive.importCustom(code)).id,edited.id);
  assert.equal(updates.length,1);
  archive.commitCustom(ID,null);
  for(const field of ['keys','favorites','gifted'])assert.deepEqual(plain(archive.save()[field]),[]);
  for(const field of ['pastLives','nameOverrides','cardWishes'])assert.deepEqual(plain(archive.save()[field]),{});
  assert.equal(openArchive(seed).archive.upsertCustom(draft).id,ID+1);
});

test('weights eligible cards and counts the same meme character only once across ages',()=>{
  const {archive}=openArchive();
  const [meme,other]=archive.memes;
  assert.equal(archive.memes.length,50);
  const eligible=[`${meme}:500`,`${meme}:501`];
  const excluded=`${other}:500`;
  archive.save().keys.push(...eligible,excluded);
  archive.save().gifted.push(excluded);
  archive.save().level.lv=17;
  const tiers=eligible.map(key=>archive.loadPerson(key).tier),weights=[1,3,10,40,200];
  assert.deepEqual(plain(archive.publicStats()),{
    cards:2,score:tiers.reduce((sum,tier)=>sum+weights[tier],0),level:17,meme:1,acg:0,
    ur:tiers.filter(tier=>tier===4).length,ssr:tiers.filter(tier=>tier===3).length,
  });
});

test('rolls back registry and suppresses callbacks when archive writes fail',()=>{
  const {archive,seed,block}=openArchive();
  block(STORE);
  let called=0;
  archive.saveListeners.add(()=>called++);
  assert.throws(()=>archive.upsertCustom(draft),/browser storage/);
  assert.equal(archive.storeSave(),false);
  assert.equal(seed.has(CUSTOM),false);
  assert.deepEqual(plain(archive.save().keys),[]);
  assert.equal(called,0);
  block(null);
  assert.equal(archive.upsertCustom(draft).id,ID);
  assert.equal(called,1);
});

test('validates full backups before writes and restores three storage values before reloading',()=>{
  const {archive,seed,block,reloaded}=openArchive();
  const key=`${ID}:1463`;
  assert.throws(()=>archive.replaceSave({keys:[key]},{custom:{v:1,cards:[]},language:'en'}),/Invalid archive/);
  assert.equal(seed.size,0);
  block(STORE);
  assert.throws(()=>archive.replaceSave({keys:[key]},{custom:{v:1,cards:[card]},language:'en'}),/browser storage/);
  assert.equal(seed.size,0);
  assert.equal(reloaded(),false);
  block(null);
  archive.replaceSave({keys:[key]},{custom:{v:1,cards:[card],nextId:ID+5},language:'en'});
  assert.equal(reloaded(),true);
  assert.equal(seed.get('archive-lang'),'en');
  assert.deepEqual(plain(openArchive(seed).archive.save().keys),[key]);
  assert.equal(openArchive(seed).archive.upsertCustom(draft).id,ID+5);
});

test('refuses to replace an archive when the active draft cannot be stashed for reload',()=>{
  const {archive,seed,reloaded,writes}=openArchive();
  archive.HB.onBeforeReload(()=>false);
  assert.throws(()=>archive.replaceSave({keys:[]},{language:'zh'}),/Could not save the workshop draft/);
  assert.equal(writes(),0);
  assert.equal(seed.size,0);
  assert.equal(reloaded(),false);
});

test('restores legacy backup locales with English and simplified Chinese fallbacks',()=>{
  for(const [language,expected] of [['ja','en'],['ru-RU','en'],['zh-TW','zh'],['zh-HK','zh'],['zh-Hant','zh']]){
    const {archive,seed,reloaded}=openArchive();
    archive.replaceSave({keys:[]},{language});
    assert.equal(seed.get('archive-lang'),expected);
    assert.equal(reloaded(),true);
  }
});

const validOffers=['base:1','cnRare:3','asia:5','mega:10','goldFamous:1','meme:1'];
const oldOffer=(pack)=>({cards:['1:20'],queue:[],pack});

test('loads and restores an ACG collection, inventory and pre-drawn pack through the backup bridge',async()=>{
  const key=`${goku.id}:240`,pendingKey=`${acgGift.id}:0`,pack='acg:1';
  const market={slot:'5m#1234',offers:[...validOffers.slice(0,5),pack],claimed:[0],goldClaimLevel:10,baseAt:0};
  const pending={cards:[pendingKey],queue:[],pack,wishId:0,rest:[]};
  const modeKey='archive-market-free';
  const source=openArchive(new Map([
    [STORE,JSON.stringify({
      keys:[key],favorites:[key],packs:{[pack]:2},currentPack:pack,baseLimited:true,market,pending,
      drama:{left:[1,1],targets:[7,9],queue:[pendingKey]},
    })],
    [modeKey,pack],
  ]));
  assert.equal(source.archive.validPackKey(pack),true);
  assert.equal(source.archive.validPackKey('acg:3'),false);
  const loaded=plain(source.archive.HB.getSave());
  assert.ok(source.archive.dramaScore(source.archive.loadPerson(pendingKey))<source.archive.requiredDrama(loaded.drama));
  assert.deepEqual(loaded.drama.queue,[]);
  assert.deepEqual(loaded.keys,[key]);
  assert.deepEqual(loaded.favorites,[key]);
  assert.deepEqual(loaded.packs,{[pack]:2});
  assert.equal(loaded.currentPack,pack);
  assert.deepEqual(loaded.market,market);
  assert.deepEqual(loaded.pending,pending);

  source.archive.HB.exportBackup();
  const {save,custom,language}=await source.backup();
  assert.deepEqual(save,loaded);
  const target=openArchive(new Map([[modeKey,'meme:1']]));
  target.archive.HB.replaceSave(save,{custom,language});
  assert.equal(target.reloaded(),true);
  assert.deepEqual(plain(openArchive(target.seed).archive.HB.getSave()),loaded);
  assert.equal(target.seed.get(modeKey),'meme:1');
});

test('counts non-gifted ACG cards in HB.stats and accepts the same stats on cloud upload',async()=>{
  const key=`${goku.id}:240`,gift=`${acgGift.id}:240`;
  const {archive}=openArchive(new Map([[STORE,JSON.stringify({
    keys:[key,gift],gifted:[gift],packs:{'acg:1':1},level:{lv:10,charge:0},
  })]]));
  assert.equal(archive.loadPerson(key).tier,4);
  const stats=plain(archive.HB.stats());
  assert.deepEqual(stats,{cards:1,score:200,level:10,meme:0,acg:1,ur:1,ssr:0});
  const data=plain({v:1,save:archive.HB.getSave(),custom:archive.HB.custom.snapshot(),lang:archive.HB.language()});
  const now=Date.parse('2026-12-04T00:00:00Z');
  let ranked;
  const response=await writeSave({now,async sql(query,params){
    if(query.includes('INSERT INTO bcards.saves')){
      assert.deepEqual(JSON.parse(params[2]),data);
      ranked=params.slice(5);
      return [{rev:1,updated_at:new Date(now)}];
    }
    assert.match(query,/bcards\.rate/);
    return [{bucket:'sync'}];
  }},1,{baseRev:0,data,stats});
  assert.equal(response.status,200);
  assert.equal((await response.json()).boardRejected,undefined);
  assert.deepEqual(ranked,[1,200,10,0,1,1,0,true]);
});

test('round-trips distinct R and SR pity state through load and storeSave',()=>{
  const pity={off:true,boost:0},pitySR={off:false,boost:0.14};
  const seed=new Map([[STORE,JSON.stringify({keys:['1:20'],pity,pitySR})]]);
  const {archive}=openArchive(seed);
  assert.deepEqual(plain(archive.save().pity),pity);
  assert.deepEqual(plain(archive.save().pitySR),pitySR);
  assert.equal(archive.storeSave(),true);
  const reloaded=openArchive(seed).archive;
  assert.deepEqual(plain(reloaded.save().pity),pity);
  assert.deepEqual(plain(reloaded.save().pitySR),pitySR);
});

test('round-trips every persisted field of a populated archive',()=>{
  const {archive:fixture}=openArchive();
  const key='1:20',famousKey=`${fixture.memes[0]}:240`,parkedKey='2:21';
  const {wishId}=fixture.loadPerson(famousKey);
  // Use canonical values so load has no reason to reroll drama or migrate a pending pack.
  // baseLimited is always true in a current save. This harness reads market before shelf restock.
  const saved={
    keys:[key],favorites:[key],wishHistory:[1],cardWishes:{[key]:2},
    pending:{cards:[famousKey],queue:[famousKey],name:'预抽卡',wishId,pack:'meme:1',rest:[]},
    draws:42,sound:false,guideSeen:true,drama:{left:[2,3],targets:[7,9],queue:[famousKey]},
    packs:{'base:1':3,'meme:1':4,'asia:5':2},currentPack:'meme:1',
    market:{slot:'5m#44',offers:validOffers,claimed:[1,4],goldClaimLevel:20,baseAt:2000},
    gifted:[key],pastLives:{[key]:'旧名'},nameOverrides:{[key]:'新名'},
    freeUsed:['gold:1'],giftDay:{day:'2026-12-04',count:2},
    trophy:{seen:{market:1},n:{gifts:2},kinds:['base','meme'],day:'2026-12-04'},
    level:{lv:24,charge:2,tints:[2,4]},
    parked:{'asia:5':{cards:[parkedKey],queue:[famousKey],name:'暂存卡',wishId:fixture.loadPerson(parkedKey).wishId,pack:'asia:5',
      rest:['3:22','4:23','5:24','6:25'].map(key=>{
        const {wishId,tier}=fixture.loadPerson(key);
        return {key,wishId,queue:[famousKey],tier};
      })}},
    baseLimited:true,chests:5,pity:{off:true,boost:0},pitySR:{off:false,boost:0.14},urPity:37,
  };
  const seed=new Map([[STORE,JSON.stringify(saved)]]);
  const {archive}=openArchive(seed);
  const loaded=plain(archive.save());
  assert.deepEqual(loaded,saved);
  assert.equal(archive.storeSave(),true);
  assert.deepEqual(plain(openArchive(seed).archive.save()),loaded);
});

test('rejects noncanonical pack identifiers before any backup or cloud restore write',()=>{
  const {archive,seed,writes,reloaded}=openArchive(new Map([[STORE,JSON.stringify({keys:['1:20']})]]));
  const original=[...seed];
  const identifiers=['base:1:extra','base:1:<span>','base:1"','base: 1','base:01','base:1e0','base:1\n',
    'constructor:1','unknown:1','famous:3','meme:1:'];
  const fields=[
    key=>({packs:{[key]:1}}),
    key=>({currentPack:key}),
    key=>({market:{offers:[...validOffers.slice(0,5),key]}}),
    key=>({pending:oldOffer(key)}),
    key=>({parked:{[key]:oldOffer('base:1')}}),
    key=>({parked:{'base:1':oldOffer(key)}}),
  ];
  for(const key of identifiers){
    assert.equal(archive.validPackKey(key),false,key);
    for(const field of fields){
      const raw={keys:['1:20'],...field(key)};
      assert.throws(()=>archive.replaceSave(raw,{custom:{v:1,cards:[card]},language:'en'}),/Invalid archive/);
      assert.throws(()=>archive.replaceSave(raw),/Invalid archive/);
    }
  }
  assert.throws(()=>archive.replaceSave({keys:[`${ID}:1463`]}),/Invalid archive/);
  assert.deepEqual([...seed],original);
  assert.equal(writes(),0);
  assert.equal(reloaded(),false);
});

test('restores legacy pack state and preserves an independent startup market snapshot',()=>{
  const {archive,seed,reloaded}=openArchive();
  const pending=oldOffer('meme:1');
  archive.replaceSave({keys:['1:20'],packs:{'cnRare:3':2,'meme:1':1},currentPack:'meme:1',
    pending,parked:{'asia:5':{cards:['1:20']}},market:{slot:'old-slot',offers:validOffers,goldClaims:2}});
  assert.equal(reloaded(),true);
  const restored=openArchive(seed).archive;
  const save=restored.save();
  assert.deepEqual(plain(save.packs),{'cnRare:3':2,'meme:1':1,'base:1':10});
  assert.equal(save.currentPack,'meme:1');
  assert.equal(save.pending.pack,'meme:1');
  assert.equal(save.parked['asia:5'].pack,'asia:5');
  assert.deepEqual(plain(save.parked['asia:5'].cards),['1:20']);
  assert.equal(save.parked['asia:5'].rest,undefined);
  assert.deepEqual(plain(save.market.offers),validOffers);
  assert.equal(save.market.goldClaimLevel,20);
  save.market.slot='new-slot';
  restored.HB.getInitialMarket().offers.pop();
  assert.equal(restored.HB.getInitialMarket().slot,'old-slot');
  assert.deepEqual(plain(restored.HB.getInitialMarket().offers),validOffers);
});

test('recovers legacy local saves with invalid pack entries without losing collection keys',()=>{
  const invalid='base:1:old-suffix';
  const {archive}=openArchive(new Map([[STORE,JSON.stringify({
    keys:['1:20'],packs:{[invalid]:2,'asia:3':1},currentPack:invalid,baseLimited:true,
    market:{offers:[...validOffers.slice(0,5),invalid]},parked:{[invalid]:oldOffer(invalid)},
  })]]));
  assert.deepEqual(plain(archive.save().keys),['1:20']);
  assert.deepEqual(plain(archive.save().packs),{'asia:3':1});
  assert.equal(archive.save().currentPack,'asia:3');
  assert.equal(archive.save().market,null);
  assert.deepEqual(plain(archive.save().parked),{});
});

test('blocks stale workshop, ordinary save, and restore writes before the storage event arrives',()=>{
  const shared=new Map();
  const latest=openArchive(shared),old=openArchive(shared);
  let notified=0;
  old.archive.HB.onSave(()=>notified++);
  latest.archive.save().keys.push('1:20');
  assert.equal(latest.archive.storeSave(),true);
  assert.equal(latest.archive.HB.isStale(),false);
  assert.throws(()=>old.archive.upsertCustom(draft),/updated in another tab/);
  assert.equal(old.archive.HB.isStale(),true);
  assert.equal(old.archive.commitCustom(ID,card),false);
  assert.equal(old.archive.storeSave(),false);
  assert.throws(()=>old.archive.replaceSave({keys:[]}),/updated in another tab/);
  assert.deepEqual(JSON.parse(shared.get(STORE)).keys,['1:20']);
  assert.equal(shared.has(CUSTOM),false);
  assert.equal(old.writes(),0);
  assert.equal(notified,0);
  assert.equal(old.dialog.open,true);
  assert.equal(old.elements.get('hb-stale-title').textContent,'Save updated in another tab');
  const escape=new Event('cancel',{cancelable:true});
  assert.equal(old.dialog.dispatchEvent(escape),false);
  assert.equal(old.reloaded(),false);
  old.elements.get('hb-stale-reload').dispatchEvent(new Event('click'));
  assert.equal(old.reloaded(),true);
});

test('rejects an interleaved save after the first stale check and preserves the winning card',()=>{
  const shared=new Map();
  const first=openArchive(shared),second=openArchive(shared);
  first.archive.save().keys.push('1:20');
  second.archive.save().keys.push('2:20');
  first.onRead({after(key){
    if(key!==CUSTOM)return;
    first.onRead({});
    assert.equal(second.archive.storeSave(),true);
  }});
  assert.equal(first.archive.storeSave(),false);
  assert.equal(first.dialog.open,true);
  assert.deepEqual(JSON.parse(shared.get(STORE)).keys,['2:20']);
});

test('rolls back only its own registry write when the main save changes mid-batch',()=>{
  const latest=openArchive();
  const external=JSON.stringify({keys:['2:20']});
  latest.onRead({before(key){
    if(key!==STORE||!latest.seed.has(CUSTOM))return;
    latest.onRead({});
    latest.seed.set(STORE,external);
  }});
  assert.throws(()=>latest.archive.upsertCustom(draft),/updated in another tab/);
  assert.equal(latest.seed.has(CUSTOM),false);
  assert.equal(latest.seed.get(STORE),external);
});

test('recovers two guest custom cards, artwork and favorites after old-version filtering',()=>{
  const {archive,seed}=openArchive();
  const image={mode:'pixel',data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFQAAAAsCAYAAAD7Gp9tAAAAJUlEQVR4nO3BMQEAAADCoPVPbQwfoAAAAAAAAAAAAAAAAAAAeBk57AABGZZ7lQAAAABJRU5ErkJggg=='};
  const first=archive.upsertCustom({...draft,image});
  const second=archive.upsertCustom({...draft,name:'第二张'});
  const keys=[first,second].map(({id,age})=>`${id}:${age}`);
  archive.save().keys.unshift('1:20');
  archive.save().favorites.push(keys[0]);
  assert.equal(archive.storeSave(),true);
  const oldSave=JSON.parse(seed.get(STORE));
  oldSave.keys=['1:20'];oldSave.favorites=[];
  seed.set(STORE,JSON.stringify(oldSave));
  const recovered=openArchive(seed);
  assert.deepEqual(plain(recovered.archive.save().keys),['1:20',...keys]);
  assert.deepEqual(plain(recovered.archive.save().favorites),[keys[0]]);
  assert.deepEqual(JSON.parse(seed.get(STORE)).keys,['1:20',...keys]);
  assert.deepEqual(JSON.parse(seed.get(CUSTOM)).cards[0].image,image);
  assert.equal(recovered.archive.HB.custom.remove(first.id),true);
  const reloaded=openArchive(seed).archive;
  assert.deepEqual(plain(reloaded.save().keys),['1:20',keys[1]]);
  assert.deepEqual(plain(reloaded.save().favorites),[]);
  assert.equal(reloaded.HB.custom.get(first.id),null);
});

test('keeps an old-version unfavorite when the custom card key survives',()=>{
  const key=`${ID}:1463`;
  const {archive,seed}=openArchive(new Map([
    [CUSTOM,JSON.stringify({v:1,cards:[{...card,owned:true,fav:true}]})],
    [STORE,JSON.stringify({keys:[key],favorites:[]})],
  ]));
  assert.deepEqual(plain(archive.save().keys),[key]);
  assert.deepEqual(plain(archive.save().favorites),[]);
  assert.equal(JSON.parse(seed.get(CUSTOM)).cards[0].fav,true);
  assert.equal(archive.storeSave(),true);
  assert.equal(JSON.parse(seed.get(CUSTOM)).cards[0].fav,false);
  assert.deepEqual(plain(openArchive(seed).archive.save().favorites),[]);
});

test('derives ownership for legacy definitions from the paired archive',()=>{
  const key=`${ID}:1463`;
  const {archive,seed}=openArchive(new Map([
    [CUSTOM,JSON.stringify({v:1,cards:[card,{...card,id:ID+1}]})],
    [STORE,JSON.stringify({keys:[key],favorites:[key]})],
  ]));
  assert.deepEqual(plain(archive.save().keys),[key]);
  assert.deepEqual(JSON.parse(seed.get(CUSTOM)).cards.map(({owned,fav})=>[owned,fav]),[[true,true],[false,false]]);
});

test('invalidates on external registry events and reloads a hidden stale archive once when visible',()=>{
  const shared=new Map();
  const old=openArchive(shared,'zh');
  let preserved=0;
  old.archive.HB.onBeforeReload(()=>preserved++);
  old.setHidden(true);
  old.storageEvent('unrelated');
  old.storageEvent(CUSTOM,{});
  assert.equal(old.archive.HB.isStale(),false);
  // A storage update followed by rollback before this tab receives the event.
  shared.set(CUSTOM,JSON.stringify({v:1,cards:[card]}));
  shared.delete(CUSTOM);
  old.storageEvent(CUSTOM);
  assert.equal(old.archive.HB.isStale(),true);
  assert.equal(old.dialog.open,false);
  assert.equal(old.reloaded(),false);
  old.setHidden(false);
  old.setHidden(true);
  old.setHidden(false);
  assert.equal(old.reloads(),1);
  assert.equal(preserved,1);
  assert.equal(old.dialog.open,false);
});

test('shows the Chinese refresh prompt when raw registry data changes before its event',()=>{
  const shared=new Map();
  const old=openArchive(shared,'zh');
  shared.set(CUSTOM,JSON.stringify({v:1,cards:[card]}));
  assert.equal(old.archive.HB.isStale(),true);
  assert.equal(old.dialog.open,true);
  assert.equal(old.elements.get('hb-stale-title').textContent,'存档已在其他标签页更新');
  assert.equal(old.elements.get('hb-stale-reload').textContent,'刷新');
  assert.equal(old.reloaded(),false);
});

test('exports and batch-imports custom card packs atomically with deduplication',()=>{
  const {archive}=openArchive();
  const c1=archive.HB.custom.upsert({...draft,name:'自制一'});
  const c2=archive.HB.custom.upsert({...draft,name:'自制二',age:240});
  const packJson=archive.HB.custom.exportPack([c1.id,c2.id],'测试合集');
  const target=openArchive();
  const first=target.archive.HB.custom.importPack(packJson);
  assert.equal(first.title,'测试合集');
  assert.equal(first.added,2);
  assert.equal(first.skipped,0);
  assert.equal(target.archive.HB.custom.list().length,2);
  const second=target.archive.HB.custom.importPack(packJson);
  assert.equal(second.added,0);
  assert.equal(second.skipped,2);
  assert.equal(target.archive.HB.custom.list().length,2);
});
