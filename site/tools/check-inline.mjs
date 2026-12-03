import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';

const pages=['100bcards.html','site/index.html'];
const contents=pages.map(path=>readFileSync(new URL(`../../${path}`,import.meta.url)));

for(const [i,page] of pages.entries()){
  const html=contents[i].toString('utf8');
  const head=html.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1];
  assert.ok(head,`${page}: missing document head`);
  assert.ok(/<link\s+rel="icon"\s+href="data:image\/svg\+xml,/i.test(head),`${page}: missing inline favicon`);
  assert.ok(/<style\b[^>]*>[^<]*#hb-workshop\b/i.test(head),`${page}: missing inline workshop styles`);
  assert.ok(!html.includes('./ext/'),`${page}: found an external workshop resource path`);

  const blocks=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  assert.equal(blocks.length,3,`${page}: expected registry core, game and workshop scripts`);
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
  console.log(`${page}: inline registry, game, editor, styles and favicon verified.`);
}

assert.ok(contents[0].equals(contents[1]),'Offline and deployment pages must be byte-identical');
