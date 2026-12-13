// Weather advances only on rendered animation time; no timers or thread messages.
export function createWeather(random?:()=>number) {
  let seed:number|undefined;
  const roll=random??(()=>{
    // Lazy, independent PRNG: the default OFF mode consumes no particle randomness.
    if(seed===undefined)seed=Math.floor(Math.random()*4294967296);
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;
  });
  let enabled=false,stage=0,time=0,duration=0,phaseTime=0,ramp=0,frequency=1,wind=0,from=0,target=0,shed=false,cycles=0;
  function enter(next:number){
    stage=next;time=0;phaseTime=0;ramp=0;from=wind;shed=false;
    const ranges=[[20,40],[10,25],[3,6]];
    duration=ranges[stage][0]+roll()*(ranges[stage][1]-ranges[stage][0]);
    const direction=roll()<0.5?-1:1;
    target=stage===0?direction*0.025:direction*(stage===1?0.22+roll()*0.1:0.65+roll()*0.15);
    cycles++;
  }
  return {
    enable(value:boolean){if(value===enabled)return;enabled=value;if(value)enter(0);else{wind=0;time=0;phaseTime=0;ramp=0;stage=0;duration=0;}},
    reset(){wind=0;if(enabled)enter(0);},
    step(seconds:number,multiplier=1){
      if(!enabled)return {wind:0,fallScale:1,shed:false};
      frequency=Number.isFinite(multiplier)?Math.max(1,multiplier):1;
      const rate=stage===2?1:frequency;
      time+=seconds;phaseTime+=seconds*rate;
      // Keep wind animation in real seconds. Only the calm/moderate phase clock
      // accelerates; changing the slider never jumps the wind or restarts a phase.
      ramp=Math.min(1,ramp+seconds/Math.min(2,duration/rate/2));
      if(phaseTime>=duration){enter((stage+1)%3);}
      const p=ramp,blend=p*p*(3-2*p);
      // Small, continuous fluctuations leave phase and direction clearly readable.
      wind=from+(target-from)*blend+Math.sin(time*2.1)*Math.abs(target)*0.07*blend;
      const release=stage===2 && !shed && time>=1.8;
      if(release)shed=true;
      return {wind,fallScale:1-Math.min(0.35,Math.abs(wind)*0.45),shed:release};
    },
    windy:()=>enabled && stage!==0,
    inspect:()=>({enabled,stage,time,duration:duration/(stage===2?1:frequency),phaseTime,wind,target,cycles})
  };
}
