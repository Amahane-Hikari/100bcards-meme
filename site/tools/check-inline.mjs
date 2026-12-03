import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {Script} from 'node:vm';

const page=new URL('../index.html',import.meta.url);
const html=readFileSync(page,'utf8');
const blocks=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
const inline=blocks.filter(([,attrs])=>!/\bsrc\s*=/i.test(attrs));
assert.equal(inline.length,1,'Expected exactly one inline script');
const [,,body]=inline[0];
const lineOffset=html.slice(0,inline[0].index).split('\n').length-1;
new Script(body,{filename:'site/index.html',lineOffset});

const head=html.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1];
assert.ok(head,'Missing document head');
const references=[
  ['ext/ext.css',/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="\.\/ext\/ext\.css"/i],
  ['ext/custom-core.js',/<script\b[^>]*\bsrc="\.\/ext\/custom-core\.js"[^>]*><\/script>/i],
  ['ext/workshop.js',/<script\b[^>]*\bsrc="\.\/ext\/workshop\.js"[^>]*\bdefer[^>]*><\/script>/i],
];
for(const [path,pattern] of references){
  assert.match(head,pattern,`Missing head reference for ${path}`);
  assert.ok(statSync(new URL(path,page)).isFile(),`Missing ${path}`);
}
assert.ok(statSync(new URL('ext/pixelate.js',page)).isFile(),'Missing pixelation module');
assert.match(head,/<link\s+rel="icon"\s+href="data:image\/svg\+xml,/i);
console.log('Inline game script parses and workshop resources are present.');
