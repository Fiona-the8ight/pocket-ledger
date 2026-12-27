const assert=require('node:assert/strict')
const vm=require('node:vm')
const fs=require('node:fs')
const {webcrypto,randomUUID}=require('node:crypto')
const app=fs.readFileSync('index.html','utf8').split('<script>')[1].split('</script>')[0]
const scripts=[app,...['sync-merge.js','auto-sync.js'].map(x=>fs.readFileSync(x,'utf8'))]
const vaults=new Map()
let writes=0, duringWrite, conflict=false

// In-memory equivalent of the revisioned storage endpoint, with no network.
async function relay(url,{headers,method,body}){
 const id=headers['X-Ledger-Key'],current=vaults.get(id)
 const answer=(status,data)=>({ok:status<400,status,json:async()=>data})
 assert.match(id,/^[\w-]{43}$/)
 if(method==='GET'){
  if(!current)return answer(404)
  return current.rev===headers['X-Ledger-Rev']?answer(204):answer(200,current)
 }
 if(method==='DELETE'){
  if(current.rev!==headers['X-Ledger-Rev'])return answer(409)
  vaults.delete(id)
  return answer(204)
 }
 assert.equal(method,'PUT')
 const {rev,box}=JSON.parse(body)
 assert.ok(!box.includes('教材'))
 if(rev!==(current?.rev||''))return answer(409)
 if(conflict){conflict=false;return answer(409)}
 if(duringWrite){const edit=duringWrite;duringWrite=null;edit()}
 const next={rev:randomUUID(),box}
 writes++
 vaults.set(id,next)
 return answer(200,{rev:next.rev})
}
function phone(){
 const nodes=new Map(),events={},timers=new Map()
 function node(){return {get value(){return this.raw??''},set value(n){this.raw=String(n)},style:{},options:[],classList:{add(){},remove(){},toggle(){},contains(){return false}},
  replaceChildren(...values){this.options=values},add(v){this.options.push(v)},append(){},
  querySelectorAll(){return []},showModal(){this.open=true},close(){this.open=false}}}
 function get(id){
  if(id==='dialog[open]')return [...nodes.values()].find(x=>x.open)
  if(!nodes.has(id))nodes.set(id,node())
  return nodes.get(id)
 }
 const localStorage={getItem(k){return this[k]??null},setItem(k,v){this[k]=v},removeItem(k){delete this[k]}}
 const window={addEventListener(name,fn){events[name]=fn},scrollTo(){}}
 const navigator={onLine:true}
 const ctx=vm.createContext({TextEncoder,TextDecoder,AbortController,btoa,atob,crypto:webcrypto,fetch:relay,
  Option:class{constructor(text,value){this.value=value}},confirm:()=>true,alert:msg=>{throw Error(msg)},
  navigator,window,localStorage,document:{addEventListener(){},querySelector:get,querySelectorAll:()=>[],createElement:node},
  setTimeout(fn,ms){timers.set(fn,ms);return fn},clearTimeout(fn){timers.delete(fn)},setInterval(){}})
 for(const s of scripts)vm.runInContext(s,ctx)
 get('#codeArea').hidden=true
 function entry(id){
  vm.runInContext("db.records.push({id:"+JSON.stringify(id)+",amount:12,category:'学习',date:'2026-01-01',description:'教材'});save()",ctx)
 }
 const button=id=>get('#'+id).onclick()
 const sync=()=>button('syncNow')
 async function automatic(){
  const fn=[...timers.keys()].find(f=>timers.get(f)<5000)
  assert.ok(fn,'sync was scheduled')
  timers.delete(fn)
  await fn()
 }
 return {get,events,button,entry,sync,automatic,navigator,rows:()=>vm.runInContext('db.records.length',ctx)}
}
;(async()=>{
 const a=phone(),b=phone()
 a.entry('local')
 assert.equal(vaults.size,0)
 await a.button('cloudCreate')
 const code=a.get('#cloudCode').textContent
 assert.equal(vaults.size,1,a.get('#cloudMessage').textContent)
 b.entry('other')
 b.get('#pairInput').value=code
 const join=b.button('cloudJoin')
 for(let i=0;i<100&&!b.get('#cloudDecision').open;i++)await new Promise(r=>setTimeout(r,5))
 assert.ok(b.get('#cloudDecision').open,b.get('#cloudMessage').textContent)
 b.button('acceptCloud')
 await join
 await a.sync()
 assert.equal(a.rows(),2)
 assert.equal(b.rows(),2)
 const initial=writes
 await a.sync();await b.sync()
 assert.equal(writes,initial)
 a.navigator.onLine=false
 a.entry('offline')
 await a.automatic()
 assert.equal(writes,initial)
 b.entry('parallel')
 await b.automatic()
 a.navigator.onLine=true
 a.events.online()
 conflict=true
 await a.automatic()
 await b.sync()
 assert.equal(b.rows(),4)
 a.entry('during1')
 duringWrite=()=>a.entry('during2')
 await a.automatic()
 await a.automatic()
 await b.sync()
 assert.equal(b.rows(),6)
 await a.button('cloudDelete')
 await b.sync()
 assert.equal(vaults.size,0)
 assert.equal(b.rows(),6)
 console.log('Pairing, offline recovery, competing writes, stale responses and cloud removal passed')
})().catch(e=>{console.error(e);process.exitCode=1})
