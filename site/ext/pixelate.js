export const WIDTH=84, HEIGHT=44;
const BAYER=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
const clamp=(value,low,high)=>Math.min(high,Math.max(low,value));
const LINEAR=Array.from({length:256},(_,i)=>{
  const value=i/255;
  return value<=.04045?value/12.92:((value+.055)/1.055)**2.4;
});
const srgb=value=>Math.round(255*(value<=.0031308?12.92*value:1.055*value**(1/2.4)-.055));

export function boxDownsample(rgba,width,height,outWidth=WIDTH,outHeight=HEIGHT){
  if(![width,height,outWidth,outHeight].every(n=>Number.isSafeInteger(n)&&n>0)||
      !(rgba instanceof Uint8ClampedArray)||rgba.length!==width*height*4){
    throw new TypeError('Invalid RGBA image dimensions');
  }
  const output=new Uint8ClampedArray(outWidth*outHeight*4);
  // Measure both axes in integer units so adjacent output cells have identical boundaries.
  for(let y=0;y<outHeight;y++){
    const top=y*height,bottom=top+height;
    for(let x=0;x<outWidth;x++){
      const left=x*width,right=left+width;
      let r=0,g=0,b=0,alpha=0;
      for(let sy=Math.floor(top/outHeight);sy<Math.ceil(bottom/outHeight);sy++){
        const dy=Math.min(bottom,(sy+1)*outHeight)-Math.max(top,sy*outHeight);
        for(let sx=Math.floor(left/outWidth);sx<Math.ceil(right/outWidth);sx++){
          const i=4*(sy*width+sx);
          if(rgba[i+3]<128)continue;
          const dx=Math.min(right,(sx+1)*outWidth)-Math.max(left,sx*outWidth);
          const weight=dx*dy*rgba[i+3];
          r+=rgba[i]*weight;g+=rgba[i+1]*weight;b+=rgba[i+2]*weight;alpha+=weight;
        }
      }
      const i=4*(y*outWidth+x),opacity=Math.round(alpha/(width*height));
      if(opacity>=128){
        output[i]=r/alpha;output[i+1]=g/alpha;output[i+2]=b/alpha;output[i+3]=opacity;
      }
    }
  }
  return output;
}

function centroid(points){
  let r=0,g=0,b=0;
  for(const p of points){r+=p[0];g+=p[1];b+=p[2];}
  return [r/points.length,g/points.length,b/points.length];
}

function colorBox(points){
  const min=[1,1,1],max=[0,0,0];
  for(const p of points)for(let c=0;c<3;c++){
    min[c]=Math.min(min[c],p[c]);max[c]=Math.max(max[c],p[c]);
  }
  const spread=max.map((v,i)=>v-min[i]),axis=spread.indexOf(Math.max(...spread));
  return {points,axis,priority:spread[axis]*points.length};
}

const distance=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;

function closest(point,palette){
  let index=0,best=Infinity,second=-1,next=Infinity;
  for(let i=0;i<palette.length;i++){
    const d=distance(point,palette[i]);
    if(d<best){second=index;next=best;index=i;best=d;}
    else if(d<next){second=i;next=d;}
  }
  return [index,next===Infinity?-1:second];
}

function buildPalette(points,size){
  const boxes=[colorBox(points)];
  while(boxes.length<size){
    boxes.sort((a,b)=>b.priority-a.priority);
    const box=boxes.shift();
    if(box.priority===0){boxes.unshift(box);break;}
    const {points,axis}=box;
    const ordered=points.slice().sort((a,b)=>a[axis]-b[axis]);
    const mid=Math.floor(ordered.length/2);
    boxes.push(colorBox(ordered.slice(0,mid)),colorBox(ordered.slice(mid)));
  }
  let palette=boxes.map(box=>centroid(box.points));
  // Linear RGB keeps the centroid in light-intensity space and has an inexpensive inverse.
  for(let round=0;round<3;round++){
    const groups=palette.map(()=>[]);
    for(const p of points)groups[closest(p,palette)[0]].push(p);
    palette=palette.map((color,i)=>groups[i].length?centroid(groups[i]):color);
  }
  return palette;
}

export function pixelate(rgba,width,height,{colors=24,dither=false,contrast=.1,saturation=.1}={}){
  if(!Number.isInteger(colors)||colors<1||colors>32||![contrast,saturation].every(Number.isFinite)){
    throw new RangeError('Invalid pixelation options');
  }
  const output=boxDownsample(rgba,width,height),pixels=new Array(WIDTH*HEIGHT),points=[];
  for(let i=0;i<pixels.length;i++){
    const offset=4*i;
    if(!output[offset+3])continue;
    const [r,g,b]=output.subarray(offset,offset+3);
    const luma=.2126*r+.7152*g+.0722*b;
    const color=[r,g,b].map(v=>{
      const adjusted=((v-luma)*(1+saturation)+luma-127.5)*(1+contrast)+127.5;
      return LINEAR[clamp(Math.round(adjusted),0,255)];
    });
    pixels[i]=color;points.push(color);
  }
  if(!points.length)return output;
  const palette=buildPalette(points,colors),encoded=palette.map(color=>color.map(srgb));
  for(let i=0;i<pixels.length;i++){
    const color=pixels[i];
    if(!color)continue;
    let [first,second]=closest(color,palette);
    if(dither&&second!==-1){
      const a=palette[first],b=palette[second],span=distance(a,b);
      const mix=span&&a.reduce((sum,v,c)=>sum+(color[c]-v)*(b[c]-v),0)/span;
      if(mix>(BAYER[(Math.floor(i/WIDTH)%4)*4+i%WIDTH%4]+.5)/16)first=second;
    }
    output.set(encoded[first],4*i);
  }
  return output;
}

if(typeof window!=='undefined')window.HBPixelate=Object.freeze({pixelate,boxDownsample,WIDTH,HEIGHT});
