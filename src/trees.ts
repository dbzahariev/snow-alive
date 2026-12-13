export interface TreeHit { id:number; x:number; y:number; size:number }
export function createTrees() {
  const trees: (TreeHit & {snow:number; tipSnow:number; shake:number})[]=[];
  const powder: {x:number;y:number;vx:number;vy:number;radius:number}[]=[];
  let shapes:Path2D[]|undefined;
  const levels=16;
  let snowTextures:(OffscreenCanvas|undefined)[][]=Array.from({length:4},()=>[]);
  let enabled=false, layoutWidth=-1, layoutHeight=-1, signature='', dirty=true;
  function geometry() {
    shapes=[];
    for(let tier=0;tier<3;tier++) {
      const top=-1+tier*0.23, bottom=top+0.42, half=0.2+tier*0.09;
      const path=new Path2D();path.moveTo(0,top);path.lineTo(half,bottom);path.quadraticCurveTo(0,bottom+0.04,-half,bottom);path.closePath();shapes.push(path);
    }
  }
  function snowTexture(tier:number,level:number):OffscreenCanvas {
    const cached=snowTextures[tier][level];if(cached)return cached;
    const amount=level/levels, depth=tier===3?0.19:0.42;
    const half=tier===3?depth*0.2/0.42:0.2+tier*0.09;
    const thick=amount*(tier===3?0.09:0.065), inset=0.014+amount*0.018;
    // The inner boundary overlaps the actual green slopes. The outer boundary
    // follows the same slopes with rounded, uneven pillows all the way to tips.
    const cap=new Path2D();cap.moveTo(0,-thick*0.65);
    cap.quadraticCurveTo(-thick*0.45,-thick*0.8,-thick*0.65,0);
    let x=-thick*0.65,y=0;
    for(let i=1;i<=5;i++) {
      const nx=-half*i/5-thick*0.25,ny=depth*i/5;
      cap.quadraticCurveTo((x+nx)/2-thick*(i%2?0.8:1.05),(y+ny)/2-thick*0.2,nx,ny);x=nx;y=ny;
    }
    cap.quadraticCurveTo(-half-thick*0.7,depth+thick*0.5,-half+inset,depth+0.012);
    cap.lineTo(0,depth*0.22+thick*0.25);
    cap.lineTo(half-inset,depth+0.012);
    cap.quadraticCurveTo(half+thick*0.7,depth+thick*0.5,half+thick*0.25,depth);
    x=half+thick*0.25;y=depth;
    for(let i=4;i>=0;i--) {
      const nx=half*i/5+thick*0.25,ny=depth*i/5;
      cap.quadraticCurveTo((x+nx)/2+thick*(i%2?1.05:0.8),(y+ny)/2-thick*0.2,nx,ny);x=nx;y=ny;
    }
    cap.quadraticCurveTo(thick*0.45,-thick*0.8,0,-thick*0.65);cap.closePath();
    const image=new OffscreenCanvas(192,128),paint=image.getContext('2d')!;
    paint.setTransform(200,0,0,200,96,16);
    const shade=paint.createLinearGradient(0,-thick,0,depth+thick*0.5);
    shade.addColorStop(0,'#fff');shade.addColorStop(0.65,'#f4faff');
    shade.addColorStop(0.88,'#dbeaf6');shade.addColorStop(1,'#abc3d5');
    paint.fillStyle=shade;paint.fill(cap);snowTextures[tier][level]=image;return image;
  }
  function drawSnow(ctx:OffscreenCanvasRenderingContext2D,tier:number,amount:number):void {
    const position=Math.min(levels,Math.max(0,amount)*levels),lower=Math.floor(position),blend=position-lower;
    ctx.save();ctx.translate(0,tier===3?-1:-1+tier*0.23);
    // Crossfade fixed contour levels: growth changes thickness, never the slope
    // coordinates or their attachment to the tree. No per-frame path generation.
    if(lower>0){ctx.globalAlpha=1-blend;ctx.drawImage(snowTexture(tier,lower),-0.48,-0.08,0.96,0.64);}
    if(blend>0){ctx.globalAlpha=blend;ctx.drawImage(snowTexture(tier,lower+1),-0.48,-0.08,0.96,0.64);}
    ctx.restore();
  }
  return {
    enable(value:boolean) {enabled=value; if(!value) {powder.length=0;trees.forEach(t=>{t.snow=0;t.tipSnow=0;t.shake=0;});} signature='';dirty=true;},
    layout(width:number,height:number,trailCenter:number,ground:(x:number)=>number) {
      if(!enabled)return;
      if(width!==layoutWidth || height!==layoutHeight) {
        layoutWidth=width;layoutHeight=height;dirty=true;
        const previous=new Map(trees.map(t=>[t.id,t]));trees.length=0;
        const count=Math.min(6,Math.floor(width/130));
        for(let id=0;id<count;id++) {
          const size=Math.min(58+(id%3)*8,width*0.18), x=width*(id+0.5)/count;
          if(Math.abs(x-width*trailCenter)<width*0.075+size*0.4) continue;
          trees.push({id,x,y:height,size,snow:previous.get(id)?.snow??0,tipSnow:previous.get(id)?.tipSnow??0,shake:0});
        }
      }
      for(const tree of trees) { const y=Math.round(height-ground(tree.x)); if(y!==tree.y) {tree.y=y;dirty=true;} }
    },
    hits(publish:(trees:TreeHit[])=>void) {
      if(!dirty)return;dirty=false;
      const next=enabled?trees.map(({id,x,y,size})=>({id,x,y,size})):[];
      const key=JSON.stringify(next);
      // Publish only pixel-level geometry changes, never on every animation frame.
      if(key!==signature) {signature=key;publish(next);}
    },
    land(previous:number,bottom:number,x:number,radius:number,rate:number) {
      if(!enabled)return false;
      for(const tree of trees) {
        if(tree.shake>0)continue;
        const tipY=tree.y-tree.size-tree.tipSnow*tree.size*0.0585;
        if(previous<=tipY && bottom>=tipY && Math.abs(x-tree.x)<tree.size*0.11) {
          tree.tipSnow+=(1-tree.tipSnow)*(1-Math.pow(0.96,rate*(0.6+radius*0.2)));
          return true;
        }
        for(let tier=0;tier<3;tier++) {
          const y=tree.y+(-0.58+tier*0.23)*tree.size;
          if(previous<=y && bottom>=y && Math.abs(x-tree.x)<(0.2+tier*0.09)*tree.size) {
            tree.snow+= (3-tree.snow)*(1-Math.pow(0.96,rate*(0.6+radius*0.2)/3));
            return true;
          }
        }
      }
      return false;
    },
    shake(id:number,fraction=1,wind=0) {
      const tree=trees.find(t=>t.id===id);
      if(!enabled || !tree || tree.shake>0)return;
      const pieces=(tree.snow>0.001?12:0)+(tree.tipSnow>0.001?2:0);
      if(powder.length+pieces>96)return;
      tree.shake=0.9;
      if(tree.snow>0.001) for(let i=0;i<12;i++) {
        const tier=i%3, side=(i/3-1.5)/1.5;
        powder.push({x:tree.x+side*(0.15+tier*0.08)*tree.size,y:tree.y+(-0.6+tier*0.23)*tree.size,
          vx:side*18+wind*100,vy:6+i%4*3,radius:1+tree.snow*fraction/3*2.4});
      }
      if(tree.tipSnow>0.001)for(const side of [-1,1])powder.push({x:tree.x+side*tree.size*0.04,
        y:tree.y-tree.size-tree.tipSnow*tree.size*0.06,vx:side*12+wind*100,vy:4,radius:1+tree.tipSnow*fraction*1.5});
      tree.snow*=1-fraction;tree.tipSnow*=1-fraction;
    },
    shed(fraction=1,wind=0){for(const tree of trees)this.shake(tree.id,fraction,wind);},
    draw(ctx:OffscreenCanvasRenderingContext2D,seconds:number,height:number,ground:(x:number)=>number,deposit:(x:number,radius:number)=>void,wind=0) {
      if(!enabled)return;
      if(!shapes)geometry();
      for(const tree of trees) {
        tree.shake=Math.max(0,tree.shake-seconds);
        const angle=(tree.shake>0?Math.sin(tree.shake*38)*0.09*tree.shake/0.9:0)+wind*0.28;
        ctx.save();ctx.translate(tree.x,tree.y);ctx.rotate(angle);ctx.scale(tree.size,tree.size);
        ctx.fillStyle='#655249';ctx.fillRect(-0.035,-0.25,0.07,0.25);
        for(let tier=2;tier>=0;tier--) {
          ctx.fillStyle=['#365e57','#2f574e','#284b44'][tier];ctx.fill(shapes![tier]);
          if(tree.snow>0.001)drawSnow(ctx,tier,tree.snow/3);
        }
        if(tree.tipSnow>0.001)drawSnow(ctx,3,tree.tipSnow);
        ctx.restore();
      }
      let write=0;
      ctx.fillStyle='#fff';
      for(const p of powder) {
        p.x+=(p.vx+wind*220)*seconds;p.y+=p.vy*seconds+90*seconds*seconds;p.vy+=180*seconds;
        if(p.x < -5 || p.x>layoutWidth+5 || p.y+p.radius>=height-ground(p.x)) {deposit(p.x,p.radius);continue;}
        ctx.beginPath();ctx.arc(p.x,p.y,p.radius,0,Math.PI*2);ctx.fill();powder[write++]=p;
      }
      powder.length=write;
    },
    inspect:()=>({enabled,trees:trees.map(t=>({...t})),powder:powder.length}),
    stop(){trees.length=0;powder.length=0;shapes=undefined;snowTextures=Array.from({length:4},()=>[]);}
  };
}
