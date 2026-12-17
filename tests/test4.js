const C=require('../core.js');
const m=C.createMatch({humans:1,timeLimit:3,scoreLimit:0,difficulty:'normal',formA:'2-2'});
let ev={},sw=0,prev=null,nan=false;
for(let f=0;f<60*60*3&&m.phase!=='ended';f++){
  const c=m.ctrl[1].p,b=m.ball;
  let dx,dy,kick=false;
  if(m.owner===c){ dx=1;dy=Math.sin(f/50)*0.6; if(f%140<3)kick=true; if(f%90===0){dx=-1;} }  // run, sometimes reverse (feint), tap pass
  else { dx=b.x-c.x; dy=b.y-c.y; kick=(f%200===0); }
  C.step(m,{1:{dx,dy,kick}});
  for(const e of m.events)ev[e.t]=(ev[e.t]||0)+1; m.events.length=0;
  if(prev&&prev!==m.ctrl[1].p)sw++; prev=m.ctrl[1].p;
  if(!isFinite(m.ball.x))nan=true;
  if(m.ctrl[1].p.role==='GK'){console.log('HUMAN ON GK!');process.exit(1);}
}
console.log('score',m.score.join('-'),'switches',sw,JSON.stringify(ev),'nan',nan);
