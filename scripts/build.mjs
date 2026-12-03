#!/usr/bin/env node
/**
 * Build script for 100bcards-meme.
 * Reads `100bcards-原版.html` and `data/memes.json`, then deterministically generates:
 *   - 100bcards.html       (single-file offline game with built-in free-pack mode switch)
 *   - site/index.html      (same game with PWA registration for static deployment)
 *   - 礼物码生成器.html     (offline gift-code generator synced with all 2032 characters)
 *   - 梗人物礼物码.txt      (ready-to-use gift codes for all 50 meme cards)
 *   - site/server/meme-ids.js (meme catalog for the deployed leaderboard)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripLocales } from './patches/strip-locales.mjs';
import { inlineWorkshopAssets, patchWorkshop } from './patches/workshop.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHELF_MINUTES = 5;
const BASE_CD_MINUTES = 2;
const GOLD_CLAIM_INTERVAL = 10;

const origHtml = fs.readFileSync(path.join(ROOT, '100bcards-原版.html'), 'utf8').replace(/\r\n/g, '\n');
const memes = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'memes.json'), 'utf8'));

function writeOutput(file, content) {
  const target = path.join(ROOT, file);
  if (fs.existsSync(target) && fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n') === content) return;
  fs.writeFileSync(target, content, 'utf8');
}

// Exact same XOR de-obfuscator used by the original game
const __u = i => {
  const h = Math.floor(i / 4294967296);
  const l = i % 4294967296;
  return (h ^ 21) * 4294967296 + ((l ^ 0x5a3c96e1) >>> 0);
};

// Sanity-check rawId -> id consistency before patching
for (const m of memes) {
  if (__u(m.rawId) !== m.id) {
    throw new Error(`ID mismatch for ${m.name} (${m.qid}): __u(${m.rawId})=${__u(m.rawId)} !== ${m.id}`);
  }
}

// Helper for strict single-occurrence string replacement
function replaceOnce(src, target, replacement, label) {
  const first = src.indexOf(target);
  if (first === -1) {
    throw new Error(`[build] Anchor not found: ${label}`);
  }
  const second = src.indexOf(target, first + target.length);
  if (second !== -1) {
    throw new Error(`[build] Anchor matched multiple times: ${label}`);
  }
  return src.slice(0, first) + replacement + src.slice(first + target.length);
}

// ---------- 1. Build 100bcards.html ----------
let out = origHtml;

// 1a. Add CSS for purple meme free-pack offer & mode toggle button
out = replaceOnce(
  out,
  `.offer.free .free-timer{color:#ffe9a6}`,
  `.offer.free .free-timer{color:#ffe9a6}\n` +
    `.offer.free.meme-free{--a:#c29bff;--lamp:#a874ffb0;--badge-outline:#1f0d4f;background:linear-gradient(170deg,#5626b4,var(--badge-outline))}\n` +
    `.offer.free.meme-free .market-timer{color:#d8c4ffb8}.offer.free.meme-free .market-timer b,.offer.free.meme-free .free-timer{color:#efe3ff}\n` +
    `.offer.free.meme-free .claim{color:#2a0d5e;background:linear-gradient(180deg,#ffffff,#e4d3ff);box-shadow:none}\n` +
    `.offer.free.meme-free.locked .claim{background:#ffffff1f;color:#ffffff8c;box-shadow:none}\n` +
    `.offer.free .free-switch{align-self:flex-start;margin:0 0 2px;padding:2px 9px;border:1px solid #ffffff44;border-radius:999px;background:#00000028;color:#fff;font:600 11px/1.45 var(--ui);letter-spacing:.04em;cursor:pointer}\n` +
    `.offer.free .free-switch:hover{background:#00000048}`,
  'CSS meme-free offer & toggle'
);

// 1b. Append 50 meme cards to HISTORICAL_ROWS_ALL
const memeRowLines = memes
  .map(m =>
    JSON.stringify([
      m.rawId,
      m.name,
      6,
      m.title,
      m.birthMonth,
      m.birthDetail,
      m.birthDay,
      m.deathMonth,
      m.deathDetail,
      '中国',
      '东亚',
      'CN',
      m.female,
      0,
      m.qid,
      [],
      m.enName,
      50,
      50,
    ])
  )
  .join(',\n');

out = replaceOnce(
  out,
  `[17384321205,"利昂内尔·梅西",6,"足球运动员",23849,6,24,null,0,"阿根廷","美洲","AR",0,0,"X74458539604",[[2,60493,3],[3,8030292,2],[4,6893364,2]],"Lionel Messi",70,85]\n];for(const r of HISTORICAL_ROWS_ALL)r[0]=__u(r[0]);`,
  `[17384321205,"利昂内尔·梅西",6,"足球运动员",23849,6,24,null,0,"阿根廷","美洲","AR",0,0,"X74458539604",[[2,60493,3],[3,8030292,2],[4,6893364,2]],"Lionel Messi",70,85],\n${memeRowLines}\n];for(const r of HISTORICAL_ROWS_ALL)r[0]=__u(r[0]);`,
  'HISTORICAL_ROWS_ALL append'
);

// 1c. Append 50 meme rawIds to HISTORICAL_FAME_ORDER_ALL
const memeRawIdsCsv = memes.map(m => m.rawId).join(',');
out = replaceOnce(
  out,
  `94678834761,6958958595,73550429300].map(__u);`,
  `94678834761,6958958595,73550429300,${memeRawIdsCsv}].map(__u);`,
  'HISTORICAL_FAME_ORDER_ALL append'
);

// 1d. Append 50 corrected occupation codes to HISTORICAL_OCCUPATION_CODES_ALL
const memeOccCodesCsv = memes.map(m => m.occCode).join(',');
out = replaceOnce(
  out,
  `61,8,8,55,58,8,55];`,
  `61,8,8,55,58,8,55,${memeOccCodesCsv}];`,
  'HISTORICAL_OCCUPATION_CODES_ALL append'
);

// 1e. Dynamic PRESENT_MONTH so living characters stay up to date
out = replaceOnce(
  out,
  `const PRESENT_MONTH=2026*12+10;`,
  `const PRESENT_MONTH=(()=>{const d=new Date();return Math.max(2026*12+10,d.getFullYear()*12+d.getMonth());})();`,
  'Dynamic PRESENT_MONTH'
);

// 1f. Define MEME_SPEC / MEME_SCORE / MEME_IDS / MEME_FAME and include meme cards in HISTORICAL_ROWS
const memeSpecLiteral = JSON.stringify(memes.map(m => [m.rawId, m.score, m.fameRank]));
out = replaceOnce(
  out,
  `const HISTORICAL_ROWS=HISTORICAL_ROWS_ALL.filter(row=>row[7]!==null);`,
  `// ---- 网络迷因卡：只收录在此清单里的人，稀有度由 MEME_SCORE 决定，名声排名由 MEME_FAME 决定 ----\n` +
    `const MEME_SPEC=${memeSpecLiteral};\n` +
    `const MEME_SCORE=new Map(MEME_SPEC.map(([raw,score])=>[__u(raw),score]));\n` +
    `const MEME_FAME=new Map(MEME_SPEC.map(([raw,,fame])=>[__u(raw),fame]));\n` +
    `const MEME_IDS=new Set(MEME_SCORE.keys());\n` +
    `const memeTargetX=id=>SCORE_A*SCORE_Q**((MEME_SCORE.get(id)-100)/10);\n` +
    `const memeTierOf=id=>MEME_SCORE.has(id)?tierForX(memeTargetX(id)):null;\n` +
    `const HISTORICAL_ROWS=HISTORICAL_ROWS_ALL.filter(row=>row[7]!==null||MEME_IDS.has(row[0]));`,
  'MEME_SPEC and HISTORICAL_ROWS'
);

out = replaceOnce(
  out,
  `const HISTORICAL_OCCUPATION_CODES=HISTORICAL_OCCUPATION_CODES_ALL.filter((_,i)=>HISTORICAL_ROWS_ALL[i][7]!==null);`,
  `const HISTORICAL_OCCUPATION_CODES=HISTORICAL_OCCUPATION_CODES_ALL.filter((_,i)=>HISTORICAL_ROWS_ALL[i][7]!==null||MEME_IDS.has(HISTORICAL_ROWS_ALL[i][0]));`,
  'HISTORICAL_OCCUPATION_CODES filter'
);

// 1g. Append 50 curated profiles to HISTORICAL_PROFILES
const memeProfileLines = memes
  .map(
    m =>
      `  ${JSON.stringify(String(m.id))}:${JSON.stringify([
        m.stats,
        m.changes,
        m.talents,
        m.wishes,
        m.basis,
        m.source,
      ])}`
  )
  .join(',\n');

out = replaceOnce(
  out,
  `  "83150908241":[[54,150,58,null,49,46],[[0,0,7],[72,0,39],[192,0,54],[300,2,67],[408,0,34],[408,2,40]],[["作曲",4,60],["和声感",4,0],["音高辨识",6,0],["乐器演奏",12,60],["节奏感",13,0],["幽默感",711,0]],[[72,"希望下一座宫廷里的人也愿意听我弹一段新的","I hope the next court will listen to a new piece of mine."],[228,"想给管弦乐里的木管再多写一点自己的旋律","I want to give the woodwinds a little more melody of their own."],[300,"希望在维也纳还能靠自己的音乐谋生","I hope I can make a living from my own music in Vienna."],[408,"希望那份新委托的乐谱还能赶在我病倒前多写几页","I hope I can finish a few more pages of the new commission before my illness stops me."]],"儿童时期登台演奏及作曲，成年后离开萨尔茨堡任职，在维也纳创作歌剧与协奏曲。","https://mozarteum.at/en/wolfgang-amade-mozart"],\n};`,
  `  "83150908241":[[54,150,58,null,49,46],[[0,0,7],[72,0,39],[192,0,54],[300,2,67],[408,0,34],[408,2,40]],[["作曲",4,60],["和声感",4,0],["音高辨识",6,0],["乐器演奏",12,60],["节奏感",13,0],["幽默感",711,0]],[[72,"希望下一座宫廷里的人也愿意听我弹一段新的","I hope the next court will listen to a new piece of mine."],[228,"想给管弦乐里的木管再多写一点自己的旋律","I want to give the woodwinds a little more melody of their own."],[300,"希望在维也纳还能靠自己的音乐谋生","I hope I can make a living from my own music in Vienna."],[408,"希望那份新委托的乐谱还能赶在我病倒前多写几页","I hope I can finish a few more pages of the new commission before my illness stops me."]],"儿童时期登台演奏及作曲，成年后离开萨尔茨堡任职，在维也纳创作歌剧与协奏曲。","https://mozarteum.at/en/wolfgang-amade-mozart"],\n${memeProfileLines}\n};`,
  'HISTORICAL_PROFILES append'
);

// 1h. Remove arbitrary 59-year cap for living characters in historicalIdentity
out = replaceOnce(
  out,
  `const maxAge=life===null?Math.max(0,Math.min(PRESENT_MONTH-birthMonth,59*12)):life-1;`,
  `const maxAge=life===null?Math.max(0,PRESENT_MONTH-birthMonth):life-1;`,
  'Remove 59yo living maxAge cap'
);

// 1i. Curated talents fallback for historicalProfile cards
out = replaceOnce(
  out,
  `historical.tags=curatedTalents(HISTORICAL_EDITORIAL_TALENTS[id])`,
  `historical.tags=curatedTalents(HISTORICAL_EDITORIAL_TALENTS[id]??historicalProfile(id)?.[2]??[])`,
  'historical.tags fallback'
);

// 1j. Override historicalFame for meme cards so they aren't all ranked last behind obscure historical figures
out = replaceOnce(
  out,
  `historicalFame.set(BUFFETT_ID,937);`,
  `historicalFame.set(BUFFETT_ID,937);\nfor(const [id,rank] of MEME_FAME)historicalFame.set(id,rank);`,
  'historicalFame override for meme cards'
);

// 1k. Fixed tier target for meme cards
out = replaceOnce(
  out,
  `function historicalCardTarget(id,merit){\n  if(id===CHIANG_ID)return SCORE_A*SCORE_Q**6.2;`,
  `function historicalCardTarget(id,merit){\n  if(MEME_SCORE.has(id))return memeTargetX(id);\n  if(id===CHIANG_ID)return SCORE_A*SCORE_Q**6.2;`,
  'historicalCardTarget for meme cards'
);

// 1l. Add PACK_KINDS.meme
out = replaceOnce(
  out,
  `PACK_KINDS.mega={name:'超大稀有包',groups:null,weights:[0,500,100,10,1],lon:null,sky:'rare',shelf:'purple'};`,
  `PACK_KINDS.mega={name:'超大稀有包',groups:null,weights:[0,500,100,10,1],lon:null,sky:'rare',shelf:'purple'};\nPACK_KINDS.meme={name:'网络迷因包',groups:null,weights:[0,0,100,10,1],lon:null,sky:'rare',shelf:'purple',curated:true,filter:{ids:MEME_IDS}};`,
  'PACK_KINDS.meme'
);

// 1m. Language restriction: en & zh only
out = replaceOnce(
  out,
  `const LANGS=[['en','English'],['zh','简体中文'],['zh-Hant','繁體中文'],['ja','日本語'],['ko','한국어'],['es','Español'],['pt','Português'],['fr','Français'],['de','Deutsch'],['it','Italiano'],['ru','Русский'],['ar','العربية'],['hi','हिन्दी'],['id','Bahasa Indonesia'],['tr','Türkçe'],['vi','Tiếng Việt'],['th','ไทย']];`,
  `const LANGS=[['en','English'],['zh','简体中文']];`,
  'LANGS restriction'
);
out = replaceOnce(
  out,
  'function detectLang(){',
  "const localeBase=locale=>locale.toLowerCase().split(/[-_]/,1)[0];\n" +
    "const supportedLang=locale=>localeBase(locale)==='zh'?'zh':'en';\nfunction detectLang(){",
  'legacy locale normalization'
);
out = replaceOnce(out, 'if(supported(saved))return saved;', 'if(saved)return supportedLang(saved);', 'saved locale fallback');
out = replaceOnce(
  out,
  "const [base,variant]=locale.toLowerCase().split(/[-_]/);\n    const code=base==='zh'&&['hant','tw','hk','mo'].includes(variant)?'zh-Hant':base;",
  'const code=localeBase(locale);',
  'browser locale fallback'
);
out = replaceOnce(
  out,
  'function setLang(code,save=true){',
  'function setLang(code,save=true){\n  code=supportedLang(code);',
  'selected locale fallback'
);

// 1n. filterAccepts + fixed drawFiltered (curated pool never spins 60k tries or falls back to base:1)
out = replaceOnce(
  out,
  `function filterAccepts(f,identity){\n  if(f.from!==undefined&&(f.from!==null&&identity.birth<f.from||f.to!==null&&identity.birth>=f.to))return false;`,
  `function filterAccepts(f,identity){\n  if(f.ids&&!f.ids.has(identity.id))return false;\n  if(f.from!==undefined&&(f.from!==null&&identity.birth<f.from||f.to!==null&&identity.birth>=f.to))return false;`,
  'filterAccepts f.ids'
);

out = replaceOnce(
  out,
  `function drawFiltered(kind,weights,lv,keepUR){\n  const f=kind.filter,owned=ownedHistoricalStages(save.keys),fits=p=>!f.test||f.test(p),tries=f.test||f.age?9000:60000;\n  for(let tier=rollCardTier(weights);tier>=0;tier--){\n    if(tier===4||tier===3&&Math.random()<.05){ // famous people who fit the pack\n      const pool=HISTORICAL_ROWS.filter(row=>f.countries?f.countries.includes(row[11]):filterAccepts({...f,profiles:null,places:null},identityOf(row[0])));\n      for(let n=0;n<40&&pool.length;n++){\n        const identity=identityOf(pool[Math.floor(Math.random()*pool.length)][0]);\n        const p=snapshot(identity,filterAges(f,identity,false)[0]);\n        if(p.tier===tier&&fits(p)&&!owned.has(personKey(p)))return p;\n      }\n    }`,
  `function drawFiltered(kind,weights,lv,keepUR){\n  const f=kind.filter,owned=ownedHistoricalStages(save.keys),fits=p=>!f.test||f.test(p),tries=f.test||f.age?9000:60000;\n  if(kind.curated){\n    const allPool=HISTORICAL_ROWS.filter(row=>(!f.ids||f.ids.has(row[0]))&&filterAccepts({...f,profiles:null,places:null},identityOf(row[0])));\n    for(let tier=rollCardTier(weights);tier>=0;tier--){\n      const pool=allPool.filter(row=>memeTierOf(row[0])===tier);\n      if(!pool.length)continue;\n      const shuffled=pool.slice();\n      for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}\n      for(const row of shuffled){\n        const identity=identityOf(row[0]);\n        for(let n=0;n<8;n++){\n          const p=snapshot(identity,filterAges(f,identity,false)[0]);\n          if(p.tier===tier&&fits(p)&&!owned.has(personKey(p)))return p;\n        }\n      }\n      if(!kind.weights.slice(0,tier).some(Boolean))break;\n    }\n    if(allPool.length){\n      const row=allPool[Math.floor(Math.random()*allPool.length)];\n      const identity=identityOf(row[0]);\n      return snapshot(identity,filterAges(f,identity,false)[0]);\n    }\n  }\n  for(let tier=rollCardTier(weights);tier>=0;tier--){\n    if(tier===4||tier===3&&Math.random()<.05){ // famous people who fit the pack\n      const pool=HISTORICAL_ROWS.filter(row=>f.countries?f.countries.includes(row[11]):filterAccepts({...f,profiles:null,places:null},identityOf(row[0])));\n      for(let n=0;n<40&&pool.length;n++){\n        const identity=identityOf(pool[Math.floor(Math.random()*pool.length)][0]);\n        const p=snapshot(identity,filterAges(f,identity,false)[0]);\n        if(p.tier===tier&&fits(p)&&!owned.has(personKey(p)))return p;\n      }\n    }`,
  'drawFiltered curated isolation'
);

// 1o. Market pacing + built-in free-pack toggle (goldFamous:1 <-> meme:1) + URL param + purple styling + fix skipped-level bug
out = replaceOnce(
  out,
  `/* ---------- market: the shelf resets on each quarter hour ---------- */\nconst dayKey=(d=new Date())=>\`\${d.getFullYear()}-\${String(d.getMonth()+1).padStart(2,'0')}-\${String(d.getDate()).padStart(2,'0')}\`;\nconst SHELF_INTERVAL=15*60*1000;\nconst shelfSlot=now=>Math.floor(now/SHELF_INTERVAL);\nconst slotKey=now=>'15m#'+shelfSlot(now);`,
  `/* ---------- market: the shelf resets every ${SHELF_MINUTES} minutes ---------- */\nconst dayKey=(d=new Date())=>\`\${d.getFullYear()}-\${String(d.getMonth()+1).padStart(2,'0')}-\${String(d.getDate()).padStart(2,'0')}\`;\nconst SHELF_INTERVAL=${SHELF_MINUTES}*60*1000;\nconst shelfSlot=now=>Math.floor(now/SHELF_INTERVAL);\nconst slotKey=now=>'${SHELF_MINUTES}m#'+shelfSlot(now);`,
  'Market shelf interval and compatible slot key'
);

out = replaceOnce(
  out,
  `function goldNeed(m){\n  // Continue above the last claimed milestone, including claims from the old schedule.\n  return (Math.floor((m.goldClaimLevel??0)/10)+1)*10;\n}\nconst goldTaken=m=>save.level.lv<goldNeed(m);\n// five basic packs, taken again five minutes after each claim\nconst BASE_GIFT=BASIC_PACK,BASE_GIFT_N=5,BASE_CD=5*60*1000;`,
  `const GOLD_CLAIM_INTERVAL=${GOLD_CLAIM_INTERVAL};\nfunction goldNeed(m){\n  // Claim each unlocked milestone in order, including after a multi-level jump.\n  return (Math.floor((m.goldClaimLevel??0)/GOLD_CLAIM_INTERVAL)+1)*GOLD_CLAIM_INTERVAL;\n}\nconst goldTaken=m=>save.level.lv<goldNeed(m);\n// five basic packs, taken again ${BASE_CD_MINUTES} minutes after each claim\nconst BASE_GIFT=BASIC_PACK,BASE_GIFT_N=5,BASE_CD=${BASE_CD_MINUTES}*60*1000;`,
  'Market goldNeed & BASE_CD'
);

out = replaceOnce(
  out,
  `const MARKET_FREE='goldFamous:1';\nconst FREE_CLAIM_LABEL='免费领取<i class="entry-badge" aria-hidden="true">1</i>';`,
  `const MARKET_FREE_KEY='archive-market-free';\n` +
    `let MARKET_FREE=(()=>{\n` +
    `  try{\n` +
    `    const m=new URLSearchParams(location.search).get('mode');\n` +
    `    if(m==='meme')return 'meme:1';\n` +
    `    if(m==='gold')return 'goldFamous:1';\n` +
    `    const saved=localStorage.getItem(MARKET_FREE_KEY);\n` +
    `    if(saved==='meme:1'||saved==='goldFamous:1')return saved;\n` +
    `  }catch{}\n` +
    `  return 'goldFamous:1';\n` +
    `})();\n` +
    `function setMarketFree(next){\n` +
    `  MARKET_FREE=next==='meme:1'?'meme:1':'goldFamous:1';\n` +
    `  try{localStorage.setItem(MARKET_FREE_KEY,MARKET_FREE);}catch{}\n` +
    `}\n` +
    `const FREE_CLAIM_LABEL='免费领取<i class="entry-badge" aria-hidden="true">1</i>';`,
  'MARKET_FREE mode switch state'
);

out = replaceOnce(
  out,
  `  free.innerHTML=\`<div class="offer free famous-offer\${gold?' locked':''}"><div class="offer-pack"><canvas data-mini="\${MARKET_FREE}" aria-hidden="true"></canvas></div><div class="free-side"><div class="offer-name">\${packKind(MARKET_FREE).name}</div><p class="market-timer free-timer" id="freeTimer">\${goldNeed(state)}级可免费领取</p><button type="button" class="claim" data-free \${gold?'disabled':''}>\${FREE_CLAIM_LABEL}</button></div></div>\`;`,
  `  const isMemeFree=MARKET_FREE==='meme:1';\n` +
    `  const switchLabel=isMemeFree?'切换为黄金名人包':'切换为网络迷因包';\n` +
    `  free.innerHTML=\`<div class="offer free \${isMemeFree?'meme-free':'famous-offer'}\${gold?' locked':''}"><div class="offer-pack"><canvas data-mini="\${MARKET_FREE}" aria-hidden="true"></canvas></div><div class="free-side"><div class="offer-name">\${packKind(MARKET_FREE).name}</div><p class="market-timer free-timer" id="freeTimer">\${goldNeed(state)}级可免费领取</p><button type="button" class="free-switch" data-free-mode>\${switchLabel}</button><button type="button" class="claim" data-free \${gold?'disabled':''}>\${FREE_CLAIM_LABEL}</button></div></div>\`;`,
  'renderMarket meme-free class & switch button'
);

out = replaceOnce(
  out,
  `function claimGoldPack(button,state){\n  if(goldTaken(state))return;\n  state.goldClaimLevel=goldNeed(state);\n  save.packs[MARKET_FREE]=(save.packs[MARKET_FREE]??0)+1;\n  storeSave();sfx('claim');trophyBump('market');\n  const offer=animateMarketClaim(button,SHELF_TIER.gold);`,
  `function claimGoldPack(button,state){\n  if(goldTaken(state))return;\n  state.goldClaimLevel=goldNeed(state);\n  save.packs[MARKET_FREE]=(save.packs[MARKET_FREE]??0)+1;\n  storeSave();sfx('claim');trophyBump('market');\n  const offer=animateMarketClaim(button,SHELF_TIER[shelfOf(MARKET_FREE)]??SHELF_TIER.gold);`,
  'claimGoldPack sequential levels & matching particle tier'
);

out = replaceOnce(
  out,
  `byId('marketView').addEventListener('click',event=>{\n  const button=event.target.closest('[data-claim],[data-free],[data-base]');\n  if(!button||button.disabled)return;\n  const state=marketState();\n  if('free' in button.dataset){claimGoldPack(button,state);return;}`,
  `byId('marketView').addEventListener('click',event=>{\n  const button=event.target.closest('[data-claim],[data-free],[data-base],[data-free-mode]');\n  if(!button||button.disabled)return;\n  const state=marketState();\n  if('freeMode' in button.dataset){setMarketFree(MARKET_FREE==='meme:1'?'goldFamous:1':'meme:1');sfx('nav');renderMarket(state);return;}\n  if('free' in button.dataset){claimGoldPack(button,state);return;}`,
  'marketView click handler for free-mode toggle'
);

// 1p. Unlimited daily gift claims
out = replaceOnce(out, `const GIFT_DAILY_LIMIT=3;`, `const GIFT_DAILY_LIMIT=Infinity;`, 'GIFT_DAILY_LIMIT');
out = replaceOnce(
  out,
  `const giftQuota=today=>\`今日已领取 \${Math.min(today.count,GIFT_DAILY_LIMIT)} / \${GIFT_DAILY_LIMIT} 份礼物\`;`,
  `const giftQuota=today=>'';`,
  'giftQuota empty'
);
out = replaceOnce(
  out,
  `  byId('giftQuota').textContent=giftQuota(today);\n  if(today.count>=GIFT_DAILY_LIMIT){say('今日礼物已领完');return;}`,
  `  byId('giftQuota').textContent=giftQuota(today);`,
  'redeemGift remove daily limit'
);
out = replaceOnce(
  out,
  `  button.disabled=true;\n  if(today.count>=GIFT_DAILY_LIMIT){byId('giftMessage').textContent='今日礼物已领完';return;}`,
  `  button.disabled=true;`,
  'confirmGift remove daily limit'
);
out = replaceOnce(
  out,
  `    if(today.count>=GIFT_DAILY_LIMIT){byId('giftMessage').textContent='今日礼物已领完';return;}\n    byId('giftFile').click();`,
  `    byId('giftFile').click();`,
  'gift photo remove daily limit'
);

// 1q. Complete English translations: all meme titles + all 50 basis descriptions + UI strings
const enWords = {
  '网络迷因包': 'Internet Meme Pack',
  '切换为黄金名人包': 'Switch to Gold Famous Pack',
  '切换为网络迷因包': 'Switch to Internet Meme Pack',
  '未详': 'unknown',
};
for (const m of memes) {
  enWords[m.title] = m.enTitle;
  enWords[m.basis] = m.enBasis;
}

out = replaceOnce(
  out,
  `const paintLangButton=()=>{byId('langButton').innerHTML=LANG_ICON+\`<span>\${LANGS.find(([c])=>c===LANG)?.[1]??''}</span>\`;};`,
  `const paintLangButton=()=>{byId('langButton').innerHTML=LANG_ICON+\`<span>\${LANGS.find(([c])=>c===LANG)?.[1]??''}</span>\`;};\nObject.assign(I18N.en.words,${JSON.stringify(enWords)});`,
  'I18N.en.words patch'
);

// 1r. Install the workshop after the meme data, gameplay and translation patches.
out = patchWorkshop(out, replaceOnce);
out = replaceOnce(
  out,
  "if(!LANGS.some(([code])=>code===language))throw badBackup();\n    entries.push([LANG_KEY,language]);",
  "if(typeof language!=='string'||!/^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i.test(language))throw badBackup();\n    entries.push([LANG_KEY,supportedLang(language)]);",
  'imported archive locale fallback'
);
const stripped = stripLocales(out);
out = stripped.html;
console.log(
  `[locales] Removed ${stripped.statements} statements and ${stripped.entries} entries ` +
  `(${stripped.characters} UTF-16 code units, ${stripped.bytes} UTF-8 bytes)`
);
out = inlineWorkshopAssets(out, replaceOnce);
const pwaHead = '<link rel="manifest" href="./manifest.webmanifest">\n<meta name="theme-color" content="#07070d">';
const pwaRegistration = `<script>
(() => {
  if (!/^https?:$/.test(location.protocol) || !navigator.serviceWorker) return;
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Service worker registration failed:', error));
})();
</script>`;
const sitePage = replaceOnce(
  replaceOnce(out, '</head>', pwaHead + '\n</head>', 'PWA manifest'),
  '</body>', pwaRegistration + '\n</body>', 'PWA service worker registration'
);
for (const [page, content] of [['100bcards.html', out], ['site/index.html', sitePage]]) {
  fs.writeFileSync(path.join(ROOT, page), content, 'utf8');
  console.log(`Built ${page} (${Buffer.byteLength(content, 'utf8')} bytes)`);
}

// ---------- 2. Extract all active historical people to generate 礼物码生成器.html & 梗人物礼物码.txt ----------
const origLines = origHtml.split('\n');
const rowStart = origLines.findIndex(l => l.includes('const HISTORICAL_ROWS_ALL = ['));
const rowEnd = origLines.findIndex((l, i) => i > rowStart && l.startsWith('];for(const r of HISTORICAL_ROWS_ALL)'));
const origRawRows = eval('[' + origLines.slice(rowStart + 1, rowEnd).join('\n') + ']');

const CHIANG_ID = 88202537867;
const BUFFETT_ID = 100_000_000_001;
const now = new Date();
const BUILD_PRESENT_MONTH = Math.max(2026 * 12 + 10, now.getFullYear() * 12 + now.getMonth());

// Build PEOPLE list for 礼物码生成器.html:
// [id, name, maxAgeOrNegBirth, tierTag]
// - If deathMonth !== null: static maxAge = Math.max(1, deathMonth - birthMonth - (deathDay!==undefined && deathDay<birthDay ? 1 : 0)) - 1
// - If living (deathMonth === null): store negative birthMonth so generator computes Math.max(0, PRESENT_MONTH - birthMonth) live!
const peopleList = [];
for (const r of origRawRows) {
  if (r[7] === null) continue; // original game filters out living rows except Buffett
  const id = __u(r[0]);
  const life = Math.max(1, r[7] - r[4] - (r[19] !== undefined && r[19] < r[6] ? 1 : 0));
  peopleList.push([id, r[1], life - 1, '']);
}
// Chiang Kai-shek & Warren Buffett (added manually in engine)
peopleList.push([CHIANG_ID, '蒋介石', Math.max(1, 23703 - 22653) - 1, '']);
peopleList.push([BUFFETT_ID, '沃伦·巴菲特', Math.max(1, 24323 - 23167 - (1 < 30 ? 1 : 0)) - 1, '']);

// 50 meme cards
const tierLabelForScore = s => (s >= 161 ? 'UR' : s >= 141 ? 'SSR' : 'SR');
for (const m of memes) {
  const ageVal = m.deathMonth === null ? -m.birthMonth : Math.max(1, m.deathMonth - m.birthMonth) - 1;
  peopleList.push([m.id, m.name, ageVal, tierLabelForScore(m.score)]);
}

const giftGenHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<title>礼物码生成器 · 1000亿分之一</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#07070d;color:#e8e6f0;font:15px/1.6 system-ui,-apple-system,"Noto Sans CJK SC",sans-serif;padding:16px 14px 40px;max-width:680px;margin-inline:auto}
h1{font-size:17px;margin:0 0 4px;letter-spacing:.04em}
p.lead{margin:0 0 14px;color:#9a96b0;font-size:13px}
.bar{display:flex;gap:8px;align-items:center}
input[type=search]{flex:1;padding:11px 12px;border-radius:12px;border:1px solid #2a2740;background:#12101c;color:#e8e6f0;font-size:15px;outline:none}
input[type=search]:focus{border-color:#6a5acd}
#list{margin:10px 0 0;display:flex;flex-direction:column;gap:6px;max-height:38vh;overflow:auto;-webkit-overflow-scrolling:touch}
.item{display:flex;gap:8px;align-items:center;padding:9px 11px;border-radius:10px;background:#12101c;border:1px solid #1e1b2e;cursor:pointer;font-size:14px}
.item:hover,.item.on{border-color:#8a7bff;background:#1d1836}
.badge{font-size:10px;padding:1px 6px;border-radius:5px;background:#3a2b6b;color:#c9b8ff;font-weight:600}
.badge.UR{background:#5c4212;color:#ffd875}
.badge.SSR{background:#47226e;color:#dfbbff}
.badge.SR{background:#1c3b6b;color:#9cc7ff}
.muted{color:#817c99;font-size:12px;margin-left:auto}
#panel{margin-top:16px;border-top:1px solid #221f33;padding-top:14px;display:none}
#who{font-size:16px;font-weight:600}
#range{color:#817c99;font-size:12px;margin:2px 0 10px}
.ages{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.ages button{flex:1;min-width:60px;padding:7px 0;border-radius:9px;border:1px solid #2a2740;background:#12101c;color:#cfcadf;font-size:13px;cursor:pointer}
.ages button:active{background:#2a2545}
input[type=range]{width:100%;accent-color:#8a7bff;margin:6px 0}
#ageTxt{font-size:13px;color:#9a96b0}
#code{margin-top:12px;padding:14px 12px;border-radius:12px;background:#0e0c17;border:1px solid #3a2b6b;font:600 17px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.06em;text-align:center;word-break:break-all;color:#cabfff}
#copy{width:100%;margin-top:10px;padding:12px;border-radius:12px;border:0;background:#6a5acd;color:#fff;font-size:15px;font-weight:600;cursor:pointer}
#copy:active{background:#5546b8}
.tips{margin-top:22px;padding:12px;border-radius:12px;background:#100e19;border:1px solid #221f33;color:#9a96b0;font-size:12.5px}
.tips b{color:#cfcadf}
</style>
</head>
<body>
<h1>礼物码生成器</h1>
<p class="lead">选一个人、拖一个年龄，生成一张卡的礼物码。年龄不同算不同的卡。</p>
<div class="bar"><input type="search" id="q" placeholder="搜索名字或编号（留空仅显示 50 位梗人物）…" autocomplete="off"></div>
<div id="list"></div>

<div id="panel">
  <div id="who"></div>
  <div id="range"></div>
  <input type="range" id="age" min="0" max="100" value="0">
  <div id="ageTxt"></div>
  <div class="ages">
    <button data-k="0.15">少年</button><button data-k="0.35">青年</button>
    <button data-k="0.55">壮年</button><button data-k="0.85">晚年</button>
  </div>
  <div id="code">—</div>
  <button id="copy">复制代码</button>
</div>

<div class="tips">
<b>用法</b>：游戏首页最下面的<b>「礼物」</b>按钮 → 粘贴代码 → 领取。<br>
<b>限制</b>：已经拥有的卡（同一个人 + 同一个年龄）不能再领；不同年龄可以各领一张。<br>
<b>说明</b>：这些码和游戏里「分享」生成的码完全一样，没有联网校验，纯本地计算；在世人物的最大可领年龄会随当前日期自动同步。
</div>

<script>
const PX_W=84,PX_H=44,TOTAL=100000000000,BUFFETT_ID=100000000001,ATTRIBUTES={length:6},RARITIES={length:5};
const PRESENT_MONTH=(()=>{const d=new Date();return Math.max(2026*12+10,d.getFullYear()*12+d.getMonth());})();
const supportedPersonId=id=>id===BUFFETT_ID||(id>=1&&id<=TOTAL);
const WISH_BY_ID={length:100};
const giftSeal=(()=>{
  const mul=Math.imul,rot=(x,r)=>(x<<r|x>>>32-r)>>>0;
  const seed=[0x3c6ef372^PX_W*0x01000193,0xa54ff53a+PX_H,(TOTAL%4294967291)>>>0,0x510e527f^ATTRIBUTES.length<<19,0x9b05688c-RARITIES.length*40503,0x1f83d9ab];
  const mix=(x,k)=>{x=(x^k)>>>0;x=mul(x^x>>>16,0x85ebca6b)>>>0;x=mul(x^x>>>13,0xc2b2ae35)>>>0;return (x^x>>>16)>>>0;};
  const keys=[];{let a=seed[0],b=seed[1];for(let i=0;i<40;i++){a=mix(a+seed[i%6]>>>0,b^i*0x9e3779b9);b=rot(mix(b^seed[(i+3)%6],a),7);keys.push((a^b)>>>0);}}
  const round=(x,i)=>mix(mix(x,keys[i])+rot(x,i%13+3)>>>0,keys[i+16]);
  const crypt=(hi,lo,back)=>{for(let n=0;n<16;n++){const i=back?15-n:n;if(back){const t=hi;hi=(lo^round(hi,i))>>>0;lo=t;}else{const t=lo;lo=(hi^round(lo,i))>>>0;hi=t;}}return [hi,lo];};
  const tag=(hi,lo)=>{let a=keys[32],b=keys[33],c=keys[34];for(let i=0;i<5;i++){a=mix(a+hi>>>0,keys[35+i]);b=mix(b^lo,a);c=mix(c+rot(a,11)>>>0,b);hi=rot(hi,9)^c;lo=(lo+b)>>>0;}return [a^c,b];};
  const mask=(t0,t1)=>[mix(t0,keys[20]^t1),mix(t1,keys[21]+t0>>>0)];
  const ALPHA='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  function encode(id,age,wish){
    const v=BigInt(id-1)|BigInt(age)<<37n|BigInt(wish)<<48n|5n<<61n;
    let [hi,lo]=crypt(Number(v>>32n),Number(v&0xffffffffn),false);
    let [t0,t1]=tag(hi,lo);t0=(t0&0x1fffffff)>>>0;
    const [m0,m1]=mask(t0,t1);hi=(hi^m0)>>>0;lo=(lo^m1)>>>0;
    let all=BigInt(hi)<<93n|BigInt(lo)<<61n|BigInt(t0)<<32n|BigInt(t1),out='';
    for(let i=0;i<25;i++){out=ALPHA[Number(all&31n)]+out;all>>=5n;}
    return out.replace(/(.{5})(?=.)/g,'$1-');
  }
  function decode(text){
    const clean=String(text).toUpperCase().replace(/O/g,'0').replace(/[^0-9A-Z]/g,'').replace(/0/g,'Q').replace(/1/g,'J').replace(/I/g,'J');
    if(clean.length!==25)return null;
    let all=0n;for(const ch of clean){const k=ALPHA.indexOf(ch);if(k<0)return null;all=all<<5n|BigInt(k);}
    const t1=Number(all&0xffffffffn),t0=Number(all>>32n&0x1fffffffn);let lo=Number(all>>61n&0xffffffffn),hi=Number(all>>93n&0xffffffffn);
    const [m0,m1]=mask(t0,t1);hi=(hi^m0)>>>0;lo=(lo^m1)>>>0;
    const [c0,c1]=tag(hi,lo);if((c0&0x1fffffff)>>>0!==t0||c1>>>0!==t1)return null;
    const [ph,pl]=crypt(hi,lo,true),v=BigInt(ph)<<32n|BigInt(pl);
    if(v>>61n!==5n)return null;
    const id=Number(v&(1n<<37n)-1n)+1,age=Number(v>>37n&2047n),wish=Number(v>>48n&8191n);
    if(!supportedPersonId(id)||wish>=WISH_BY_ID.length)return null;
    return {id,age,wish};
  }
  return {encode,decode};
})();
const PEOPLE=${JSON.stringify(peopleList)};
const maxAgeOf=p=>p[2]<0?Math.max(0,PRESENT_MONTH-(-p[2])):p[2];
const q=document.getElementById('q'),list=document.getElementById('list'),panel=document.getElementById('panel');
const ageEl=document.getElementById('age'),ageTxt=document.getElementById('ageTxt'),codeEl=document.getElementById('code');
let cur=null;
const fmt=m=>m<12?m+'个月':(Math.floor(m/12)+'岁'+(m%12?m%12+'个月':''));
function render(){
  const k=q.value.trim();
  const hits=k?PEOPLE.filter(p=>String(p[0]).includes(k)||p[1].includes(k)):PEOPLE.filter(p=>p[3]);
  list.innerHTML='';
  const frag=document.createDocumentFragment();
  hits.slice(0,120).forEach(p=>{
    const d=document.createElement('div');
    d.className='item'+(cur&&cur[0]===p[0]?' on':'');
    const maxA=maxAgeOf(p);
    d.innerHTML='<span>'+p[1]+'</span>'+(p[3]?'<span class="badge '+p[3]+'">梗·'+p[3]+'</span>':'')+
      '<span class="muted">0~'+fmt(maxA)+'</span>';
    d.onclick=()=>pick(p,d);
    frag.appendChild(d);
  });
  list.appendChild(frag);
  if(!hits.length){list.innerHTML='<div class="item">没找到</div>';}
  if(hits.length>120){const d=document.createElement('div');d.className='item muted';d.textContent='还有 '+(hits.length-120)+' 条，继续输入可以缩小范围';list.appendChild(d);}
}
function pick(p,el){
  cur=p;
  const maxA=maxAgeOf(p);
  document.getElementById('who').textContent=p[1]+(p[3]?' · '+p[3]:'');
  document.getElementById('range').textContent='可领取的年龄：0 ~ '+fmt(maxA)+'（共 '+maxA+' 个月）';
  ageEl.max=maxA;
  ageEl.value=Math.min(maxA,Math.max(216,Math.round(maxA*0.55)));
  paint();
  panel.style.display='block';
  [...document.querySelectorAll('.item')].forEach(item=>item.classList.remove('on'));
  if(el)el.classList.add('on');
}
function paint(){
  if(!cur)return;
  const age=Number(ageEl.value);
  ageTxt.textContent='年龄：'+fmt(age);
  codeEl.textContent=giftSeal.encode(cur[0],age,0);
}
ageEl.oninput=paint;
document.querySelectorAll('.ages button').forEach(b=>b.onclick=()=>{
  if(!cur)return;const maxA=maxAgeOf(cur);ageEl.value=Math.min(maxA,Math.round(maxA*Number(b.dataset.k)));paint();});
document.getElementById('copy').onclick=async()=>{
  const t=codeEl.textContent;
  try{await navigator.clipboard.writeText(t);}catch(e){
    const ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();}
  const b=document.getElementById('copy');b.textContent='已复制';setTimeout(()=>b.textContent='复制代码',900);
};
q.oninput=render;
render();
</script>
</body>
</html>
`;

writeOutput('礼物码生成器.html', giftGenHtml);
console.log(`Built 礼物码生成器.html (${peopleList.length} people)`);

// ---------- 3. Generate 梗人物礼物码.txt using exact giftSeal ----------
const giftSeal = (() => {
  const PX_W = 84, PX_H = 44, TOTAL = 100000000000;
  const mul = Math.imul, rot = (x, r) => ((x << r) | (x >>> (32 - r))) >>> 0;
  const seed = [
    0x3c6ef372 ^ (PX_W * 0x01000193),
    0xa54ff53a + PX_H,
    (TOTAL % 4294967291) >>> 0,
    0x510e527f ^ (6 << 19),
    0x9b05688c - 5 * 40503,
    0x1f83d9ab,
  ];
  const mix = (x, k) => {
    x = (x ^ k) >>> 0;
    x = mul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
    x = mul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
    return (x ^ (x >>> 16)) >>> 0;
  };
  const keys = [];
  {
    let a = seed[0], b = seed[1];
    for (let i = 0; i < 40; i++) {
      a = mix((a + seed[i % 6]) >>> 0, b ^ (i * 0x9e3779b9));
      b = rot(mix(b ^ seed[(i + 3) % 6], a), 7);
      keys.push((a ^ b) >>> 0);
    }
  }
  const round = (x, i) => mix((mix(x, keys[i]) + rot(x, (i % 13) + 3)) >>> 0, keys[i + 16]);
  const crypt = (hi, lo, back) => {
    for (let n = 0; n < 16; n++) {
      const i = back ? 15 - n : n;
      if (back) {
        const t = hi;
        hi = (lo ^ round(hi, i)) >>> 0;
        lo = t;
      } else {
        const t = lo;
        lo = (hi ^ round(lo, i)) >>> 0;
        hi = t;
      }
    }
    return [hi, lo];
  };
  const tag = (hi, lo) => {
    let a = keys[32], b = keys[33], c = keys[34];
    for (let i = 0; i < 5; i++) {
      a = mix((a + hi) >>> 0, keys[35 + i]);
      b = mix(b ^ lo, a);
      c = mix((c + rot(a, 11)) >>> 0, b);
      hi = rot(hi, 9) ^ c;
      lo = (lo + b) >>> 0;
    }
    return [a ^ c, b];
  };
  const mask = (t0, t1) => [mix(t0, keys[20] ^ t1), mix(t1, (keys[21] + t0) >>> 0)];
  const ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  function encode(id, age, wish) {
    const v = BigInt(id - 1) | (BigInt(age) << 37n) | (BigInt(wish) << 48n) | (5n << 61n);
    let [hi, lo] = crypt(Number(v >> 32n), Number(v & 0xffffffffn), false);
    let [t0, t1] = tag(hi, lo);
    t0 = (t0 & 0x1fffffff) >>> 0;
    const [m0, m1] = mask(t0, t1);
    hi = (hi ^ m0) >>> 0;
    lo = (lo ^ m1) >>> 0;
    let all = (BigInt(hi) << 93n) | (BigInt(lo) << 61n) | (BigInt(t0) << 32n) | BigInt(t1);
    let str = '';
    for (let i = 0; i < 25; i++) {
      str = ALPHA[Number(all & 31n)] + str;
      all >>= 5n;
    }
    return str.replace(/(.{5})(?=.)/g, '$1-');
  }
  return { encode };
})();

const fmtAge = m => (m < 12 ? `${m}个月` : `${Math.floor(m / 12)}岁${m % 12 ? `${m % 12}个月` : ''}`);
const padCjk = (s, width) => {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) > 255 ? 2 : 1;
  return s + '　'.repeat(Math.max(1, Math.ceil((width - w) / 2)));
};

const groups = [
  ['UR', memes.filter(m => m.score >= 161)],
  ['SSR', memes.filter(m => m.score >= 141 && m.score < 161)],
  ['SR', memes.filter(m => m.score < 141)],
];

const txtLines = [
  '梗人物卡·礼物码（一张卡 = 一个人 + 一个年龄；同一个人换个年龄就是另一张卡）',
  '用法：游戏首页最下面的「礼物」按钮 → 粘贴代码 → 领取。每天不限次数；已经有的卡不能再领。',
  '',
];

for (const [tier, list] of groups) {
  txtLines.push(`── ${tier} (${list.length} 张) ──`);
  const sorted = list.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  for (const m of sorted) {
    const maxAge = m.deathMonth === null ? Math.max(0, BUILD_PRESENT_MONTH - m.birthMonth) : Math.max(1, m.deathMonth - m.birthMonth) - 1;
    // Pick a signature adult age (55% of maxAge, clamped to [18y, maxAge])
    const age = Math.min(maxAge, Math.max(216, Math.round(maxAge * 0.55)));
    const code = giftSeal.encode(m.id, age, 0);
    txtLines.push(`${padCjk(m.name, 16)} ${fmtAge(age)}  ${code}`);
  }
  txtLines.push('');
}

writeOutput('梗人物礼物码.txt', txtLines.join('\n'));
console.log('Built 梗人物礼物码.txt (50 codes)');

writeOutput('site/server/meme-ids.js',
  '// Generated from data/memes.json by scripts/build.mjs.\n' +
  `export const MEME_IDS = new Set([\n${memes.map(({ id }) => `  ${id},`).join('\n')}\n]);\n`);
