'use strict';
/* Premortem MCP server core. Transport-agnostic: feed it parsed JSON-RPC messages, get responses back.
   Works over HTTP (Streamable HTTP, stateless), stdio, or inside the Catalyst api function. No dependencies. */
const N = require('./normalize.js');

const SERVER_INFO = { name: 'premortem', title: 'Premortem: who already tried this idea', version: '1.0.0' };
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const bad = (id, code, message, data) => ({ jsonrpc: '2.0', id: id === undefined ? null : id, error: Object.assign({ code, message }, data ? { data } : {}) });

function createMcp(api, opts) {
  opts = opts || {};
  const allowResearch = !!opts.allowResearch;
  const nicheList = () => api.niches();
  const fold = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const findNiche = name => { const w = fold(name); return nicheList().find(n => fold(n.name) === w) || null; };
  const needNiche = name => {
    const n = findNiche(name); if (n) return n;
    const hits = search(name).slice(0, 5).map(x => x.name);
    const e = new Error(`Unknown business type "${name}". Call list_business_types first.` + (hits.length ? ` Closest: ${hits.join('; ')}.` : '')); e.userFacing = true; throw e;
  };
  function search(q) {
    const toks = String(q || '').toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length > 2);
    if (!toks.length) return nicheList();
    return nicheList().map(n => { const hay = (n.name + ' ' + (n.about || '')).toLowerCase(); const score = toks.reduce((s, t) => s + (n.name.toLowerCase().includes(t) ? 3 : hay.includes(t) ? 1 : 0), 0); return { n, score }; })
      .filter(x => x.score > 0).sort((a, b) => b.score - a.score).map(x => x.n);
  }
  async function report(niche, idea) {
    const useIdea = allowResearch && idea ? String(idea).slice(0, 200) : '';
    const raw = await api.results(niche.name, useIdea);
    if (!raw || !raw.niche) { const e = new Error('Premortem returned no report for this business type.'); e.userFacing = true; throw e; }
    return { raw, p: N.normalizeReport(raw, null, { source: 'live', snapshotLabel: 'Premortem live API' }), ideaIgnored: !!idea && !useIdea };
  }

  const TOOLS = {
    list_business_types: {
      title: 'List Premortem business types',
      description: "Premortem sorts every idea into one of about 117 business types (for example \"food delivery\", \"home food and tiffin\", \"footwear and sneaker brands\"). Call this first to find the exact name to pass to get_report. Optional query filters by keywords in the name or description. Read-only.",
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Keywords such as "tiffin subscription" or "sneakers".' } } },
      annotations: { readOnlyHint: true, openWorldHint: false },
      run: async a => ({ businessTypes: search(a.query).slice(0, 40).map(n => ({ name: n.name, about: n.about })), total: nicheList().length })
    },
    get_report: {
      title: 'Get a Premortem report',
      description: "Returns Premortem's whole assessment for a business type: research date and version, the score and its weighted parts, observations, failure causes with cited examples (IDs E01...), the red-flag checklist, Premortem's pattern reading, warnings, and an index of every company record (C01...). Company details (story, causes, sources, how they handled risks) come from get_companies. Every record is Premortem's account of linked sources, not independent verification. Read-only.",
      inputSchema: { type: 'object', required: ['niche'], properties: { niche: { type: 'string', description: 'Exact business type name from list_business_types.' }, idea: { type: 'string', description: 'Optional one-line idea. Only honored when the server enables research, because it re-ranks closest companies and may start a background research job.' } } },
      annotations: { readOnlyHint: true, openWorldHint: false },
      run: async a => {
        const n = needNiche(a.niche); const { p, ideaIgnored } = await report(n, a.idea);
        const index = p.companyRecords.map(c => ({ id: c.id, name: c.name, status: c.status, group: c.group, year: c.closed || c.statusYear || '', country: c.country, match: c.match, oneLine: c.oneLine }));
        const out = Object.assign({}, p); delete out.companyRecords; delete out.companies; delete out.raw;
        return Object.assign(out, { companyIndex: index, companyCount: index.length, ideaIgnored, note: 'Use get_companies with ids, status or offset to read full company records.' });
      }
    },
    get_companies: {
      title: 'Get Premortem company records',
      description: "Returns full company records for a business type: status (shut down, acquired, running), country, years, funding, what they did, story from linked sources, reported causes with proof sentences, how they handled risks, the founder's reported words, and source links. Pass ids from get_report (such as C01) or filter by status; pages of 10 by default (up to 25). Read-only.",
      inputSchema: { type: 'object', required: ['niche'], properties: { niche: { type: 'string' }, ids: { type: 'array', items: { type: 'string' }, description: 'Company IDs such as C01.' }, status: { type: 'string', enum: ['shut down', 'acquired', 'running'] }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 25 } } },
      annotations: { readOnlyHint: true, openWorldHint: false },
      run: async a => {
        const n = needNiche(a.niche); const { p } = await report(n, '');
        let list = p.companyRecords; if (a.status) list = list.filter(c => c.status === a.status); if (Array.isArray(a.ids) && a.ids.length) { const want = new Set(a.ids); list = list.filter(c => want.has(c.id)); }
        const off = a.offset || 0, lim = Math.min(a.limit || 10, 25), page = list.slice(off, off + lim);
        return { niche: p.niche, version: p.version, total: list.length, offset: off, nextOffset: off + lim < list.length ? off + lim : null, companies: page };
      }
    },
    start_research: {
      title: 'Start deeper Premortem research',
      description: "Starts a background research job for a specific idea (web search plus analysis). It uses Premortem's limited search credits and is rate limited, so call get_report first and only start research when the evidence is thin. Returns a search id for get_research_status. This server may have research disabled.",
      inputSchema: { type: 'object', required: ['idea'], properties: { idea: { type: 'string', description: 'One-line idea in the founder\'s own words.' }, refresh: { type: 'boolean' } } },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      run: async a => {
        if (!allowResearch) { const e = new Error('Research is disabled on this server to protect Premortem\'s search credits. The owner can enable it (ALLOW_RESEARCH=1).'); e.userFacing = true; throw e; }
        return api.search(String(a.idea || '').slice(0, 200), !!a.refresh);
      }
    },
    get_research_status: {
      title: 'Check a Premortem research job',
      description: 'Returns the state (waiting, running, done, failed), progress text and a live feed for a search id from start_research. When done, call get_report for the business type. Read-only.',
      inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      annotations: { readOnlyHint: true, openWorldHint: false },
      run: async a => api.status(String(a.id || ''))
    },
    get_stats: {
      title: 'Premortem totals',
      description: 'Returns the totals Premortem shows on its home page (companies, shut-downs, sources). Read-only.',
      inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true, openWorldHint: false },
      run: async () => api.stats()
    }
  };

  function validate(def, args) {
    const sch = def.inputSchema, a = args && typeof args === 'object' ? args : {};
    for (const k of sch.required || []) if (a[k] === undefined || a[k] === null || a[k] === '') return `Missing required argument "${k}".`;
    for (const [k, p] of Object.entries(sch.properties || {})) {
      if (a[k] === undefined) continue;
      if (p.type === 'string' && typeof a[k] !== 'string') return `Argument "${k}" must be a string.`;
      if (p.type === 'integer' && !Number.isInteger(a[k])) return `Argument "${k}" must be an integer.`;
      if (p.type === 'boolean' && typeof a[k] !== 'boolean') return `Argument "${k}" must be true or false.`;
      if (p.type === 'array' && !Array.isArray(a[k])) return `Argument "${k}" must be an array.`;
      if (p.enum && !p.enum.includes(a[k])) return `Argument "${k}" must be one of: ${p.enum.join(', ')}.`;
    }
    return null;
  }

  async function handle(msg) {
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return bad(msg && msg.id, -32600, 'Invalid Request');
    const { id, method, params } = msg, note = id === undefined;
    try {
      if (method === 'initialize') {
        const want = params && params.protocolVersion;
        return ok(id, { protocolVersion: VERSIONS.includes(want) ? want : VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO,
          instructions: 'Premortem shows which companies already tried an idea, which shut down or are still running, why, and the odds. Typical flow: list_business_types, get_report, then get_companies for the records you need. Everything is Premortem\'s account of linked sources.' });
      }
      if (method.startsWith('notifications/')) return null;
      if (method === 'ping') return ok(id, {});
      if (method === 'tools/list') return ok(id, { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })) });
      if (method === 'tools/call') {
        const def = params && TOOLS[params.name];
        if (!def) return bad(id, -32602, `Unknown tool: ${params && params.name}`);
        const problem = validate(def, params.arguments); if (problem) return bad(id, -32602, problem);
        try {
          const result = await def.run(params.arguments || {});
          return ok(id, { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: false });
        } catch (e) {
          const m = e && e.userFacing ? e.message : `Premortem could not complete this request (${clip(e && e.message, 160)}).`;
          return ok(id, { content: [{ type: 'text', text: m }], isError: true });
        }
      }
      if (note) return null;
      return bad(id, -32601, `Method not found: ${method}`);
    } catch (e) { return bad(id, -32603, 'Internal error'); }
  }
  return { handle, tools: TOOLS };
}

/* Proxy to Premortem's public HTTP API (works anywhere with outbound HTTPS). */
function liveApi(base, niches) {
  const enc = encodeURIComponent;
  const get = async p => { const r = await fetch(base + p, { signal: AbortSignal.timeout(45000) }); if (!r.ok) throw new Error('Premortem API ' + r.status); return r.json(); };
  return {
    niches: () => niches,
    results: (niche, idea) => get(`/results?niche=${enc(niche)}${idea ? `&idea=${enc(idea)}` : ''}`),
    search: async (idea, refresh) => { const r = await fetch(base + '/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idea, refresh }), signal: AbortSignal.timeout(45000) }); if (!r.ok) throw new Error('Premortem API ' + r.status); return r.json(); },
    status: id => get(`/status?id=${enc(id)}`),
    stats: () => get('/stats')
  };
}
module.exports = { createMcp, liveApi, SERVER_INFO, VERSIONS };
