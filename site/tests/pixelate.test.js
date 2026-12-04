import test from 'node:test';
import assert from 'node:assert/strict';
import {boxDownsample,pixelate,WIDTH,HEIGHT} from '../ext/pixelate.js';

test('produces deterministic 84 × 44 output with a bounded palette in either dither mode',()=>{
  const width=119,height=77;
  const input=new Uint8ClampedArray(width*height*4);
  for(let i=0;i<width*height;i++)input.set([i%256,(i*53)%256,(i*79)%251,255],4*i);
  for(const dither of [false,true]){
    const output=pixelate(input,width,height,{colors:8,dither});
    assert.equal(WIDTH,84);
    assert.equal(HEIGHT,44);
    assert.equal(output.length,84*44*4);
    assert.deepEqual(output,pixelate(input,width,height,{colors:8,dither}));
    const palette=new Set();
    for(let i=0;i<output.length;i+=4)palette.add(output.subarray(i,i+3).join(','));
    assert.ok(palette.size<=8);
    assert.ok(palette.size>1);
  }
});

test('keeps a pure color uniform, including with ordered dithering',()=>{
  const input=new Uint8ClampedArray([32,128,221,255,32,128,221,255]);
  const output=pixelate(input,2,1,{contrast:0,saturation:0,dither:true});
  for(let i=0;i<output.length;i+=4)assert.deepEqual(output.subarray(i,i+4),input.subarray(0,4));
});

test('keeps transparent pixels transparent without contaminating opaque neighbors',()=>{
  const input=new Uint8ClampedArray([220,10,16,127,12,150,200,255]);
  const output=pixelate(input,2,1,{contrast:0,saturation:0});
  assert.deepEqual([...output.slice(0,4)],[0,0,0,0]);
  assert.deepEqual([...output.slice(42*4,43*4)],[12,150,200,255]);
  assert.deepEqual(pixelate(input.subarray(0,4),1,1),new Uint8ClampedArray(output.length));
  assert.deepEqual([...boxDownsample(input,2,1,1,1)],[12,150,200,128]);
});

test('box downsampling averages checkerboard pixels and fractional coverage',()=>{
  const black=[0,0,0,255],white=[255,255,255,255];
  const checker=new Uint8ClampedArray([...black,...white,...white,...black]);
  assert.deepEqual([...boxDownsample(checker,2,2,1,1)],[128,128,128,255]);
  const stripe=new Uint8ClampedArray([...black,...white,...black]);
  assert.deepEqual([...boxDownsample(stripe,3,1,2,1)],[85,85,85,255,85,85,85,255]);
});
