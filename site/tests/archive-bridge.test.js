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
const localeStart=body.indexOf('const localeBase=');
const localeEnd=body.indexOf('function detectLang(){',localeStart);
assert.ok(localeStart>=0&&localeEnd>localeStart);
const program=new Script(`${body.slice(0,archiveStart)}
  const LANG='en', LANG_KEY='archive-lang';
  ${body.slice(localeStart,localeEnd)}
  const binderStats=new Map(),screen='home',viewed=null;
  const counters=()=>{};
  const keyTier=key=>loadPerson(key).tier;
  ${body.slice(bridgeStart,bridgeEnd)}
  return {save:()=>save, storeSave, replaceSave, upsertCustom, commitCustom, importCustom, exportCustom,
    loadPerson, validPack, tierForX, publicStats, saveListeners, memes:[...MEME_IDS], portraitBuild:pxBuild};
})();`);
const STORE='human-archive-pixel-2', CUSTOM='100b-custom-cards-v1';
const ID=100_000_100_001;
const draft={name:'<工坊测试>',birthYear:-3000,age:1463,female:true,life:1463,
  role:'设计师',region:'constructor',tier:4,attr:[0,9,60,99,151,199],tags:[['讲故事',4]],wish:'<完成>'};
const card={...draft,id:ID,created:1,updated:1};
const plain=value=>JSON.parse(JSON.stringify(value));

function openArchive(seed=new Map()){
  let blockedKey=null,reloaded=false;
  const localStorage={
    getItem:key=>seed.get(key)??null,
    setItem(key,value){
      if(key===blockedKey)throw new Error('QuotaExceededError');
      seed.set(key,value);
    },
    removeItem:key=>seed.delete(key),
  };
  const ctx=createContext({
    document:{addEventListener(){}},
    localStorage,location:{reload(){reloaded=true;}},structuredClone,
    atob,btoa,TextDecoder,TextEncoder,CompressionStream,DecompressionStream,
    navigator:{userAgent:'',platform:''},matchMedia:()=>({matches:false}),addEventListener(){},
  });
  ctx.window=ctx;
  core.runInContext(ctx);
  return {archive:program.runInContext(ctx), seed, block:key=>{blockedKey=key;}, reloaded:()=>reloaded};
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
