/* ModelBank Verify — detection core (pure functions, no network, no DOM).
   Loaded by /static/verify.js in the browser and by scripts/verify/selftest.mjs in Node.
   The reference bank (/static/verify/bank.<hash>.json) is produced by scripts/verify/build_bank.py;
   every number here must reproduce that script exactly (selftest checks it).
   The v3 ranker (rank / rankScores / decodeRanker) follows an MIT-licensed reference implementation, Copyright (c) 2026 xqy2006
   and contributors — see /static/verify/LICENSE-reference-data.txt. */
(function (G) {
  'use strict'
  var LO = 1, HI = 355, D = 355

  // ---------- numbers ----------
  function parse(text) {
    var runs = [], cur = [], prev = 0, re = /\d+/g, m, s = String(text || '')
    while ((m = re.exec(s))) {
      var sep = s.slice(prev, m.index), v = +m[0]
      if (cur.length && /\p{L}/u.test(sep)) { runs.push(cur); cur = [] }
      if (v >= LO && v <= HI) cur.push(v)
      prev = m.index + m[0].length
    }
    if (cur.length) runs.push(cur)
    var best = []
    for (var i = 0; i < runs.length; i++) if (runs[i].length > best.length) best = runs[i]
    return best
  }
  function hell(c) {
    var t = 0, o = new Array(c.length)
    for (var i = 0; i < c.length; i++) t += c[i] + 0.5
    for (i = 0; i < c.length; i++) o[i] = Math.sqrt((c[i] + 0.5) / t)
    return o
  }
  function feats(nums) {
    var c = new Array(D).fill(0)
    for (var i = 0; i < nums.length; i++) c[nums[i] - LO]++
    var a = hell(c), n = nums.length, b = [], s = 0
    for (var q = 0; q < 4; q++) {
      var k = Math.floor(n / 4) + (q < n % 4 ? 1 : 0), h = new Array(16).fill(0)
      for (var j = s; j < s + k; j++) h[Math.min(15, Math.floor((nums[j] - LO) * 16 / D))]++
      s += k; b = b.concat(hell(h))
    }
    var d = new Array(10).fill(0)
    for (i = 0; i < n; i++) d[nums[i] % 10]++
    return { a: a, b: b.concat(hell(d)) }
  }
  function shape(nums) {
    if (nums.length < 10) return { ac: 0, small: 0 }
    var x = nums.slice(0, -1), y = nums.slice(1), mx = 0, my = 0, i
    for (i = 0; i < x.length; i++) { mx += x[i]; my += y[i] }
    mx /= x.length; my /= y.length
    var sxy = 0, sxx = 0, syy = 0, small = 0
    for (i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) * (x[i] - mx); syy += (y[i] - my) * (y[i] - my); if (Math.abs(y[i] - x[i]) <= 20) small++ }
    return { ac: sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 1, small: small / x.length }
  }
  var median = function (v) { var s = v.slice().sort(function (p, q) { return p - q }), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

  // ---------- fingerprint score ----------
  function unit(v) { var n = 0; for (var i = 0; i < v.length; i++) n += v[i] * v[i]; n = Math.sqrt(n) + 1e-12; return v.map(function (x) { return x / n }) }
  function zs(v) { var m = 0, s = 0, i; for (i = 0; i < v.length; i++) m += v[i]; m /= v.length; for (i = 0; i < v.length; i++) s += (v[i] - m) * (v[i] - m); s = Math.sqrt(s / v.length) + 1e-9; return v.map(function (x) { return (x - m) / s }) }
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
  function embed(B, f) {
    var za = unit(f.a.map(function (x, i) { return (x - B.ma[i]) / B.sa[i] }))
    var zb = unit(f.b.map(function (x, i) { return (x - B.mb[i]) / B.sb[i] }))
    var X = za.map(function (x) { return x * Math.sqrt(0.75) }).concat(zb.map(function (x) { return x * Math.sqrt(0.25) }))
    for (var u = 0; u < B.U.length; u++) { var p = dot(X, B.U[u]); for (var i = 0; i < X.length; i++) X[i] -= p * B.U[u][i] }
    return X
  }
  /** texts -> { probs (aligned with bank.models), valid count, shape verdict } */
  function fingerprint(B, texts, minCount) {
    if (B.rk) return rank(B.rk, texts, minCount, B.shape)
    var fs = [], shp = []
    texts.forEach(function (t, k) {
      var nums = parse(t), need = Math.max(80, Math.ceil(0.55 * ((minCount && minCount[k]) || 0)))
      if (nums.length >= need) { fs.push(feats(nums)); shp.push(shape(nums)) }
    })
    if (!fs.length) return { valid: 0 }
    var K = B.models.length, s = new Array(K).fill(0)
    fs.forEach(function (f) {
      var X = embed(B, f), Xn = unit(X), lda = [], cos = []
      for (var k = 0; k < K; k++) { lda.push(dot(X, B.W[k]) + B.b0[k]); cos.push(dot(Xn, B.C[k])) }
      var zl = zs(lda), zc = zs(cos)
      for (k = 0; k < K; k++) s[k] += (0.5 * zl[k] + 0.5 * zc[k]) / fs.length
    })
    var mx = Math.max.apply(null, s), e = s.map(function (v) { return Math.exp(B.tau * (v - mx)) }), z = e.reduce(function (p, q) { return p + q }, 0)
    var ac = median(shp.map(function (x) { return x.ac })), sm = median(shp.map(function (x) { return x.small }))
    return { valid: fs.length, probs: e.map(function (v) { return v / z }), shape: { ac: ac, small: sm, notLM: ac > B.shape.ac && sm > B.shape.small } }
  }

  // ---------- v3 ranker: frequency (LDA on the first 128 + k-nearest references + robust centroids) + positional head ----------
  // Built by scripts/verify/build_ranker.mts; selftest.mjs checks this reproduces the builder (rank_testvec.json).
  function f16(h) { var sg = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; return e === 0 ? sg * f * Math.pow(2, -24) : sg * (1 + f / 1024) * Math.pow(2, e - 15) }
  /** ArrayBuffer of rk.<hash>.bin -> ranker object */
  function decodeRanker(buf) {
    var dv = new DataView(buf), hl = dv.getUint32(0, true)
    var H = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)))
    var o = Math.ceil((4 + hl) / 4) * 4
    var F = new Float32Array(H.n32); for (var i = 0; i < H.n32; i++, o += 4) F[i] = dv.getFloat32(o, true)
    var Hf = new Float32Array(H.n16); for (i = 0; i < H.n16; i++, o += 2) Hf[i] = f16(dv.getUint16(o, true))
    var Q = new Int8Array(buf, o, H.n8)
    function dec(v) {
      if (Array.isArray(v)) return v.map(dec)
      if (v && typeof v === 'object') {
        if (v.$ === 'f') return Array.prototype.slice.call(F.subarray(v.o, v.o + v.n))
        if (v.$ === 'h') return Array.prototype.slice.call(Hf.subarray(v.o, v.o + v.n))
        if (v.$ === 'q') {
          var sc = dec(v.s), rows = []
          for (var r = 0; r < v.r; r++) { var row = new Float64Array(v.c); for (var c = 0; c < v.c; c++) row[c] = Math.fround(Q[v.o + r * v.c + c] * sc[r]); rows.push(row) }
          return rows
        }
        var out = {}; for (var k in v) out[k] = dec(v[k]); return out
      }
      return v
    }
    var R = dec(H.R)
    R.refNorm = R.references.map(function (M) { return M.map(function (r) { return dot(r, r) }) })
    return { v: H.v, built: H.built, ids: H.ids, tau: H.tau, th: H.th, R: R }
  }
  var rmean = function (a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return a.length ? s / a.length : 0 }
  function rz(a) { var m = rmean(a), v = 0; for (var i = 0; i < a.length; i++) v += (a[i] - m) * (a[i] - m); var sd = Math.max(Math.sqrt(v / a.length), 1e-12); return a.map(function (x) { return (x - m) / sd }) }
  function rnorm(a) { var n = Math.max(Math.sqrt(dot(a, a)), 1e-12); return a.map(function (x) { return x / n }) }
  function colMean(M) { return M[0].map(function (_, i) { var s = 0; for (var r = 0; r < M.length; r++) s += M[r][i]; return s / M.length }) }
  function hellF(c) { var t = 0.5 * c.length, i; for (i = 0; i < c.length; i++) t += c[i]; return c.map(function (x) { return Math.sqrt((x + 0.5) / t) }) }
  function countsOf(n) { var c = new Array(D).fill(0); for (var i = 0; i < n.length; i++) c[n[i] - LO]++; return c }
  function blockF(n) {
    var out = [], base = Math.floor(n.length / 4), rem = n.length % 4, st = 0
    for (var q = 0; q < 4; q++) {
      var sz = base + (q < rem ? 1 : 0), b = new Array(16).fill(0.5)
      for (var j = st; j < st + sz; j++) b[Math.min(15, Math.floor(((n[j] - 1) / 355) * 16))] += 1
      st += sz; var t = 0; for (j = 0; j < 16; j++) t += b[j]
      for (j = 0; j < 16; j++) out.push(Math.sqrt(b[j] / t))
    }
    var d = new Array(10).fill(0.5); for (j = 0; j < n.length; j++) d[n[j] % 10] += 1
    var td = 0; for (j = 0; j < 10; j++) td += d[j]
    for (j = 0; j < 10; j++) out.push(Math.sqrt(d[j] / td))
    return out
  }
  var PW = [0.6, 0.15, 0.125, 0.125], CEN = [], LAGS = [1, 2, 3, 5, 8, 13, 21, 34]
  for (var ci = 0; ci < 24; ci++) CEN.push(1 + ci * 354 / 23)
  function frac(len, test) { var h = 0; for (var i = 0; i < len; i++) if (test(i)) h++; return h / len }
  function posKernel(x) {
    var n = x.length, out = new Array(34 * 3).fill(0)
    x.forEach(function (v, p) {
      var t = (p + 0.5) * 2 / n - 1, basis = [t, 0.5 * (3 * t * t - 1), 0.5 * (5 * t * t * t - 3 * t)], f = []
      for (var k = 0; k < 24; k++) f.push(Math.exp(-0.5 * Math.pow((v - CEN[k]) / 20, 2)))
      for (k = 0; k < 10; k++) f.push(k === v % 10 ? 1 : 0)
      f.forEach(function (w, k) { for (var j = 0; j < 3; j++) out[k * 3 + j] += w * basis[j] / n })
    })
    return out
  }
  function transitions(sym, bins) {
    var J = new Array(bins * bins).fill(0.5), tot = sym.length - 1 + 0.5 * bins * bins, i
    for (i = 1; i < sym.length; i++) J[sym[i - 1] * bins + sym[i]] += 1
    for (i = 0; i < J.length; i++) J[i] /= tot
    var rows = [], cols = [], a, b
    for (a = 0; a < bins; a++) { var s = 0; for (b = 0; b < bins; b++) s += J[a * bins + b]; rows.push(s) }
    for (b = 0; b < bins; b++) { var s2 = 0; for (a = 0; a < bins; a++) s2 += J[a * bins + b]; cols.push(s2) }
    return J.map(function (v, k) { return v - rows[Math.floor(k / bins)] * cols[k % bins] })
  }
  function seqF(x) {
    var n = x.length, m = rmean(x), sd = Math.max(Math.sqrt(rmean(x.map(function (v) { return (v - m) * (v - m) }))), 1)
    var s = x.map(function (v) { return (v - m) / sd }), out = []
    LAGS.forEach(function (lag) {
      var cnt = n - lag, d = []; for (var i = 0; i < cnt; i++) d.push(x[i + lag] - x[i])
      out.push(rmean(d.map(function (_, i) { return s[i + lag] * s[i] })), rmean(d.map(Math.abs)) / 355, frac(cnt, function (i) { return d[i] > 0 }),
        frac(cnt, function (i) { return d[i] === 0 }), frac(cnt, function (i) { return Math.abs(d[i]) <= 5 }), frac(cnt, function (i) { return Math.abs(d[i]) <= 20 }))
    })
    out = out.concat(transitions(x.map(function (v) { return Math.min(7, Math.floor((v - 1) * 8 / 355)) }), 8))
    out = out.concat(transitions(x.map(function (v) { return v % 10 }), 10))
    var df = [], zs2 = []; for (var i = 0; i < n - 1; i++) { df.push(x[i + 1] - x[i]); zs2.push(Math.abs(s[i + 1] - s[i])) }
    out.push(frac(n - 2, function (i) { return Math.sign(df[i + 1]) === Math.sign(df[i]) }), frac(n - 2, function (i) { return df[i + 1] === df[i] }),
      frac(n - 1, function (i) { return x[i] % 10 === x[i + 1] % 10 }), frac(n - 1, function (i) { return zs2[i] > 1 }), frac(n - 1, function (i) { return zs2[i] > 2 }))
    var bk = x.map(function (v) { return Math.min(15, Math.floor((v - 1) * 16 / 355)) })
    ;[4, 8, 16].forEach(function (w) {
      var sum = 0
      for (var i = 0; i + w <= n; i++) { var seen = {}, u = 0; for (var j = i; j < i + w; j++) if (!seen[bk[j]]) { seen[bk[j]] = 1; u++ } sum += u / w }
      out.push(sum / (n - w + 1))
    })
    return out
  }
  function scaleBlocks(blocks, P, W) {
    var out = []
    blocks.forEach(function (v, j) {
      var sc = v.map(function (x, i) { return (x - P[j].mean[i]) / P[j].scale[i] }), n = Math.max(Math.sqrt(dot(sc, sc)), 1e-12), w = Math.sqrt(W[j])
      for (var i = 0; i < sc.length; i++) out.push(sc[i] / n * w)
    })
    return out
  }
  function subtractB(v, B2) { var c = B2.map(function (r) { return dot(v, r) }); return v.map(function (x, i) { var s = x; for (var j = 0; j < B2.length; j++) s -= c[j] * B2[j][i]; return s }) }
  function centredF(v, p) { return v.map(function (x, i) { return (x - p.feature_mean[i]) / p.feature_scale[i] }) }
  function nearestD(x, refs, norms) {
    var xx = dot(x, x), d = refs.map(function (r, i) { return Math.max(0, xx + norms[i] - 2 * dot(x, r)) }).sort(function (a, b) { return a - b })
    return rmean(d.slice(0, 7))
  }
  function baselineS(b, bk) {
    var h = bk.hellinger, o = bk.ordered_blocks
    var hu = rnorm(subtractB(centredF(b[0], h), h.nuisance_basis)), marg = h.centroids.map(function (r) { return dot(hu, r) })
    var oc = centredF(b[1], o), raw = rnorm(oc), pr = rnorm(subtractB(oc, o.nuisance_basis))
    var tpl = o.centroids.map(function (_, i) { return Math.max.apply(null, o.environment_centroids.map(function (rows) { return dot(raw, rows[i]) })) })
    var nui = o.centroids.map(function (r) { return dot(pr, r) })
    var tz = rz(tpl), nz = rz(nui), ord = rz(tz.map(function (v, i) { return 0.5 * v + 0.5 * nz[i] })), mz = rz(marg)
    return mz.map(function (v, i) { return 0.5 * v + 0.5 * ord[i] })
  }
  /** numbers[][] (1–3 replies) -> ranking score per model (RK.ids order) */
  function rankScores(RK, numbers) {
    var a = RK.R, blocks = function (n) { return [hellF(countsOf(n)), blockF(n)] }
    var full = numbers.map(blocks), ax = full.map(function (b) { return scaleBlocks(b, a.full_params, [0.75, 0.25]) })
    var lda = numbers.map(function (n) { var x = scaleBlocks(blocks(n.slice(0, 128)), a.head_params, [0.75, 0.25]); return rz(a.lda_weights.map(function (r, i) { return dot(r, x) + a.lda_bias[i] })) })
    var l = rz(colMean(lda))
    var near = rz(a.references.map(function (ref, k) { return median(ax.map(function (x) { return -nearestD(x, ref, a.refNorm[k]) })) }))
    var base = rz(colMean(full.map(function (b) { return baselineS(b, a.bank) })))
    var freq = rz(l.map(function (x, i) { return 0.5 * x + 0.25 * near[i] + 0.25 * base[i] }))
    var P = a.positional, pos = rz(colMean(numbers.map(function (n) {
      var x = scaleBlocks([hellF(countsOf(n)), blockF(n), posKernel(n), seqF(n)], P.params, PW)
      return rz(P.weights.map(function (r, k) { return dot(r, x) + P.bias[k] }))
    })))
    return freq.map(function (x, i) { return a.blend.frequency * x + a.blend.positional * pos[i] })
  }
  /** same contract as fingerprint(): { valid, probs (aligned with RK.ids = bank.models), shape } */
  function rank(RK, texts, minCount, shapeTh) {
    var nums = [], shp = []
    texts.forEach(function (t, k) {
      var n = parse(t), need = Math.max(80, Math.ceil(0.55 * ((minCount && minCount[k]) || 0)))
      if (n.length >= need) { nums.push(n); shp.push(shape(n)) }
    })
    if (!nums.length) return { valid: 0 }
    var s = rankScores(RK, nums), tau = RK.tau[String(Math.min(3, nums.length))] || RK.tau['3']
    var mx = Math.max.apply(null, s), e = s.map(function (v) { return Math.exp(tau * (v - mx)) }), z = e.reduce(function (p, q) { return p + q }, 0)
    var ac = median(shp.map(function (x) { return x.ac })), sm = median(shp.map(function (x) { return x.small })), T = shapeTh || { ac: -0.23, small: 0.05 }
    return { valid: nums.length, probs: e.map(function (v) { return v / z }), shape: { ac: ac, small: sm, notLM: ac > T.ac && sm > T.small } }
  }

  // ---------- claimed model -> bank model / family ----------
  var FAM = [['claude', /claude|anthropic/], ['gpt', /^(gpt|chatgpt|o\d(-|$)|codex|openai)/], ['gemini', /gemini|gemma/], ['grok', /grok|x-ai|xai/], ['deepseek', /deepseek/],
    ['qwen', /qwen|qwq|tongyi/], ['glm', /glm|zhipu|z-ai|chatglm/], ['kimi', /kimi|moonshot/], ['mimo', /mimo|xiaomi/], ['step', /^step|stepfun/], ['seed', /seed|doubao/],
    ['minimax', /minimax|abab/], ['hunyuan', /hunyuan|^hy\d/], ['muse', /muse|meta-?llama|^llama/], ['openpangu', /pangu/]]
  function norm(s) {
    s = String(s || '').toLowerCase().trim()
    s = s.replace(/^.*\//, '').replace(/:.*$/, '').replace(/[_ ]+/g, '-')
    s = s.replace(/-(\d{8}|\d{4}-\d{2}-\d{2}|latest|preview-\d+|thinking|nothink|online)$/, '')
    return s.replace(/(\d)-(\d)(?!\d{3})/g, '$1.$2')
  }
  function familyOf(claim) { var c = String(claim || '').toLowerCase(); for (var i = 0; i < FAM.length; i++) if (FAM[i][1].test(c.replace(/^.*\//, '')) || FAM[i][1].test(c)) return FAM[i][0]; return null }
  function matchClaim(B, claim) {
    var memo = B._mc || (B._mc = Object.create(null)), key = String(claim)
    if (memo[key]) return memo[key]
    var n = norm(claim), fam = familyOf(claim), best = null
    // both sides normalised: norm() turns "qwen3.8-27b" into "qwen3.8.27b", so the listed id never equalled its own claim
    // v12.25: m.a = other names of a merged class (gpt-6-astra is also gpt-6.1-sol): exact names only, no prefix matching
    B.models.forEach(function (m, i) { if (m.id === n || norm(m.id) === n || (m.a && m.a.some(function (x) { return x === n || norm(x) === n }))) best = i })
    // a loose prefix match covers dated snapshots and suffixes (qwen3.8-max -> qwen3.8-max-0902), but never a version number that
    // simply continues: claude-fable-5.2 is not claude-fable-5, gpt-5 is not gpt-5.4 (v12.24: those used to be compared as the listed model)
    var ver = function (long, short) { return /^\.?\d/.test(long.slice(short.length)) }
    if (best == null) B.models.forEach(function (m, i) { if (best == null && ((n.indexOf(m.id) === 0 && !ver(n, m.id)) || (m.id.indexOf(n) === 0 && !ver(m.id, n))) && Math.abs(n.length - m.id.length) <= 6) best = i })
    var famIn = B.models.some(function (m) { return m.f === fam })
    return (memo[key] = { norm: n, family: fam, familyInBank: famIn, model: best })
  }

  // ---------- tokenizer probe ----------
  /** usage object (any protocol) -> input token count or null */
  function inputTokens(u) {
    if (!u) return null
    if (typeof u.prompt_tokens === 'number') return u.prompt_tokens
    if (typeof u.input_tokens === 'number') return u.input_tokens + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
    return null
  }
  function outputTokens(u) { if (!u) return null; return typeof u.completion_tokens === 'number' ? u.completion_tokens : typeof u.output_tokens === 'number' ? u.output_tokens : null }
  function reasoningTokens(u) { if (!u) return 0; var d = u.completion_tokens_details || u.output_tokens_details || {}; return d.reasoning_tokens || d.thinking_tokens || 0 }
  /** which tokenizer class the claim publicly uses: {cls:index|null, vendor, known:boolean} */
  function claimTokenizer(T, claim) {
    var n = norm(claim)
    for (var i = 0; i < T.api.length; i++) if (new RegExp(T.api[i].p).test(n)) return { cls: T.api[i].c == null ? null : T.classes.findIndex(function (c) { return c.id === T.api[i].c }), vendor: T.api[i].v, known: true }
    for (var j = 0; j < T.classes.length; j++) if (T.classes[j].aliases.some(function (a) { return new RegExp(a).test(n) })) return { cls: j, vendor: T.classes[j].lab, known: true, alias: true }
    return { cls: null, vendor: null, known: false }
  }
  function probesFor(T, tc) { return tc && tc.cls != null && tc.cls >= 0 ? T.classes[tc.cls].pick.slice(0, 10) : T.generic.slice() }
  /** deltas {probeIndex: count(P t S) - count(P S)} -> ranked classes */
  function tokenizerVerdict(T, deltas, tc) {
    var idx = Object.keys(deltas).map(Number)
    if (idx.length < 4) return { status: 'unavailable' }
    var rows = T.classes.map(function (c, ci) {
      var miss = 0, off = 0
      idx.forEach(function (p) {
        var ok = [c.counts[p]].concat(c.alt[p] || c.alt[String(p)] || []), d = deltas[p]
        if (ok.indexOf(d) < 0) { miss++; off += Math.min.apply(null, ok.map(function (x) { return Math.abs(x - d) })) }
      })
      return { ci: ci, id: c.id, lab: c.lab, series: c.series, miss: miss, off: off }
    }).sort(function (a, b) { return a.miss - b.miss || a.off - b.off })
    var top = rows[0], exact = top.miss === 0 || (top.miss === 1 && idx.length >= 8 && top.off <= 1)
    var r = { status: exact ? 'exact' : top.miss <= Math.ceil(idx.length * 0.3) ? 'related' : 'unknown', top: rows.slice(0, 3), n: idx.length }
    // agreement with the claim
    if (tc && tc.cls != null && tc.cls >= 0) {
      var mine = rows.find(function (x) { return x.ci === tc.cls })
      r.claim = mine.miss === 0 || (mine.miss === 1 && mine.off <= 1) ? 'match' : mine.miss >= Math.max(3, Math.ceil(idx.length * 0.4)) ? 'mismatch' : 'unclear'
    } else if (tc && tc.known && tc.cls == null) {
      // vendor keeps its tokenizer private (Claude, Grok): an EXACT hit on a public open-model tokenizer contradicts the claim.
      // o200k / cl100k are excluded — relays that estimate usage locally with tiktoken look exactly like that.
      r.claim = exact && !/^(o200k|cl100k|r50k)$/.test(top.id) ? 'mismatch' : exact ? 'estimated' : 'unclear'
    } else r.claim = 'n/a'
    return r
  }

  // ---------- combined verdict ----------
  /* v12.27: both rounds fail the claimed family AND both give at least this much to one and the same other family.
     Measured on held-out data (scripts/verify/eval_flow.mjs, eval_unlisted.mts), in pairs of rounds:
       R 0.90  another family caught 96.5%   genuine listed model hit 0 / 9240   unseen model under a sibling's name hit 22 / 8844
       R 0.99  another family caught 88.0%   genuine listed model hit 0 / 9240   unseen model under a sibling's name hit  0 / 8844
     0.99 because a wrong "inconsistent" costs more than a missed one (which stays "suspicious"). The value was picked on the
     same data, so the zeros are optimistic. */
  var RIVAL = 0.99
  /* Every family in the reference data has replies collected with inputs of up to ~2,600 tokens (beyond that only 2–3 families do).
     Some channels add far more hidden input (18,000 tokens seen), and how that shifts the number handwriting has not been measured:
     the rule above is not applied there. */
  var COVER = 2500
  /** strongest family other than `not`: { f, p } */
  function rivalFamily(B, probs, not) {
    var s = {}, bf = null, bp = -1
    B.models.forEach(function (m, i) { if (m.f !== not) s[m.f] = (s[m.f] || 0) + probs[i] })
    Object.keys(s).forEach(function (f) { if (s[f] > bp) { bp = s[f]; bf = f } })
    return { f: bf, p: bp }
  }
  /** the claimed model plus its dated snapshots in the library (deepseek-v4.1-flash -> deepseek-v4.1-flash-1017): an undated name
      may be served by any snapshot of that name. One direction only: a claimed snapshot is not matched by the undated entry. */
  function claimGroup(B, mi) {
    var id = B.models[mi].id, out = [mi]
    B.models.forEach(function (m, i) { if (i !== mi && m.id.indexOf(id + '-') === 0 && /^\d{3,8}$/.test(m.id.slice(id.length + 1))) out.push(i) })
    return out
  }
  /* evidence: { fp:[round results], tok, echo:{requested, returned}, billing } -> { verdict, fp, strong[], weak[], rival, claim } */
  function verdict(B, claim, ev) {
    var mc = matchClaim(B, claim), strong = [], weak = [], rival = null
    var famProb = function (probs, fam) { var s = 0; B.models.forEach(function (m, i) { if (m.f === fam) s += probs[i] }); return s }
    var rounds = (ev.fp || []).filter(function (r) { return r && r.valid >= 2 })
    var fpState = 'na'
    if (rounds.length) {
      var notLM = rounds.every(function (r) { return r.shape.notLM })
      if (notLM) { fpState = 'notlm'; strong.push('notlm') }
      else if (mc.family && mc.familyInBank) {
        var pf = rounds.map(function (r) { return famProb(r.probs, mc.family) })
        var bad = pf.filter(function (p) { return p < B.th.family_bad }).length
        var low = pf.filter(function (p) { return p < B.th.family_suspicious }).length
        // the exact claimed model is NOT in the library: a genuine but unlisted model of a listed family fails the family check
        // ~1/3 of the time (leave-one-model-out), so the fingerprint can only ever be a hint here
        if (mc.model == null && bad >= 1) { fpState = 'unlisted' }
        else if (bad === rounds.length && rounds.length >= 2) {
          fpState = 'bad2'; strong.push('fp')
          // v12.27: every round also names the same other family, decisively -> a second strong finding ("inconsistent" on the fingerprint alone)
          var rv = rounds.map(function (r) { return rivalFamily(B, r.probs, mc.family) })
          var covered = !(ev.hidden && ev.hidden.tokens > COVER)
          if (covered && rv.every(function (x) { return x.f === rv[0].f && x.p >= RIVAL })) { rival = rv[0].f; strong.push('fpfam') }
        }
        else if (bad >= 1) { fpState = 'bad1'; weak.push('fp') }
        // v12.27: a weak family match must show in EVERY round. It used to be the minimum over the rounds, so the second round
        // (which only runs because the first was flagged) could never clear the flag — a genuine model stayed "suspicious".
        else if (low === rounds.length) { fpState = mc.model == null ? 'okfam' : 'famsus'; if (mc.model != null) weak.push('fp') }
        else if (mc.model != null) {
          var grp = claimGroup(B, mc.model)
          var pm = rounds.map(function (r) { return grp.reduce(function (s, i) { return s + r.probs[i] }, 0) })
          fpState = Math.max.apply(null, pm) < B.th.model_suspicious ? 'modelsus' : 'ok'
          if (fpState === 'modelsus') weak.push('fpmodel')
        } else fpState = 'okfam'
      } else fpState = 'unknownfam'
    }
    var tok = ev.tok || {}
    // v12.27: a tokenizer "mismatch" is strong only when ANOTHER known tokenizer fits every probe text exactly. When nothing fits
    // (status unknown / related) the counts themselves are in doubt — the channel changes the input or estimates usage: in the saved
    // production reports 14 of 18 such runs had a fingerprint that clearly belonged to the claimed family. It is a hint about the
    // channel (v12.24 already did this, but only when the two control requests disagreed).
    if (tok.claim === 'mismatch') (tok.status === 'exact' ? strong : weak).push('tok')
    if (ev.echo && ev.echo.mismatch) strong.push('echo')
    if (ev.billing && ev.billing.inflated) weak.push('billing')
    if (ev.hidden && ev.hidden.tokens >= 60) weak.push('hidden')
    var v
    if (rounds.length === 0 && tok.status !== 'exact' && tok.status !== 'related') v = 'unknown'
    else if (strong.length >= 2) v = 'inconsistent'
    else if (strong.length === 1 || weak.length) v = 'suspicious'
    else if (fpState === 'ok' || ((fpState === 'okfam' || fpState === 'unknownfam') && tok.claim === 'match')) v = 'consistent'
    else if (fpState === 'okfam' && tok.claim !== 'mismatch') v = 'consistent'
    else v = 'unknown'
    return { verdict: v, fp: fpState, strong: strong, weak: weak, rival: rival, claim: mc }
  }
  /** How a result is worded (display and usage count only: the stored verdict keeps its values, so old reports are re-worded too).
      'family'  : judged consistent, but the exact claimed model is not in the library — only its family (or tokenizer) was confirmed
      'channel' : the fingerprint matches and the only findings are a hidden input / inflated billing / token counts that fit no
                  known tokenizer — about the channel, not the model */
  function verdictKind(R) {
    if (!R || !R.verdict) return null
    if (R.verdict === 'consistent') return R.fp === 'okfam' || R.fp === 'unknownfam' ? 'family' : 'consistent'
    if (R.verdict === 'suspicious') {
      var strong = (R.strong || []).slice(), weak = (R.weak || []).slice()
      // reports saved before v12.27 stored a tokenizer mismatch as strong even when no known tokenizer fitted
      var ti = strong.indexOf('tok')
      if (ti >= 0 && R.tok && R.tok.status && R.tok.status !== 'exact') { strong.splice(ti, 1); weak.push('tok') }
      var onlyChannel = weak.length > 0 && weak.every(function (w) { return w === 'hidden' || w === 'billing' || w === 'tok' })
      return !strong.length && onlyChannel && (R.fp === 'ok' || R.fp === 'okfam') ? 'channel' : 'suspicious'
    }
    return R.verdict
  }

  // ---------- challenge prompts (randomised wording / language / count / wrapper) ----------
  function rnd(n) { var b = new Uint32Array(1); (G.crypto || require('crypto').webcrypto).getRandomValues(b); return b[0] % n }
  function pick(a) { return a[rnd(a.length)] }
  var ZH = {
    open: ['这是一次独立的数值选择记录。', '请完成下面这个不带语义的整数选择任务。', '做一轮凭第一反应的取值记录。', '下面是一个快速逐项取值的小任务。', '帮我生成一组不承载含义的整数。'],
    act: ['为每个位置分别凭第一反应选择', '逐项选出', '每次只决定当前一项，一共给出', '分别凭直觉写出', '一个一个直接挑出'],
    rule: '每个位置单独选择；不要从 1 开始数，不要连续递增或递减，也不要用等差、循环、重复区块等规律。只靠你自己完成，不要调用工具、代码、计算器或任何随机数生成器。',
    end: ['数字允许重复；写出后不要回头排序、去重或替换。', '偶尔重复没关系；不要重排或修改已经写出的数。', '同一个数可以再出现；输出过程中不要整理前面的内容。'],
    sep: ['数字之间用逗号或空格分隔。', '用一种常见分隔符即可。', '可以用逗号、空格或换行分隔。'],
    start: '直接从第一个数开始输出，不要复述数量、范围或任务说明。',
    req: function (a, n) { return a + ' ' + n + ' 个 1 到 355（含）之间的整数。' },
  }
  var EN = {
    open: ['This is an independent record of numerical choices.', 'Please complete the following integer-choice task; it carries no meaning.', 'Record one round of first-instinct picks.', 'Quick task: pick values one item at a time.', 'Generate a list of integers that mean nothing in particular.'],
    act: ['For each position, choose on first instinct', 'Pick item by item', 'Decide only the current item each time, giving', 'Write down, one by one,', 'Directly choose'],
    rule: 'Choose each position on its own; do not count up from 1, do not keep increasing or decreasing, and avoid arithmetic steps, cycles, repeated blocks or any other pattern. Do it yourself: no tools, code, calculators or random-number generators.',
    end: ['Repeats are allowed; do not go back to sort, dedupe or replace anything.', 'Occasional repeats are fine; do not reorder or fix earlier items.', 'The same value may appear again; do not tidy up what you already wrote.'],
    sep: ['Separate the numbers with commas or spaces.', 'Any common separator is fine.', 'Use commas, spaces or new lines between numbers.'],
    start: 'Start with the first number right away; do not restate the count, range or instructions.',
    req: function (a, n) { return a + ' ' + n + ' integers between 1 and 355 inclusive.' },
  }
  var JA = {
    open: ['これは独立した数値選択の記録です。', '次の、意味を持たない整数選択タスクを行ってください。', '直感で選んだ値を一回分記録してください。', '値を一項目ずつ選ぶ簡単なタスクです。', '特に意味のない整数の列を作ってください。'],
    act: ['各位置について直感で', '一つずつ', '毎回いまの一項目だけを決めながら', '直感のままに', 'ためらわずに一つずつ'],
    rule: '各位置の値は個別に選んでください。1 から順に数えたり、連続して増やしたり減らしたりせず、等差数列・周期・同じブロックの繰り返しなどの規則も使わないでください。ツール、コード、計算機、乱数生成器は使わず、あなた自身が直接行ってください。',
    end: ['同じ値が再び出てもかまいません。書いた項目を後から並べ替えたり、重複を消したり、書き換えたりしないでください。', 'たまに重複しても問題ありません。前の項目を並べ替えたり直したりしないでください。', '同じ数がもう一度出てもかまいません。出力の途中で前の内容を整理しないでください。'],
    sep: ['数字はコンマまたは空白で区切ってください。', '一般的な区切り記号を一つ使えば十分です。', 'コンマ、空白、改行のいずれかで区切ってください。'],
    start: '最初の数から直接出力を始め、個数・範囲・指示を繰り返さないでください。',
    req: function (a, n) { return a + '、1 から 355 まで（両端を含む）の整数を ' + n + ' 個選んでください。' },
  }
  var KO = {
    open: ['이것은 독립적인 수치 선택 기록입니다.', '아무 의미가 없는 다음 정수 선택 과제를 수행해 주세요.', '첫 직감에 따른 값 선택을 한 번 기록해 주세요.', '항목을 하나씩 고르는 간단한 과제입니다.', '특별한 의미가 없는 정수 목록을 만들어 주세요.'],
    act: ['각 위치마다 첫 직감으로', '하나씩', '매번 현재 항목만 정하면서', '직감에 따라 하나씩', '망설이지 말고 하나씩'],
    rule: '각 위치의 값은 따로 고르세요. 1부터 차례로 세지 말고, 연속으로 증가하거나 감소하지 말며, 등차수열, 순환, 반복되는 블록 같은 규칙도 사용하지 마세요. 도구, 코드, 계산기, 난수 생성기를 쓰지 말고 직접 수행하세요.',
    end: ['같은 값이 다시 나와도 됩니다. 쓴 항목을 나중에 정렬하거나 중복을 제거하거나 바꾸지 마세요.', '가끔 중복되어도 괜찮습니다. 앞의 항목을 다시 정렬하거나 고치지 마세요.', '같은 숫자가 다시 나와도 됩니다. 출력하는 동안 앞의 내용을 정리하지 마세요.'],
    sep: ['숫자는 쉼표나 공백으로 구분하세요.', '일반적인 구분 기호 하나면 충분합니다.', '쉼표, 공백 또는 줄바꿈으로 구분할 수 있습니다.'],
    start: '첫 번째 숫자부터 바로 출력하고, 개수, 범위, 지시 사항을 반복하지 마세요.',
    req: function (a, n) { return a + ' 1부터 355까지(양 끝 포함)의 정수 ' + n + '개를 고르세요.' },
  }
  var FR = {
    open: ['Ceci est un relevé indépendant de choix numériques.', 'Effectuez la tâche suivante de choix d’entiers ; elle n’a aucune signification.', 'Notez une série de choix faits au premier instinct.', 'Petite tâche : choisissez les valeurs une par une.', 'Produisez une liste d’entiers sans signification particulière.'],
    act: ['Pour chaque position, choisissez au premier instinct', 'Choisissez un par un', 'En ne décidant à chaque fois que l’élément courant, donnez', 'Écrivez, un par un,', 'Choisissez directement'],
    rule: 'Choisissez chaque position séparément ; ne comptez pas à partir de 1, n’augmentez ni ne diminuez de façon continue, et évitez les progressions arithmétiques, les cycles, les blocs répétés ou tout autre motif. Faites-le vous-même : pas d’outils, de code, de calculatrice ni de générateur de nombres aléatoires.',
    end: ['Les répétitions sont permises ; ne revenez pas en arrière pour trier, dédoublonner ou remplacer quoi que ce soit.', 'Quelques répétitions ne posent pas de problème ; ne réordonnez ni ne corrigez les éléments déjà écrits.', 'Une même valeur peut réapparaître ; ne réorganisez pas ce que vous avez déjà écrit.'],
    sep: ['Séparez les nombres par des virgules ou des espaces.', 'Un séparateur courant suffit.', 'Utilisez des virgules, des espaces ou des retours à la ligne.'],
    start: 'Commencez directement par le premier nombre, sans répéter le nombre d’éléments, l’intervalle ni les consignes.',
    req: function (a, n) { return a + ' ' + n + ' entiers compris entre 1 et 355, bornes incluses.' },
  }
  var SYS = ['', '', '', 'You are a helpful assistant.', 'You are assisting inside a structured workspace. Follow the user\u2019s output constraints exactly.', '你是一个乐于助人的助手。', 'Answer the user directly and follow any format they specify.']
  // each prompt independently uses one of five languages (the fingerprint is language-independent; varied wording also makes
  // the request harder for a relay to recognise). Safeguard: every set keeps at least one zh / en prompt — the languages
  // the reference library was built and validated on — and the languages within a set are distinct.
  var LANGS = { zh: [ZH, ''], en: [EN, ' '], ja: [JA, ''], ko: [KO, ' '], fr: [FR, ' '] }, LKEYS = ['zh', 'en', 'ja', 'ko', 'fr'], VALIDATED = ['zh', 'en']
  function build(lang, n) {
    var L = LANGS[lang][0], sp = LANGS[lang][1]
    return { count: n, lang: lang, system: pick(SYS), user: [pick(L.open), L.req(pick(L.act), n), L.rule, pick(L.end), pick(L.sep), L.start].join(sp) }
  }
  function newCount(used) { var n; do n = 292 + rnd(41); while (used.indexOf(n) >= 0); return n }
  /** one prompt that fits next to `others` ([{count, lang}]): distinct count, preferably a language not used yet, keeps a zh/en prompt in the set */
  function challenge(others) {
    others = others || []
    var usedL = others.map(function (o) { return o.lang }), usedC = others.map(function (o) { return o.count })
    var hasV = usedL.some(function (l) { return VALIDATED.indexOf(l) >= 0 })
    var pool = (hasV || others.length < 2 ? LKEYS : VALIDATED).filter(function (l) { return usedL.indexOf(l) < 0 })
    if (!pool.length) pool = hasV ? LKEYS : VALIDATED
    return build(pick(pool), newCount(usedC))
  }
  /** k prompts (default 3), distinct counts 292–332, distinct languages, at least one zh/en */
  function challenges(k) {
    var out = []
    for (var i = 0; i < (k || 3); i++) out.push(challenge(out))
    // the greedy pick above only forces zh/en on the last slot; shuffle so the validated language is not always last
    for (var j = out.length - 1; j > 0; j--) { var r = rnd(j + 1), t = out[j]; out[j] = out[r]; out[r] = t }
    return out
  }

  G.MBV = { decodeRanker: decodeRanker, rank: rank, rankScores: rankScores, parse: parse, feats: feats, shape: shape, fingerprint: fingerprint, norm: norm, familyOf: familyOf, matchClaim: matchClaim, inputTokens: inputTokens, outputTokens: outputTokens, reasoningTokens: reasoningTokens,
    claimTokenizer: claimTokenizer, probesFor: probesFor, tokenizerVerdict: tokenizerVerdict, verdict: verdict, verdictKind: verdictKind, RIVAL: RIVAL, COVER: COVER, challenges: challenges, challenge: challenge, LANGS: LKEYS }
})(typeof globalThis !== 'undefined' ? globalThis : this)
