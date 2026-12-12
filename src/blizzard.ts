// Animation-time state machine: hidden tabs and long stalls never advance phases.
export function createBlizzard() {
  const durations=[2.5,3.5,6,2.5];
  let phase=-1, time=0, cycles=0;
  const dust:{x:number;y:number;vx:number;vy:number;life:number}[]=[];
  let emission=0;
  const smooth=(x:number)=>x*x*(3-2*x);
  return {
    start(){if(phase>=0)return false;phase=0;time=0;cycles++;return true;},
    step(seconds:number){
      const previous=phase;
      if(phase>=0){time+=seconds;if(time>=durations[phase]-1e-8){time=Math.max(0,time-durations[phase]);phase++;if(phase===4){phase=-1;time=0;}}}
      const strength=phase<0?0:phase===0?smooth(time/durations[0]):phase===3?1-smooth(time/durations[3]):1;
      const ramp=smooth(Math.min(1,time/0.6));
      const wind=phase<0?0:phase===0?strength*0.65:
        phase===1?0.65+ramp*(0.9+0.18*Math.sin(time*8)):
        phase===2?1.55*(1-ramp)+(1.05+0.22*Math.sin(time*5))*ramp:strength*0.85;
      const fallScale=phase<0?1:phase===0?1-strength*0.4:
        phase===1?0.6-ramp*0.48:phase===2?0.38:1-strength*0.62;
      return {active:phase>=0,phase,strength:wind,fallScale,shed:previous===0&&phase===1,
        erosion:previous===2&&phase===3?1:phase===2?Math.min(1,seconds/Math.max(seconds,durations[2]-time+seconds)):0,ended:previous>=0&&phase<0};
    },
    emit(x:number,y:number,amount:number){
      emission+=amount;
      if(dust.length>=96 || emission<0.08)return;
      emission=0;dust.push({x,y,vx:100+(dust.length%7)*15,vy:-15-(dust.length%4)*5,life:1.6});
    },
    draw(ctx:OffscreenCanvasRenderingContext2D,seconds:number,width:number,strength:number){
      let write=0;ctx.fillStyle='#fff';
      for(const p of dust){p.life-=seconds;p.x+=(p.vx+strength*180)*seconds;p.y+=p.vy*seconds;p.vy+=12*seconds;
        if(p.life<=0||p.x>width+5)continue;
        ctx.globalAlpha=Math.min(0.65,p.life);ctx.beginPath();ctx.arc(p.x,p.y,1.4,0,Math.PI*2);ctx.fill();dust[write++]=p;}
      dust.length=write;ctx.globalAlpha=1;
    },
    active:()=>phase>=0,
    status:()=>phase<0?undefined:({stage:phase+1,remaining:Math.max(0,durations[phase]-time),duration:durations[phase],progress:Math.min(1,time/durations[phase])}),
    inspect:()=>({active:phase>=0,phase,time,cycles,dust:dust.length}),
    stop(){phase=-1;time=0;dust.length=0;emission=0;}
  };
}
