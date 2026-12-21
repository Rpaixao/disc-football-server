// smart AI (team A) vs the legacy AI (team B), sides alternate. Usage: node tests/bench.js [matches] [difficulty]
const C=require('../core.js');
const N=+process.argv[2]||16, diff=process.argv[3]||'hard';
let g=[0,0],sh=[0,0],pos=[0,0],w=[0,0,0],steals=[0,0];
for(let t=0;t<N;t++){
  const smartTeam=t%2, forms=C.FORM_KEYS, f=forms[(t>>1)%forms.length];
  const m=C.createMatch({humans:0,timeLimit:3,scoreLimit:0,difficulty:diff,formA:f,formB:f});
  m.legacy[1-smartTeam]=true;
  for(let i=0;i<60*60*5&&m.phase!=='ended';i++){
    C.step(m,{});
    for(const e of m.events){ if(e.t==='goal')g[e.team===smartTeam?0:1]++; if(e.t==='kick'&&e.kind==='shot')sh[e.team===smartTeam?0:1]++; if(e.t==='steal')steals[e.team===smartTeam?0:1]++; }
    m.events.length=0; if(m.owner)pos[m.owner.team===smartTeam?0:1]++;
  }
  const a=m.score[smartTeam],b=m.score[1-smartTeam]; w[a>b?0:a<b?2:1]++;
}
console.log(`smart vs legacy (${diff}, ${N} matches): W/D/L ${w.join('/')}  goals ${g[0]}-${g[1]}  shots ${sh[0]}-${sh[1]}  steals ${steals[0]}-${steals[1]}  possession ${(100*pos[0]/(pos[0]+pos[1]))|0}%`);
