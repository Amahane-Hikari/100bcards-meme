import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script,runInNewContext} from 'node:vm';

const pages=['100bcards.html','site/index.html'];
const contents=pages.map(path=>readFileSync(new URL(`../../${path}`,import.meta.url),'utf8'));
const manifest=/<link rel="manifest" href="\.\/manifest\.webmanifest">\n<meta name="theme-color" content="#07070d">\n/;
let registrationTag;

for(const [i,page] of pages.entries()){
  const html=contents[i];
  const head=html.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1];
  assert.ok(head,`${page}: missing document head`);
  assert.ok(/<link\s+rel="icon"\s+href="data:image\/svg\+xml,/i.test(head),`${page}: missing inline favicon`);
  assert.ok(/<style\b[^>]*>[^<]*#hb-workshop\b/i.test(head),`${page}: missing inline workshop styles`);
  assert.ok(!html.includes('./ext/'),`${page}: found an external workshop resource path`);

  const blocks=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  assert.equal(blocks.length,i===0?4:5,`${page}: unexpected number of inline scripts`);
  for(const block of blocks){
    const [,attrs,body]=block;
    assert.equal(attrs.trim(),'',`${page}: expected an inline classic script`);
    const lineOffset=html.slice(0,block.index).split('\n').length-1;
    new Script(body,{filename:page,lineOffset});
  }
  assert.match(blocks[0][2],/HBCustomCore/);
  assert.match(blocks[1][2],/window\.HB=Object\.freeze/);
  assert.match(blocks[2][2],/function pixelate\(/);
  assert.match(blocks[2][2],/const HB = window\.HB/);
  assert.match(blocks[3][2],/100b-auth-v1/);
  if(i===1){
    assert.match(head,manifest);
    const [tag,,registration]=blocks[4];
    registrationTag=tag+'\n';
    const calls=[];
    const serviceWorker={register:async path=>calls.push(path)};
    for(const protocol of ['file:','data:','ftp:']){
      runInNewContext(registration,{location:{protocol},navigator:{serviceWorker}});
    }
    runInNewContext(registration,{location:{protocol:'https:'},navigator:{}});
    assert.deepEqual(calls,[]);
    for(const protocol of ['http:','https:']){
      runInNewContext(registration,{location:{protocol},navigator:{serviceWorker}});
    }
    assert.deepEqual(calls,['./sw.js','./sw.js']);
  }
  console.log(`${page}: inline registry, game, editor, sync, styles and favicon verified.`);
}

assert.ok(contents[1].replace(manifest,'').replace(registrationTag,'')===contents[0],
  'Deployment page should differ from the offline game only by PWA markup and registration');
