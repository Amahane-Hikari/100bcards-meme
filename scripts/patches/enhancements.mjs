// Gameplay, binder, catalog progress, curated trophy & bespoke pixel visual patches.
export function patchEnhancements(html, replaceOnce, { memes, acg }) {
  const patch = (label, before, after) => {
    html = replaceOnce(html, before, after, 'Enhancements: ' + label);
  };

  const tierIdxForScore = score => (score >= 161 ? 4 : score >= 141 ? 3 : score >= 111 ? 2 : score >= 71 ? 1 : 0);

  const catalog = [
    ...memes.map(m => [m.id, 'meme', m.name, m.enName || m.name, '网络迷因', m.title || '', tierIdxForScore(m.score)]),
    ...acg.map(a => [a.id, 'acg', a.name, a.enName || a.name, a.category || '动漫', a.work || '', tierIdxForScore(a.score)]),
  ];

  const visuals = {};
  for (const entry of [...memes, ...acg]) {
    if (entry.visual && typeof entry.visual === 'object') {
      visuals[entry.id] = entry.visual;
    }
  }

  const pickBond = re => acg.filter(c => re.test(`${c.work || ''}${c.bio || ''}`)).map(c => c.id);
  const bonds = {
    yuzu: pickBond(/千恋|魔女的夜宴|RIDDLE JOKER|天色|星光|天使|柚子社/),
    hoyo: pickBond(/原神|崩坏/),
    ba: pickBond(/碧蓝档案/),
    tm: pickBond(/Fate|月姬|空之境界/),
    key: pickBond(/CLANNAD|AIR|Summer Pockets|Angel Beats|Rewrite|Little Busters/),
  };

  // 1. Inject compact catalog metadata, franchise bond sets, and optional bespoke pixel visuals.
  patch(
    'inject curated catalog metadata and pixel visual map',
    `const MEME_IDS=new Set(`,
    `const CURATED_CATALOG=${JSON.stringify(catalog)};
const CURATED_BY_ID=new Map(CURATED_CATALOG.map(entry=>[entry[0],entry]));
const PX_VISUALS=${JSON.stringify(visuals)};
const BOND_YUZU=new Set(${JSON.stringify(bonds.yuzu)});
const BOND_HOYO=new Set(${JSON.stringify(bonds.hoyo)});
const BOND_BA=new Set(${JSON.stringify(bonds.ba)});
const BOND_TM=new Set(${JSON.stringify(bonds.tm)});
const BOND_KEY=new Set(${JSON.stringify(bonds.key)});
const MEME_IDS=new Set(`
  );

  // 2. Bespoke pixel appearance overrides in pxFigure for ACG & Meme characters.
  patch(
    'apply bespoke visual overrides before assembling pxFigure',
    `  const buffett=p.id===BUFFETT_ID&&ageY>=24;
  if(buffett){head='crop';body='suit';cloth='#293c58';trim='#b83b50';legs='#2a344b';hat=null;item='book';}
  // assemble`,
    `  const buffett=p.id===BUFFETT_ID&&ageY>=24;
  if(buffett){head='crop';body='suit';cloth='#293c58';trim='#b83b50';legs='#2a344b';hat=null;item='book';}
  const vis=PX_VISUALS[p.id];
  if(vis){
    if(vis.hair)hair=vis.hair;
    if(vis.skin)skin=vis.skin;
    if(vis.cloth)cloth=vis.cloth;
    if(vis.trim)trim=vis.trim;
    if(vis.legs)legs=vis.legs;
    if(vis.accent)accent=vis.accent;
    if(vis.head&&PX_HEADS[vis.head])head=vis.head;
    if(vis.body&&PX_BODIES[vis.body])body=vis.body;
    if(vis.hat!==undefined)hat=vis.hat&&PX_HATS[vis.hat]?vis.hat:null;
    if(vis.item!==undefined)item=vis.item&&PX_ITEMS[vis.item]?vis.item:null;
  }
  // assemble`
  );

  patch(
    'allow bespoke visual skin reassignment',
    `  const skin=pxPick(r,PX_SKIN[p.region]||PX_SKIN['欧洲']);`,
    `  let skin=pxPick(r,PX_SKIN[p.region]||PX_SKIN['欧洲']);`
  );

  patch(
    'respect bespoke hat/beard/eye/hair palette in pxFigure',
    `  if(p.id===CHIANG_ID||buffett)beard=false;
  const full=rows.map(row=>row+[...row].reverse().join(''));
  if(buffett){
    full[5]='ksggssggsk';
    full[6]='ksgeggegsk';
    full[7]='ksggssggsk';
  }
  const headCloth=['scarf','hood','turban'].includes(head)?pxPick(r,[...PX_CLOTH[group],...PX_CLOTH.white]):head==='nemes'?'#e8b830':'#aab4c0';
  const pal={k:'#3b2433',h:hair,H:pxMix(hair,'#ffffff',.22),s:skin,S:pxMix(skin,'#b8604a',.25),e:'#3b2433',p:pxMix(skin,'#ff7a8a',.45),
    a:headCloth,A:head==='nemes'?'#3a5aa8':pxMix(headCloth,'#ffffff',.3),c:cloth,C:pxMix(cloth,'#3b2433',.16),d:trim,t:legs,o:'#5a4038'};`,
    `  if(p.id===CHIANG_ID||buffett||(vis&&vis.beard!==true))beard=false;
  if(vis&&ageY>=1.5&&ageY<12){
    if(vis.hat&&PX_HATS[vis.hat])hat=vis.hat;
  }
  const full=rows.map(row=>row+[...row].reverse().join(''));
  if(buffett){
    full[5]='ksggssggsk';
    full[6]='ksgeggegsk';
    full[7]='ksggssggsk';
  }
  const headCloth=vis?.accent||(
    ['scarf','hood','turban'].includes(head)?pxPick(r,[...PX_CLOTH[group],...PX_CLOTH.white]):head==='nemes'?'#e8b830':'#aab4c0'
  );
  const pal={k:'#3b2433',h:hair,H:pxMix(hair,'#ffffff',.22),s:skin,S:pxMix(skin,'#b8604a',.25),e:vis?.eye||'#3b2433',p:pxMix(skin,'#ff7a8a',.45),
    a:headCloth,A:head==='nemes'?'#3a5aa8':pxMix(headCloth,'#ffffff',.3),c:cloth,C:pxMix(cloth,'#3b2433',.16),d:trim,t:legs,o:'#5a4038'};`
  );

  // 3. Binder search bar, pack category filter tabs, and pack completion progress strip.
  patch(
    'add binder category and search state',
    `let binderCustom=false;
const BINDER_PAGE=20;`,
    `let binderCustom=false,binderCategory='all',binderQuery='';
const binderSearchMemo=new Map();
const BINDER_PAGE=20;`
  );

  patch(
    'filter binder by pack category and search query',
    `function renderBinder(){
  const list=byId('binderList');
  const favored=new Set(save.favorites);
  let keys=binderFilter?save.keys.filter(key=>favored.has(key)):save.keys;
  if(binderCustom)keys=keys.filter(isCustomKey);
  if(binderTier!==null)keys=keys.filter(key=>keyTier(key)===binderTier);
  const sortIndex=Number(binderSortSelect.value)-1;
  const ordered=keys.slice().reverse();
  if(sortIndex>=0){
    ordered.sort((a,b)=>collectionStats(b).values[sortIndex]-collectionStats(a).values[sortIndex]);
  }
  tierFilter.classList.toggle('active',binderTier!==null);
  tierFilter.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(Number(button.dataset.tier)===binderTier)));
  byId('allTab').setAttribute('aria-pressed',String(!binderFilter&&!binderCustom));
  byId('favoritesTab').setAttribute('aria-pressed',String(binderFilter));
  byId('hb-custom-tab').setAttribute('aria-pressed',String(binderCustom));
  updateBinderCount();
  const pages=Math.max(1,Math.ceil(keys.length/BINDER_PAGE));binderPage=Math.min(binderPage,pages-1);
  const pager=byId('binderPager');pager.hidden=pages<=1;
  pager.innerHTML=\`<button type="button" data-page="-1" aria-label="上一页" \${binderPage?'':'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button><span><b>\${binderPage+1}</b> / \${pages}</span><button type="button" data-page="1" aria-label="下一页" \${binderPage<pages-1?'':'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>\`;
  if(keys.length===0){
    list.innerHTML=\`<p class="empty">\${binderFilter?'暂无收藏':'暂无卡片'}</p>\`;
    return;
  }`,
    `function binderSearchText(key){
  let text=binderSearchMemo.get(key);
  if(text!==undefined)return text;
  const id=idFromKey(key);
  const custom=customCards.get(id);
  if(custom){
    text=\`\${custom.name} \${custom.latin||''} \${custom.role||''} \${custom.region||''} \${custom.note||''} \${custom.wish||''}\`.toLowerCase();
  }else{
    const cat=CURATED_BY_ID.get(id);
    const p=loadCollectedPerson(key);
    const bio=HISTORICAL_PROFILES[id]?.[4]||'';
    text=\`\${p.name} \${nameOf(p)} \${p.role||''} \${p.nation||''} \${p.place||''} \${bio} \${cat?cat[3]+' '+cat[4]+' '+cat[5]:''}\`.toLowerCase();
  }
  binderSearchMemo.set(key,text);
  return text;
}
function renderBinder(){
  const list=byId('binderList');
  const favored=new Set(save.favorites);
  let keys=binderFilter?save.keys.filter(key=>favored.has(key)):save.keys;
  if(binderCustom||binderCategory==='custom')keys=keys.filter(isCustomKey);
  else if(binderCategory==='meme')keys=keys.filter(key=>MEME_IDS.has(idFromKey(key)));
  else if(binderCategory==='acg')keys=keys.filter(key=>ACG_IDS.has(idFromKey(key)));
  else if(binderCategory==='orig')keys=keys.filter(key=>{const id=idFromKey(key);return !isCustomKey(key)&&!MEME_IDS.has(id)&&!ACG_IDS.has(id);});
  if(binderTier!==null)keys=keys.filter(key=>keyTier(key)===binderTier);
  const q=binderQuery.trim().toLowerCase();
  if(q)keys=keys.filter(key=>binderSearchText(key).includes(q));
  const sortIndex=Number(binderSortSelect.value)-1;
  const ordered=keys.slice().reverse();
  if(sortIndex>=0){
    ordered.sort((a,b)=>collectionStats(b).values[sortIndex]-collectionStats(a).values[sortIndex]);
  }
  tierFilter.classList.toggle('active',binderTier!==null);
  tierFilter.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(Number(button.dataset.tier)===binderTier)));
  byId('allTab').setAttribute('aria-pressed',String(!binderFilter&&!binderCustom&&binderCategory==='all'));
  byId('favoritesTab').setAttribute('aria-pressed',String(binderFilter));
  byId('hb-custom-tab').setAttribute('aria-pressed',String(binderCustom||binderCategory==='custom'));
  for(const [id,cat] of [['hb-orig-tab','orig'],['hb-meme-tab','meme'],['hb-acg-tab','acg']]){
    const btn=byId(id);if(btn)btn.setAttribute('aria-pressed',String(!binderFilter&&!binderCustom&&binderCategory===cat));
  }
  updateBinderCount();
  if(typeof updatePackProgress==='function')updatePackProgress();
  const pages=Math.max(1,Math.ceil(keys.length/BINDER_PAGE));binderPage=Math.min(binderPage,pages-1);
  const pager=byId('binderPager');pager.hidden=pages<=1;
  pager.innerHTML=\`<button type="button" data-page="-1" aria-label="上一页" \${binderPage?'':'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button><span><b>\${binderPage+1}</b> / \${pages}</span><button type="button" data-page="1" aria-label="下一页" \${binderPage<pages-1?'':'disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>\`;
  if(keys.length===0){
    const emptyMsg=q?(LANG==='en'?'No matching cards':'没有找到匹配的卡牌'):binderFilter?'暂无收藏':'暂无卡片';
    list.innerHTML=\`<p class="empty">\${emptyMsg}</p>\`;
    return;
  }`
  );

  patch(
    'invalidate binder search cache on custom card commit',
    `  for(const cache of [binderStats,portraitCache]){`,
    `  for(const cache of [binderStats,portraitCache,typeof binderSearchMemo!=='undefined'?binderSearchMemo:null]){
    if(!cache)continue;`
  );

  patch(
    'reset binderCategory when clicking allTab or favoritesTab',
    `byId('allTab').addEventListener('click',()=>{sfx('tick');binderFilter=false;binderCustom=false;binderPage=0;renderBinder();});
byId('favoritesTab').addEventListener('click',()=>{sfx('tick');binderFilter=true;binderCustom=false;binderPage=0;renderBinder();});`,
    `byId('allTab').addEventListener('click',()=>{sfx('tick');binderFilter=false;binderCustom=false;binderCategory='all';binderPage=0;renderBinder();});
byId('favoritesTab').addEventListener('click',()=>{sfx('tick');binderFilter=true;binderCustom=false;binderCategory='all';binderPage=0;renderBinder();});`
  );

  patch(
    'reset binderCategory when clicking hb-custom-tab',
    `byId('hb-custom-tab').addEventListener('click',()=>{sfx('tick');binderFilter=false;binderCustom=true;binderPage=0;renderBinder();});`,
    `byId('hb-custom-tab').addEventListener('click',()=>{sfx('tick');binderFilter=false;binderCustom=true;binderCategory='custom';binderPage=0;renderBinder();});`
  );

  // 4. Curated Pack & Franchise Bond Achievements in TROPHY_TRACKS + bonus pack rewards.
  patch(
    'count curated packs and franchise bonds in trophyStats',
    `  const s={cards:0,tiers:[0,0,0,0,0],attr:[0,0,0,0,0,0],famous:0,old:0,now:0,elders:0,century:0,babies:0,gifted:0,genius:0,peak:0,hex:0,total:0};
  const places=new Map(),roles=new Set(),talents=new Set(),eras=[0,0,0,0,0];
  for(const key of save.keys){
    if(isCustomKey(key))continue;
    s.cards++;`,
    `  const s={cards:0,tiers:[0,0,0,0,0],attr:[0,0,0,0,0,0],famous:0,old:0,now:0,elders:0,century:0,babies:0,gifted:0,genius:0,peak:0,hex:0,total:0,
    memeUnique:0,acgUnique:0,acgAnime:0,acgNovel:0,acgGacha:0,acgGal:0,bondYuzu:0,bondHoyo:0,bondBa:0,bondTm:0,bondKey:0};
  const places=new Map(),roles=new Set(),talents=new Set(),eras=[0,0,0,0,0];
  const uMeme=new Set(),uAcg=new Set(),uAnime=new Set(),uNovel=new Set(),uGacha=new Set(),uGal=new Set();
  const uYuzu=new Set(),uHoyo=new Set(),uBa=new Set(),uTm=new Set(),uKey=new Set();
  for(const key of save.keys){
    if(isCustomKey(key))continue;
    s.cards++;
    const cid=idFromKey(key);
    if(MEME_IDS.has(cid))uMeme.add(cid);
    if(ACG_IDS.has(cid)){
      uAcg.add(cid);
      const cat=CURATED_BY_ID.get(cid)?.[4];
      if(cat==='动漫')uAnime.add(cid);
      else if(cat==='小说')uNovel.add(cid);
      else if(cat==='二游')uGacha.add(cid);
      else if(cat==='Galgame')uGal.add(cid);
      if(BOND_YUZU.has(cid))uYuzu.add(cid);
      if(BOND_HOYO.has(cid))uHoyo.add(cid);
      if(BOND_BA.has(cid))uBa.add(cid);
      if(BOND_TM.has(cid))uTm.add(cid);
      if(BOND_KEY.has(cid))uKey.add(cid);
    }`
  );

  patch(
    'finalize curated counts in trophyStats',
    `  s.places=places.size;s.placeMax=Math.max(0,...places.values());s.eraMin=Math.min(...eras);s.roles=roles.size;s.talents=talents.size;
  return s;`,
    `  s.places=places.size;s.placeMax=Math.max(0,...places.values());s.eraMin=Math.min(...eras);s.roles=roles.size;s.talents=talents.size;
  s.memeUnique=uMeme.size;s.acgUnique=uAcg.size;s.acgAnime=uAnime.size;s.acgNovel=uNovel.size;s.acgGacha=uGacha.size;s.acgGal=uGal.size;
  s.bondYuzu=uYuzu.size;s.bondHoyo=uHoyo.size;s.bondBa=uBa.size;s.bondTm=uTm.size;s.bondKey=uKey.size;
  return s;`
  );

  const animeCount = acg.filter(c => c.category === '动漫').length;
  const novelCount = acg.filter(c => c.category === '小说').length;
  const gachaCount = acg.filter(c => c.category === '二游').length;
  const galCount = acg.filter(c => c.category === 'Galgame').length;

  patch(
    'append curated pack and franchise bond tracks to TROPHY_TRACKS',
    `  {id:'total',name:'奖杯',goal:n=>\`获得 \${n} 个奖杯\`,steps:[[20,TW],[50,TB],[90,TP],[140,TO],[190,TX]],value:s=>s.total},`,
    `  {id:'meme_col',name:'玩梗达人',reward:'meme:1',goal:n=>\`收集 \${n} 位网络迷因人物（赠迷因包）\`,steps:[[5,TW],[15,TB],[30,TP],[${memes.length},TO]],value:s=>s.memeUnique},
  {id:'acg_col',name:'二次元巡礼',reward:'acg:1',goal:n=>\`收集 \${n} 位二次元角色（赠二次元包）\`,steps:[[10,TW],[30,TB],[60,TP],[${acg.length},TX]],value:s=>s.acgUnique},
  {id:'acg_anime',name:'番剧全明星',reward:'acg:1',goal:n=>\`收集 \${n} 位动漫角色（赠二次元包）\`,steps:[[5,TW],[15,TB],[${animeCount},TO]],value:s=>s.acgAnime},
  {id:'acg_novel',name:'书海行者',reward:'acg:1',goal:n=>\`收集 \${n} 位小说角色（赠二次元包）\`,steps:[[5,TW],[15,TB],[${novelCount},TO]],value:s=>s.acgNovel},
  {id:'acg_gacha',name:'抽卡指挥官',reward:'acg:1',goal:n=>\`收集 \${n} 位二游角色（赠二次元包）\`,steps:[[5,TW],[15,TB],[${gachaCount},TO]],value:s=>s.acgGacha},
  {id:'acg_gal',name:'纯爱战神',reward:'acg:1',goal:n=>\`收集 \${n} 位 Galgame 角色（赠二次元包）\`,steps:[[5,TW],[15,TB],[${galCount},TO]],value:s=>s.acgGal},
  {id:'bond_yuzu',name:'柚子社制霸',reward:'acg:1',goal:n=>\`集齐 \${n} 位柚子社角色（赠二次元包）\`,steps:[[3,TB],[6,TP],[${bonds.yuzu.length},TO]],value:s=>s.bondYuzu},
  {id:'bond_hoyo',name:'崩原铁旅人',reward:'acg:1',goal:n=>\`集齐 \${n} 位米哈游角色（赠二次元包）\`,steps:[[4,TB],[8,TP],[${bonds.hoyo.length},TO]],value:s=>s.bondHoyo},
  {id:'bond_ba',name:'基沃托斯老师',reward:'acg:1',goal:n=>\`集齐 \${n} 位碧蓝档案角色（赠二次元包）\`,steps:[[3,TB],[${bonds.ba.length},TO]],value:s=>s.bondBa},
  {id:'bond_tm',name:'型月魔术师',reward:'acg:1',goal:n=>\`集齐 \${n} 位型月角色（赠二次元包）\`,steps:[[3,TB],[${bonds.tm.length},TO]],value:s=>s.bondTm},
  {id:'bond_key',name:'泣系巡礼者',reward:'acg:1',goal:n=>\`集齐 \${n} 位 Key 社角色（赠二次元包）\`,steps:[[2,TB],[${bonds.key.length},TO]],value:s=>s.bondKey},
  {id:'total',name:'奖杯',goal:n=>\`获得 \${n} 个奖杯\`,steps:[[20,TW],[50,TB],[90,TP],[140,TO],[190,TX]],value:s=>s.total},`
  );

  patch(
    'grant bonus pack when unlocking rewarded trophy step',
    `      if(!quiet){for(let step=seen;step<s.reached;step++){const tier=stepGrade(s.track,step),before=save.level.lv;gainExp(tier);if(save.level.lv>before)trophyUpgradePending=true;dockCharges.push(chargeItem(tier,'dock','奖杯'));}bannerQueue.push({track:s.track,level:s.reached-1});}`,
    `      if(!quiet){let granted=false;for(let step=seen;step<s.reached;step++){const tier=stepGrade(s.track,step),before=save.level.lv;gainExp(tier);if(save.level.lv>before)trophyUpgradePending=true;dockCharges.push(chargeItem(tier,'dock','奖杯'));if(s.track.reward){save.packs[s.track.reward]=(save.packs[s.track.reward]||0)+1;granted=true;}}if(granted&&typeof renderTray==='function')renderTray();bannerQueue.push({track:s.track,level:s.reached-1});}`
  );

  // 5. Mount binder tabs, search input, pack progress strip & missing-card catalog dialog.
  patch(
    'mount binder search, pack tabs, and catalog progress dialog',
    `shareButton.insertAdjacentHTML('afterend','<button type="button" id="hb-edit-card" class="share-button" hidden>编辑</button><button type="button" id="hb-share-card" class="share-button" hidden>分享自制卡代码</button>');`,
    `shareButton.insertAdjacentHTML('afterend','<button type="button" id="hb-edit-card" class="share-button" hidden>编辑</button><button type="button" id="hb-share-card" class="share-button" hidden>分享自制卡代码</button>');
Object.assign(I18N.en.words,{
  '原版':'Original','迷因':'Memes','玩梗达人':'Meme Collector','二次元巡礼':'ACG Explorer',
  '番剧全明星':'Anime All-Stars','书海行者':'Novel Voyager','抽卡指挥官':'Gacha Commander',
  '纯爱战神':'Galgame Devotee','柚子社制霸':'Yuzusoft Fan','崩原铁旅人':'HoYoverse Traveler',
  '基沃托斯老师':'Kivotos Sensei','型月魔术师':'Type-Moon Mage','泣系巡礼者':'Key Story Seeker',
});
function mountBinderTools(){
  const tabs=byId('allTab')?.parentElement;
  const controls=document.querySelector('#binderView .binder-controls');
  if(!tabs||!controls||byId('hb-orig-tab'))return;
  byId('allTab').insertAdjacentHTML('afterend',
    '<button type="button" id="hb-orig-tab" aria-pressed="false">原版</button>' +
    '<button type="button" id="hb-meme-tab" aria-pressed="false">迷因</button>' +
    '<button type="button" id="hb-acg-tab" aria-pressed="false">二次元</button>');
  for(const [id,cat] of [['hb-orig-tab','orig'],['hb-meme-tab','meme'],['hb-acg-tab','acg']]){
    byId(id).addEventListener('click',()=>{sfx('tick');binderFilter=false;binderCustom=false;binderCategory=cat;binderPage=0;renderBinder();});
  }
  controls.insertAdjacentHTML('afterend',
    '<div id="hb-binder-tools" class="hb-binder-tools" translate="no">' +
      '<div class="hb-search-row">' +
        '<input type="search" id="hb-binder-query" class="hb-search-input" autocomplete="off" spellcheck="false">' +
        '<button type="button" id="hb-binder-clear" class="hb-search-clear" hidden aria-label="清除搜索">×</button>' +
      '</div>' +
      '<div class="hb-pack-progress" id="hb-pack-progress"></div>' +
    '</div>');
  const input=byId('hb-binder-query'),clearBtn=byId('hb-binder-clear');
  const syncPlaceholder=()=>{
    const en=LANG==='en';
    input.placeholder=en?'Search name, work, bio…':'搜索角色名 / 作品 / 简介…';
    clearBtn.setAttribute('aria-label',en?'Clear search':'清除搜索');
  };
  syncPlaceholder();
  document.addEventListener('langchange',()=>{syncPlaceholder();updatePackProgress();});
  input.addEventListener('input',()=>{
    binderQuery=input.value;
    clearBtn.hidden=!binderQuery;
    binderPage=0;
    renderBinder();
  });
  clearBtn.addEventListener('click',()=>{
    binderQuery='';input.value='';clearBtn.hidden=true;binderPage=0;renderBinder();input.focus();
  });
}
function ownedCuratedMap(){
  const owned=new Map();
  for(const key of save.keys){
    if(isCustomKey(key))continue;
    const id=idFromKey(key);
    if(CURATED_BY_ID.has(id)&&!owned.has(id))owned.set(id,key);
  }
  return owned;
}
function updatePackProgress(){
  const host=byId('hb-pack-progress');
  if(!host)return;
  const owned=ownedCuratedMap();
  const memeTotal=MEME_IDS.size,acgTotal=ACG_IDS.size;
  let memeOwned=0,acgOwned=0;
  for(const id of owned.keys()){
    if(MEME_IDS.has(id))memeOwned++;
    else if(ACG_IDS.has(id))acgOwned++;
  }
  const en=LANG==='en';
  const pill=(kind,label,got,total)=>{
    const pct=total?Math.round(got*100/total):0;
    return \`<button type="button" class="hb-progress-pill" data-catalog="\${kind}">` +
      `<span class="hb-progress-head"><b>\${label}</b><em>\${got} / \${total}</em></span>` +
      `<span class="hb-progress-bar"><i style="width:\${pct}%"></i></span></button>\`;
  };
  host.innerHTML=pill('meme',en?'Meme Dex':'迷因收集',memeOwned,memeTotal)+pill('acg',en?'ACG Dex':'二次元收集',acgOwned,acgTotal);
  host.querySelectorAll('[data-catalog]').forEach(btn=>btn.addEventListener('click',()=>{sfx('tick');openCatalogModal(btn.dataset.catalog);}));
}
function openCatalogModal(kind){
  const en=LANG==='en';
  const allEntries=CURATED_CATALOG.filter(e=>e[1]===kind);
  const owned=ownedCuratedMap();
  let sub='all',missingOnly=false,revealNames=false;
  const cats=kind==='acg'?['all','动漫','小说','二游','Galgame']:['all'];
  const catLabel=c=>c==='all'?(en?'All':'全部'):en?({动漫:'Anime',小说:'Novel',二游:'Gacha',Galgame:'Galgame'}[c]||c):c;
  const title=kind==='acg'?(en?'ACG Pack Collection':'二次元包收集进度'):(en?'Meme Pack Collection':'网络迷因包收集进度');
  const gotTotal=allEntries.filter(e=>owned.has(e[0])).length;
  const pctTotal=allEntries.length?Math.round(gotTotal*100/allEntries.length):0;
  openDialog(title,\`<div class="hb-panel hb-catalog" translate="no">
    <div class="hb-catalog-summary">
      <span>\${en?'Collected':'已收录'} <b>\${gotTotal}</b> / \${allEntries.length} (\${pctTotal}%)</span>
      <span class="hb-progress-bar"><i style="width:\${pctTotal}%"></i></span>
    </div>
    \${cats.length>1?\`<div class="hb-actions hb-catalog-cats">\${cats.map(c=>\`<button type="button" class="hb-button" data-cat="\${c}" aria-pressed="\${c==='all'}">\${catLabel(c)}</button>\`).join('')}</div>\`:''}
    <div class="hb-catalog-toggles">
      <label class="hb-check"><input type="checkbox" id="hb-cat-missing"> <span>\${en?'Missing only':'仅看未收录'}</span></label>
      <label class="hb-check"><input type="checkbox" id="hb-cat-reveal"> <span>\${en?'Reveal missing names':'显示未收录名字提示'}</span></label>
    </div>
    <div class="hb-catalog-grid" id="hb-catalog-grid"></div>
    <div class="hb-actions"><button type="button" class="hb-button" id="hb-cat-close">\${en?'Close':'关闭'}</button></div>
  </div>\`);
  const grid=byId('hb-catalog-grid');
  function paint(){
    let rows=sub==='all'?allEntries:allEntries.filter(e=>e[4]===sub);
    if(missingOnly)rows=rows.filter(e=>!owned.has(e[0]));
    rows=rows.slice().sort((a,b)=>(owned.has(b[0])-owned.has(a[0]))||(b[6]-a[6])||a[2].localeCompare(b[2],'zh-CN'));
    if(!rows.length){
      grid.innerHTML=\`<p class="empty">\${missingOnly?(en?'All collected!':'本分类已全部集齐！'):(en?'No entries':'暂无条目')}</p>\`;
      return;
    }
    grid.innerHTML=rows.map(e=>{
      const [id,,zhName,enName,cat,work,tier]=e;
      const key=owned.get(id);
      const grade=RARITIES[tier].key;
      const displayName=en?enName:zhName;
      const hint=kind==='acg'?(work||catLabel(cat)):(en?'Internet Meme':'网络迷因');
      if(key){
        return \`<button type="button" class="hb-cat-item owned" data-open-key="\${key}"><span class="rarity \${grade}">\${grade}</span><b>\${safe(displayName)}</b><small>\${safe(hint)}</small></button>\`;
      }
      return \`<div class="hb-cat-item missing"><span class="rarity \${grade}">\${grade}</span><b>\${revealNames?safe(displayName):'???'}</b><small>\${safe(hint)}</small></div>\`;
    }).join('');
    grid.querySelectorAll('[data-open-key]').forEach(btn=>btn.addEventListener('click',()=>{
      const key=btn.dataset.openKey;
      closeDialog();
      renderPerson(loadCollectedPerson(key),'binder');
    }));
  }
  dialog.querySelectorAll('.hb-catalog-cats [data-cat]').forEach(btn=>btn.addEventListener('click',()=>{
    sub=btn.dataset.cat;
    dialog.querySelectorAll('.hb-catalog-cats [data-cat]').forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
    paint();
  }));
  byId('hb-cat-missing').addEventListener('change',e=>{missingOnly=e.target.checked;paint();});
  byId('hb-cat-reveal').addEventListener('change',e=>{revealNames=e.target.checked;paint();});
  byId('hb-cat-close').addEventListener('click',closeDialog);
  paint();
}
const COMP_GIFT_ID='comp-261204';
const COMP_GIFT_PACKS=[['meme:1',3],['acg:1',3]];
function claimCompensation(){
  if(save.freeUsed.includes(COMP_GIFT_ID))return false;
  const prevFree=save.freeUsed.slice();
  const prevPacks={...save.packs};
  save.freeUsed.push(COMP_GIFT_ID);
  for(const [packKey,n] of COMP_GIFT_PACKS){
    save.packs[packKey]=(save.packs[packKey]??0)+n;
  }
  if(!storeSave()){
    save.freeUsed=prevFree;
    save.packs=prevPacks;
    return false;
  }
  try{sfx('claim');}catch{}
  if(typeof renderTray==='function')renderTray();
  if(typeof renderPile==='function')renderPile();
  if(typeof updateMarketDot==='function')updateMarketDot();
  return true;
}
function mountCompensationBanner(){
  const anchor=byId('trayWrap');
  if(!anchor||byId('hb-comp-gift')||save.freeUsed.includes(COMP_GIFT_ID))return;
  anchor.insertAdjacentHTML('beforebegin',
    '<div id="hb-comp-gift" class="hb-comp-gift" translate="no">' +
      '<span class="hb-comp-text" id="hb-comp-text"></span>' +
      '<button type="button" class="hb-comp-btn" id="hb-comp-claim"></button>' +
    '</div>');
  const box=byId('hb-comp-gift'),text=byId('hb-comp-text'),btn=byId('hb-comp-claim');
  const paintComp=()=>{
    const en=LANG==='en';
    if(box.dataset.done==='1'){
      text.textContent=en?'Claimed! +3 Meme Packs & +3 ACG Packs':'已领取！网络迷因包 ×3 + 二次元包 ×3 已入包';
      return;
    }
    text.textContent=en?'🎁 Update Gift: 3× Meme + 3× ACG Packs':'🎁 卡池优化补偿：网络迷因包 ×3 + 二次元包 ×3';
    btn.textContent=en?'Claim':'一键领取';
  };
  paintComp();
  document.addEventListener('langchange',paintComp);
  btn.addEventListener('click',()=>{
    if(!claimCompensation())return;
    box.dataset.done='1';
    btn.hidden=true;
    paintComp();
    setTimeout(()=>{box.hidden=true;},2200);
  });
}
mountBinderTools();
mountCompensationBanner();`
  );

  return html;
}
