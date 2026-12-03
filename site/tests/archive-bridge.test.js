import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,Script} from 'node:vm';

const html=readFileSync(new URL('../../100bcards.html',import.meta.url),'utf8');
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
  const localStorage={
    getItem:key=>seed.get(key)??null,
    setItem(key,value){
      writes++;
      if(key===blockedKey)throw new Error('QuotaExceededError');
      seed.set(key,value);
    },
    removeItem(key){writes++;seed.delete(key);},
  };
  const windowEvents=new EventTarget(),document=Object.assign(new EventTarget(),{hidden:false});
  const elements=new Map(['hb-archive-stale','hb-stale-title','hb-stale-detail','hb-stale-reload']
    .map(id=>[id,new EventTarget()]));
  document.getElementById=id=>elements.get(id);
  const dialog=elements.get('hb-archive-stale');
  dialog.open=false;
  dialog.showModal=()=>{dialog.open=true;};
  const ctx=createContext({
    document,archiveLanguage,
    localStorage,location:{reload(){reloads++;}},structuredClone,
    atob,btoa,TextDecoder,TextEncoder,CompressionStream,DecompressionStream,
    navigator:{userAgent:'',platform:''},matchMedia:()=>({matches:false}),
    addEventListener:windowEvents.addEventListener.bind(windowEvents),
  });
  ctx.window=ctx;
  core.runInContext(ctx);
  return {
    archive:program.runInContext(ctx),seed,elements,dialog,block:key=>{blockedKey=key;},
    reloaded:()=>reloads>0,reloads:()=>reloads,writes:()=>writes,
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
  assert.deepEqual(plain(archive.publicStats()),{cards:0,score:0,level:1,meme:0,ur:0,ssr:0});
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
    cards:2,score:tiers.reduce((sum,tier)=>sum+weights[tier],0),level:17,meme:1,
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
  assert.equal(save.parked['asia:5'].pack,'base:1');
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

test('invalidates on external registry events and reloads a hidden stale archive once when visible',()=>{
  const shared=new Map();
  const old=openArchive(shared,'zh');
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
