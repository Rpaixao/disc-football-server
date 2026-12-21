// a simple scripted "human" (team 0: one controlled player + CPU team-mates) against the smart or the legacy CPU (team 1)
const C=require('../core.js');
const N=+process.argv[2]||16, diff=process.argv[3]||'hard';
function bot(m,st){
  const c=m.ctrl[1], p=c&&c.p; if(!p)return {};
  const b=m.ball, o=m.owner, gx=640, inp={dx:0,dy:0,shoot:0,pass:0};
  st.t++;
  if(o===p){
    const gd=Math.hypot(gx-p.x,p.y); let tx=gx,ty=0;
    let near=null,nd=1e9; for(const q of m.act){ if(q.team!==1)continue; const d=Math.hypot(q.x-p.x,q.y-p.y); if(d<nd&&q.x>p.x-20){nd=d;near=q;} }
    if(near&&nd<70){ const s=Math.sign((p.y-near.y)||1); ty=p.y+s*90; tx=p.x+60; }
    const d=Math.hypot(tx-p.x,ty-p.y)||1; inp.dx=(tx-p.x)/d; inp.dy=(ty-p.y)/d;
    if(gd<250){ const clear=!m.act.some(q=>q.team===1&&Math.hypot(q.x-(p.x+gx)/2,q.y-p.y/2)<24); if(clear||gd<130){ st.shoot=14; inp.dx=(gx-p.x)/gd; inp.dy=((st.side*20)-p.y)/gd; } }
  } else {
    const tx=(o&&o.team===1)?o.x:b.x, ty=(o&&o.team===1)?o.y:b.y, d=Math.hypot(tx-p.x,ty-p.y)||1;
    inp.dx=(tx-p.x)/d; inp.dy=(ty-p.y)/d;
    if(o&&o.team===1&&d<70&&st.t%45===0){ inp.shoot=1; }
  }
  if(st.shoot>0){ inp.shoot=st.shoot>3?1:0; st.shoot--; }
  return inp;
}
let g=[0,0],w=[0,0,0];
for(const smart of [true,false]){
  let gf=0,ga=0;
  for(let t=0;t<N;t++){
    const f=C.FORM_KEYS[t%4], m=C.createMatch({humans:1,timeLimit:3,scoreLimit:0,difficulty:diff,formA:f,formB:f});
    m.legacy[1]=!smart; const st={t:0,shoot:0,side:t%2?1:-1};
    for(let i=0;i<60*60*5&&m.phase!=='ended';i++){ C.step(m,{1:bot(m,st)}); m.events.length=0; }
    gf+=m.score[0]; ga+=m.score[1];
  }
  console.log((smart?'SMART ':'LEGACY')+` CPU vs scripted human (${diff}, ${N} matches): human team ${gf} - ${ga} CPU team`);
}
