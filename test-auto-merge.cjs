const assert = require('node:assert/strict')
require('./sync-merge.js')
const {merge, canonical} = globalThis.LedgerMerge
const cats = ['话费','水电费','Token 订阅','QQ音乐会员','饭钱','饮料','娱乐','交通','学习','购物','住房','医疗','其他']
const fresh = () => ({
  budget: 1500, limits: {}, settingsAt: 0, categories: [...cats], categoryRules: [...cats],
  records: [], goals: [], plans: [], moves: [], deleted: []
})
const row = (id, amount = 20, updated = 1) =>
  ({id, description: '教材', category: '学习', date: '2026-05-03', amount, updated})
function combine(base, a, b, conflict = false) {
  const originals = JSON.stringify([base, a, b])
  const {book, conflicts} = merge(base, a, b)
  assert.equal(book.version, 3)
  assert.equal(conflicts.length > 0, conflict, conflicts.join(', '))
  assert.equal(canonical(book), canonical(merge(base, b, a).book), 'merge must converge')
  assert.equal(JSON.stringify([base, a, b]), originals, 'do not mutate the sync base')
  assert.ok(book.categoryRules.every(n => n === null || book.categories.includes(n)))
  assert.ok([...book.records, ...book.plans].every(r => r.kind === 'income' || book.categories.includes(r.category)))
  return book
}

const first = fresh()
first.records = [row('2'), row('1')]
first.deleted = [{id:'z', group:'plans', updated:4}, {id:'z', group:'records', updated:3}]
first.limits = {学习:10, 住房:20}
const reordered = {...first, version:3, limits:{住房:20, 学习:10},
  deleted:[...first.deleted].reverse(), records:[...first.records].reverse()}
assert.equal(canonical(first), canonical(reordered))
assert.notEqual(canonical(first), canonical({...first, categories: [...cats].reverse()}))
assert.equal(canonical(combine(null,fresh(),first)), canonical(first))

const base = {...fresh(), records:[row('x'), row('y')]}
const a = {...base, records:[row('x',30,2),row('a')], deleted:[{id:'y',group:'records',updated:2}]}
const b = {...base, records:[...base.records,row('b')]}
const out = combine(base, a, b)
assert.deepEqual(out.records.map(x=>x.id), ['a','b','x'])
assert.equal(out.records[2].amount,30)
assert.deepEqual(out.deleted,a.deleted)
assert.equal(canonical(combine(out,out,out)),canonical(out))
assert.equal(combine(base,a,{...base,records:[row('x',50,3),row('y')]},true).records.at(-1).amount,50)
assert.equal(combine(base,a,{...base,records:[row('x'),row('y',50,2)]},true).records.length,2)
assert.equal(combine(null,a,base,true).records.some(r=>r.id==='y'),false)

const prefs = combine(fresh(),{...fresh(),categories:[...cats,'宠物'],settingsAt:2},
  {...fresh(),budget:800,settingsAt:3})
assert.equal(prefs.budget,800)
assert.ok(prefs.categories.includes('宠物'))
assert.equal(combine(fresh(),{...fresh(),budget:800,settingsAt:3},
  {...fresh(),budget:750,settingsAt:4},true).budget,750)
const custom = {...fresh(), categories:['旅行'], categoryRules:cats.map(()=> '旅行'),settingsAt:3}
assert.deepEqual(combine(null,fresh(),custom).categories,['旅行'])
assert.ok(combine(fresh(),custom,{...fresh(),records:[row('new')]},true).categories.includes('学习'))

const plan = {id:'p',name:'课程',date:'2026-05-03',amount:40,cycle:1,category:'学习',anchor:3,paused:false}
const planBase = {...fresh(),plans:[plan]}
const paid = {...planBase,plans:[{...plan,date:'2026-06-03',updated:4}],records:[row('sub-p-2026-05-03',40)]}
const paused = {...planBase,plans:[{...plan,paused:true,updated:5}]}
const renewed = combine(planBase,paid,paused)
assert.equal(renewed.plans[0].date,'2026-06-03')
assert.equal(renewed.plans[0].paused,true)
assert.equal(combine(planBase,paid,paid).records.length,1)

const move = (id,amount) => ({goal:'g',id,amount,date:'2026-05-03',updated:4})
const goals = {...fresh(),goals:[{id:'g',name:'旅行',date:'',amount:500}],moves:[move('start',100)]}
const spent = {...goals,moves:[...goals.moves,move('one',-70)]}
const other = {...goals,moves:[...goals.moves,move('two',-50)]}
const savings = combine(goals, spent, other, true)
assert.equal(savings.moves.reduce((n,r)=>n+r.amount,0),50)
const gone = {...fresh(),deleted:[{id:'g',group:'goals',updated:5},{id:'start',group:'moves',updated:5}]}
const kept = combine(goals,gone,spent,true)
assert.equal(kept.goals.length,1)
assert.equal(kept.moves.length,2)
console.log('Three-way sync: canonical data, first pairing, conflicts, tombstones, budgets, plans and savings passed')
