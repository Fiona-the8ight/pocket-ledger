const fs=require('fs'),assert=require('assert')
const js=fs.readFileSync('index.html','utf8').split('<script>')[1].split('</script>')[0]
// Exercise the actual inline script with an isolated DOM and storage stub.
const vm = require('node:vm')
const nodes = new Map()
const element = () => ({
  classList: {add(){}, remove(){}, toggle(){}}, style: {}, value: '',
  replaceChildren(){}, add(){}, append(){}, querySelectorAll(){return []},
  showModal(){this.open=true}, close(){this.open=false}
})
function $(id){
  if(!nodes.has(id)) nodes.set(id, element())
  return nodes.get(id)
}
let rec
const timers = new Map()
const context = vm.createContext({
  document:{querySelector:$,querySelectorAll:()=>[],createElement:element},
  window:{scrollTo(){}, SpeechRecognition:class{constructor(){rec=this} start(){} abort(){}}},
  Option:class{}, navigator:{}, localStorage:{getItem(){},setItem(){}},
  setTimeout(fn,ms){timers.set(fn,ms);return fn},
  clearTimeout(fn){timers.delete(fn)}
})
vm.runInContext(js,context)
const {voiceBill:parse,parseBill,db}=vm.runInContext('({voiceBill,parseBill,db})',context)
const sample = [
  '交易时间,交易对方,商品,收/支,金额(元),当前状态,交易单号',
  '2026-01-01,书店,"教材,上册",支出,68,支付成功,DEMO001',
  '2026-01-02,商店,退款,收入,10,已退款,DEMO002',
  '2026-01-03,商店,文具,支出,20,已关闭,DEMO003'
].join('\n')
const bill=parseBill(sample)
assert.equal(bill.skip,2)
assert.equal(bill.out.length,1)
assert.equal(bill.out[0].category,'学习')
assert.equal(bill.out[0].amount,68)
assert.equal(bill.out[0].id,parseBill(sample).out[0].id)
console.log('CSV filtering, classification and stable IDs passed')
for(const [s,expected] of Object.entries({'昨天吃饭花了二十五，今天买奶茶花了十二':[25,12],'今天早餐五块，午饭十五块，奶茶十块':[5,15,10],'昨天充了五十块话费':[50],'今天中午吃饭花了十八块五':[18.5],'ChatGPT续费一百四十五元':[145],'今天坐地铁花了三块':[3],'买了一杯瑞幸十二块':[12],'午饭18.50元':[18.5],'退款20':[],'午饭15，奶茶':[],'午饭3块5毛2分':[3.52]})){
 const rows=parse(s);console.log(s,rows.map(x=>x.category));assert.deepEqual(rows.map(x=>x.amount),expected)
}
db.records.push({id:'existing',date:'2000-01-01'})
$('#mic').onclick()
rec.onresult({results:[Object.assign([{transcript:'昨天吃饭花了二十五，今天买奶茶花了十二'}],{isFinal:true})]})
rec.onend()
assert.equal(db.records.length,3)
assert.notEqual(db.records[1].date,db.records[2].date)
$('#undo').onclick()
assert.equal(db.records.length,1)
assert.equal(db.records[0].id,'existing')
$('#mic').onclick()
$('#dismiss').onclick()
rec.onend()
assert.equal(db.records.length,1)
console.log('save/undo/cancel passed')
function tick(ms){
 assert.equal(timers.size,1)
 const [fn,delay]=timers.entries().next().value
 assert.equal(delay,ms);timers.delete(fn);fn()
}
function start(){
 $('#mic').onclick()
 rec.stop=()=>{}
 return rec
}
function result(final){
 rec.onresult({results:[Object.assign([{transcript:'午饭15元'}],{isFinal:final})]})
}
const stale=start()
tick(7000)
assert.match($('#hint').textContent,/键盘/)
start().onstart()
stale.onend()
tick(12000)
start()
$('#finish').onclick()
tick(1500)
start();result(false);tick(4000);tick(1500)
assert.equal($('#words').value,'午饭15元')
assert.ok(!$('#commit').disabled)
assert.equal(db.records.length,1)
start();result(true);tick(350);rec.onend()
assert.equal(db.records.length,2)
start();result(true);rec.abort=()=>{throw Error()}
$('#exitVoice').onclick();rec.onend()
assert.equal(db.records.length,2)
assert.equal(timers.size,0)
console.log('voice timeout, partial, final, stale events and exit passed')

for(const final of [false,true]){
 const before=db.records.length
 start();result(final)
 assert.ok(!$('#commit').disabled)
 $('#commit').onclick()
 $('#commit').onclick()
 rec.onend()
 assert.equal(db.records.length,before+1)
 assert.equal($('#speech').open,false)
 assert.equal(timers.size,0)
}
console.log('manual confirmation during recognition and double tap passed')
