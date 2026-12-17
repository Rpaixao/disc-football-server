const C=require('../core.js');
function run(diff,formA,formB,minutes){
  const m=C.createMatch({humans:0,timeLimit:minutes,scoreLimit:0,difficulty:diff,formA,formB});
  const st={goals:[0,0],passes:[0,0],shots:[0,0],steals:0,saves:0,feints:0,slides:0,own:[0,0],nan:false,out:0,stall:false,frames:0};
  let lastMove=0;
  for(let f=0;f<60*60*(minutes+2)&&m.phase!=='ended';f++){
    C.step(m,{});st.frames=f;
    for(const e of m.events){
      if(e.t==='goal')st.goals[e.team]++;
      if(e.t==='kick'){ if(e.power<0.5)st.passes[e.team]++; else st.shots[e.team]++; }
      if(e.t==='steal')st.steals++; if(e.t==='save')st.saves++; if(e.t==='feint')st.feints++; if(e.t==='slide')st.slides++;
    }
    m.events.length=0;
    if(m.owner)st.own[m.owner.team]++;
    const b=m.ball;
    if(!isFinite(b.x)||!isFinite(b.y))st.nan=true;
    if(Math.abs(b.x)>700||Math.abs(b.y)>360)st.out++;
    for(const p of m.players){ if(!isFinite(p.x)||Math.abs(p.x)>700||Math.abs(p.y)>360)st.out++; }
    if(Math.hypot(b.vx,b.vy)>0.5||m.owner||m.phase!=='play')lastMove=f;
    if(f-lastMove>900){st.stall=true;break;}
  }
  st.phase=m.phase;
  return st;
}
module.exports=run;
if(require.main===module){
 const forms=C.FORM_KEYS; let bad=0;
 for(const diff of ['easy','normal','hard']){
  let agg={goals:0,passes:0,shots:0,steals:0,saves:0,feints:0,slides:0,n:0,poss:0,fr:0};
  for(let t=0;t<8;t++){
    const a=forms[(Math.random()*4)|0],b=forms[(Math.random()*4)|0];
    const s=run(diff,a,b,3);
    agg.goals+=s.goals[0]+s.goals[1];agg.passes+=s.passes[0]+s.passes[1];agg.shots+=s.shots[0]+s.shots[1];agg.steals+=s.steals;agg.saves+=s.saves;agg.feints+=s.feints;agg.slides+=s.slides;agg.n++;agg.poss+=s.own[0]+s.own[1];agg.fr+=s.frames;
    if(s.nan||s.out||s.stall){bad++;console.log('BAD',diff,a,b,JSON.stringify(s));}
  }
  console.log(diff,'per match: goals',(agg.goals/agg.n).toFixed(1),'passes',(agg.passes/agg.n)|0,'shots',(agg.shots/agg.n)|0,'saves',(agg.saves/agg.n).toFixed(1),'steals',(agg.steals/agg.n)|0,'feints',(agg.feints/agg.n)|0,'slides',(agg.slides/agg.n)|0,'poss%',(100*agg.poss/agg.fr)|0);
 }
 console.log('bad',bad); process.exit(bad?1:0);
}
