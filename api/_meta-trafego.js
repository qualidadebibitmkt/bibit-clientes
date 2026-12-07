// BIBIT · Health Score · Tráfego lido direto da Meta (André, 07/12/26)
//
// Substitui a coleta do Reportei (Make 6155088) no pilar Resultado de tráfego. Para cada cliente em
// execução/atrasado/encerramento com o campo "Contas Meta" preenchido na Growth:
//   1. lê na Meta os conjuntos de anúncios com gasto na janela (padrão: últimos 7 dias até ontem);
//   2. classifica cada conjunto pelo RESULTADO que a Meta mede pra ele (o mesmo da coluna "Resultado"
//      do Gerenciador): perfil · site · conversas · leads · ecommerce · engajamento · trafego (reconhecimento);
//      o destino do clique só desempata o "clique no link" (WhatsApp/Direct = conversas, senão site);
//   3. um objetivo só conta se tiver pelo menos 10% do gasto do cliente na janela (teste pequeno não vira objetivo);
//   4. custo de cada objetivo = gasto ÷ resultados dos conjuntos daquele objetivo (ROAS ponderado pelo gasto;
//      reconhecimento = CPM dos conjuntos de reconhecimento — André manteve o CPM em 07/12);
//   5. Tipo de Relatório: 1 objetivo → o tipo dele; 2 ou mais → "completo" (nota = média simples, no painel);
//      sem gasto na janela → o tipo não muda e as métricas zeram (regra de campanha parada do painel).
// Conta em dólar (caso Batidinha) é convertida pra real pela cotação do dia.
//
// Chamado por /api/hs?meta=1 (o projeto está no limite de funções do plano Hobby). POST com JSON
// { token: <token da Meta guardado no data store do Make> }. Query: modo=simular (padrão, não grava nada)
// ou modo=aplicar (grava na Growth); desde/ate=AAAA-MM-DD opcionais; id=<task> pra um cliente só.

const LIST_GROWTH = '901712531318';
const STATUS = ['execução', 'atrasado', 'encerramento'];
const PISO = 0.10;
const GRAPH = 'https://graph.facebook.com/v25.0';

const CF = {
  contas: 'e8ac350c-3140-4315-aa8e-37dcc47aacda',
  tipo: '29f288d5-6338-48f3-b033-68eef6d15a28',
  cpm: '5b496091-9725-4dae-8cef-7dd468458105',
  roas: 'f5a25347-e2d8-443f-9017-7bdc62af5814',
  conversa: '3a7e3d8a-f76b-437b-a474-9bc615f8aeda',
  lead: '0cc186ba-9053-4266-9a2b-9c304c8e6e5d',
  perfil: '3654cba5-58a0-4052-86f8-eaf8dd6e2aca',
  interacao: '04a2b14e-4863-481d-bb52-816996f34d75',
  site: '5c86a6eb-6ea6-44b5-9227-cb7ea12952fc',
  objetivos: '24cafbff-2f06-489e-af5c-bd9afc90cbab',
  atualizado: '02aa0b63-6f5d-423d-b299-1cb0e181513d',
};
const OPC_TIPO = {
  conversas: '7f8e0f9f-5b32-4126-8ff4-8807e4b91713',
  ecommerce: 'abfc9b53-6818-4e08-bfe6-aa3936200922',
  trafego: '65f7f619-6aae-4aa4-a926-54aee57ab982',
  completo: '86035fc9-3363-4ff2-8fbf-4f72a1138d54',
  leads: 'e83669ce-81a7-4ec6-90dc-01335f832ccc',
  perfil: 'ef598717-4e97-4868-baa1-ec10100ed0e8',
  engajamento: 'a5cd9374-70fe-4604-aabd-bab58fb9a669',
  site: '6d3afaf4-bc7c-4ec1-9b8a-f27a25ce9b5c',
};
// objetivo → campo da Growth que guarda a métrica dele
const CAMPO_DE = { trafego: 'cpm', ecommerce: 'roas', conversas: 'conversa', leads: 'lead', perfil: 'perfil', engajamento: 'interacao', site: 'site' };
const ROTULO = { trafego: 'Reconhecimento (CPM)', ecommerce: 'Vendas (ROAS)', conversas: 'Custo por conversa', leads: 'Custo por lead', perfil: 'Custo por visita ao perfil', engajamento: 'Custo por interação', site: 'Custo por visita ao site' };

const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// ---- classificação de um conjunto de anúncios ------------------------------------------------
function objetivoDe(row, destino) {
  const ind = String(((row.results || [])[0] || {}).indicator || '');
  const g = String(row.optimization_goal || '');
  const d = String(destino || '');
  if (/profile_visit/.test(ind) || /PROFILE_VISIT|VISIT_INSTAGRAM_PROFILE/.test(g)) return 'perfil';
  if (/purchase/.test(ind) || /^VALUE$/.test(g)) return 'ecommerce';
  if (/lead/.test(ind) || /LEAD_GENERATION|QUALITY_LEAD/.test(g)) return 'leads';
  if (/messaging|conversation/.test(ind) || /CONVERSATIONS|REPLIES/.test(g)) return 'conversas';
  if (/post_interaction|post_engagement|page_engagement/.test(ind) || /POST_ENGAGEMENT|ENGAGED_USERS/.test(g)) return 'engajamento';
  if (/landing_page_view/.test(ind) || g === 'LANDING_PAGE_VIEWS') return 'site';
  if (/link_click/.test(ind) || g === 'LINK_CLICKS') return /WHATSAPP|MESSENGER|INSTAGRAM_DIRECT|MESSAGING/.test(d) ? 'conversas' : 'site';
  if (/reach|thruplay|video|impressions/.test(ind) || /REACH|IMPRESSIONS|THRUPLAY|VIDEO_VIEWS|AD_RECALL/.test(g)) return 'trafego';
  return null;
}
const resultadosDe = (row) => num((((row.results || [])[0] || {}).values || [])[0]?.value);
const roasDe = (row) => { const p = (row.purchase_roas || []).find((x) => /purchase/.test(x.action_type || '')) || (row.purchase_roas || [])[0]; return p ? num(p.value) : 0; };

// ---- Meta -----------------------------------------------------------------------------------
async function graph(path, token) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${GRAPH}${path}${sep}access_token=${encodeURIComponent(token)}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error((j.error && j.error.message) || `Meta HTTP ${r.status}`);
  return j;
}

async function lerConta(conta, token, desde, ate) {
  const tr = encodeURIComponent(JSON.stringify({ since: desde, until: ate }));
  const ins = await graph(`/${conta}/insights?level=adset&limit=500&time_range=${tr}&fields=adset_id,campaign_name,optimization_goal,spend,impressions,results,purchase_roas`, token);
  const info = await graph(`/${conta}?fields=currency,name`, token);
  const rows = (ins.data || []).filter((x) => num(x.spend) > 0);
  // destino só é necessário pro "clique no link" (conversas x site)
  let destino = {};
  if (rows.some((x) => /link_click/.test(String(((x.results || [])[0] || {}).indicator || '')) || x.optimization_goal === 'LINK_CLICKS')) {
    const ads = await graph(`/${conta}/adsets?limit=500&fields=id,destination_type`, token);
    destino = Object.fromEntries((ads.data || []).map((a) => [a.id, a.destination_type]));
  }
  return { conta, nome: info.name || conta, moeda: info.currency || 'BRL', rows, destino };
}

let cotacaoCache = null;
async function cotacao(moeda) {
  if (moeda === 'BRL') return 1;
  if (cotacaoCache && cotacaoCache[moeda]) return cotacaoCache[moeda];
  let v = 0;
  try { const j = await (await fetch(`https://economia.awesomeapi.com.br/json/last/${moeda}-BRL`)).json(); v = num(j[`${moeda}BRL`] && j[`${moeda}BRL`].bid); } catch (e) { /* tenta a próxima */ }
  if (!v) { try { const j = await (await fetch(`https://open.er-api.com/v6/latest/${moeda}`)).json(); v = num(j.rates && j.rates.BRL); } catch (e) { /* idem */ } }
  if (!v) { try { const j = await (await fetch(`https://api.frankfurter.app/latest?from=${moeda}&to=BRL`)).json(); v = num(j.rates && j.rates.BRL); } catch (e) { /* idem */ } }
  if (!v) throw new Error(`sem cotação ${moeda}-BRL`);
  cotacaoCache = { ...(cotacaoCache || {}), [moeda]: v };
  return v;
}

// ---- cálculo por cliente ---------------------------------------------------------------------
async function calcularCliente(contas, token, desde, ate) {
  const porObj = {};
  let gastoTotal = 0, impTotal = 0;
  const avisos = [], semClasse = [];
  for (const conta of contas) {
    let c;
    try { c = await lerConta(conta, token, desde, ate); } catch (e) { avisos.push(`${conta}: ${e.message}`); continue; }
    let fx = 1;
    try { fx = await cotacao(c.moeda); } catch (e) { avisos.push(`${c.nome}: ${e.message}`); continue; }
    if (fx !== 1) avisos.push(`${c.nome} em ${c.moeda} — convertido a R$ ${fx.toFixed(2)}`);
    for (const row of c.rows) {
      const gasto = num(row.spend) * fx, imp = num(row.impressions);
      gastoTotal += gasto; impTotal += imp;
      const obj = objetivoDe(row, c.destino[row.adset_id]);
      if (!obj) { semClasse.push({ campanha: row.campaign_name, otimizacao: row.optimization_goal, gasto: r2(gasto) }); continue; }
      const o = (porObj[obj] = porObj[obj] || { gasto: 0, resultados: 0, impressoes: 0, roasValor: 0, campanhas: new Set() });
      o.gasto += gasto; o.resultados += resultadosDe(row); o.impressoes += imp; o.roasValor += roasDe(row) * gasto;
      o.campanhas.add(row.campaign_name);
    }
  }
  const objetivos = Object.entries(porObj).map(([obj, o]) => {
    const pct = gastoTotal ? o.gasto / gastoTotal : 0;
    let valor = null;
    if (obj === 'trafego') valor = o.impressoes ? (o.gasto / o.impressoes) * 1000 : null;
    else if (obj === 'ecommerce') valor = o.gasto ? o.roasValor / o.gasto : null;
    else valor = o.resultados ? o.gasto / o.resultados : null; // sem resultado = null → nota 0 no painel
    return { objetivo: obj, rotulo: ROTULO[obj], gasto: r2(o.gasto), pct: Math.round(pct * 1000) / 10, resultados: o.resultados, valor: valor != null ? r2(valor) : null, conta: pct >= PISO, campanhas: [...o.campanhas] };
  }).sort((a, b) => b.gasto - a.gasto);
  const ativos = objetivos.filter((o) => o.conta);
  const tipo = !ativos.length ? null : ativos.length === 1 ? ativos[0].objetivo : 'completo';
  const cpmGeral = impTotal ? r2((gastoTotal / impTotal) * 1000) : null;
  return { gasto: r2(gastoTotal), cpmGeral, objetivos, ativos: ativos.map((o) => o.objetivo), tipo, semClasse, avisos };
}

// ---- ClickUp ----------------------------------------------------------------------------------
async function cu(path, token, opts = {}) {
  const r = await fetch(`https://api.clickup.com/api/v2${path}`, { ...opts, headers: { Authorization: token, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`ClickUp ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}
async function tarefasGrowth(token) {
  const out = [];
  for (let page = 0; page < 10; page++) {
    const qs = STATUS.map((s) => `statuses[]=${encodeURIComponent(s)}`).join('&');
    const j = await cu(`/list/${LIST_GROWTH}/task?${qs}&subtasks=false&page=${page}`, token);
    out.push(...(j.tasks || []));
    if (j.last_page || !(j.tasks || []).length) break;
  }
  return out;
}
const cfVal = (task, id) => { const f = (task.custom_fields || []).find((x) => x.id === id); return f ? f.value : undefined; };
// dropdown vem como orderindex (número) na lista de tarefas — traduz pelas opções do próprio campo
const tipoAtualDe = (task) => {
  const f = (task.custom_fields || []).find((x) => x.id === CF.tipo);
  if (!f || f.value == null || f.value === '') return null;
  const op = ((f.type_config && f.type_config.options) || []).find((o) => o.id === f.value || String(o.orderindex) === String(f.value));
  return op ? String(op.name).toLowerCase() : null;
};

// valores a gravar: métrica de cada objetivo ATIVO; os demais = 0 ("sem dado", convenção do painel).
// CPM: se reconhecimento é objetivo, o CPM dele; senão o CPM geral da conta (só informativo / sinal de investimento).
function gravacoes(res, agoraMs) {
  const v = { cpm: 0, roas: 0, conversa: 0, lead: 0, perfil: 0, interacao: 0, site: 0 };
  for (const o of res.objetivos.filter((x) => x.conta)) v[CAMPO_DE[o.objetivo]] = o.valor != null ? o.valor : 0;
  if (!res.ativos.includes('trafego')) v.cpm = res.cpmGeral || 0;
  const w = Object.entries(v).map(([k, val]) => ({ campo: k, id: CF[k], value: val }));
  w.push({ campo: 'objetivos', id: CF.objetivos, value: res.ativos.join(',') });
  w.push({ campo: 'atualizado', id: CF.atualizado, value: agoraMs });
  if (res.tipo) w.push({ campo: 'tipo', id: CF.tipo, value: OPC_TIPO[res.tipo] });
  return w;
}

function janelaPadrao() {
  const hoje = new Date(Date.now() - 3 * 3600e3); // São Paulo
  const d = (n) => new Date(hoje.getTime() - n * 864e5).toISOString().slice(0, 10);
  return { desde: d(7), ate: d(1) };
}

// resumo enxuto da última rodada (pra conferência; GET /api/hs?meta=1&ultima=1)
const resumo = (c) => ({ cliente: c.cliente, pulado: c.pulado, tipoAtual: c.tipoAtual, tipoNovo: c.tipoNovo, gasto: c.gasto,
  objetivos: (c.objetivos || []).map((o) => `${o.objetivo}${o.conta ? '' : '(<10%)'} ${o.pct}% ${o.valor != null ? o.valor : 'sem resultado'}`),
  semClasse: (c.semClasse || []).length ? c.semClasse : undefined, avisos: (c.avisos || []).length ? c.avisos : undefined, gravado: c.gravado, erros: c.erros });

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const W = require('./_wa');
  if (req.method === 'GET' && req.query.ultima) {
    const raw = W.redisReady() ? await W.redis(['GET', 'meta:hs:ultima']) : null;
    return res.status(200).json(raw ? JSON.parse(raw) : { vazio: true });
  }
  try {
    const secret = process.env.META_HS_SECRET;
    if (secret && (req.query.t || '') !== secret) return res.status(401).json({ error: 'não autorizado' });
    let body = req.body || {};
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const metaToken = body.token || process.env.META_TOKEN;
    if (!metaToken) return res.status(400).json({ error: 'envie { token } (token da Meta) no corpo do POST' });
    const cuToken = process.env.CLICKUP_API_TOKEN || process.env.CLICKUP_TOKEN;
    const aplicar = req.query.modo === 'aplicar';
    const { desde, ate } = { ...janelaPadrao(), ...(req.query.desde ? { desde: req.query.desde } : {}), ...(req.query.ate ? { ate: req.query.ate } : {}) };

    const tasks = (await tarefasGrowth(cuToken)).filter((t) => !req.query.id || t.id === req.query.id);
    const agora = Date.now();
    const clientes = [];
    const fila = tasks.slice();
    const worker = async () => {
      while (fila.length) {
        const t = fila.shift();
        const contas = String(cfVal(t, CF.contas) || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean).map((s) => (s.startsWith('act_') ? s : `act_${s}`));
        const item = { id: t.id, cliente: t.name, status: t.status && t.status.status, contas, tipoAtual: tipoAtualDe(t) };
        if (!contas.length) { item.pulado = 'sem Contas Meta'; clientes.push(item); continue; }
        const r = await calcularCliente(contas, metaToken, desde, ate);
        Object.assign(item, r, { tipoNovo: r.tipo || item.tipoAtual, mudaTipo: !!r.tipo && r.tipo !== item.tipoAtual });
        if (aplicar) {
          const w = gravacoes(r, agora);
          const erros = [];
          for (const g of w) {
            const atual = cfVal(t, g.id);
            if (g.campo === 'tipo' && item.tipoAtual === r.tipo) continue;
            if (g.campo !== 'atualizado' && g.campo !== 'tipo' && atual != null && String(atual) === String(g.value)) continue;
            try { await cu(`/task/${t.id}/field/${g.id}`, cuToken, { method: 'POST', body: JSON.stringify({ value: g.value }) }); } catch (e) { erros.push(`${g.campo}: ${e.message}`); }
          }
          item.gravado = !erros.length; if (erros.length) item.erros = erros;
        }
        clientes.push(item);
      }
    };
    await Promise.all([1, 2, 3, 4].map(worker));
    clientes.sort((a, b) => a.cliente.localeCompare(b.cliente, 'pt-BR'));
    const out = { modo: aplicar ? 'aplicar' : 'simular', janela: { desde, ate }, piso: PISO, total: clientes.length, em: new Date().toISOString(), clientes: clientes.map(resumo) };
    if (W.redisReady()) { try { await W.redis(['SET', 'meta:hs:ultima', JSON.stringify(out), 'EX', String(60 * 864e2)]); } catch (e) { /* só conferência */ } }
    res.status(200).json({ ...out, detalhe: clientes });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};

module.exports.objetivoDe = objetivoDe;
module.exports.gravacoes = gravacoes;
