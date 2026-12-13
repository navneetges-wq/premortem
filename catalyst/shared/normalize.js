/* Normalizes a Premortem /results response into a Qurum evidence packet. Pure functions. */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.PremortemNormalize = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  const https = u => (typeof u === 'string' && /^https:\/\//.test(u)) ? u : '';
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const parse = v => { if (typeof v !== 'string') return v; try { return JSON.parse(v.replace(/'/g, '"')); } catch (e) { return []; } };

  function causeToTheme(cause, cast) {
    if (!cast) return null;
    const c = String(cause || '').toLowerCase();
    const t = cast.themes.find(t => t.reportedCause.some(r => c.includes(r.toLowerCase()) || r.toLowerCase().includes(c)));
    return t ? t.id : 'unknown_cause';
  }

  /* raw: the Premortem results object. meta: {source, snapshotLabel, idea} */
  function normalizeReport(raw, cast, meta) {
    meta = meta || {};
    const sc = raw.score || {}, pm = raw.premortem || {}, risk = raw.risk || {};
    const researchDate = raw.last_run || null;
    const version = `${raw.niche}@${researchDate || 'undated'}`;
    const byName = {}; (raw.companies || []).forEach(c => { byName[c.name] = c; });
    const evidence = [], findings = [], warnings = [];
    let n = 0;
    (pm.risks || []).forEach((r, i) => {
      const f = { id: 'S' + (i + 1), cause: r.cause, count: r.count || 0, theme: causeToTheme(r.cause, cast), evidenceIds: [], units: [], survivors: (r.survivors || []).map(s => ({ name: s.name || s, note: clip(s.adaptation || s.note || s.what || '', 200), source: https(s.source) })), warningSign: clip(r.warning_sign, 240) };
      (r.examples || []).forEach(ex => {
        const co = byName[ex.name] || {};
        const src = https(ex.source) || https((co.sources || [])[0]);
        const id = 'E' + String(++n).padStart(2, '0');
        evidence.push({ id, findingId: f.id, kind: ex.quoted ? 'supported_finding' : 'attributed_account', company: ex.name, claim: clip(ex.proof, 300), source: src, date: co.closed_year || co.status_year || '', scope: [co.country, co.status, co.kind, co.founded_year ? 'founded ' + co.founded_year : ''].filter(Boolean).join(' · '), eventUnit: ex.name, quoted: !!ex.quoted });
        f.evidenceIds.push(id);
        if (src && !f.units.includes(ex.name)) f.units.push(ex.name);
      });
      findings.push(f);
    });
    const shut = sc.shutDown || 0, notRep = pm.notReported || 0;
    if (sc.notEnough) warnings.push(String(sc.notEnough));
    if (sc.closestWarning) warnings.push(String(sc.closestWarning));
    if (notRep) warnings.push(`${notRep} of ${shut} counted shut-downs have no reported cause.`);
    if (raw.deepening) warnings.push('Premortem is still researching this idea more deeply.');
    const qualityGap = !!(sc.notEnough || sc.closestWarning || (shut && notRep / shut >= 1 / 3) || (sc.counted || 0) < 5);
    const observations = [
      { id: 'R1', kind: 'report_observation', text: `Premortem counted ${sc.counted ?? 'n/a'} companies in the main comparison: ${shut} shut down, ${sc.running ?? 'n/a'} running.` },
      { id: 'R2', kind: 'report_observation', text: `Premortem lists ${(raw.companies || []).length} company records for “${raw.niche}”.` }
    ];
    if (risk.score != null) observations.push({ id: 'R3', kind: 'report_observation', text: `Premortem's risk score for this sample is ${risk.score}/100 (${risk.label || ''}), based on ${risk.basedOn ?? sc.counted} companies.` });
    const order = { 'shut down': 0, acquired: 1, running: 2 };
    const hand = v => (Array.isArray(v) ? v : []).map(x => typeof x === 'string' ? x : x && typeof x === 'object' ? clip(Object.values(x).filter(y => typeof y === 'string').join(': '), 200) : '').filter(Boolean);
    const sorted = (raw.companies || []).map((c, i) => ({ c, i })).sort((a, b) => (order[a.c.status] ?? 3) - (order[b.c.status] ?? 3) || a.i - b.i);
    const companyRecords = sorted.map(({ c }, k) => ({
      id: 'C' + String(k + 1).padStart(2, '0'), name: c.name, status: c.status, group: c.group || '', match: c.match || '', inNiche: c.in_niche !== false,
      country: c.country || '', founded: c.founded_year || '', closed: c.closed_year || '', statusYear: c.status_year || '', kind: c.kind || '', raised: c.money_raised || '',
      what: clip(c.what_they_did, 200), oneLine: clip(c.one_line, 200), story: clip(c.story, 700), reasons: hand(c.reasons).slice(0, 4),
      causes: (c.causes || []).map(x => ({ cause: x.cause, proof: clip(x.proof, 260) })).slice(0, 4), handled: hand(c.risks_handled).slice(0, 4),
      founderWords: clip(c.founder_words, 320), founderUrl: https(c.founder_writeup_url), website: c.website || '', sources: (c.sources || []).map(https).filter(Boolean).slice(0, 5), kindOfAccount: 'attributed_account'
    }));
    return {
      companyRecords, version, niche: raw.niche, researchDate, source: meta.source || 'snapshot', sourceLabel: meta.snapshotLabel || '',
      score: { counted: sc.counted, shutDown: shut, running: sc.running, percent: sc.percent, notReported: notRep, basedOn: pm.basedOn },
      risk: { score: risk.score ?? null, label: risk.label || '', basedOn: risk.basedOn, parts: (risk.parts || []).map(p => ({ name: p.name, weight: p.weight, value: p.value, detail: p.detail })) },
      observations, evidence, findings, warnings, qualityGap, pattern: pm.pattern || null, basedOn: pm.basedOn || null,
      checklist: (pm.checklist || []).map(q => ({ question: q.question, cause: q.cause, flag: q.flag, count: q.count || 0, examples: (q.examples || []).map(e => ({ name: e.name, source: https(e.source) })) })),
      companyCount: (raw.companies || []).length,
      companies: (raw.companies || []).map(c => ({ name: c.name, status: c.status, group: c.group, country: c.country, closed: c.closed_year, one_line: clip(c.one_line, 140) })),
      raw: meta.keepRaw ? raw : undefined
    };
  }

  /* Turn the LLM assessment + packet into router signals. Only supported, sourced findings can ever be 'supported'. */
  function buildSignals(packet, assess, cast) {
    const themeIds = new Set(cast.themes.map(t => t.id));
    const A = Object.fromEntries(((assess && assess.signals) || []).map(s => [s.id, s]));
    return packet.findings.map(f => {
      const a = A[f.id] || {};
      const theme = themeIds.has(a.theme) ? a.theme : f.theme;
      return { id: f.id, theme, units: f.units, support: f.units.length ? 'supported' : 'context', fit: ['direct', 'transferable', 'weak'].includes(a.fit) ? a.fit : 'weak', relevant: [0, 1, 2].includes(a.relevant) ? a.relevant : 1, gate: !!a.gate, founderNo: false, directDocument: false };
    });
  }

  function checkCites(text, ids) {
    const ok = new Set(ids); const bad = [];
    const out = String(text || '').replace(/\[([A-Z]{1,2}\d{1,3})\]/g, (m, id) => { if (ok.has(id)) return m; bad.push(id); return '[unsourced]'; });
    return { text: out, bad };
  }
  /* Everything Premortem found, as text for the model. Every line carries an ID the model must cite. */
  function toPromptText(p, maxChars) {
    maxChars = maxChars || 90000;
    const L = [];
    L.push(`REPORT ${p.version} (${p.sourceLabel || p.source})`);
    L.push(`SCORE counted=${p.score.counted} shutDown=${p.score.shutDown} running=${p.score.running} shutDownPercent=${p.score.percent} shutDownsWithNoReportedCause=${p.score.notReported}`);
    if (p.risk.score != null) L.push(`RISK ${p.risk.score}/100 (${p.risk.label}) based on ${p.risk.basedOn} companies. Parts: ` + p.risk.parts.map(x => `${x.name} [weight ${x.weight}%, value ${x.value}] ${x.detail}`).join('; '));
    p.observations.forEach(o => L.push(`${o.id} [report_observation] ${o.text}`));
    p.warnings.forEach(w => L.push(`WARNING ${w}`));
    if (p.pattern) { if (p.pattern.shut_down) L.push(`PATTERN (interpretation, Premortem's reading) shut down: ${p.pattern.shut_down}`); if (p.pattern.running) L.push(`PATTERN (interpretation) running: ${p.pattern.running}`); }
    (p.checklist || []).forEach((q, i) => L.push(`RF${i + 1} [red-flag question] ${q.question} | cause: ${q.cause} | flag: ${q.flag} | ${q.count} cases: ${(q.examples || []).map(e => e.name).join(', ')}`));
    p.findings.forEach(f => {
      L.push(`${f.id} cause="${f.cause}" mappedTheme=${f.theme} reported=${f.count} sourcedCases=${f.units.length}` + (f.warningSign ? ` | early warning sign (interpretation): ${f.warningSign}` : ''));
      f.evidenceIds.forEach(id => { const e = p.evidence.find(x => x.id === id); L.push(`  ${e.id} [${e.kind}] ${e.company} (${e.date || 'date n/a'}; ${e.scope}): ${e.claim} <${e.source || 'no link'}>`); });
      if (f.survivors.length) L.push(`  survivors: ${f.survivors.map(x => x.name + (x.note ? ' - ' + x.note : '')).join('; ')}`);
    });
    const line = (c, full) => `${c.id} ${c.name} | ${c.status}${c.closed || c.statusYear ? ' ' + (c.closed || c.statusYear) : ''} | ${c.country || 'country n/a'} | ${c.kind || ''} | founded ${c.founded || 'n/a'} | raised: ${c.raised || 'n/a'} | ${c.match}${c.inNiche ? '' : ' (outside niche)'} | what: ${c.what}` +
      (c.oneLine ? ` | summary: ${c.oneLine}` : '') + (c.causes.length ? ` | causes: ${c.causes.map(x => x.cause + ' - ' + x.proof).join(' // ')}` : '') + (c.handled.length ? ` | how they handled risks: ${c.handled.join(' // ')}` : '') +
      (full && c.story ? ` | story: ${c.story}` : '') + (full && c.founderWords ? ` | founder's reported words: “${c.founderWords}”` : '') + ` | ${c.sources.length} source link${c.sources.length === 1 ? '' : 's'}`;
    const head = L.join('\n'); let body = p.companyRecords.map(c => line(c, true));
    let txt = head + '\nCOMPANY RECORDS (Premortem\'s account from linked sources; each is an attributed account, not independent verification):\n' + body.join('\n');
    if (txt.length > maxChars) { body = p.companyRecords.map(c => line(c, c.match === 'same idea')); txt = head + '\nCOMPANY RECORDS (shortened):\n' + body.join('\n'); }
    if (txt.length > maxChars) txt = txt.slice(0, maxChars) + '\n[truncated]';
    return txt;
  }
  return { normalizeReport, buildSignals, checkCites, causeToTheme, clip, toPromptText };
});
