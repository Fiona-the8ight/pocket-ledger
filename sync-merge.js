// Merge plaintext, validated snapshots. Encryption uses a fresh IV each time,
// so the ciphertext itself cannot be used to tell whether a book changed.
;(() => {
  'use strict'
  const groups = ['records', 'plans', 'goals', 'moves']
  const names = {records: '流水', plans: '订阅', goals: '储蓄目标', moves: '存取明细'}
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
  const byId = (a, b) => compare(a.id, b.id)
  const byGroup = (a, b) => compare(a.group, b.group) || byId(a, b)
  const unique = values => Array.from(new Set(values))
  const brief = s => String(s).slice(0, 24)
  const describe = row => [row.date, row.description || row.name, '¥' + row.amount, row.category, row.note]
    .filter(Boolean).map(brief).join(' · ')
  const sortedJSON = value => JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)
  const equal = (a, b) => sortedJSON(a) === sortedJSON(b)

  function canonical(book) {
    const {version, ...data} = book
    for (const group of groups) data[group] = book[group].slice().sort(byId)
    data.deleted = book.deleted.slice().sort(byGroup)
    return sortedJSON(data)
  }

  // A missing row alone is not proof of a deletion. Only explicit tombstones
  // supersede live data, including when a phone rejoins after being offline.
  function index(book, group) {
    const items = new Map()
    if (!book) return items
    for (const row of book[group]) items.set(row.id, {row, deleted: false})
    for (const row of book.deleted) {
      if (row.group === group && row.updated >= (items.get(row.id)?.row.updated || 0))
        items.set(row.id, {row, deleted: true})
    }
    return items
  }
  function content(item) {
    if (!item) return undefined
    if (item.deleted) return null
    const {updated, ...value} = item.row
    return value
  }
  function resolveRow(group, base, a, b, warn) {
    if (!a || !b) return a || b || base
    const av = content(a), bv = content(b), original = content(base)
    const diff = (a.row.updated || 0) - (b.row.updated || 0)
    const latest = diff ? (diff > 0 ? a : b)
      : a.deleted !== b.deleted ? (a.deleted ? a : b)
      : sortedJSON(av) > sortedJSON(bv) ? a : b
    if (equal(av, bv)) return latest
    if (equal(av, original)) return b
    if (equal(bv, original)) return a
    if (a.deleted || b.deleted) {
      warn(names[group] + '同时被修改和删除，拟' + (latest.deleted ? '删除' : '保留') + '：' + describe(a.deleted ? bv : av))
      return latest
    }
    if (group === 'plans') {
      // Settling a charge advances the date. A concurrent pause or rename
      // must not reset the next due date to the period already billed.
      const advanced = av.date > bv.date ? a : b
      const candidate = {...(av.date === bv.date ? latest : advanced).row}
      let conflict = !original
      if (original) {
        for (const key of unique([...Object.keys(av), ...Object.keys(bv)])) {
          if (equal(av[key], bv[key])) continue
          if (equal(av[key], original[key])) candidate[key] = bv[key]
          else if (equal(bv[key], original[key])) candidate[key] = av[key]
          else conflict = true
        }
      }
      if (conflict) warn('同一订阅有不同修改，拟采用：' + describe(candidate) + (candidate.paused ? '（暂停）' : '（启用）'))
      candidate.updated = latest.row.updated
      return {row: candidate, deleted: false}
    }
    warn(names[group] + '有不同修改，拟采用：' + describe(latest.row))
    return latest
  }

  function settings(book) {
    const {categories, categoryRules, budget, limits} = book
    return {categories, categoryRules, budget, limits}
  }
  function untouched(book) {
    return (book.settingsAt || 0) <= 1 && book.budget === 1500 &&
      !Object.keys(book.limits).length && equal(book.categories, book.categoryRules)
  }
  function mergeSettings(base, a, b, warn) {
    // Do not let an unconfigured phone replace existing settings on first use.
    if (!base && untouched(a) !== untouched(b)) base = untouched(a) ? a : b
    const diff = a.settingsAt - b.settingsAt
    const preferA = diff ? diff > 0 : sortedJSON(settings(a)) > sortedJSON(settings(b))
    function choose(old, left, right, key) {
      if (equal(left, right)) return left
      if (equal(old, left)) return right
      if (equal(old, right)) return left
      const value = preferA ? left : right
      const text = Array.isArray(value) ? value.join('、') : value ?? '移除'
      warn(key + '有不同修改，拟采用：' + text)
      return value
    }
    const cats = base?.categories || []
    const onlyAdded = [a, b].every(book => equal(book.categories.slice(0, cats.length), cats))
    const preferred = preferA ? a : b
    const categories = onlyAdded
      ? unique([...preferred.categories, ...(preferA ? b : a).categories])
      : choose(base?.categories, a.categories, b.categories, '分类列表').slice()
    const categoryRules = a.categoryRules.map((name, i) =>
      choose(base?.categoryRules[i], name, b.categoryRules[i], '分类规则'))
    const budget = choose(base?.budget, a.budget, b.budget, '总预算')
    const limits = {}
    for (const name of unique([...Object.keys(a.limits), ...Object.keys(b.limits)]).sort()) {
      if (name in Object.prototype) continue
      const limit = choose(base?.limits[name], a.limits[name], b.limits[name], name + '预算')
      if (limit !== undefined) limits[name] = limit
    }
    return {categories, categoryRules, budget, limits, settingsAt: Math.max(a.settingsAt || 0, b.settingsAt || 0)}
  }

  // Concurrent category removals and new expenses can refer to different
  // versions of a name. Keep references valid and surface this for review.
  function reconcileCategories(book, warn) {
    const spellings = new Map()
    function resolve(name) {
      const key = name.normalize('NFKC').toLowerCase()
      if (!spellings.has(key)) spellings.set(key, name)
      return spellings.get(key)
    }
    for (const name of book.categories) resolve(name)
    if (spellings.size < book.categories.length) warn('分类名称仅大小写或全半角不同，已合并同名分类')
    function required(name) {
      if (name && !book.categories.includes(name)) warn('删除或改名后仍有引用，拟保留分类「' + resolve(name) + '」')
      return name ? resolve(name) : name
    }
    book.categoryRules = book.categoryRules.map(required)
    for (const r of [...book.records, ...book.plans]) {
      if (r.kind !== 'income') r.category = required(r.category)
    }
    book.limits = Object.fromEntries(Object.entries(book.limits)
      .filter(([key]) => typeof key === 'string' && key && key.length <= 20 && key.trim() === key &&
        key !== '全部分类' && !/[\x00-\x1f]/.test(key))
      .map(([key, value]) => [required(key), value]))
    book.categories = Array.from(spellings.values())
  }

  function merge(base, local, remote) {
    const warnings = new Set()
    const warn = text => warnings.add(text)
    const book = {version: 3, ...mergeSettings(base, local, remote, warn), deleted: []}
    for (const group of groups) {
      const [old, a, b] = [base, local, remote].map(d => index(d, group))
      book[group] = []
      for (const id of unique([...old.keys(), ...a.keys(), ...b.keys()]).sort()) {
        const item = resolveRow(group, old.get(id), a.get(id), b.get(id), warn)
        const dest = item.deleted ? book.deleted : book[group]
        dest.push({...item.row})
      }
    }
    reconcileCategories(book, warn)
    reconcileGoals(book, local, remote, warn)
    // Deep copy to keep future edits to the working book out of the baseline.
    return {book: JSON.parse(JSON.stringify(book)), conflicts: Array.from(warnings)}
  }

  function reconcileGoals(book, a, b, warn) {
    const sum = rows => rows.reduce((n, r) => n + Math.round(r.amount * 100), 0)
    const forGoal = (d, id) => d.moves.filter(m => m.goal === id)
    for (const id of unique(book.moves.map(m => m.goal))) {
      let goal = book.goals.find(g => g.id === id)
      if (!goal) {
        goal = [a,b].flatMap(d => d.goals).find(g => g.id === id)
        if (!goal) {
          warn('存取明细缺少目标，请先核对原始账本')
          continue
        }
        warn('已删除目标「' + brief(goal.name) + '」有新增存取，拟保留目标及明细')
        book.goals.push(goal)
        book.deleted = book.deleted.filter(t => t.group !== 'goals' || t.id !== id)
        const source = a.goals.includes(goal) ? a : b
        const rows = forGoal(source, id)
        const keep = new Set(rows.map(r => r.id))
        book.moves = book.moves.filter(m => m.goal !== id).concat(rows)
        book.deleted = book.deleted.filter(t => t.group !== 'moves' || !keep.has(t.id))
      }
      if (sum(forGoal(book, id)) >= 0) continue
      const choices = [a,b].filter(d => d.goals.some(g => g.id === id))
        .map(d => forGoal(d, id).sort(byId))
        .sort((x,y) => sum(y) - sum(x) || compare(sortedJSON(x), sortedJSON(y)))
      if (!choices.length) continue
      warn('「' + brief(goal.name) + '」合计取出超过已存，拟保留一端存取明细，余额 ¥' + sum(choices[0])/100)
      const keep = new Set(choices[0].map(r => r.id))
      book.deleted = book.deleted.filter(t => t.group !== 'moves' || !keep.has(t.id))
      for (const m of forGoal(book,id)) {
        if (!keep.has(m.id)) book.deleted.push({group: 'moves', id: m.id, updated: m.updated || 1})
      }
      book.moves = book.moves.filter(m => m.goal !== id).concat(choices[0])
    }
  }
  globalThis.LedgerMerge = Object.freeze({merge, canonical})
})()
