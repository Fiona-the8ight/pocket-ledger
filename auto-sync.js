;(() => {
 'use strict'
 const endpoint='https://pocketledger-sync-f8.mocthe19.chatgpt.site/v1/ledger'
 const storeKey='pocket-cloud-v1'
 const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ'
 const display=code=>code.match(/.{4}/g).join('-')
 const clean=value=>value.toUpperCase().replace(/[\s-]/g,'').replace(/O/g,'0').replace(/[IL]/g,'1')
 const makeCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>alphabet[x&31]).join('')
 const encode=s=>new TextEncoder().encode(s)
 const dialog=$('#cloudDecision')
 let state=null, busy=false, timer, again=false, pause=false, stale=false, visibleTimer
 const local=()=>checked(JSON.parse(JSON.stringify(snapshot())))
 const equal=(a,b)=>LedgerMerge.canonical(a)===LedgerMerge.canonical(b)
 function problem(msg,status=0){return Object.assign(new Error(msg),{status,public:true})}

 // Derive two independent keys. The pairing secret and AES key never go on the wire.
 async function keys(code){
  if(!crypto.subtle)throw problem('请在 HTTPS 页面上使用自动同步。')
  const seed=await crypto.subtle.importKey('raw',encode(code),'HKDF',false,['deriveKey','deriveBits'])
  const params=info=>({name:'HKDF',hash:'SHA-256',salt:encode('PocketLedger cloud v1'),info:encode(info)})
  const auth=await crypto.subtle.deriveBits(params('access'),seed,256)
  const cipher=await crypto.subtle.deriveKey(params('encryption'),seed,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  return {token:base64(new Uint8Array(auth)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''),cipher}
 }
 async function pack(auth,book){
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},auth.cipher,encode(JSON.stringify({...book,version:3})))
  const box=JSON.stringify({v:1,iv:base64(iv),data:base64(new Uint8Array(data))})
  if(box.length>1600000)throw problem('账本超过云端单本容量，请使用文件备份，原账本仍在本机。')
  return box
 }
 async function readBox(auth,box){
  try{
   const data=JSON.parse(box)
   if(data.v!==1)throw Error()
   const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:unbase64(data.iv)},auth.cipher,unbase64(data.data))
   return checked(JSON.parse(new TextDecoder().decode(plain)))
  }catch{throw problem('无法验证云端账本，本机数据未替换。请检查版本或使用文件备份。')}
 }
 async function request(auth,method,rev='',box){
  const headers={'X-Ledger-Key':auth.token}
  if(rev&&method!=='PUT')headers['X-Ledger-Rev']=rev
  if(method==='PUT')headers['Content-Type']='application/json'
  const controller=new AbortController()
  const deadline=setTimeout(()=>controller.abort(),20000)
  try{
   const res=await fetch(endpoint,{method,headers,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
    cache:'no-store',signal:controller.signal,body:box?JSON.stringify({rev,box}):undefined})
   if(res.status===204)return null
   if(!res.ok)throw problem(({404:'找不到云端账本，请核对配对码或检查云端副本是否已删除。',409:'云端刚有更新，将重新核对。',413:'账本超出同步容量，请使用文件备份。',429:'同步服务暂时没有空位，请稍后重试。'})[res.status]||'同步服务暂不可用，请稍后重试。',res.status)
   const result=await res.json()
   if(typeof result.rev!=='string'||!result.rev)throw problem('同步服务响应异常，请稍后重试。')
   return result
  }finally{clearTimeout(deadline)}
 }

 function status(msg,flag='',warn=false){
  $('#cloudMessage').textContent=msg
  $('#cloudFlag').hidden=!flag
  $('#cloudFlag').textContent=flag
  $('#cloudFlag').classList.toggle('warn',warn)
 }
 function hideCode(){
  clearTimeout(visibleTimer)
  $('#cloudCode').textContent=''
  $('#codeArea').hidden=true
  $('#revealCode').textContent='查看配对码'
  $('#copyCode').textContent='复制配对码'
 }
 function reveal(){
  if(!state)return
  if(!$('#codeArea').hidden){hideCode();return}
  $('#cloudCode').textContent=display(state.code)
  $('#codeArea').hidden=false
  $('#revealCode').textContent='隐藏配对码'
  visibleTimer=setTimeout(hideCode,90000)
 }
 function controls(){
  $('#cloudStart').hidden=!!state
  $('#cloudActive').hidden=!state
  for(const id of ['cloudCreate','cloudJoin','syncNow','cloudLeave','cloudDelete'])$('#'+id).disabled=busy
 }
 function settled(){
  const at=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})
  status('已连接 · 最近核对 '+at,'已同步 · '+at)
 }
 function remember(next){
  try{localStorage.setItem(storeKey,JSON.stringify(next))}
  catch{throw problem('本机存储空间不足，无法保存同步状态。请先备份账本。')}
  state=next
  controls()
 }
 function blocked(){
  return !!(document.querySelector('dialog[open]')||pending.length||$('#csv').disabled||
   $('#totalBudget').value!==String(db.budget)||Array.from(document.querySelectorAll('[data-budget]')).some(el=>el.value!==String(db.limits[el.dataset.budget]??'')))
 }
 function schedule(ms=900){
  if(!state||stale||pause)return
  clearTimeout(timer)
  timer=setTimeout(()=>run('auto'),ms)
 }
 function ready(){
  if(stale||localStorage.getItem(key)!==originalStorage)throw problem('另一个窗口已更新账本，请刷新后再同步。')
 }
 function preview(book,conflicts,joining){
  const current=local()
  const summary=[]
  // Use actual candidate counts, even when a conflict overrides timestamp order.
  for(const [i,group] of collections.entries()){
   const old=new Map(current[group].map(x=>[x.id,JSON.stringify(x)]))
   let add=0,edit=0
   for(const x of book[group]){
    if(!old.has(x.id))add++
    else if(old.get(x.id)!==JSON.stringify(x))edit++
    old.delete(x.id)
   }
   summary[i]=['流水','订阅','目标','存取'][i]+'：新增 '+add+'，更新 '+edit+'，删除 '+old.size
  }
  summary.push('合并后共 '+book.records.length+' 笔 · 总预算 '+money(book.budget))
  $('#cloudTitle').textContent=joining?'连接已有账本':'有修改需要核对'
  $('#cloudDiff').textContent=[...summary,...conflicts].join('\n')
  return new Promise(resolve=>{
   const finish=ok=>{dialog.close();resolve(ok)}
   $('#acceptCloud').onclick=()=>finish(true)
   $('#cancelCloud').onclick=()=>finish(false)
   dialog.oncancel=e=>{e.preventDefault();finish(false)}
   dialog.showModal()
  })
 }
 async function create(){
  const code=makeCode(),auth=await keys(code),book=local()
  const box=await pack(auth,book)
  ready()
  // Persist an enrollment draft before the request so a lost response is recoverable.
  remember({code,base:book,rev:'',creating:true})
  await enroll(auth,box)
 }
 async function enroll(auth,box){
  let rev
  try{rev=(await request(auth,'PUT','',box)).rev}
  catch(err){
   if(err.status===409){
    const remote=await request(auth,'GET')
    const prior=await readBox(auth,remote.box)
    if(!equal(prior,state.base))throw problem('请断开后使用配对码重新连接。')
    rev=remote.rev
   }else{
    if(err.status===429||err.status===413){localStorage.removeItem(storeKey);state=null}
    throw err
   }
  }
  remember({code:state.code,base:state.base,rev})
  settled();reveal()
  if(!equal(local(),state.base))again=true
 }
 async function exchange(mode){
  const joining=mode==='join'
  const code=joining?clean($('#pairInput').value):state.code
  if(code.length!==32||[...code].some(c=>!alphabet.includes(c)))throw problem('请输入完整的 32 位配对码，可包含分隔符。')
  const auth=await keys(code)
  if(state?.creating)return enroll(auth,await pack(auth,state.base))
  for(let attempt=0;attempt<4;attempt++){
   const remote=await request(auth,'GET',state?.rev)
   const rev=remote?.rev||state.rev
   const book=remote?await readBox(auth,remote.box):state.base
   ready()
   if(blocked())throw problem('请先完成正在编辑的内容或处理导入预览，再同步。')
   const before=saved,mine=local()
   if(!remote&&equal(mine,book)){settled();return}
   const result=LedgerMerge.merge(state?.base||null,mine,book)
   const next=checked(result.book)
   if(joining||result.conflicts.length){
    if(!joining&&mode==='auto'){
     pause=true
     status('两部手机的修改有冲突，请点「立即同步」核对。','同步待核对 · 点此查看',true)
     return
    }
    if(!await preview(next,result.conflicts,joining)){
     pause=!joining
     status('已取消，本机账本未更改。'+(pause?'点「立即同步」继续。':''),pause?'同步待核对':'',true)
     return
    }
   }
   let nextRev=rev
   const upload=!equal(book,next)
   const box=upload?await pack(auth,next):null
   ready()
   if(saved!==before||blocked()){
    if(joining)throw problem('本机内容已变化，请重新连接并核对。')
    again=true;return
   }
   try{
    if(upload)nextRev=(await request(auth,'PUT',rev,box)).rev
   }catch(err){if(err.status===409)continue;throw err}
   ready()
   // Do not replace edits that arrived during the network request.
   if(saved!==before||blocked()){
    if(joining)throw problem('本机有新修改，云端已核对，请再次连接合并。')
    again=true;return
   }
   if(!equal(mine,next))applyBook(JSON.parse(JSON.stringify(next)),true)
   remember({code,base:next,rev:nextRev})
   $('#pairInput').value=''
   settled()
   return
  }
  throw problem('多台设备正在修改账本，稍后将重试。')
 }
 async function run(mode){
  if(busy){if(mode==='auto')again=true;return}
  if(mode==='auto'&&(!state||pause||document.hidden))return
  if(!state&&!['create','join'].includes(mode))return
  if(state&&['create','join'].includes(mode))return
  if(!globalThis.LedgerMerge){status('同步组件尚未加载，请联网重新打开。');return}
  if(blocked()){
   status('完成当前编辑或导入后可继续同步。',state?'待同步 · 请完成编辑或导入':'',true)
   return
  }
  if(navigator.onLine===false){status('当前离线，账本保存在本机。',state?'离线 · 联网后同步':'',true);return}
  if(mode==='create'&&!confirm('创建新的云端账本？本机收支、计划和预算将加密上传。若另一部手机已创建，请取消并改用它的配对码。'))return
  busy=true;again=false;pause=false;controls()
  status('正在核对同步版本…',state?'同步中…':'')
  try{
   ready()
   if(mode==='create')await create()
   else await exchange(mode)
  }catch(err){
   if(state&&[404,413].includes(err.status))pause=true
   status(err.public?err.message:'无法连接同步服务，请检查网络。本机账单已保留。',state?'暂未同步 · 查看详情':'',true)
  }finally{
   busy=false;controls()
   if(again){again=false;schedule()}
  }
 }
 function leave(){
  localStorage.removeItem(storeKey)
  clearTimeout(timer)
  hideCode()
  state=null;pause=false;controls()
  status('本机已断开，保留本地数据。')
 }
 async function remove(){
  if(!state||busy)return
  if(state.creating){status('请先点「立即同步」完成首次创建，再删除。');return}
  if(!confirm('永久删除这个配对码的云端账本？所有手机将停止同步，各手机保留自己的本地记录。'))return
  busy=true;controls()
  try{
   ready()
   await request(await keys(state.code),'DELETE',state.rev)
   leave()
   status('云端副本已删除，配对码已停用。本机账本已保留。')
  }catch(e){status(e.status===409?'云端有新记录，请先同步后再删除。':'删除未完成，请检查网络或同步状态。','删除未完成',true)}
  finally{busy=false;controls()}
 }
 $('#cloudCreate').onclick=()=>run('create')
 $('#cloudJoin').onclick=()=>run('join')
 $('#syncNow').onclick=()=>run('now')
 $('#cloudFlag').onclick=()=>{go('settings');$('#cloudCard').scrollIntoView()}
 $('#cloudLeave').onclick=()=>{if(!busy&&confirm('断开本机并移除配对码？请先保存配对码，云端和本机账单都会保留。'))leave()}
 $('#cloudDelete').onclick=remove
 $('#revealCode').onclick=reveal
 $('#copyCode').onclick=async()=>{
  try{await navigator.clipboard.writeText(display(state.code));$('#copyCode').textContent='已复制，请妥善保管'}
  catch{$('#copyCode').textContent='请长按上方配对码复制'}
 }
 try{
  state=JSON.parse(localStorage.getItem(storeKey))
  if(state)state.base=checked({...state.base,version:3})
 }catch{state=null;status('无法读取配对信息，请重新连接。')}
 controls()
 cloudNotify=()=>{
  if(!state)return
  if(!pause)status('更改已保存到手机，等待同步。','待同步')
  schedule()
 }
 window.addEventListener('online',()=>schedule(100))
 window.addEventListener('pageshow',()=>schedule(200))
 window.addEventListener('storage',e=>{
  if(e.key===storeKey||e.key===key||e.key===null){
   stale=true;pause=true;hideCode()
   status('其他窗口已修改账本，请刷新页面。','请刷新以使用最新账本',true)
  }
 })
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden){hideCode();$('#pairInput').value=''}
  else schedule(200)
 })
 setInterval(()=>{if(!document.hidden&&state&&!pause&&!busy)schedule(50)},30000)
 schedule(250)
})()
