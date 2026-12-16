import fs from 'node:fs';import path from 'node:path';import {pathToFileURL,fileURLToPath} from 'node:url'
// Scans every style in public/styles-native and writes docs/usage.json: which presets, notes,
// velocities and drum keys the app really plays. Run: node tools/map-usage.mjs
const root=fileURLToPath(new URL('../../',import.meta.url)).replaceAll('\\','/')
const M=await import(pathToFileURL(root+'src/constants/genreInstrumentMap.js'))
const A={RHYTHM:9,SUBRHYTHM:9,BASS:1,CHORD1:0,CHORD2:2,PAD:3,PHRASE1:4,PHRASE2:4}
const def={0:['piano',0],1:['bass',33],2:['guitar',26],3:['pad',48],4:['melody',0]}
const pct=(a,q)=>a.length?[...a].sort((x,y)=>x-y)[Math.min(a.length-1,Math.floor(a.length*q))]:null
const prog={},drums={};let n=0
const add=(p,id,pitches)=>{const e=prog[p]??={styles:new Set(),lo:127,hi:0,notes:0,all:[]};e.styles.add(id);for(const x of pitches){e.lo=Math.min(e.lo,x);e.hi=Math.max(e.hi,x);e.notes++;e.all.push(x)}}
const dr=(k,id)=>{const e=drums[k]??={n:0,styles:new Set()};e.n++;e.styles.add(id)}
for(const d of fs.readdirSync(root+'public/styles-native',{withFileTypes:true}).filter(d=>d.isDirectory()))for(const f of fs.readdirSync(root+'public/styles-native/'+d.name)){
 if(f==='index.json')continue;const s=JSON.parse(fs.readFileSync(root+'public/styles-native/'+d.name+'/'+f));const id=path.basename(f,'.json');n++
 if(s.kind==='template'){for(const t of s.tracks){if(t.channel===9||t.role==='drums')t.notes.forEach(x=>dr(x[4],id));else add((t.bank??0)+':'+t.program,id,t.notes.map(x=>x[4]))}continue}
 if(s.kind==='generative'){for(const p of Object.values(s.instruments))add('0:'+p,id,[]);continue}
 if(s.instruments)M.registerGenreInstruments(id,s.instruments,{overDefaults:true})
 const m=M.getInstrumentMap(id)
 for(const p of Object.values(s.parts))for(const c of Object.values(p.channels)){const ch=A[c.ctab?.accType];if(ch===undefined||!c.notes?.length)continue
  if(ch===9)c.notes.forEach(x=>dr(x.pitch,id));else{const[r,q]=def[ch];add('0:'+(m?.[r]?.program??q),id,c.notes.map(x=>x.pitch))}}}

const out={styles:n,presets:{},drumKeys:{}}
for(const[k,e]of Object.entries(prog).sort())out.presets[k]={styles:[...e.styles].sort(),notes:e.notes,lo:e.lo,hi:e.hi,p5:pct(e.all,.05),p50:pct(e.all,.5),p95:pct(e.all,.95)}
for(const[k,e]of Object.entries(drums))out.drumKeys[k]={hits:e.n,styles:e.styles.size}
fs.writeFileSync(new URL('../docs/usage.json',import.meta.url),JSON.stringify(out,null,1))
for(const[k,e]of Object.entries(out.presets))console.log(k,e.styles.length+' styles',e.notes+' notes',`range ${e.lo}-${e.hi}, typical ${e.p5}-${e.p95}`)
