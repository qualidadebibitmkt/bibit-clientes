// BIBIT · aba Ranking (colaboradores da Operação) — lê /api/ranking e renderiza (André, 22/10/26).
// Ranking = soma de pontos (André, 26/10/26): Health Score (até 100) + Renovação (100) + Vendas (200) + NRR (200). Regras e conta: api/ranking.js e api/_ranking-regras.js.
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PILARES = ['trafego', 'satisfacao', 'produtividade', 'contato'];
  const LBL = { trafego: 'Resultado', satisfacao: 'Satisfação', produtividade: 'Produtividade', contato: 'Relacionamento' };
  const cls = (v) => (v == null ? 'na' : v >= 90 ? 'g' : v >= 70 ? 'y' : 'r');
  const flagCls = { green: 'g', yellow: 'y', red: 'r' };
  const n1 = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const pc = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%');
  const bruto = (k, v) => (v == null ? '' : k === 'satisfacao' ? n1(v) : k === 'produtividade' ? pc(v) : '');
  const mesLbl = (m) => { if (!m) return ''; const [y, mm] = m.split('-'); return ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(mm) - 1] + '/' + y.slice(2); };
  const mesLongo = (m) => { if (!m) return ''; const [y, mm] = m.split('-'); return ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'][Number(mm) - 1] + ' de ' + y; };
  const dBR = (d) => (d ? d.slice(8, 10) + '/' + d.slice(5, 7) : '—');
  const mesAtual = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
  const avatar = (p, c = 'avatar avatar-xs') => {
    if (!p) return '';
    const fb = `<span class="${c}" title="${esc(p.name)}"${p.color ? ` style="background:${esc(p.color)};color:#fff"` : ''}>${esc(p.initials || String(p.name || '?').slice(0, 2).toUpperCase())}</span>`;
    if (!p.foto) return fb;
    return `<span class="${c} has-foto" title="${esc(p.name)}"${p.color ? ` style="background:${esc(p.color)}"` : ''}><img src="${esc(p.foto)}" alt="${esc(p.name)}" loading="lazy" onerror="this.parentNode.textContent='${esc(p.initials || '')}'" /></span>`;
  };
  const primeiro = (n) => String(n || '').split(' ')[0];
  // trimestre acumulado (André, 02/12/26): período "tri:AAAA-TN" — soma dos pontos de cada mês do trimestre (prêmio: mínimo 800)
  const INICIO_VIGENCIA = '2026-10'; // a matriz de pontos vale desde outubro/26
  const ehTri = (per) => String(per).startsWith('tri:');
  const triDe = (m) => { const [y, mm] = m.split('-').map(Number); return `${y}-T${Math.ceil(mm / 3)}`; };
  const triLbl = (t) => { const [y, n] = t.split('-T'); return `${n}º tri/${y.slice(2)}`; };
  const triLongo = (t) => { const [y, n] = t.split('-T'); return `${n}º trimestre de ${y}`; };

  const st = { periodo: 'hoje', data: {}, loading: false, erro: null, aberto: null, ctx: null };
  let rootEl = null;

  async function load(periodo) {
    st.loading = true; st.erro = null; paint();
    try {
      const r = await fetch('/api/ranking' + (periodo === 'hoje' ? '' : ehTri(periodo) ? '?tri=' + periodo.slice(4) : '?mes=' + periodo), { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(j.message || j.error || r.status);
      st.data[periodo] = j;
    } catch (e) { st.erro = String(e.message || e); }
    st.loading = false; paint();
  }

  const delta = (d, unid = '') => (d == null ? '<span class="na">—</span>' : d === 0 ? '<span class="na">=</span>' : `<span class="${d > 0 ? 'g' : 'r'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}${unid}</span>`);
  // Ranking soma pontos (André, 26/10/26): Health Score (até 100) + Renovação (100) + Vendas (200) + NRR (200) — api/_ranking-regras.js
  const RK = ['hs', 'renovacao', 'vendas', 'nrr'];
  const RK_LBL = { hs: 'Health Score', renovacao: 'Renovação', vendas: 'Vendas', nrr: 'NRR' };
  const RK_MAX = { hs: 100, renovacao: 100, vendas: 200, nrr: 200 };
  const pct1 = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%');
  // pontos somam (nunca tiram): quem pontuou não fica vermelho — metade do máximo ou mais = verde, algum ponto = amarelo, 0 = neutro
  const clsPts = (pts, max) => (pts == null || pts <= 0 ? 'na' : pts >= max * 0.5 ? 'g' : 'y');
  const rkTxt = (k, x, mes) => {
    if (!x) return 'sem dado';
    if (k === 'hs') return x.pts == null ? 'Health Score sem pilares suficientes (mínimo 2)' : `Health Score ${x.pts} de 100`;
    if ((k === 'renovacao' || k === 'nrr') && x.semCards) return 'não deu pra ler os cards do Ranking no ClickUp agora — tente recarregar';
    if (k === 'renovacao') return x.pct == null ? `sem % de renovação no card de ${mesLbl(mes)}` : `renovação ${pct1(x.pct)} em ${mesLbl(mes)} → ${x.pts} pontos`;
    if (k === 'nrr') return x.pct == null ? `sem NRR no card de ${mesLbl(mes)}` : `NRR ${pct1(x.pct)} em ${mesLbl(mes)} → ${x.pts} pontos`;
    if (x.disponivel === false) return 'vendas indisponíveis agora (ClickUp não respondeu)';
    return x.pts ? `${x.faixa} recebidos em ${mesLbl(mes)} (${x.recebimentos} recebimento${x.recebimentos === 1 ? '' : 's'}) → ${x.pts} pontos` : `nenhuma venda recebida em ${mesLbl(mes)} → 0`;
  };
  const celRk = (k, p, mes) => {
    const x = p.rk && p.rk[k];
    if (!x || (k === 'vendas' && x.disponivel === false)) return `<td class="hs-td na" title="${esc(rkTxt(k, x, mes))}">—</td>`;
    const sub = k === 'renovacao' || k === 'nrr' ? pct1(x.pct) : k === 'vendas' && x.pts ? esc(x.faixa) : '';
    const c = k === 'hs' ? cls(x.pts) : clsPts(x.pts, RK_MAX[k]);
    return `<td class="hs-td ${c}" title="${esc(rkTxt(k, x, mes))}"><b class="rk-nota">${x.pts == null ? '—' : x.pts}</b>${sub && sub !== '—' ? `<small class="na rk-bruto">${sub}</small>` : ''}</td>`;
  };
  // fora do ranking por não ter o mínimo de clientes do cargo — Social Media e Tráfego 10 · RP e Videomaker 5 (André, 26/11/26) — api/_ranking-regras.js
  const semCarteira = (p) => p.elegivel === false;
  const minCli = (p, d) => p.minClientes || (d && d.regras && d.regras.minClientes) || 10;
  const txtCarteira = (p, d, hoje) => `${hoje ? 'tem' : 'média de'} ${p.clientes || 0} cliente${p.clientes === 1 ? '' : 's'}${hoje ? '' : ' no mês'} — entra no ranking e começa a contar pontos a partir de ${minCli(p, d)} (mínimo do cargo)`;
  const medalha = (pos) => (pos === 1 ? '🥇' : pos === 2 ? '🥈' : pos === 3 ? '🥉' : '');



  // detalhamento ao clicar no colaborador (André, 26/10/26): de onde vem cada ponto, a régua com a faixa atual, o que falta
  // pra próxima faixa e, na visão de hoje, como o Health Score foi formado cliente a cliente
  const SEG_COR = { hs: 'var(--creme)', renovacao: 'var(--flag-green)', vendas: 'var(--ambar)', nrr: 'var(--fn-social)' };
  const brl = (n) => Number(n).toLocaleString('pt-BR');
  function reguaHTML(k, R, x) {
    const rg = (R && R.regua) || {};
    let itens = [];
    if (k === 'renovacao') itens = (rg.renovacao || []).map(([lim, pts]) => ({ rot: `${lim}%+`, pts })).concat([{ rot: 'abaixo de 60%', pts: 0 }]);
    else if (k === 'nrr') itens = (rg.nrr || []).map(([lim, pts]) => ({ rot: `${lim}%+`, pts })).concat([{ rot: 'abaixo de 100%', pts: 0 }]);
    else if (k === 'vendas') itens = (rg.vendas || []).map((r) => ({ rot: r.faixa, pts: r.pts })).reverse().concat([{ rot: 'sem venda', pts: 0 }]);
    const atual = x && x.pts != null ? x.pts : null;
    return `<div class="rk-regua">${itens.map((r) => `<span class="rk-regua-i${atual === r.pts && (atual > 0 || x.pct != null || k === 'vendas') ? ' is-on' : ''}">${esc(r.rot)} <b>${r.pts}</b></span>`).join('')}</div>`;
  }
  function cardPilar(k, p, R, mes) {
    const x = (p.rk && p.rk[k]) || {};
    const pts = x.pts == null ? 0 : x.pts;
    let corpo = '', falta = '';
    if (k === 'hs') {
      corpo = x.pts == null ? 'Health Score sem pilares suficientes (mínimo 2 com dado) — fica sem posição.' : st.periodo === 'hoje' ? `Média ponderada dos pilares com dado:` : `No mês, o Health Score é a média do placar de cada dia; os pilares abaixo são a média de cada um no mês (por isso a conta pode não fechar exata):`;
      corpo += `<div class="rk-mini">${PILARES.map((kk) => { const y = p.pilares[kk]; return `<span>${LBL[kk]} <i>peso ${y && y.peso || ''}</i> <b class="${cls(y && y.nota)}">${y && y.nota != null ? y.nota : '—'}</b></span>`; }).join('')}</div>`;
      if (x.pts != null && x.pts < 100) falta = x.pts >= 90 ? `já está na faixa verde · faltam ${100 - x.pts} pontos pro máximo` : x.pts >= 70 ? `faltam ${90 - x.pts} pontos pra faixa verde (90)` : `faltam ${70 - x.pts} pontos pra faixa amarela (70)`;
    } else if (k === 'renovacao') {
      corpo = x.semCards ? 'Não deu pra ler os cards do Ranking no ClickUp agora — recarregue a página.' : x.pct == null ? `Sem % de renovação no card de ${mesLongo(mes)}.` : `<b>${pct1(x.pct)}</b> de renovação em ${mesLongo(mes)}${x.totais ? ` — ${x.ativos} de ${x.totais} cliente${x.totais === 1 ? '' : 's'} da carteira continuaram${x.churn ? ` (${x.churn} saíram no mês)` : ''}` : ''}.`;
      if (x.proxima) falta = `próxima faixa: ${x.proxima.alvo}% de renovação = ${x.proxima.pts} pontos`;
    } else if (k === 'vendas') {
      if (x.disponivel === false) corpo = 'Não deu pra ler as vendas do ClickUp agora.';
      else if (!x.recebimentos) corpo = `Nenhum Cross Sell ou Up Sell recebido em ${mesLongo(mes)} com ${esc(primeiro(p.nome))} como Closer (ou Responsável, quando o card não tem Closer).`;
      else corpo = `<b>${esc(x.faixa)}</b> recebidos em ${mesLongo(mes)}:<ul class="rk-itens">${(x.itens || []).map((it) => `<li><i>${esc(it.dia)}</i> ${esc(it.tipo)} · ${esc(it.nome)}${it.dividido ? ` <small class="na">(dividido entre ${it.dividido})</small>` : ''}</li>`).join('')}</ul>`;
      if (x.proxima) falta = `próxima faixa: ${x.proxima.faixa} = ${x.proxima.pts} pontos`;
    } else if (k === 'nrr') {
      corpo = x.semCards ? 'Não deu pra ler os cards do Ranking no ClickUp agora — recarregue a página.' : x.pct == null ? `Sem NRR no card de ${mesLongo(mes)} (sem carteira com receita no início do mês).` : `<b>${pct1(x.pct)}</b> de NRR em ${mesLongo(mes)} — receita da carteira no mês comparada com a do início do mês (com cross sell, upsell, downsell e churn).`;
      if (x.proxima) falta = `próxima faixa: NRR de ${brl(x.proxima.alvo)}% = ${x.proxima.pts} pontos`;
    }
    const c = k === 'hs' ? cls(x.pts) : clsPts(x.pts, RK_MAX[k]);
    return `<div class="rk-card"><div class="rk-det-h"><b>${RK_LBL[k]}</b><span class="rk-card-pts ${c}">${pts}</span><small class="na">de ${RK_MAX[k]}</small></div><div class="rk-card-txt">${corpo}</div>${k === 'hs' ? '' : reguaHTML(k, R, x)}${falta ? `<div class="rk-falta">↗ ${esc(falta)}</div>` : ''}</div>`;
  }
  function detalheHTML(p, d, hoje) {
    const R = d.regras || {};
    const mes = (p.vendas && p.vendas.mes) || (hoje ? mesAtual() : d.mes);
    const total = p.score == null ? 0 : p.score;
    if (semCarteira(p)) {
      const avisoFora = `<div class="rk-det-top"><div><b>Fora do ranking</b><span class="na"> · ${esc(txtCarteira(p, d, hoje))}.</span></div><div class="rk-falta">Os pontos abaixo são só pra acompanhar — não entram no total nem na posição enquanto a carteira não chegar a ${minCli(p, d)} clientes (mínimo do cargo).</div></div>`;
      return `<tr class="rk-det"><td colspan="${hoje ? 9 : 8}">${avisoFora}<div class="rk-cards">${RK.map((k) => cardPilar(k, p, R, mes)).join('')}</div><div class="chips rk-det-acoes"><button class="hs-chip" data-colab="${esc(p.id)}">abrir visão do colaborador ↗</button><button class="hs-chip pl-limpar" data-fechar="1">fechar</button></div></td></tr>`;
    }
    const barra = `<div class="rk-barra" title="total ${total} de 600">${RK.map((k) => { const v = (p.rk && p.rk[k] && p.rk[k].pts) || 0; return v ? `<span class="rk-seg" style="width:${(v / 600) * 100}%;background:${SEG_COR[k]}" title="${RK_LBL[k]}: ${v}"></span>` : ''; }).join('')}</div><div class="rk-legenda">${RK.map((k) => `<span><i style="background:${SEG_COR[k]}"></i>${RK_LBL[k]} ${(p.rk && p.rk[k] && p.rk[k].pts) || 0}</span>`).join('')}</div>`;
    const cab = `<div class="rk-det-top"><div><span class="rk-det-total">${total}</span><span class="na"> de 600 pontos</span>${p.posicao ? ` · <b>${p.posicao}º lugar</b>` : ' · sem posição'}</div>${barra}</div>`;
    const cards = `<div class="rk-cards">${RK.map((k) => cardPilar(k, p, R, mes)).join('')}</div>`;
    let hsCli = '';
    if (hoje) {
      hsCli = `<p class="eyebrow rk-det-eyebrow">Como o Health Score de ${esc(primeiro(p.nome))} foi formado, cliente a cliente</p><div class="rk-det-grid">` + PILARES.map((k) => {
        const x = p.pilares[k];
        if (!x || !x.porCliente || !x.porCliente.length) return `<div class="rk-det-p"><div class="rk-det-h"><b>${LBL[k]}</b><span class="na">sem dado</span></div><div class="fn-empty">${k === 'trafego' ? 'a pessoa não é gestor de tráfego nem responsável pelos posts de Social Media, Audiovisual ou RP Manager em nenhum cliente com dado' : 'nenhum cliente com dado neste pilar'}</div></div>`;
        return `<div class="rk-det-p"><div class="rk-det-h"><b>${LBL[k]}</b><span class="${cls(x.nota)}">nota ${x.nota}</span><small class="na">peso ${x.peso} · ${x.n} cliente${x.n === 1 ? '' : 's'}${x.abaixo ? ` · ${x.abaixo} abaixo da meta` : ''}</small></div>
          <div class="hs-pilar-list">${x.porCliente.map((c) => `<button class="hs-chip" data-id="${esc(c.clienteId)}" title="${esc(c.txt || '')}">${esc(c.cliente)} <b class="${cls(c.nota)}">${c.nota}</b>${k === 'satisfacao' || k === 'produtividade' ? `<i>${esc(bruto(k, c.valor))}</i>` : c.frente ? `<i>${esc(c.frente)}</i>` : ''}</button>`).join('')}</div></div>`;
      }).join('') + '</div>';
    } else {
      hsCli = `<p class="rk-nota-mes na">No mês, o Health Score é a média do placar de cada dia. O detalhe cliente a cliente fica na visão "hoje".</p>`;
    }
    return `<tr class="rk-det"><td colspan="${hoje ? 9 : 8}">${cab}${cards}${hsCli}<div class="chips rk-det-acoes"><button class="hs-chip" data-colab="${esc(p.id)}">abrir visão do colaborador ↗</button><button class="hs-chip pl-limpar" data-fechar="1">fechar</button></div></td></tr>`;
  }

  function paint() {
    if (!rootEl) return;
    const el = rootEl;
    const d = st.data[st.periodo];
    const hoje = st.periodo === 'hoje';
    const meses = (d && d.meses) || (st.data.hoje && st.data.hoje.meses) || [];
    const ma = mesAtual();
    const chips = [`<button class="hs-chip pl-chip${hoje ? ' is-on' : ''}" data-per="hoje">hoje</button>`]
      .concat([...new Set([ma, ...meses])].sort().reverse().map((m) => `<button class="hs-chip pl-chip${st.periodo === m ? ' is-on' : ''}" data-per="${m}">${mesLbl(m)}${m === ma ? '<i>parcial</i>' : ''}</button>`)).join('');
    const listaMeses = [...new Set([ma, ...meses])].filter((m) => m >= INICIO_VIGENCIA);
    const triAtual = triDe(ma);
    const chipsTri = [...new Set(listaMeses.map(triDe))].sort().reverse().map((t) => `<button class="hs-chip pl-chip rk-chip-tri${st.periodo === 'tri:' + t ? ' is-on' : ''}" data-per="tri:${t}" title="soma dos pontos de cada mês do trimestre — o prêmio trimestral exige no mínimo 800">${triLbl(t)} acumulado${t === triAtual ? '<i>parcial</i>' : ''}</button>`).join('');
    const filtros = `<div class="pl-filtros"><span class="balcao-l">período</span><div class="chips">${chips}${chipsTri ? `<span class="rk-chip-sep" aria-hidden="true"></span>${chipsTri}` : ''}</div></div>`;

    if (!d) {
      el.innerHTML = `<div class="pl-head rk-head">${filtros}</div><div class="hs-termo pl-termo rk-termo rk-placar"><div class="hs-termo-media"><span class="hs-big na rk-placar-n">…</span><span class="hs-termo-l">ranking<br><span>${st.erro ? 'não carregou: ' + esc(st.erro) : 'calculando o placar da Operação…'}</span></span></div></div>`;
      bind(el); return;
    }

    if (ehTri(st.periodo)) { paintTri(el, d, filtros); return; }
    const pessoas = d.pessoas || [];
    for (const p of pessoas) if (p.cardsDisponivel === false && p.rk) { p.rk.renovacao.semCards = true; p.rk.nrr.semCards = true; }
    // fotos: o mês vem das fotos diárias, que até 26/10/26 não guardavam a foto da pessoa — completa com a do "hoje"
    const fotoHoje = new Map(((st.data.hoje && st.data.hoje.pessoas) || []).map((x) => [x.id, x.pessoa]));
    for (const p of pessoas) if (!p.pessoa || !p.pessoa.foto) p.pessoa = fotoHoje.get(p.id) || p.pessoa || { name: p.nome, initials: String(p.nome || '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase() };
    const rank = pessoas.filter((p) => p.posicao);
    const semPos = pessoas.filter((p) => !p.posicao);
    const scores = rank.map((p) => p.score);
    const mediaTime = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
    const nF = (f) => rank.filter((p) => p.flag === f).length;
    const R = d.regras || {};
    const sub = hoje
      ? `ranking de hoje · ${dBR(d.dia)}${d.anteriorDia ? ` · variação vs. ${dBR(d.anteriorDia)}` : ' · sem placar anterior pra comparar'}`
      : `${mesLongo(d.mes)}${d.mes === ma ? ' · mês em andamento' : ' · mês fechado'} · ${d.dias || 0} dia${d.dias === 1 ? '' : 's'} com placar registrado`;

    const podio = rank.slice(0, 3);
    // pódio de verdade (André, 26/10/26): 2º · 1º · 3º lado a lado, degraus de alturas diferentes, ouro/prata/bronze
    const MED = { 1: { cls: 'ouro', ico: '🥇' }, 2: { cls: 'prata', ico: '🥈' }, 3: { cls: 'bronze', ico: '🥉' } };
    const podSub = (p) => (hoje ? `Health Score ${p.base == null ? '—' : p.base} · ${p.deltaPosicao == null ? 'posição —' : p.deltaPosicao === 0 ? 'mesma posição' : p.deltaPosicao > 0 ? `subiu ${p.deltaPosicao}` : `caiu ${-p.deltaPosicao}`}` : `Health Score ${p.base == null ? '—' : p.base}`);
    const ordemPodio = [podio[1], podio[0], podio[2]].filter(Boolean);
    const podioHTML = podio.length ? `<div class="rk-podio rk-podio-${ordemPodio.length}">${ordemPodio.map((p) => { const m = MED[p.posicao] || MED[3]; return `<button class="rk-pod rk-pod-${m.cls}${p.posicao === 1 ? ' is-1' : ''}" data-abrir="${esc(p.id)}" title="ver o detalhamento dos pontos"><span class="rk-pod-medalha">${m.ico}</span>${avatar(p.pessoa, 'avatar rk-pod-avatar')}<b class="rk-pod-nome">${esc(p.nome)}</b><span class="rk-pod-papel">${esc((p.papeis || []).join(' · ') || 'equipe')}</span><span class="rk-pod-score">${p.score}<small> pts</small></span><span class="rk-pod-sub">${podSub(p)}</span><span class="rk-pod-degrau"><span>${p.posicao}º</span></span></button>`; }).join('')}</div>` : '';

    const th = `<tr><th class="r">#</th><th>Colaborador</th><th>Papel</th><th class="r" title="total de pontos: Health Score + Renovação + Vendas + NRR (até 600)">Pontos</th>${hoje ? `<th class="r" title="variação do Health Score vs. o placar de ${esc(dBR(d.anteriorDia))}${d.anteriorPosDia ? ` e da posição vs. ${esc(dBR(d.anteriorPosDia))}` : ' (a posição passa a comparar a partir de amanhã, com o placar novo de pontos)'}">7 dias</th>` : ''}${RK.map((k) => `<th class="r rk-th-pil" title="${RK_LBL[k]} · até ${RK_MAX[k]} pontos">${RK_LBL[k]}</th>`).join('')}</tr>`;
    const linha = (p) => {
      const aberto = st.aberto === p.id;
      const mes = (p.vendas && p.vendas.mes) || (hoje ? ma : st.periodo);
      const tds = hoje
        ? `<td class="hs-td rk-td-delta" title="variação do Health Score">${delta(p.deltaScore)}${p.deltaPosicao != null && p.deltaPosicao !== 0 ? `<small class="na"> · ${p.deltaPosicao > 0 ? 'subiu' : 'caiu'} ${Math.abs(p.deltaPosicao)}</small>` : ''}</td>`
        : '';
      return `<tr class="hs-tr rk-tr${aberto ? ' is-open' : ''}${p.posicao ? '' : ' rk-sem'}" data-abrir="${esc(p.id)}" title="clique pra ver o detalhamento dos pontos"><td class="hs-td rk-pos">${p.posicao ? `${medalha(p.posicao)}${p.posicao}º${p.empate ? '<small class="na">=</small>' : ''}` : '<span class="na">—</span>'}</td><td class="hs-td-cli">${avatar(p.pessoa)}<span>${esc(p.nome)}</span></td><td class="hs-td-txt">${esc((p.papeis || []).join(', ') || 'equipe')}</td><td class="hs-td hs-td-score">${p.score == null ? '—' : p.score}${semCarteira(p) ? `<small class="na rk-ab" title="${esc(txtCarteira(p, d, hoje))}">fora do ranking · ${p.clientes || 0} de ${minCli(p, d)} clientes</small>` : p.insuficiente ? '<small class="na rk-ab" title="Health Score com menos de 2 pilares com dado — sem posição">sem posição</small>' : ''}</td>${tds}${RK.map((k) => celRk(k, p, mes)).join('')}</tr>${aberto ? detalheHTML(p, d, hoje) : ''}`;
    };

    // placar do time (André, 26/10/26): logo abaixo do pódio, em destaque
    const placarHTML = `
        <div class="hs-termo pl-termo rk-termo rk-placar">
          <div class="hs-termo-media"><span class="hs-big rk-placar-n">${mediaTime == null ? '—' : mediaTime}</span><span class="hs-termo-l">pontos · média do time<br><span>${esc(sub)}</span></span></div>
          <div class="pl-meta-box"><span class="pl-meta-n">${rank.length}</span><span class="hs-termo-l">no ranking<br><span>Health Score (até 100) + Renovação (100) + Vendas (200) + NRR (200) — os pontos somam, como na matriz de desempenho</span></span></div>
          <div class="hs-termo-pilares pl-kpis rk-kpis">
            <div class="hs-termo-p"><span class="hs-termo-pn g">${nF('green')}</span><span class="hs-termo-pl">Health Score ≥ 90</span></div>
            <div class="hs-termo-p"><span class="hs-termo-pn y">${nF('yellow')}</span><span class="hs-termo-pl">Health Score 70–89</span></div>
            <div class="hs-termo-p"><span class="hs-termo-pn ${nF('red') ? 'r' : 'g'}">${nF('red')}</span><span class="hs-termo-pl">Health Score &lt; 70</span></div>
            <div class="hs-termo-p"><span class="hs-termo-pn na">${semPos.length}</span><span class="hs-termo-pl">fora do ranking ou sem posição</span></div>
          </div>
        </div>`;

    el.innerHTML = `
      <div class="pl-head rk-head">${filtros}</div>

      ${podioHTML}

      ${placarHTML}

      <p class="eyebrow">Classificação <span class="hs-hist-info">${hoje ? 'ao vivo · clique na linha pra ver os pontos de cada pilar e como o Health Score foi formado, cliente a cliente' : 'Health Score = média do placar de cada dia do mês; Renovação, Vendas e NRR = números do mês'}</span></p>
      ${pessoas.length ? `<div class="hs-table-wrap"><table class="hs-table rk-table"><thead>${th}</thead><tbody>${pessoas.map(linha).join('')}</tbody></table></div>` : `<div class="fn-empty">${hoje ? 'Ninguém com dado.' : 'Sem placar registrado neste mês ainda — o placar do dia é registrado quando o painel é aberto.'}</div>`}

      <div class="hs-regras pl-regras rk-regras">${(R.texto || []).map((t) => (Array.isArray(t) ? `<div><b>${esc(t[0])}</b> ${esc(t[1])}</div>` : `<div>${esc(t)}</div>`)).join('')}<div><b>Fora do ranking</b> quem saiu da Bibit, a Web Designer (decisão de 23/10/26 — segue nas abas Colaborador e pilares) e o Will, Head/Estrategista (decisão de 26/10/26). Quem não está em nenhum card (campo Equipe/áreas) nem tem tarefa no ClickUp não aparece — ex.: o Audiovisual dos cards precisa apontar pro responsável atual.</div></div>`;
    bind(el);
  }

  // ── trimestre acumulado ─────────────────────────────────────────────────────────────────────────────────────────────
  // linha por pessoa: total do trimestre, pontos de cada mês e quanto falta pro mínimo do prêmio (800)
  function detalheTri(p, d, ncol) {
    const ms = p.meses || [];
    const cel = (x, k) => { const v = x.rk && x.rk[k] ? x.rk[k].pts : null; return `<td class="hs-td ${k === 'hs' ? cls(v) : clsPts(v, RK_MAX[k])}">${v == null ? '—' : v}</td>`; };
    const obs = (x) => (!x.presente ? 'sem placar registrado no mês' : x.score != null ? `${x.posicao ? x.posicao + 'º no mês' : ''}` : !x.elegivel ? `fora do ranking no mês — média de ${x.clientes || 0} cliente${x.clientes === 1 ? '' : 's'}, mínimo do cargo ${x.minClientes || '—'}; os pontos do mês não entram na soma` : 'sem posição no mês (Health Score sem pilares suficientes) — não entra na soma');
    const linhas = ms.map((x) => `<tr><td class="hs-td-txt"><b>${mesLbl(x.mes)}</b>${x.mes === d.mesAtual ? ' <small class="na">parcial</small>' : ''}</td>${x.presente ? RK.map((k) => cel(x, k)).join('') : RK.map(() => '<td class="hs-td na">—</td>').join('')}<td class="hs-td hs-td-score">${x.score == null ? '—' : x.score}</td><td class="hs-td-txt na">${esc(obs(x))}</td></tr>`).join('');
    const soma = `<tr class="rk-tri-soma"><td class="hs-td-txt"><b>Trimestre</b></td>${RK.map((k) => `<td class="hs-td"><b>${p.score == null ? '—' : (p.rk && p.rk[k] ? p.rk[k].pts : 0)}</b></td>`).join('')}<td class="hs-td hs-td-score">${p.score == null ? '—' : p.score}</td><td class="hs-td-txt na">${p.score == null ? 'nenhum mês contou pontos' : p.premio.atingiu ? `passou do mínimo do prêmio (${p.premio.min})` : `faltam ${p.premio.falta} pontos pro mínimo do prêmio (${p.premio.min})`}</td></tr>`;
    return `<tr class="rk-det"><td colspan="${ncol}"><div class="hs-table-wrap"><table class="hs-table rk-tri-det"><thead><tr><th>Mês</th>${RK.map((k) => `<th class="r">${RK_LBL[k]}</th>`).join('')}<th class="r">Pontos</th><th></th></tr></thead><tbody>${linhas}${soma}</tbody></table></div><p class="rk-nota-mes na">Pra ver de onde veio cada ponto, abra o mês no filtro de período.</p><div class="chips rk-det-acoes"><button class="hs-chip" data-colab="${esc(p.id)}">abrir visão do colaborador ↗</button><button class="hs-chip pl-limpar" data-fechar="1">fechar</button></div></td></tr>`;
  }
  function paintTri(el, d, filtros) {
    const pessoas = d.pessoas || [];
    const fotoHoje = new Map(((st.data.hoje && st.data.hoje.pessoas) || []).map((x) => [x.id, x.pessoa]));
    for (const p of pessoas) if (!p.pessoa || !p.pessoa.foto) p.pessoa = fotoHoje.get(p.id) || p.pessoa || { name: p.nome, initials: String(p.nome || '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase() };
    const rank = pessoas.filter((p) => p.posicao);
    const semPos = pessoas.filter((p) => !p.posicao);
    const ms = d.mesesContados || [];
    const min = d.minPremio || 800;
    const max = d.maxPontos || 600 * ms.length;
    const mediaTime = rank.length ? Math.round(rank.reduce((a, p) => a + p.score, 0) / rank.length) : null;
    const atingiram = rank.filter((p) => p.premio && p.premio.atingiu).length;
    const faltamMeses = (d.mesesTri || []).filter((m) => m > d.mesAtual).length;
    const semFonte = d.cardsDisponivel === false || d.vendasDisponivel === false;
    const sub = `${triLongo(d.tri)} · ${ms.map(mesLbl).join(' + ') || 'sem mês contado'}${d.fechado ? ' · trimestre fechado' : ` · em andamento (${mesLbl(d.mesAtual)} é parcial${faltamMeses ? `, falta${faltamMeses === 1 ? '' : 'm'} ${faltamMeses} mês${faltamMeses === 1 ? '' : 'es'}` : ''})`}`;

    const MED = { 1: { cls: 'ouro', ico: '🥇' }, 2: { cls: 'prata', ico: '🥈' }, 3: { cls: 'bronze', ico: '🥉' } };
    const podio = rank.slice(0, 3);
    const ordemPodio = [podio[1], podio[0], podio[2]].filter(Boolean);
    const podSub = (p) => (p.premio.atingiu ? `passou dos ${min} do prêmio` : `faltam ${p.premio.falta} pros ${min} do prêmio`);
    const podioHTML = podio.length ? `<div class="rk-podio rk-podio-${ordemPodio.length}">${ordemPodio.map((p) => { const m = MED[p.posicao] || MED[3]; return `<button class="rk-pod rk-pod-${m.cls}${p.posicao === 1 ? ' is-1' : ''}" data-abrir="${esc(p.id)}" title="ver os pontos mês a mês"><span class="rk-pod-medalha">${m.ico}</span>${avatar(p.pessoa, 'avatar rk-pod-avatar')}<b class="rk-pod-nome">${esc(p.nome)}</b><span class="rk-pod-papel">${esc((p.papeis || []).join(' · ') || 'equipe')}</span><span class="rk-pod-score">${p.score}<small> pts</small></span><span class="rk-pod-sub">${podSub(p)}</span><span class="rk-pod-degrau"><span>${p.posicao}º</span></span></button>`; }).join('')}</div>` : '';

    const ncol = 5 + ms.length;
    const th = `<tr><th class="r">#</th><th>Colaborador</th><th>Papel</th><th class="r" title="soma dos pontos de cada mês do trimestre (até ${max} até aqui)">Trimestre</th>${ms.map((m) => `<th class="r rk-th-pil" title="total de pontos de ${mesLongo(m)}${m === d.mesAtual ? ' (parcial)' : ''}">${mesLbl(m)}${m === d.mesAtual ? ' <small class="na">parcial</small>' : ''}</th>`).join('')}<th title="mínimo de ${min} pontos no trimestre pra concorrer ao prêmio">Prêmio · mínimo ${min}</th></tr>`;
    const celMes = (p, m) => {
      const x = (p.meses || []).find((y) => y.mes === m);
      if (!x || !x.presente) return '<td class="hs-td na" title="sem placar registrado no mês">—</td>';
      if (x.score == null) return `<td class="hs-td na" title="${x.elegivel ? 'sem posição no mês' : 'fora do ranking no mês (abaixo do mínimo de clientes do cargo)'} — não soma">—<small class="na rk-bruto">${x.elegivel ? 'sem posição' : 'fora'}</small></td>`;
      return `<td class="hs-td" title="${esc(RK.map((k) => `${RK_LBL[k]} ${(x.rk[k] && x.rk[k].pts) || 0}`).join(' · '))}"><b class="rk-nota">${x.score}</b>${x.posicao ? `<small class="na rk-bruto">${x.posicao}º</small>` : ''}</td>`;
    };
    const celPremio = (p) => {
      if (p.score == null) return '<td class="hs-td-txt na">—</td>';
      const pct = Math.min(100, Math.round((p.score / min) * 100));
      return `<td class="rk-tri-premio" title="${p.score} de ${min} pontos"><span class="rk-tri-bar"><span class="${p.premio.atingiu ? 'ok' : ''}" style="width:${pct}%"></span></span><small class="${p.premio.atingiu ? 'g' : 'na'}">${p.premio.atingiu ? '✓ atingiu o mínimo' : `faltam ${p.premio.falta}`}</small></td>`;
    };
    const linha = (p) => {
      const aberto = st.aberto === p.id;
      return `<tr class="hs-tr rk-tr${aberto ? ' is-open' : ''}${p.posicao ? '' : ' rk-sem'}" data-abrir="${esc(p.id)}" title="clique pra ver os pontos mês a mês"><td class="hs-td rk-pos">${p.posicao ? `${medalha(p.posicao)}${p.posicao}º${p.empate ? '<small class="na">=</small>' : ''}` : '<span class="na">—</span>'}</td><td class="hs-td-cli">${avatar(p.pessoa)}<span>${esc(p.nome)}</span></td><td class="hs-td-txt">${esc((p.papeis || []).join(', ') || 'equipe')}</td><td class="hs-td hs-td-score">${p.score == null ? '—' : p.score}${p.score == null ? '<small class="na rk-ab">nenhum mês contou pontos</small>' : ''}</td>${ms.map((m) => celMes(p, m)).join('')}${celPremio(p)}</tr>${aberto ? detalheTri(p, d, ncol) : ''}`;
    };
    const R = d.regras || {};
    el.innerHTML = `
      <div class="pl-head rk-head">${filtros}</div>
      ${podioHTML}
      <div class="hs-termo pl-termo rk-termo rk-placar">
        <div class="hs-termo-media"><span class="hs-big rk-placar-n">${mediaTime == null ? '—' : mediaTime}</span><span class="hs-termo-l">pontos no trimestre · média do time<br><span>${esc(sub)}</span></span></div>
        <div class="pl-meta-box"><span class="pl-meta-n">${atingiram}<small class="na"> de ${rank.length}</small></span><span class="hs-termo-l">já ${atingiram === 1 ? 'passou' : 'passaram'} dos ${min} pontos<br><span>mínimo no trimestre pra concorrer ao prêmio · o trimestre soma os pontos de cada mês (até 600 por mês)</span></span></div>
        <div class="hs-termo-pilares pl-kpis rk-kpis">
          <div class="hs-termo-p"><span class="hs-termo-pn">${ms.length}<small class="na"> de 3</small></span><span class="hs-termo-pl">meses contados</span></div>
          <div class="hs-termo-p"><span class="hs-termo-pn">${max}</span><span class="hs-termo-pl">máximo possível até aqui</span></div>
          <div class="hs-termo-p"><span class="hs-termo-pn ${rank.length ? 'g' : 'na'}">${rank.length ? rank[0].score : '—'}</span><span class="hs-termo-pl">maior pontuação</span></div>
          <div class="hs-termo-p"><span class="hs-termo-pn na">${semPos.length}</span><span class="hs-termo-pl">sem pontos no trimestre</span></div>
        </div>
      </div>
      ${semFonte ? '<div class="rk-falta rk-tri-aviso">Não deu pra ler ' + (d.cardsDisponivel === false ? 'os cards do Ranking (Renovação e NRR)' : 'as vendas') + ' no ClickUp agora — os totais podem estar menores. Recarregue a página.</div>' : ''}
      <p class="eyebrow">Classificação do trimestre <span class="hs-hist-info">soma dos pontos de cada mês · clique na linha pra ver mês a mês</span></p>
      ${pessoas.length ? `<div class="hs-table-wrap"><table class="hs-table rk-table">${'<thead>' + th + '</thead>'}<tbody>${pessoas.map(linha).join('')}</tbody></table></div>` : '<div class="fn-empty">Sem placar registrado neste trimestre ainda.</div>'}
      <div class="hs-regras pl-regras rk-regras">${(R.texto || []).filter((t) => Array.isArray(t) && ['Trimestre', 'Total', 'Quem participa', 'Posição'].includes(t[0])).map((t) => `<div><b>${esc(t[0])}</b> ${esc(t[1])}</div>`).join('')}</div>`;
    bind(el);
  }

  function bind(el) {
    el.querySelectorAll('[data-per]').forEach((n) => n.addEventListener('click', () => { st.periodo = n.dataset.per; st.aberto = null; if (st.data[st.periodo]) paint(); else load(st.periodo); }));
    el.querySelectorAll('[data-abrir]').forEach((n) => n.addEventListener('click', (e) => { if (e.target.closest('[data-id],[data-colab],[data-fechar]')) return; const id = n.dataset.abrir; st.aberto = st.aberto === id ? null : id; paint(); }));
    el.querySelectorAll('[data-fechar]').forEach((n) => n.addEventListener('click', () => { st.aberto = null; paint(); }));
    el.querySelectorAll('[data-colab]').forEach((n) => n.addEventListener('click', () => { if (st.ctx && st.ctx.irColab) st.ctx.irColab(n.dataset.colab); }));
    el.querySelectorAll('[data-id]').forEach((n) => n.addEventListener('click', () => { if (st.ctx && st.ctx.irCliente) st.ctx.irCliente(n.dataset.id); }));
  }

  window.RANKING = {
    async render(el, ctx) { rootEl = el; st.ctx = ctx || st.ctx; if (st.data[st.periodo]) paint(); else await load(st.periodo); },
    recarregar() { st.data = {}; if (rootEl) load(st.periodo); },
  };
})();
