// Piece strength and plain-language reasons for a move: original code from the
// "Piece strength board" (no libraries, no outside data). Stockfish (js/engine.js)
// still picks and scores the moves; this only rates pieces and says why a move
// helps or hurts. The strength numbers are a hand-made guide, not engine truth.
// Chess rules, search, piece strength and move reasons. No libraries, no outside data.
// Wrapped in one function so the page and its background worker run the same code.
function makeEngine(){
// Board: 128-cell "0x88" array. Square = rank*16 + file. White pieces are positive, Black negative.
const VAL=[0,1,3,3.2,5,9,0], CP=[0,100,300,320,500,900,0], NAMES=['','pawn','knight','bishop','rook','queen','king'];
const D8=[-17,-16,-15,-1,1,15,16,17], DIR=[0,0,[-33,-31,-18,-14,14,18,31,33],[-17,-15,15,17],[-16,-1,1,16],D8,D8];
const MATE=100000, on=s=>!(s&0x88), sqn=s=>'abcdefgh'[s&7]+((s>>4)+1), sqi=t=>(t.charCodeAt(1)-49)*16+t.charCodeAt(0)-97;
const FR=m=>m&127, TO=m=>m>>7&127, PR=m=>m>>14&7, FL=m=>m>>17&3; // flags: 1 en passant, 2 castle, 3 double push
const mv=(f,t,p=0,x=0)=>f|t<<7|p<<14|x<<17;
const CM=new Uint8Array(128).fill(15); CM[0]=13;CM[4]=12;CM[7]=14;CM[112]=7;CM[116]=3;CM[119]=11;
let seed=20261228; const rnd=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed|0};
const Z1=new Int32Array(13*128).map(rnd), Z2=new Int32Array(13*128).map(rnd), ZS=[rnd(),rnd()];
const START='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function rehash(p){let a=0,b=0;for(let i=0;i<128;i++)if(on(i)&&p.b[i]){const z=(p.b[i]+6)*128+i;a^=Z1[z];b^=Z2[z]}if(p.s<0){a^=ZS[0];b^=ZS[1]}p.h1=a;p.h2=b}
function fromFen(fen){
  const [bd,s,c='-',e='-',h='0',n='1']=fen.trim().split(/\s+/), rows=(bd||'').split('/');
  if(rows.length!==8||!/^[wb]$/.test(s||''))throw Error('That is not a complete FEN position.');
  const p={b:new Int8Array(128),s:s==='w'?1:-1,c:0,e:-1,h:+h||0,n:+n||1,k:[-1,-1],u:[]};
  rows.forEach((row,i)=>{let f=0;for(const ch of row){if(/[1-8]/.test(ch)){f+=+ch;continue}
    const t=' pnbrqk'.indexOf(ch.toLowerCase());if(t<1||f>7)throw Error('That FEN has a bad row.');
    const w=ch<'a',q=(7-i)*16+f++;if(t===1&&(i===0||i===7))throw Error('That FEN has a pawn on the end row.');
    if(t===6){if(p.k[w?0:1]>=0)throw Error('That FEN has too many kings.');p.k[w?0:1]=q}p.b[q]=w?t:-t}
    if(f!==8)throw Error('That FEN has a bad row.')});
  if(p.k[0]<0||p.k[1]<0)throw Error('Both kings must be on the board.');
  const at=(q,v)=>p.b[q]===v;
  if(c.includes('K')&&at(4,6)&&at(7,4))p.c|=1;if(c.includes('Q')&&at(4,6)&&at(0,4))p.c|=2;
  if(c.includes('k')&&at(116,-6)&&at(119,-4))p.c|=4;if(c.includes('q')&&at(116,-6)&&at(112,-4))p.c|=8;
  if(/^[a-h][36]$/.test(e))p.e=sqi(e);
  if(attacked(p,p.k[p.s>0?1:0],p.s))throw Error('The side not to move is in check, so that position is not possible.');
  rehash(p);return p}
function toFen(p){let o='';for(let r=7;r>=0;r--){let g=0;for(let f=0;f<8;f++){const v=p.b[r*16+f];if(!v){g++;continue}if(g)o+=g;g=0;const c=' pnbrqk'[Math.abs(v)];o+=v>0?c.toUpperCase():c}if(g)o+=g;if(r)o+='/'}
  const c=(p.c&1?'K':'')+(p.c&2?'Q':'')+(p.c&4?'k':'')+(p.c&8?'q':'');
  return`${o} ${p.s>0?'w':'b'} ${c||'-'} ${p.e>=0?sqn(p.e):'-'} ${p.h} ${p.n}`}
function attacked(p,q,by){const b=p.b;
  for(const d of by>0?[-15,-17]:[15,17])if(on(q+d)&&b[q+d]===by)return true;
  for(const d of DIR[2])if(on(q+d)&&b[q+d]===2*by)return true;
  for(let i=0;i<8;i++){const d=D8[i],dg=d&1&&Math.abs(d)>1;let t=q+d,n=1;
    while(on(t)){const v=b[t]*by;if(v){if(v===5||v===(dg?3:4)||n===1&&v===6)return true;break}if(b[t])break;t+=d;n++}}
  return false}
const inCheck=p=>attacked(p,p.k[p.s>0?0:1],-p.s);
function gen(p,caps){const o=[],b=p.b,s=p.s;
  for(let q=0;q<120;q++){if(!on(q)){q+=7;continue}const v=b[q]*s;if(v<=0)continue;
    if(v===1){const f=16*s,last=s>0?6:1,add=(t,x)=>{if(q>>4===last)for(const k of caps?[5]:[5,2,4,3])o.push(mv(q,t,k));else o.push(mv(q,t,0,x))};
      if(!b[q+f]&&on(q+f)){if(!caps||q>>4===last)add(q+f,0);if(!caps&&q>>4===(s>0?1:6)&&!b[q+2*f])o.push(mv(q,q+2*f,0,3))}
      for(const d of[f-1,f+1]){const t=q+d;if(on(t)){if(b[t]*s<0)add(t,0);else if(t===p.e)o.push(mv(q,t,0,1))}}continue}
    for(const d of DIR[v]){let t=q+d;while(on(t)){const w=b[t]*s;if(w>0)break;if(w<0||!caps)o.push(mv(q,t));if(w<0||v===2||v===6)break;t+=d}}
    if(v===6&&!caps){const [ks,qs]=s>0?[1,2]:[4,8];
      if(p.c&(ks|qs)&&!attacked(p,q,-s)){
        if(p.c&ks&&!b[q+1]&&!b[q+2]&&!attacked(p,q+1,-s))o.push(mv(q,q+2,0,2));
        if(p.c&qs&&!b[q-1]&&!b[q-2]&&!b[q-3]&&!attacked(p,q-1,-s))o.push(mv(q,q-2,0,2))}}}
  return o}
function put(p,q,v){const o=p.b[q];if(o){const z=(o+6)*128+q;p.h1^=Z1[z];p.h2^=Z2[z]}p.b[q]=v;if(v){const z=(v+6)*128+q;p.h1^=Z1[z];p.h2^=Z2[z]}}
function make(p,m){const f=FR(m),t=TO(m),x=FL(m),s=p.s,v=p.b[f],cap=p.b[t];
  p.u.push([m,v,cap,p.c,p.e,p.h,p.h1,p.h2]);put(p,f,0);put(p,t,PR(m)?PR(m)*s:v);
  if(x===1)put(p,t-16*s,0);if(x===2){const[a,b]=t>f?[t+1,t-1]:[t-2,t+1];put(p,a,0);put(p,b,4*s)}
  if(v*s===6)p.k[s>0?0:1]=t;p.c&=CM[f]&CM[t];p.e=x===3?f+16*s:-1;p.h=cap||v*s===1?0:p.h+1;if(s<0)p.n++;p.s=-s;p.h1^=ZS[0];p.h2^=ZS[1]}
function unmake(p){const[m,v,cap,c,e,h,h1,h2]=p.u.pop(),f=FR(m),t=TO(m),x=FL(m),s=-p.s;
  p.b[f]=v;p.b[t]=cap;if(x===1)p.b[t-16*s]=-s;if(x===2){const[a,b]=t>f?[t+1,t-1]:[t-2,t+1];p.b[a]=4*s;p.b[b]=0}
  if(v*s===6)p.k[s>0?0:1]=f;p.c=c;p.e=e;p.h=h;p.h1=h1;p.h2=h2;p.s=s;if(s<0)p.n--}
const ok=p=>!attacked(p,p.k[p.s>0?1:0],p.s); // the side that just moved is not in check
function legal(p){return gen(p).filter(m=>{make(p,m);const r=ok(p);unmake(p);return r})}
function perft(p,d){if(!d)return 1;let n=0;for(const m of gen(p)){make(p,m);if(ok(p))n+=perft(p,d-1);unmake(p)}return n}
function san(p,m){const f=FR(m),t=TO(m),v=Math.abs(p.b[f]);let o;
  if(FL(m)===2)o=t>f?'O-O':'O-O-O';else if(v===1)o=(p.b[t]||FL(m)===1?'abcdefgh'[f&7]+'x':'')+sqn(t)+(PR(m)?'='+' PNBRQK'[PR(m)]:'');
  else{const r=legal(p).filter(z=>TO(z)===t&&FR(z)!==f&&Math.abs(p.b[FR(z)])===v).map(FR);
    o=' PNBRQK'[v]+(r.length?r.every(z=>(z&7)!==(f&7))?'abcdefgh'[f&7]:r.every(z=>z>>4!==f>>4)?(f>>4)+1:sqn(f):'')+(p.b[t]?'x':'')+sqn(t)}
  make(p,m);if(inCheck(p))o+=legal(p).length?'+':'#';unmake(p);return o}
function fromSan(p,t){const c=x=>x.replace(/[+#!?]/g,'').replace(/0/g,'O').replace('=','');return legal(p).find(m=>c(san(p,m))===c(t))}
function readPgn(txt){let fen=START;const h=txt.match(/\[FEN\s+"([^"]+)"\]/i);if(h)fen=h[1];
  let t=txt.replace(/^\s*\[[^\]]*\]\s*$/gm,' ').replace(/\{[^}]*\}/g,' ').replace(/;[^\n]*/g,' ');
  for(let q;(q=t.replace(/\([^()]*\)/g,' '))!==t;)t=q;
  const p=fromFen(fen),moves=[];
  for(const w of t.replace(/\d+\.+/g,' ').replace(/\$\d+/g,' ').split(/\s+/)){if(!w||/^(1-0|0-1|1\/2-1\/2|\*|e\.p\.)$/.test(w))continue;
    const m=fromSan(p,w);if(m===undefined)throw Error(`I could not read move ${moves.length/2+1|0}: "${w.slice(0,12)}".`);moves.push(m);make(p,m)}
  if(!moves.length)throw Error('I found no moves in that text.');return{fen,moves}}

// ---- Search ----
const DC=q=>{const f=q&7,r=q>>4;return Math.max(Math.abs(f-3.5),Math.abs(r-3.5))-.5};
const PASS=[0,5,10,20,45,90,160,0];
const pf=[new Int8Array(10),new Int8Array(10)],lo=[new Int8Array(10),new Int8Array(10)],hi=[new Int8Array(10),new Int8Array(10)];
function evaluate(p){const b=p.b;let sc=0,np=0;
  for(let c=0;c<2;c++){pf[c].fill(0);lo[c].fill(9);hi[c].fill(-1)}
  for(let q=0;q<120;q++){if(!on(q)){q+=7;continue}const v=b[q];if(v===1||v===-1){const c=v>0?0:1,f=(q&7)+1,r=q>>4;pf[c][f]++;if(r<lo[c][f])lo[c][f]=r;if(r>hi[c][f])hi[c][f]=r}else if(v)np+=CP[Math.abs(v)]}
  let bp=0;
  for(let q=0;q<120;q++){if(!on(q)){q+=7;continue}const v=b[q];if(!v)continue;const s=v>0?1:-1,t=v*s,c=s>0?0:1,o=1-c,r=s>0?q>>4:7-(q>>4),f=(q&7)+1;let x=CP[t];
    if(t===1){x+=r*2+(DC(q)<1?18:DC(q)<2&&r>1?5:0);if(pf[c][f]>1)x-=10;if(!pf[c][f-1]&&!pf[c][f+1])x-=14;
      let pas=true;for(let g=f-1;g<=f+1;g++)if(pf[o][g]&&(s>0?hi[o][g]>q>>4:lo[o][g]<q>>4))pas=false;if(pas)x+=PASS[r]*(np<2600?1.4:1)}
    else if(t===6){if(np>2600){const w=q>>4===(s>0?0:7)?0:-35;x+=w;for(const d of[15,16,17]){const z=q+d*s;if(on(z)&&b[z]===s)x+=11}if(f>3&&f<7)x-=22;for(let g=f-1;g<=f+1;g++)if(g>0&&g<9&&!pf[c][g])x-=14}else x-=DC(q)*12}
    else{let n=0;for(const d of DIR[t]){let z=q+d;while(on(z)){const w=b[z]*s;if(w>0)break;n++;if(w<0||t===2)break;z+=d}}
      if(t===2)x+=(n-4)*5-DC(q)*7;else if(t===3){x+=(n-6)*5-DC(q)*2;bp+=s*(f+(q>>4)&1?1:16)}
      else if(t===4){x+=(n-7)*3;if(!pf[c][f])x+=pf[o][f]?10:22;if(r===6)x+=18}else x+=(n-12);
      if(t<4&&r===0)x-=14}
    sc+=s*x}
  return(sc+8)*p.s|0}
const TS=1<<18,T1=new Int32Array(TS),T2=new Int32Array(TS),TM=new Int32Array(TS),TV=new Int32Array(TS),TD=new Int8Array(TS),TF=new Int8Array(TS);
let nodes=0,stopAt=0,kill=[],hist=new Int32Array(1<<14),pvT=[];
const now=()=>performance.now();
function order(p,ms,tt,ply){const b=p.b,k=kill[ply]||0;return ms.map(m=>{const c=Math.abs(b[TO(m)])||(FL(m)===1?1:0);return[m===tt?1e9:c?1e7+CP[c]*10-CP[Math.abs(b[FR(m)])]/10:PR(m)?9e6:m===k?8e6:hist[m&16383],m]}).sort((x,y)=>y[0]-x[0])}
function tick(){if((++nodes&1023)===0&&now()>stopAt)throw tick}
function quiet(p,a,b,ply){tick();const chk=ply<40&&inCheck(p);let best=-MATE+ply;
  if(!chk){best=evaluate(p);if(best>=b)return best;if(best>a)a=best}
  for(const[,m]of order(p,gen(p,!chk),0,ply)){
    if(!chk&&!PR(m)&&best>-MATE/2&&evaluateGain(p,m)+best0(best,a)<a)continue;
    make(p,m);if(!ok(p)){unmake(p);continue}const v=-quiet(p,-b,-a,ply+1);unmake(p);
    if(v>best){best=v;if(v>a)a=v;if(a>=b)break}}
  return best}
const evaluateGain=(p,m)=>CP[Math.abs(p.b[TO(m)])||1]+200, best0=best=>best;
function search(p,d,a,b,ply,nul){pvT[ply]=[];
  if(ply&&(p.h>=100||p.u.slice(-p.h||p.u.length).some((x,i,r)=>p.h&&x[6]===p.h1&&x[7]===p.h2)))return 0;
  const chk=inCheck(p);if(chk&&ply<24)d++;if(d<=0)return quiet(p,a,b,ply);tick();
  const i=(p.h1^p.c*7919^p.e*104729)&TS-1,pvn=b-a>1;let tt=0;
  if(T1[i]===p.h1&&T2[i]===(p.h2^p.c^(p.e<<8))){tt=TM[i];if(!pvn&&TD[i]>=d&&Math.abs(TV[i])<MATE/2){const v=TV[i],f=TF[i];if(f===0||f===1&&v>=b||f===2&&v<=a)return v}}
  if(!pvn&&!chk&&nul&&d>=3&&evaluate(p)>=b&&p.b.some((v,q)=>v*p.s>1&&v*p.s<6)){
    const e=p.e;p.e=-1;p.s=-p.s;p.h1^=ZS[0];p.h2^=ZS[1];const h=p.h;p.h=0;let v;
    try{v=-search(p,d-3,-b,-b+1,ply+1,false)}finally{p.s=-p.s;p.e=e;p.h=h;p.h1^=ZS[0];p.h2^=ZS[1]}if(v>=b)return b}
  let best=-MATE+ply,bm=0,n=0,a0=a;
  for(const[w,m]of order(p,gen(p),tt,ply)){make(p,m);if(!ok(p)){unmake(p);continue}n++;let v;
    const r=n>4&&d>=3&&!chk&&w<8e6?1+(n>12):0;
    if(n===1)v=-search(p,d-1,-b,-a,ply+1,true);else{v=-search(p,d-1-r,-a-1,-a,ply+1,true);if(v>a&&r)v=-search(p,d-1,-a-1,-a,ply+1,true);if(v>a&&v<b)v=-search(p,d-1,-b,-a,ply+1,true)}
    unmake(p);
    if(v>best){best=v;bm=m;if(v>a){a=v;pvT[ply]=[m,...(pvT[ply+1]||[])]}if(a>=b){if(w<8e6){kill[ply]=m;hist[m&16383]+=d*d}break}}}
  if(!n)return chk?-MATE+ply:0;
  T1[i]=p.h1;T2[i]=p.h2^p.c^(p.e<<8);TM[i]=bm;TV[i]=best;TD[i]=d;TF[i]=best<=a0?2:best>=b?1:0;return best}
function analyse(fen,{ms=1500,multi=3,only=null,maxDepth=30}={},onDepth){
  const p=fromFen(fen);let root=(only||legal(p)).map(m=>({m,score:-1e9,pv:[m]})),out={depth:0,lines:[]};
  if(!root.length)return out;nodes=0;kill=[];hist.fill(0);T1.fill(0);T2.fill(0);const depthOf=p.u.length;stopAt=now()+ms;
  for(let d=1;d<=maxDepth;d++){try{const done=[];
      for(const r of root){const top=done.map(x=>x.score).sort((x,y)=>y-x),al=top.length>=multi?top[multi-1]:-MATE*2;
        make(p,r.m);const v=-search(p,d-1,-MATE*2,-al,1,true);unmake(p);done.push({m:r.m,score:v>al?v:-1e9,pv:v>al?[r.m,...(pvT[1]||[])]:r.pv})}
      root=done.map((x,i)=>[x,i]).sort((x,y)=>y[0].score-x[0].score||x[1]-y[1]).map(x=>x[0]);
      out={depth:d,lines:root.slice(0,multi).filter(x=>x.score>-1e8)};onDepth&&onDepth(out);
      if(out.lines.every(l=>Math.abs(l.score)>MATE-d))break
    }catch(e){if(e!==tick)throw e;while(p.u.length>depthOf)unmake(p);break}}
  out.nodes=nodes;return out}

// ---- Piece strength ----
function reach(p,q){const v=p.b[q],s=v>0?1:-1,t=v*s,o=[];if(t===1){for(const d of[15,17])if(on(q+d*s))o.push(q+d*s);return o}
  for(const d of DIR[t]){let z=q+d;while(on(z)){o.push(z);if(p.b[z]||t===2||t===6)break;z+=d}}return o}
// What `by` gains by starting captures on q, counting recaptures, in pawns.
function see(p,q,by){const b=p.b,vic=b[q],V=[0,1,3,3.2,5,9,50];if(!vic)return 0;const c=[];
  for(let z=0;z<120;z++){if(!on(z)){z+=7;continue}if(b[z]*by>0&&reach(p,z).includes(q))c.push(z)}
  c.sort((x,y)=>V[Math.abs(b[x])]-V[Math.abs(b[y])]);
  for(const z of c){const a=b[z],ki=by>0?0:1,k=p.k[ki];b[q]=a;b[z]=0;if(a*by===6)p.k[ki]=q;const legalCap=!attacked(p,p.k[ki],-by);
    const g=legalCap?V[Math.abs(vic)]-see(p,q,-by):null;b[z]=a;b[q]=vic;p.k[ki]=k;if(g!==null)return Math.max(0,Math.round(g*10)/10)}
  return 0}
// Counting captures on one square misses tricks elsewhere, so play the capture out with a short search before calling it a threat.
const seen=new Map;
function real(p,q,by){const g=see(p,q,by);if(g<.8)return 0;const flip=p.s!==by;if(flip&&inCheck(p))return g;
  const key=p.h1+','+p.h2+','+q+','+by;if(seen.has(key))return seen.get(key);
  const e=p.e,h=p.h;if(flip){p.e=-1;p.s=-p.s;p.h1^=ZS[0];p.h2^=ZS[1]}p.h=0;stopAt=Infinity;const base=evaluate(p);let best=-1e9;
  for(const m of legal(p))if(TO(m)===q){make(p,m);best=Math.max(best,-search(p,3,-MATE,MATE,1,true));unmake(p)}
  if(flip){p.s=-p.s;p.e=e;p.h1^=ZS[0];p.h2^=ZS[1]}p.h=h;const r=best-base>=g*50?g:0;if(seen.size>4000)seen.clear();seen.set(key,r);return r}
function threats(p,by){const o={};for(let q=0;q<120;q++){if(!on(q)){q+=7;continue}const v=p.b[q]*by;if(v<0&&v>-6){const g=real(p,q,by);if(g)o[q]=g}}return o}
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)), side=s=>s>0?'White':'Black';
function strength(p){const b=p.b,out=[],pawns={1:[],[-1]:[]},bishops={1:0,[-1]:0};
  for(let q=0;q<120;q++){if(!on(q)){q+=7;continue}const v=b[q];if(v===1||v===-1)pawns[v].push(q);if(Math.abs(v)===3)bishops[v>0?1:-1]++}
  const guard={};for(const s of[1,-1]){guard[s]=new Set;for(const q of pawns[s])for(const z of reach(p,q))guard[s].add(z)}
  for(let q=0;q<120;q++){if(!on(q)){q+=7;continue}const v=b[q];if(!v)continue;
    const s=v>0?1:-1,t=v*s,r=s>0?q>>4:7-(q>>4),f=q&7,T=[],add=(k,x,txt,sq=[],n)=>{if(Math.abs(x)>=.04)T.push({k,v:Math.round(x*100)/100,txt,sq,n})};
    const mine=pawns[s],theirs=pawns[-s],onFile=(a,g)=>a.filter(z=>(z&7)===g),R=reach(p,q),ek=p.k[s>0?1:0];
    if(t===1){
      if(onFile(mine,f).length>1)add('dbl',-.2,'Doubled: another pawn shares its file, so they cannot protect each other',onFile(mine,f));
      if(!onFile(mine,f-1).length&&!onFile(mine,f+1).length)add('iso',-.2,'Isolated: no pawn on the next files can ever protect it');
      if(!theirs.some(z=>Math.abs((z&7)-f)<2&&(z>>4)*s>(q>>4)*s))add('pass',[0,.1,.15,.3,.6,1.2,2.2,0][r],'Passed: no enemy pawn can stop it on its way to promoting');
      if((f===3||f===4)&&(r===3||r===4))add('mid',.2,'Holds a central square and takes space',R)}
    else if(t<6){
      const safe=R.filter(z=>b[z]*s<=0&&!guard[-s].has(z)),typ=[0,0,4,6,7,12][t],w=[0,0,.12,.08,.05,.03][t];
      add('mob',clamp((safe.length-typ)*w,-.6,.6),safe.length>=typ?`Active: reaches ${safe.length} safe squares`:`Cramped: only ${safe.length} safe ${safe.length===1?'square':'squares'}`,safe,safe.length);
      if(t<4&&r>=3&&r<=5&&guard[s].has(q)&&!theirs.some(z=>Math.abs((z&7)-f)===1&&(z>>4)*s>(q>>4)*s))add('out',t===2?.5:.25,'Outpost: a pawn protects it and no enemy pawn can chase it away');
      if(t===3){const same=mine.filter(z=>((z&7)+(z>>4)&1)===(f+(q>>4)&1));if(same.length>3)add('bad',-.08*(same.length-3),`Blocked by its own side: ${same.length} of its pawns sit on its colour`,same,same.length);if(bishops[s]===2)add('pair',.2,'One of a pair: two bishops cover both colours')}
      if(t===4){if(!onFile(mine,f).length){const open=!onFile(theirs,f).length;add('file',open?.35:.18,open?'On an open file, with no pawns in the way':'On a half-open file, aimed at an enemy pawn',R.filter(z=>(z&7)===f))}if(r===6)add('sev',.3,'On the enemy second row, where it attacks pawns and boxes in the king')}
      if(t<4&&r===0&&(t===2?f===1||f===6:f===2||f===5))add('home',-.25,'Still on its starting square');
      const near=R.filter(z=>D8.some(d=>z===ek+d));if(near.length)add('king',.08*near.length,`Bears on ${near.length} ${near.length===1?'square':'squares'} next to the enemy king`,near,near.length);
      const k=p.k[s>0?0:1];b[q]=0;const pin=!attacked({b,k:p.k},k,-s)?false:!attacked((b[q]=v,p),k,-s);b[q]=v;if(pin)add('pin',-.5,'Pinned: moving it could expose its own king',[k])}
    else{const sh=[15,16,17].map(d=>q+d*s).filter(z=>on(z)&&b[z]===s);const heavy=b.some(x=>x*-s>=4&&x*-s<6);
      const op=[f-1,f,f+1].filter(g=>g>=0&&g<8&&!onFile(mine,g).length);
      add('shield',sh.length*.1,`${sh.length} ${sh.length===1?'pawn shelters':'pawns shelter'} it`,sh,sh.length);
      if(heavy&&op.length)add('open',-.2*op.length,`${op.length} nearby ${op.length===1?'file has':'files have'} no friendly pawn, so rooks and queens can reach it`,[],op.length)}
    if(t<6){const g=real(p,q,-s);if(g){const their=p.s===-s;add('hang',their?-Math.min(g,VAL[t]):-Math.min(.5,g/2),their?`Can be won: ${side(-s)} gains about ${g} by capturing here`:`Under attack: ${side(-s)} would gain about ${g} by capturing here`)}}
    const base=VAL[t],d=T.reduce((a,x)=>a+x.v,0);out.push({q,v,s,t,base,val:Math.round(Math.max(0,base+d)*10)/10,d:Math.round(d*100)/100,T})}
  return out}

// ---- Why a move is good or bad ----
const CH={ // [text if it got better, text if it got worse]; n = new count, o = old count
  mob:(n,o)=>[`now reaches ${n} safe squares instead of ${o}`,`is left with ${n} safe ${n===1?'square':'squares'} instead of ${o}`],
  out:()=>['gets an outpost that no pawn can attack','loses its outpost'],bad:()=>['is less blocked by its own pawns','is more blocked by its own pawns'],
  pair:()=>['is now part of a bishop pair','is no longer part of a bishop pair'],file:()=>['gets a file with fewer pawns in its way','no longer has a clear file'],
  sev:()=>['reaches the enemy second row','leaves the enemy second row'],home:()=>['comes off its starting square','goes back to its starting square'],
  king:(n,o)=>[`now bears on ${n} ${n===1?'square':'squares'} next to the enemy king`,'puts less pressure on the enemy king'],
  pin:()=>['is no longer pinned','is now pinned'],pass:()=>['is a passed pawn, closer to promoting','is no longer a passed pawn'],
  dbl:()=>['is no longer doubled','becomes a doubled pawn'],iso:()=>['is no longer isolated','becomes an isolated pawn'],mid:()=>['takes a central square','gives up a central square'],
  shield:(n,o)=>['has more pawns sheltering it','has fewer pawns sheltering it'],open:()=>['has fewer open files near it','has more open files near it']};
const list=a=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a.at(-1);
function explain(p,m,line){const s=p.s,f=FR(m),t=TO(m),pc=Math.abs(p.b[f]),capQ=FL(m)===1?t-16*s:t,vic=Math.abs(p.b[capQ])*(FL(m)===2?0:1);
  const good=[],bad=[],me=side(s),op=side(-s),nm=(q,b=p.b)=>`${NAMES[Math.abs(b[q])]} on ${sqn(q)}`;
  const S0=strength(p),mine0=threats(p,s),they0=threats(p,-s),b0=p.b.slice();
  make(p,m);const S1=strength(p),mine1=threats(p,s),they1=threats(p,-s),chk=inCheck(p),lost=see(p,t,-s);
  const left=line&&Math.abs(line.score)>MATE-200?Math.ceil((MATE-Math.abs(line.score))/2):0;
  if(left&&line.score>0)good.push({w:99,txt:left===1?'It is checkmate':`Forces checkmate in ${left} moves`,sq:[p.k[s>0?1:0]]});
  if(left&&line.score<0)bad.push({w:99,txt:`${op} can force checkmate in ${Math.max(1,left)} ${left===1?'move':'moves'}`,sq:[p.k[s>0?0:1]]});
  if(vic&&capQ!==f){const net=VAL[vic]-lost+(PR(m)?VAL[PR(m)]-1:0);
    if(net>=.8)good.push({w:10+net,txt:lost>=.8?`Wins material: takes the ${nm(capQ,b0)} and comes out about ${Math.round(net*10)/10} ahead after the recapture`:pc===6?`Takes the ${nm(capQ,b0)} safely`:`Takes the ${nm(capQ,b0)} without losing the ${NAMES[PR(m)||pc]}`,sq:[capQ]});
    else if(net>-.8)good.push({w:2,txt:`Trades the ${NAMES[pc]} for the ${nm(capQ,b0)}`,sq:[capQ]})}
  else if(PR(m)&&lost<.8)good.push({w:18,txt:`Promotes to a ${NAMES[PR(m)]}`,sq:[t]});
  const saved=Object.keys(they0).map(Number).filter(q=>q===f?!they1[t]:!they1[q]&&p.b[q]===b0[q]);
  if(saved.length)good.push({w:5+Math.max(...saved.map(q=>they0[q])),txt:`Deals with a threat: ${op} could have won the ${list(saved.map(q=>nm(q,b0)))}`,sq:saved.map(q=>q===f?t:q)});
  // Not after a check: with the king in check, recaptures look illegal and guarded pieces look free.
  if(lost<.8&&!chk){const fresh=Object.keys(mine1).map(Number).filter(q=>(mine1[q]>(mine0[q]||0)+.7)&&p.b[q]===b0[q]);
    if(fresh.length)good.push({w:4+fresh.length,txt:fresh.length>1?`Attacks two or more things at once: the ${list(fresh.map(q=>nm(q)))}`:`Threatens to win the ${nm(fresh[0])}`,sq:fresh})}
  if(chk&&!left)good.push({w:3,txt:`Gives check, so ${op} must respond to it`,sq:[p.k[s>0?1:0]]});
  if(FL(m)===2)good.push({w:4,txt:'Castles: the king moves towards shelter and a rook joins in',sq:[t,t>f?t-1:t+1]});
  const drop=Object.keys(they1).map(Number).filter(q=>q===t?!(vic&&VAL[vic]>=they1[q]-.7):they1[q]>(they0[q]||0)+.7);
  if(drop.length)bad.push({w:8+Math.max(...drop.map(q=>they1[q])),txt:`Leaves the ${list(drop.map(q=>nm(q)))} open to capture`,sq:drop});
  const sum=(x,k)=>x.T.filter(y=>k?y.k===k:y.k!=='hang').reduce((a,y)=>a+y.v,0);
  for(const x of S1){let o=S0.find(z=>z.q===(x.q===t?f:FL(m)===2&&x.t===4&&x.q===(t>f?t-1:t+1)?(t>f?t+1:t-2):x.q)&&z.s===x.s);if(!o||o.t!==x.t)continue;
    const d=sum(x)-sum(o);if(Math.abs(d)<.16||x.q===t&&lost>=.8)continue;
    let k=null,kd=0;for(const c of new Set([...x.T,...o.T].map(y=>y.k))){if(c==='hang')continue;const e=sum(x,c)-sum(o,c);if(e*Math.sign(d)>kd){kd=e*Math.sign(d);k=c}}
    if(!k)continue;const xt=x.T.find(y=>y.k===k),cnt=(z,zz)=>z?.n??(k==='mob'?reachSafe(zz):0);
    const words=CH[k](cnt(xt,x),cnt(o.T.find(y=>y.k===k),o)),u=x.s===s;
    const e={w:Math.abs(d)*(x.q===t?4:3),txt:`${u?'':op+'’s '}${u?'The ':''}${NAMES[x.t]} on ${sqn(x.q)} ${words[d>0?0:1]}`,sq:[x.q,...(xt?.sq||[])]};
    (u===(d>0)?good:bad).push(e)}
  // Small jobs a quiet move does: taking a square away from an enemy piece, or giving the king air.
  if(pc===1&&!vic&&!PR(m)){const had=new Set(reach({b:b0},f)),stops=[];
    for(const z of reach(p,t)){if(had.has(z)||b0[z])continue;for(let q=0;q<120;q++){if(!on(q)){q+=7;continue}const v=-b0[q]*s;if(v>1&&v<6&&reach({b:b0},q).includes(z)&&!stops.some(x=>x.z===z)&&!attackedByPawn(b0,z,s))stops.push({z,q,v})}}
    if(stops.length)good.push({w:.65,txt:`Stops ${op} from using ${list(stops.map(x=>`${sqn(x.z)} for the ${NAMES[x.v]}`))}`,sq:stops.map(x=>x.z)});
    const k=p.k[s>0?0:1],front=[15,16,17].map(d=>k+d*s).filter(on);
    if(k>>4===(s>0?0:7)&&front.every(z=>b0[z]===s)&&front.includes(f))good.push({w:.6,txt:'Gives the king an escape square, which guards against back-row checkmates',sq:[f]})}
  unmake(p);
  for(const a of[good,bad])a.sort((x,y)=>y.w-x.w);
  if(!good.length){const a=S0.find(x=>x.q===f),z=S1.find(x=>x.q===t),wing=(t&7)<3?'on the queenside':(t&7)>4?'on the kingside':'in the centre';
    good.push({w:0,txt:pc===1?`A quiet pawn move that takes space ${wing}`:pc===6?'A quiet king move that keeps everything protected':z.val>a.val?`A quiet move: the ${NAMES[pc]} goes from strength ${a.val} to ${z.val}`:`A quiet ${NAMES[pc]} move that keeps the position steady`,sq:[t]});
    if(line&&line.pv.length>2){make(p,line.pv[0]);make(p,line.pv[1]);good.push({w:-1,txt:`One idea to follow up with is ${san(p,line.pv[2])}`,sq:[FR(line.pv[2]),TO(line.pv[2])]});unmake(p);unmake(p)}}
  if(left===1&&line.score>0)return{good:good.slice(0,1),bad:[]};
  return{good:good.slice(0,4),bad:bad.filter(x=>x.w>=.7).slice(0,2)}}
const attackedByPawn=(b,z,s)=>[15,17].some(d=>on(z-d*s)&&b[z-d*s]===s);
const reachSafe=x=>[0,0,4,6,7,12][x.t]; // no mobility entry means the piece had the typical number
function lineSan(p,pv,max=6){const o=[];let n=0;for(const m of pv.slice(0,max)){o.push((p.s>0?p.n+'. ':n?'':p.n+'... ')+san(p,m));make(p,m);n++}while(n--)unmake(p);return o.join(' ')}
return{sqi,threats,START,MATE,VAL,NAMES,fromFen,toFen,perft,legal,san,readPgn,analyse,strength,explain,lineSan,make,inCheck,sqn,see,FR,TO,PR,FL}}

export const PS = makeEngine();
