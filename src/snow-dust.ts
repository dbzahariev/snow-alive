// Visual-only ground grains. Independent RNG and a reusable fixed pool cannot
// alter snowfall randomness, deposits, tree snow, or the user's particle count.
export function createSnowDust() {
  const capacity=96;
  type Grain={x:number;lift:number;phase:number;age:number;life:number;size:number;speed:number};
  let pool:Grain[]|undefined,sprite:OffscreenCanvas|undefined;
  let count=0,enabled=false,level=0,seed=9173,emission=0,drawn=0;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  function resources(){
    pool??=Array.from({length:capacity},()=>({x:0,lift:0,phase:0,age:0,life:0,size:0,speed:0}));
    if(!sprite){sprite=new OffscreenCanvas(8,8);const paint=sprite.getContext('2d')!;
      paint.fillStyle='#fff';paint.beginPath();paint.arc(4,4,2.4,0,Math.PI*2);paint.fill();}
  }
  return {
    enable(value:boolean){enabled=value;},
    draw(ctx:OffscreenCanvasRenderingContext2D,seconds:number,width:number,height:number,wind:number,ground:(x:number)=>number,windy=true){
      drawn=0;if(!enabled && count===0){level=0;return;}
      // Calm winds have no emission. Smooth density follows actual wind strength.
      const target=enabled && windy?Math.min(1,Math.max(0,(Math.abs(wind)-0.07)/1.1)):0;
      level+=(target-level)*(1-Math.exp(-seconds*5));
      let snow=0;for(let i=0;i<8;i++)snow+=Math.min(1,ground(width*(i+0.5)/8)/12);
      snow/=8;
      const desired=Math.floor(capacity*level*snow);
      if(enabled && windy && desired>count){
        resources();emission+=seconds*(12+level*80)*snow;
        let attempts=0;
        while(emission>=1 && count<desired && attempts++<capacity){
          emission--;const x=random()*width;if(ground(x)<0.3)continue;
          const p=pool![count++];p.x=x;p.lift=2+random()*11;p.phase=random()*Math.PI*2;
          p.age=0;p.life=0.8+random()*1.1;p.size=1.5+random()*1.5;p.speed=0.7+random()*0.6;
        }
      }else emission=0;
      let i=0;
      while(i<count){
        const p=pool![i];p.age+=seconds;
        p.x+=wind*(160+p.speed*90)*seconds;
        if(p.age>=p.life || p.x<0 || p.x>width){const last=pool![--count];pool![count]=p;pool![i]=last;continue;}
        const depth=ground(p.x),fade=Math.min(1,p.age/0.22,(p.life-p.age)/0.3);
        ctx.globalAlpha=Math.max(0,fade)*Math.min(0.42,level*0.5)*Math.min(1,depth/6);
        if(ctx.globalAlpha>0.001){
          const y=height-depth-p.lift+Math.sin(p.phase+p.age*3)*1.6;
          ctx.drawImage(sprite!,p.x-p.size/2,y-p.size/4,p.size,p.size/2);drawn++;
        }
        i++;
      }
      ctx.globalAlpha=1;
    },
    active:()=>enabled || count>0,
    inspect:()=>({enabled,count,capacity,allocated:pool?.length??0,level,drawn,sprite:!!sprite}),
    stop(){count=0;level=0;emission=0;pool=undefined;sprite=undefined;}
  };
}
