// BIBIT · Ranking do Dashboard — réguas de pontos (André, 26/10/26). Regras puras, sem I/O.
// O Ranking soma pontos, como a Matriz de Avaliação de Desempenho:
//   1. Health Score compilado — o score de hoje da pessoa (Resultado 30 · Satisfação 25 · Produtividade 20 ·
//      Relacionamento 25, média ponderada dos pilares com dado) → 0 a 100 pontos
//   2. Renovação — % de renovação contratual do mês (régua da matriz) → 0 a 100
//   3. Vendas — Cross Sell + Up Sell RECEBIDO no mês (régua da matriz, api/_vendas.js) → 0 a 200
//   4. NRR — NRR individual do mês (régua do André de 26/10/26) → 0 a 200
// Total = soma dos quatro (máximo 600). Pilar sem dado soma 0.
// Renovação e NRR: mesmos números do ranking antigo — "% Renovação Contratual" (churn do mês, regra do Bruno de 13/10/26)
// e "NRR Individual" dos cards "Ranking - MM/AA - NOME" que o Make preenche todo dia; o Dashboard só LÊ esses dois
// números e aplica a régua aqui (a lista Ranking do ClickUp não é alterada).

const REGUA_RENOVACAO = [[90, 100], [80, 80], [70, 60], [60, 40]]; // % ≥ limite → pontos; abaixo de 60% = 0
const REGUA_NRR = [[150, 200], [130, 150], [120, 100], [110, 80], [105, 60], [100, 40]]; // abaixo de 100% = 0
const MAXIMOS = { hs: 100, renovacao: 100, vendas: 200, nrr: 200 };
const PILARES_RK = ['hs', 'renovacao', 'vendas', 'nrr'];
// Trimestre (diretoria, 26/10/26): a matriz vale a partir de outubro/26 e o prêmio trimestral exige no mínimo 800 pontos
// somados nos meses do trimestre.
const MIN_PREMIO_TRI = 800;
const INICIO_VIGENCIA = '2026-10';
const ROTULO = { hs: 'Health Score', renovacao: 'Renovação', vendas: 'Vendas', nrr: 'NRR' };
// Elegibilidade (André, 26/11/26): só entra no Ranking — e só começa a contar pontos — quem tem o mínimo de clientes do cargo:
//   Social Media e Gestor de Tráfego = 10 · RP Manager e Videomaker = 5.
// Abaixo do mínimo a pessoa aparece na lista, mas sem posição e sem total; no mês, só contam os dias em que ela tinha o mínimo.
const normTxt = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
const MIN_CLIENTES = 10; // padrão (cargo sem regra própria ou pessoa sem cargo definido nos cards)
const MIN_CLIENTES_CARGO = [
  { k: 'social', cargo: 'Social Media', min: 10, nomes: ['social', 'social media'] },
  { k: 'trafego', cargo: 'Gestor de Tráfego', min: 10, nomes: ['trafego', 'gestor de trafego'] },
  { k: 'rp', cargo: 'RP Manager', min: 5, nomes: ['rp', 'rp manager'] },
  { k: 'audiovisual', cargo: 'Videomaker', min: 5, nomes: ['audiovisual', 'videomaker'] },
];
// mínimo da pessoa pelos papéis dela (chave ou rótulo: 'rp', 'RP', 'Audiovisual'…); com mais de um papel vale o menor mínimo
function minClientes(papeis) {
  const ms = (papeis || []).map((x) => MIN_CLIENTES_CARGO.find((c) => c.nomes.includes(normTxt(x)))).filter(Boolean).map((c) => c.min);
  return ms.length ? Math.min(...ms) : MIN_CLIENTES;
}
const elegivel = (nClientes, papeis) => Number(nClientes || 0) >= minClientes(papeis);

const faixa = (v, regua) => { if (v == null || !Number.isFinite(Number(v))) return null; const n = Number(v); for (const [lim, pts] of regua) if (n >= lim - 1e-9) return pts; return 0; };
const pontosRenovacao = (pct) => faixa(pct, REGUA_RENOVACAO);
const pontosNrr = (pct) => faixa(pct, REGUA_NRR);

// card do ClickUp → números do mês (só % de renovação e NRR; nada de R$)
const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
const CF_RENOV = '98af79e4-c1dd-49e7-badd-ae76546833fa'; // % Renovação Contratual
const CF_NRR = 'dbeb96f2-e705-44c9-ba2c-c0f2ab8851e7';   // NRR Individual
const CF_PESSOA = '202d0b1a-6350-4835-adaf-820bf094dd10';
const CF_ATIVOS = '8e75aeed-2d48-407f-93d5-f750fd5d118a';  // Clientes Ativos
const CF_TOTAIS = '5a869c78-ddcb-46bd-b9d4-4944aa84d215';  // Clientes Totais (ativos + churn do mês)
const CF_CHURN = 'd39fff04-d330-4738-80ab-1b71439de504';   // Churn (nº de clientes no mês)
function cardsPorMes(tasks = []) {
  const out = {};
  for (const t of tasks) {
    const m = /(\d{2})\/(\d{2})/.exec(t.name || ''); if (!m) continue;
    const mes = `20${m[2]}-${m[1]}`;
    const cf = (id) => (t.custom_fields || []).find((f) => f.id === id);
    const pessoa = cf(CF_PESSOA) && Array.isArray(cf(CF_PESSOA).value) && cf(CF_PESSOA).value[0];
    const nome = (pessoa && (pessoa.username || pessoa.email)) || String(t.name).replace(/^.*\d{2}\/\d{2}\s*-\s*/, '');
    const renov = num(cf(CF_RENOV) && cf(CF_RENOV).value);
    let nrr = num(cf(CF_NRR) && cf(CF_NRR).value);
    if (nrr === 0) nrr = null; // 0 = sem carteira/base no mês (ex.: Rômulo em out/26), não "NRR zero"
    const ativos = num(cf(CF_ATIVOS) && cf(CF_ATIVOS).value), totais = num(cf(CF_TOTAIS) && cf(CF_TOTAIS).value), churn = num(cf(CF_CHURN) && cf(CF_CHURN).value);
    (out[mes] = out[mes] || {})[norm(nome)] = { renovacao: renov, nrr, ativos, totais, churn };
  }
  return out;
}

// próxima faixa da régua acima da pontuação atual (pra mostrar "o que falta")
function proxima(pts, regua) { const r = [...regua].reverse().find(([, p]) => p > (pts || 0)); return r ? { alvo: r[0], pts: r[1] } : null; }

function pilaresRanking({ hsBase, hsInsuficiente, vendas, card }) {
  const renovPct = card ? card.renovacao : null;
  const nrrPct = card ? card.nrr : null;
  const p = {
    hs: { pts: hsInsuficiente || hsBase == null ? null : hsBase, max: 100 },
    renovacao: { pct: renovPct, pts: pontosRenovacao(renovPct), max: 100, ativos: card ? card.ativos : null, totais: card ? card.totais : null, churn: card ? card.churn : null, proxima: renovPct == null ? null : proxima(pontosRenovacao(renovPct), REGUA_RENOVACAO) },
    vendas: { pts: vendas ? vendas.pts : null, faixa: vendas ? vendas.faixa : null, recebimentos: vendas ? vendas.recebimentos : 0, itens: vendas ? vendas.itens || [] : [], proxima: vendas ? vendas.proxima || null : null, disponivel: vendas ? vendas.disponivel !== false : false, max: 200 },
    nrr: { pct: nrrPct, pts: pontosNrr(nrrPct), max: 200, proxima: nrrPct == null ? null : proxima(pontosNrr(nrrPct), REGUA_NRR) },
  };
  const total = PILARES_RK.reduce((s, k) => s + (p[k].pts || 0), 0);
  return { rk: p, total };
}

module.exports = { MIN_PREMIO_TRI, INICIO_VIGENCIA, MIN_CLIENTES, MIN_CLIENTES_CARGO, minClientes, elegivel, proxima, REGUA_RENOVACAO, REGUA_NRR, MAXIMOS, PILARES_RK, ROTULO, pontosRenovacao, pontosNrr, cardsPorMes, pilaresRanking, norm };
