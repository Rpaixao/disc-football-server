const C=require('../core.js');
const m=C.createMatch({humans:1,timeLimit:3,scoreLimit:0,difficulty:'normal',formA:'2-2'});
let ev={},sw=0,prev=null,nan=false;
for(let f=0;f<60*60*3&&m.phase!=='ended';f++){
  const c=m.ctrl[1].p,b=m.ball;
  let dx,dy,kick=false,sprint=0,shoot=0,pass=0,lob=0,through=0,sw=0;
  if(m.owner===c){ dx=1;dy=Math.sin(f/50)*0.6; sprint=1; if(f%140<3)pass=1; if(f%331<20)shoot=1; if(f%500<8)lob=1; if(f%610<4)through=1; if(f%90===0){dx=-1;} }  // run, sometimes reverse (feint), tap pass
  else { dx=b.x-c.x; dy=b.y-c.y; shoot=(f%200<2)?1:0; pass=(f%97<2)?1:0; sprint=(f%300<150)?1:0; sw=(f%400===0)?1:0; }
  C.step(m,{1:{dx,dy,pass,shoot,lob,through,sprint,sw}});
  for(const e of m.events)ev[e.t]=(ev[e.t]||0)+1; m.events.length=0;
  if(prev&&prev!==m.ctrl[1].p)sw++; prev=m.ctrl[1].p;
  if(!isFinite(m.ball.x))nan=true;
  if(m.ctrl[1].p.role==='GK'){console.log('HUMAN ON GK!');process.exit(1);}
}
console.log('score',m.score.join('-'),'switches',sw,JSON.stringify(ev),'nan',nan);
