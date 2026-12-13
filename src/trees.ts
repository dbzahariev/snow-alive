export interface TreeHit { id:number; x:number; y:number; size:number }
export function createTrees() {
  const trees: (TreeHit & {snow:number; tipSnow:number; shake:number})[]=[];
  const powder: {x:number;y:number;vx:number;vy:number;radius:number}[]=[];
  let shapes:Path2D[]|undefined, caps:Path2D[]|undefined, tip:Path2D|undefined;
  let snowTextures:OffscreenCanvas[]|undefined;
  let enabled=false, layoutWidth=-1, layoutHeight=-1, signature='', dirty=true;
  function geometry() {
    shapes=[];caps=[];
    for(let tier=0;tier<3;tier++) {
      const top=-1+tier*0.23, bottom=top+0.42, half=0.2+tier*0.09;
      const path=new Path2D();path.moveTo(0,top);path.lineTo(half,bottom);path.quadraticCurveTo(0,bottom+0.04,-half,bottom);path.closePath();shapes.push(path);
      // Filled rounded mounds have ~3x the old strip's maximum depth.
      // Cache normalized paths; accumulation changes only their transform.
      const cap=new Path2D();cap.moveTo(-half*0.9,0);
      cap.quadraticCurveTo(-half*1.04,-0.045,-half*0.68,-0.08);
      cap.quadraticCurveTo(-half*0.42,-0.19,-half*0.08,-0.14);
      cap.quadraticCurveTo(half*0.24,-0.2,half*0.48,-0.1);
      cap.quadraticCurveTo(half*0.98,-0.1,half*0.9,0);
      cap.quadraticCurveTo(half*0.2,0.04,-half*0.4,0.025);
      cap.quadraticCurveTo(-half*0.85,0.045,-half*0.9,0);cap.closePath();caps.push(cap);
    }
    tip=new Path2D();tip.moveTo(-0.12,0);
    tip.quadraticCurveTo(-0.13,-0.045,-0.065,-0.08);
    tip.quadraticCurveTo(-0.025,-0.14,0.045,-0.09);
    tip.quadraticCurveTo(0.13,-0.075,0.12,0);
    tip.quadraticCurveTo(0,0.035,-0.12,0);tip.closePath();
    snowTextures=[...caps,tip].map(path=>{
      const image=new OffscreenCanvas(192,64),paint=image.getContext('2d')!;
      paint.setTransform(240,0,0,240,96,51);
      const shade=paint.createLinearGradient(0,-0.2,0,0.045);
      shade.addColorStop(0,'#fff');shade.addColorStop(0.48,'#f5faff');
      shade.addColorStop(0.78,'#dbeaf6');shade.addColorStop(1,'#abc3d5');
      paint.fillStyle=shade;paint.fill(path);return image;
    });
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
        const tipY=tree.y-tree.size-tree.tipSnow*tree.size*0.1;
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
    shake(id:number) {
      const tree=trees.find(t=>t.id===id);
      if(!enabled || !tree || tree.shake>0)return;
      const pieces=(tree.snow>0.001?12:0)+(tree.tipSnow>0.001?2:0);
      if(powder.length+pieces>96)return;
      tree.shake=0.9;
      if(tree.snow>0.001) for(let i=0;i<12;i++) {
        const tier=i%3, side=(i/3-1.5)/1.5;
        powder.push({x:tree.x+side*(0.15+tier*0.08)*tree.size,y:tree.y+(-0.6+tier*0.23)*tree.size,
          vx:side*18,vy:6+i%4*3,radius:1+tree.snow/3*2.4});
      }
      if(tree.tipSnow>0.001)for(const side of [-1,1])powder.push({x:tree.x+side*tree.size*0.04,
        y:tree.y-tree.size-tree.tipSnow*tree.size*0.06,vx:side*12,vy:4,radius:1+tree.tipSnow*1.5});
      tree.snow=0;tree.tipSnow=0;
    },
    shed(){for(const tree of trees)this.shake(tree.id);},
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
          if(tree.snow>0.001) {
            const amount=tree.snow/3;
            ctx.save();ctx.translate(0,-0.605+tier*0.23);ctx.scale(0.45+amount*0.55,amount);
            ctx.drawImage(snowTextures![tier],-0.4,-51/240,0.8,64/240);ctx.restore();
          }
        }
        if(tree.tipSnow>0.001){
          ctx.save();ctx.translate(0,-0.98);ctx.scale(0.4+tree.tipSnow*0.6,tree.tipSnow);
          ctx.drawImage(snowTextures![3],-0.4,-51/240,0.8,64/240);ctx.restore();
        }
        ctx.restore();
      }
      let write=0;
      ctx.fillStyle='#fff';
      for(const p of powder) {
        p.x+=(p.vx+wind*220)*seconds;p.y+=p.vy*seconds+90*seconds*seconds;p.vy+=180*seconds;
        if(p.x>layoutWidth+5 || p.y+p.radius>=height-ground(p.x)) {deposit(p.x,p.radius);continue;}
        ctx.beginPath();ctx.arc(p.x,p.y,p.radius,0,Math.PI*2);ctx.fill();powder[write++]=p;
      }
      powder.length=write;
    },
    inspect:()=>({enabled,trees:trees.map(t=>({...t})),powder:powder.length}),
    stop(){trees.length=0;powder.length=0;shapes=undefined;caps=undefined;tip=undefined;snowTextures=undefined;}
  };
}
