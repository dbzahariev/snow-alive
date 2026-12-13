// Weather advances only on rendered animation time; no timers or thread messages.
export function createWeather(random?:()=>number) {
  let seed:number|undefined;
  const roll=random??(()=>{
    // Lazy, independent PRNG: the default OFF mode consumes no particle randomness.
    if(seed===undefined)seed=Math.floor(Math.random()*4294967296);
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;
  });
  let enabled=false,stage=0,time=0,duration=0,wind=0,from=0,target=0,shed=false,cycles=0;
  function enter(next:number){
    stage=next;time=0;from=wind;shed=false;
    const ranges=[[20,40],[10,25],[3,6]];
    duration=ranges[stage][0]+roll()*(ranges[stage][1]-ranges[stage][0]);
    const direction=roll()<0.5?-1:1;
    target=stage===0?direction*0.025:direction*(stage===1?0.22+roll()*0.1:0.65+roll()*0.15);
    cycles++;
  }
  return {
    enable(value:boolean){if(value===enabled)return;enabled=value;if(value)enter(0);else{wind=0;time=0;stage=0;duration=0;}},
    reset(){wind=0;if(enabled)enter(0);},
    step(seconds:number){
      if(!enabled)return {wind:0,fallScale:1,shed:false};
      time+=seconds;
      if(time>=duration){enter((stage+1)%3);}
      const p=Math.min(1,time/2),blend=p*p*(3-2*p);
      // Small, continuous fluctuations leave phase and direction clearly readable.
      wind=from+(target-from)*blend+Math.sin(time*2.1)*Math.abs(target)*0.07*blend;
      const release=stage===2 && !shed && time>=1.8;
      if(release)shed=true;
      return {wind,fallScale:1-Math.min(0.35,Math.abs(wind)*0.45),shed:release};
    },
    inspect:()=>({enabled,stage,time,duration,wind,target,cycles})
  };
}
