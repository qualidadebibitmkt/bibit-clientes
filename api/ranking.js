// BIBIT · GET /api/ranking — Ranking dos colaboradores da Operação no Dashboard (André, 22/10/26; reestruturado em 26/10/26).
// O Ranking SOMA pontos, como a Matriz de Avaliação de Desempenho (réguas em api/_ranking-regras.js):
//   1. Health Score compilado (0–100) — os 4 pilares do Health Score medidos por pessoa (como já era):
//        Resultado 30 · Satisfação 25 · Produtividade 20 · Relacionamento 25, média ponderada dos pilares com dado;
//        com menos de 2 pilares com dado a pessoa fica "sem posição".
//        Desde 28/10/26 (André) a nota de cada pilar da pessoa é a média dos clientes dela PONDERADA PELA MENSALIDADE
//        (Valor Recorrente): cliente grande em Red pesa mais na nota de quem atende ele. Cliente sem valor entra com peso 0
//        (se ninguém tiver valor, cai na média simples).
//   2. Renovação (0–100) — % de renovação contratual do mês, régua da matriz (90–100% = 100 · 80 · 60 · 40 · <60% = 0)
//   3. Vendas (0–200) — Cross Sell + Up Sell RECEBIDO no mês, régua da matriz (api/_vendas.js)
//   4. NRR (0–200) — NRR individual do mês: <100% = 0 · 100 = 40 · 105 = 60 · 110 = 80 · 120 = 100 · 130 = 150 · 150%+ = 200
//   Total = soma (máx. 600). Posição: total ↓ · empate → maior Satisfação · maior Health Score · nome.
//   Renovação e NRR são lidos dos cards "Ranking - MM/AA - NOME" (o Make calcula todo dia, como no ranking antigo).
//   Elegibilidade (André, 26/11/26): só entra no Ranking e só começa a contar pontos quem tem o mínimo de clientes do
//   cargo — Social Media e Gestor de Tráfego 10 · RP Manager e Videomaker 5 (RR.MIN_CLIENTES_CARGO). Abaixo do mínimo a
//   pessoa aparece sem posição e sem total; no mês só contam os dias em que ela tinha o mínimo.
// Histórico: 1 foto por dia no Redis (rk:snap:AAAA-MM-DD, 400 dias). No mês: Health Score = média das fotos diárias;
// Renovação, Vendas e NRR = os números do mês.
//
// GET /api/ranking                 → ranking de hoje (ao vivo) + variação do Health Score vs. 7 dias + meses disponíveis
// GET /api/ranking?mes=AAAA-MM     → ranking consolidado do mês
// GET /api/ranking?tri=AAAA-TN   → trimestre acumulado: soma dos pontos de cada mês do trimestre (André, 02/12/26)
// GET /api/ranking?snap=1          → só garante a foto do dia (pra tarefa agendada)

const data = require('./data');
const colab = require('./colab');
const hs = require('./_healthscore');
const wa = require('./_wa');
const V = require('./_vendas');
const RR = require('./_ranking-regras');

const { PILARES, LBL, META, PAPEL_LBL, norm, stKey, flagDe } = colab;
const PESOS = hs.PESOS; // { trafego: 30, satisfacao: 25, produtividade: 20, contato: 25 }
const MIN_PILARES = 2;
const SNAP_TTL = 400 * 86400;
const BRT = 'America/Sao_Paulo';
const diaBR = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: BRT, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

// fora do ranking: quem saiu (Beltrão) e a Web Designer (Michelle) — decisão do André em 23/10/26: Web Design não entra no
// Ranking (ela segue na aba Colaborador e nos pilares). Não usa o FORA_PLACAR do colab.js.
// Will (Head/Estrategista) saiu do Ranking em 26/10/26 — decisão do André ("ele não faz mais parte").
// 16/11/26: ele voltou a aparecer porque o nome no ClickUp mudou de "Willian Pereira" pra "Will Pereira" — a lista cobre os dois.
// 18/11/26: João Ribas (Social Media) saiu da Bibit em 17/11 — fora do ranking de hoje e dos meses (o Fabrício assumiu).
// 14/12/26: Rômulo Alcantra (Videomaker) saiu da Bibit — fora do ranking de hoje e dos meses (cobre as grafias que o nome dele já teve no ClickUp).
const FORA = ['gabriel beltrao', 'gabriel beltrão', 'joao ribas', 'romulo alcantra', 'romulo alcantara', 'michelle luiza', 'michelle', 'willian pereira', 'willian', 'will pereira', 'will'];
const fora = (nome) => { const n = norm(nome); return FORA.some((x) => n === norm(x) || n.startsWith(norm(x) + ' ')); };

// Mesma pessoa com nomes diferentes nas fotos (o painel identifica a pessoa pelo nome do ClickUp; quando o nome muda,
// as fotos antigas ficam com o nome velho e a pessoa aparecia duas ou três vezes no mês). André, 26/11/26: o Rômulo só
// pode aparecer uma vez. Cada grupo = os nomes que já foram da mesma pessoa; vale o nome da foto mais recente.
const MESMA_PESSOA = [['romulo alcantra', 'romulo alcantara', 'romulo alcantara videomaker']];
const chave = (p) => { const n = norm(p.nome || p.id); const g = MESMA_PESSOA.find((x) => x.includes(n)); return g ? 'mp:' + g[0] : String(p.id); };

const round0 = (n) => Math.round(n);
const round1 = (n) => Math.round(n * 10) / 10;
const media = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// medida da pessoa no cliente → nota 0–100 na régua do Health Score
function notaDe(k, m) {
  if (!m || m.valor == null) return null;
  if (k === 'satisfacao') return hs.notaFaixa(m.valor, hs.FAIXAS.csat);
  if (k === 'produtividade') return hs.notaFaixa(m.valor, hs.FAIXAS.produtividade);
  return round0(m.valor); // trafego (nota da frente) e contato já são 0–100
}

// Health Score compilado da pessoa (0–100) — base = média ponderada dos 4 pilares; flag = faixa do Health Score
function compor(notas) {
  let soma = 0, peso = 0, n = 0;
  for (const k of PILARES) { const v = notas[k]; if (v == null) continue; soma += v * PESOS[k]; peso += PESOS[k]; n++; }
  if (!peso) return { base: null, flag: null, cobertura: 0, insuficiente: true };
  const base = round0(soma / peso);
  return { base, flag: n < MIN_PILARES ? null : hs.flagDoScore(base), cobertura: n, insuficiente: n < MIN_PILARES };
}

// soma dos 4 pilares do Ranking (Health Score + Renovação + Vendas + NRR) → score = total de pontos
function somar(p, vendas, card) {
  const { rk, total } = RR.pilaresRanking({ hsBase: p.base, hsInsuficiente: p.insuficiente, vendas, card });
  if (p.elegivel === undefined) p.elegivel = RR.elegivel(p.clientes, p.papeis);
  p.minClientes = RR.minClientes(p.papeis);
  // abaixo do mínimo de clientes do cargo: fora do Ranking, os pontos não contam (total fica vazio; os pilares seguem visíveis no detalhe)
  p.rk = rk; p.score = p.insuficiente || !p.elegivel ? null : total; p.vendas = vendas;
  return p;
}
const cardDe = (cards, mes, nome) => (cards && cards[mes] && cards[mes][RR.norm(nome)]) || null;

function ordenar(lista) {
  const sat = (p) => (p.pilares && p.pilares.satisfacao && p.pilares.satisfacao.nota != null ? p.pilares.satisfacao.nota : -1);
  // desempate da matriz: maior Satisfação (CSAT); depois maior Health Score
  const rank = lista.filter((p) => p.elegivel !== false && !p.insuficiente && p.score != null).sort((a, b) => b.score - a.score || (sat(b) - sat(a)) || ((b.base || 0) - (a.base || 0)) || a.nome.localeCompare(b.nome, 'pt-BR'));
  rank.forEach((p, i) => { p.posicao = i + 1; p.empate = i > 0 && rank[i - 1].score === p.score; if (p.empate) rank[i - 1].empate = true; }); // marca os dois lados do empate
  const resto = lista.filter((p) => p.elegivel === false || p.insuficiente || p.score == null).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  resto.forEach((p) => { p.posicao = null; p.empate = false; });
  return [...rank, ...resto];
}

// ranking ao vivo a partir do /api/data
function calcular(captured, mes, cards) {
  const mesRef = mes || diaBR(captured.generatedAt || Date.now()).slice(0, 7);
  const clients = captured.clients.filter((c) => stKey(c) !== 'briefing');
  const tasksOf = (id) => captured.tasks.filter((t) => t.clienteId === id);
  const pessoas = colab.colaboradores(clients, tasksOf, fora).map((a) => {
    const pil = {}; let abaixo = 0;
    for (const k of PILARES) {
      const notas = [], brutos = [], porCliente = []; let ab = 0;
      for (const c of a.clientes) {
        const m = colab.medida(k, c, a, tasksOf); if (!m) continue;
        const nota = notaDe(k, m); if (nota == null) continue;
        const w = c.mensalidade > 0 ? c.mensalidade : 0; // peso = mensalidade do cliente (André, 28/10/26)
        notas.push({ v: nota, w }); brutos.push({ v: m.valor, w }); if (m.lacuna > 0) ab++;
        porCliente.push({ clienteId: c.id, cliente: c.name, flag: flagDe(c) || null, valor: m.valor, nota, lacuna: m.lacuna, txt: m.txt, frente: m.frente || m.papel || null, mensalidade: c.mensalidade ?? null });
      }
      abaixo += ab;
      const somaW = notas.reduce((s, x) => s + x.w, 0);
      pil[k] = { nota: notas.length ? round0(hs.mediaPonderada(notas)) : null, bruto: brutos.length ? round1(hs.mediaPonderada(brutos)) : null, n: notas.length, receita: Math.round(somaW), abaixo: ab, meta: META[k], peso: PESOS[k], porCliente: porCliente.sort((x, y) => x.nota - y.nota) };
    }
    const vendas = { ...V.pilar(captured._vendas, a.p.name, mesRef), mes: mesRef, disponivel: !!captured._vendas };
    const comp = compor({ trafego: pil.trafego.nota, satisfacao: pil.satisfacao.nota, produtividade: pil.produtividade.nota, contato: pil.contato.nota });
    const flags = { green: 0, yellow: 0, red: 0 }; for (const c of a.clientes) { const f = flagDe(c); if (flags[f] != null) flags[f]++; }
    const base = { id: a.id, nome: a.p.name, pessoa: { name: a.p.name, initials: a.p.initials || null, color: a.p.color || null, foto: a.p.foto || null }, papeis: a.papeis.map((k) => PAPEL_LBL[k] || k), clientes: a.clientes.length, flags, pilares: pil, abaixo, ...comp, cardsDisponivel: !!cards };
    return somar(base, vendas, cardDe(cards, mesRef, a.p.name));
  });
  return ordenar(pessoas);
}

// foto compacta pro Redis (sem o cliente a cliente)
// b = Health Score compilado; score = total de pontos do Ranking (fotos antes de 26/10/26 à tarde não têm b: score = Health Score)
const foto = (lista) => lista.map((p) => ({ id: p.id, nome: p.nome, papeis: p.papeis, pessoa: p.pessoa || null, score: p.score, b: p.base, flag: p.flag, posicao: p.posicao, clientes: p.clientes, abaixo: p.abaixo, cobertura: p.cobertura, p: Object.fromEntries(PILARES.map((k) => [k, p.pilares[k].nota])) }));

// o placar do dia é o ÚLTIMO cálculo do dia (antes era o primeiro e ficava congelado — ex.: em 26/10 os posts de RP da
// Gabriela ganharam métrica à tarde e o Resultado dela não entrava no mês porque a foto do dia era da manhã)
async function garantirFoto(dia, lista) {
  if (!wa.redisReady()) return false;
  const key = 'rk:snap:' + dia;
  let ja = null; try { const raw = await wa.redis(['GET', key]); ja = raw ? JSON.parse(raw) : null; } catch { ja = null; }
  // não troca um placar bom por um pior no mesmo dia: se uma fonte falhar (CSAT, WhatsApp, cards do Ranking, vendas) o
  // cálculo sai com menos dados. Compara só quem está nas duas fotos (quem saiu do ranking no meio do dia não trava a foto)
  // e as fontes da pessoa toda (cards e vendas zeram Renovação/NRR/Vendas sem mudar a cobertura do Health Score).
  const fontes = { cards: lista.some((p) => p.cardsDisponivel), vendas: lista.some((p) => p.rk && p.rk.vendas && p.rk.vendas.disponivel) };
  const nova = foto(lista);
  if (ja) {
    const antes = new Map((ja.pessoas || []).map((x) => [x.id, x]));
    let cobAntes = 0, cobAgora = 0;
    for (const x of nova) { const a = antes.get(x.id); if (!a) continue; cobAntes += a.cobertura || 0; cobAgora += x.cobertura || 0; }
    const fa = ja.fontes || {};
    if (cobAgora < cobAntes || (fa.cards && !fontes.cards) || (fa.vendas && !fontes.vendas)) return false;
  }
  await wa.redisPipeline([['SET', key, JSON.stringify({ dia, pessoas: nova, em: Date.now(), fontes })], ['EXPIRE', key, String(SNAP_TTL)]]);
  return !ja;
}

// posição de uma foto recalculada só entre os elegíveis (mínimo de clientes do cargo) — as fotos de antes da regra de 26/11/26
// guardaram a posição com gente abaixo do mínimo na frente
function posElegiveis(pessoas) {
  const satF = (p) => (p.p && p.p.satisfacao != null ? p.p.satisfacao : -1);
  return new Map((pessoas || []).filter((p) => !fora(p.nome) && RR.elegivel(p.clientes, p.papeis) && p.posicao && p.score != null)
    .sort((a, b) => b.score - a.score || satF(b) - satF(a) || (b.b || 0) - (a.b || 0) || String(a.nome).localeCompare(String(b.nome), 'pt-BR'))
    .map((p, i) => [chave(p), i + 1]));
}

async function lerFotos(dias) {
  if (!wa.redisReady() || !dias.length) return [];
  const out = await wa.redisPipeline(dias.map((d) => ['GET', 'rk:snap:' + d]));
  const r = [];
  out.forEach((x, i) => { if (x && x.result) { try { const j = JSON.parse(x.result); r.push({ dia: dias[i], pessoas: j.pessoas || [], em: j.em || null }); } catch {} } });
  return r;
}

async function mesesDisponiveis() {
  if (!wa.redisReady()) return [];
  try {
    const keys = await wa.redis(['KEYS', 'rk:snap:*']);
    const set = new Set((keys || []).map((k) => String(k).slice(8, 15)));
    return [...set].sort().reverse();
  } catch { return []; }
}

// ranking do mês = média das fotos diárias (score e pilares), posição pela média
async function consolidarMes(mes, mapaVendas, cards) {
  const [y, m] = mes.split('-').map(Number);
  const nd = new Date(y, m, 0).getDate();
  const dias = []; for (let d = 1; d <= nd; d++) dias.push(`${mes}-${String(d).padStart(2, '0')}`);
  const fotos = await lerFotos(dias);
  // Elegibilidade (André, 26/11/26): o dia só conta pra quem tinha o mínimo de clientes do cargo naquele dia. Cada pessoa guarda
  // duas contas: "el" (só os dias elegíveis — é a que vale no Ranking) e "all" (todos os dias — só pra mostrar os pilares
  // de quem ficou o mês inteiro abaixo do mínimo, na aba Colaborador; essa pessoa não tem posição nem total).
  const novo = () => ({ scores: [], pil: Object.fromEntries(PILARES.map((k) => [k, []])), clientes: [], abaixo: [], dias: 0 });
  const acc = new Map();
  for (const f of fotos) {
    const doDia = f.pessoas.filter((p) => !fora(p.nome)); // fotos antigas podem trazer quem saiu do ranking depois
    const posDia = posElegiveis(doDia); const vistos = new Set();
    for (const p of doDia) {
      const ch = chave(p);
      if (vistos.has(ch)) continue; vistos.add(ch); // dois nomes da mesma pessoa no mesmo dia contam uma vez só
      if (!acc.has(ch)) acc.set(ch, { el: novo(), all: novo(), melhor: null, pior: null, ultimaPos: null });
      const a = acc.get(ch); a.id = p.id; a.nome = p.nome; a.papeis = p.papeis; if (p.pessoa) a.pessoa = p.pessoa; // identidade = a da foto mais recente
      const eleg = RR.elegivel(p.clientes, p.papeis);
      const base = p.b !== undefined ? p.b : p.score;
      for (const x of eleg ? [a.el, a.all] : [a.all]) {
        x.dias++;
        if (base != null && !(p.cobertura < MIN_PILARES)) x.scores.push(base);
        for (const k of PILARES) if (p.p && p.p[k] != null) x.pil[k].push(p.p[k]);
        x.clientes.push(p.clientes || 0); x.abaixo.push(p.abaixo || 0);
      }
      const pos = posDia.get(ch) || null;
      if (pos) { a.melhor = a.melhor == null ? pos : Math.min(a.melhor, pos); a.pior = a.pior == null ? pos : Math.max(a.pior, pos); }
      a.ultimaPos = pos;
    }
  }
  const pessoas = [...acc.values()].map((a) => {
    const eleg = a.el.dias > 0; // teve pelo menos um dia com o mínimo de clientes do cargo no mês
    const x = eleg ? a.el : a.all;
    const notas = Object.fromEntries(PILARES.map((k) => [k, x.pil[k].length ? round0(media(x.pil[k])) : null]));
    const base = x.scores.length ? round0(media(x.scores)) : null;
    // Vendas, Renovação e NRR do mês: os números do mês inteiro (lidos agora do ClickUp), não a média das fotos
    const vendas = { ...V.pilar(mapaVendas, a.nome, mes), mes, disponivel: !!mapaVendas };
    const cobertura = PILARES.filter((k) => notas[k] != null).length;
    const insuf = base == null || cobertura < MIN_PILARES;
    return somar({ id: a.id, nome: a.nome, papeis: a.papeis, pessoa: a.pessoa || null, base, flag: insuf ? null : hs.flagDoScore(base), cobertura, insuficiente: insuf, elegivel: eleg, cardsDisponivel: !!cards, pilares: Object.fromEntries(PILARES.map((k) => [k, { nota: notas[k], n: x.pil[k].length, meta: META[k], peso: PESOS[k] }])), clientes: round0(media(x.clientes) || 0), abaixo: round0(media(x.abaixo) || 0), dias: x.dias, diasFora: a.all.dias - a.el.dias, melhorPosicao: a.melhor, piorPosicao: a.pior, ultimaPosicao: a.ultimaPos }, vendas, cardDe(cards, mes, a.nome));
  });
  return { mes, dias: fotos.length, primeiroDia: fotos[0] ? fotos[0].dia : null, ultimoDia: fotos.length ? fotos[fotos.length - 1].dia : null, pessoas: ordenar(pessoas) };
}

// Trimestre acumulado (André, 02/12/26): soma dos pontos que a pessoa fez em cada mês do trimestre — é a conta do prêmio
// trimestral (mínimo de RR.MIN_PREMIO_TRI pontos). Cada mês entra como aparece no ranking do mês (Health Score = média dos
// dias; Renovação, Vendas e NRR = números do mês); mês em que a pessoa ficou fora do ranking (abaixo do mínimo de clientes
// ou sem pilares) soma 0. Só contam meses a partir da vigência da matriz (out/26) e até o mês corrente (parcial).
const triDe = (mes) => { const [y, m] = mes.split('-').map(Number); return `${y}-T${Math.ceil(m / 3)}`; };
function mesesDoTri(tri) {
  const [y, t] = tri.split('-T').map(Number);
  return [0, 1, 2].map((i) => `${y}-${String((t - 1) * 3 + 1 + i).padStart(2, '0')}`);
}
async function consolidarTrimestre(tri, mapaVendas, cards) {
  const atual = diaBR(Date.now()).slice(0, 7);
  const todos = mesesDoTri(tri);
  const meses = todos.filter((m) => m >= RR.INICIO_VIGENCIA && m <= atual);
  const rs = await Promise.all(meses.map((m) => consolidarMes(m, mapaVendas, cards)));
  const acc = new Map();
  rs.forEach((r) => {
    for (const p of r.pessoas) {
      const ch = chave(p);
      if (!acc.has(ch)) acc.set(ch, { meses: {} });
      const a = acc.get(ch); a.id = p.id; a.nome = p.nome; a.papeis = p.papeis; if (p.pessoa) a.pessoa = p.pessoa; // identidade = a do mês mais recente
      a.meses[r.mes] = p;
    }
  });
  const pessoas = [...acc.values()].map((a) => {
    const porMes = meses.map((m) => {
      const p = a.meses[m];
      if (!p) return { mes: m, score: null, posicao: null, presente: false };
      return { mes: m, presente: true, score: p.score, posicao: p.posicao, base: p.base, elegivel: p.elegivel !== false, insuficiente: !!p.insuficiente, clientes: p.clientes, minClientes: p.minClientes, dias: p.dias || 0, diasFora: p.diasFora || 0,
        rk: Object.fromEntries(RR.PILARES_RK.map((k) => [k, p.rk && p.rk[k] ? { pts: p.rk[k].pts, pct: p.rk[k].pct ?? null, faixa: p.rk[k].faixa || null } : null])) };
    });
    const contam = porMes.filter((x) => x.score != null);
    const total = contam.reduce((s, x) => s + x.score, 0);
    const rk = Object.fromEntries(RR.PILARES_RK.map((k) => [k, { pts: contam.reduce((s, x) => s + ((x.rk[k] && x.rk[k].pts) || 0), 0), max: RR.MAXIMOS[k] * meses.length }]));
    const bases = contam.map((x) => x.base).filter((v) => v != null);
    const sats = contam.map((x) => a.meses[x.mes].pilares && a.meses[x.mes].pilares.satisfacao && a.meses[x.mes].pilares.satisfacao.nota).filter((v) => v != null);
    const base = bases.length ? round0(media(bases)) : null;
    const semPontos = !contam.length;
    return { id: a.id, nome: a.nome, papeis: a.papeis, pessoa: a.pessoa || null, score: semPontos ? null : total, base, flag: base == null ? null : hs.flagDoScore(base), elegivel: !semPontos, insuficiente: false,
      pilares: { satisfacao: { nota: sats.length ? round0(media(sats)) : null } }, rk, meses: porMes, mesesContados: contam.length,
      premio: { min: RR.MIN_PREMIO_TRI, atingiu: !semPontos && total >= RR.MIN_PREMIO_TRI, falta: semPontos ? RR.MIN_PREMIO_TRI : Math.max(0, RR.MIN_PREMIO_TRI - total) } };
  });
  return { tri, mesesTri: todos, mesesContados: meses, mesAtual: atual, fechado: todos[2] < atual, maxPontos: 600 * meses.length, minPremio: RR.MIN_PREMIO_TRI,
    dias: rs.reduce((s, r) => s + (r.dias || 0), 0), pessoas: ordenar(pessoas) };
}

const REGRAS = {
  pilaresRanking: RR.PILARES_RK.map((k) => ({ k, rotulo: RR.ROTULO[k], max: RR.MAXIMOS[k] })),
  pilares: PILARES.map((k) => ({ k, rotulo: LBL[k], peso: PESOS[k], meta: META[k] })), // pilares do Health Score compilado
  faixas: hs.FLAG_FAIXAS,
  minPilares: MIN_PILARES,
  minClientes: RR.MIN_CLIENTES,
  minClientesCargo: RR.MIN_CLIENTES_CARGO.map((c) => ({ cargo: c.cargo, min: c.min })),
  regua: { satisfacao: hs.FAIXAS.csat.faixas, produtividade: hs.FAIXAS.produtividade.faixas, renovacao: RR.REGUA_RENOVACAO, nrr: RR.REGUA_NRR, vendas: V.REGUA.map((r) => ({ faixa: r.rot, pts: r.pts })) },
  texto: [
    ['Quem participa', 'Mínimo de clientes para participar do Ranking (regra de 26/11/26): Social Media e Gestor de Tráfego — mínimo de 10 clientes · RP Manager e Videomaker — mínimo de 5 clientes. Abaixo do mínimo, a pessoa aparece na lista sem posição e sem total de pontos. No mês, só contam os dias em que ela tinha o mínimo: quem chega ao mínimo no meio do mês começa a contar a partir desse dia.'],
    ['Total', 'O Ranking soma pontos, como a Matriz de Avaliação de Desempenho: Health Score (até 100) + Renovação (até 100) + Vendas (até 200) + NRR (até 200) = até 600 pontos. Pilar sem dado soma 0.'],
    ['Health Score', 'O Health Score de cada pessoa, de 0 a 100: Resultado 30 · Satisfação 25 · Produtividade 20 · Relacionamento 25, média ponderada dos pilares com dado. Cada pilar é a média dos clientes em que ela está, ponderada pela mensalidade de cada cliente (desde 28/10/26): cliente que paga mais pesa mais na nota da pessoa. Satisfação pela última nota que cada cliente deu à pessoa, na régua 10→100 · 9→80 · 8→60 · 7→40 · <7→0; Produtividade 100%→100 · 95→80 · 90→60 · 85→40 · <85→0. Com menos de 2 pilares com dado a pessoa fica sem posição.'],
    ['Renovação', '% de renovação contratual do mês (clientes que continuam ÷ carteira do mês, igual ao ranking antigo): 90–100% = 100 · 80–89% = 80 · 70–79% = 60 · 60–69% = 40 · abaixo de 60% = 0.'],
    ['Vendas', 'Cross Sell + Up Sell RECEBIDO no mês pela pessoa (Closer; sem Closer, o Responsável; dividido quando há mais de um): R$ 100–1 mil = 20 · 1–3 mil = 40 · 3–5 mil = 60 · 5–10 mil = 80 · 10–20 mil = 100 · acima de 20 mil = 200.'],
    ['NRR', 'NRR individual do mês (receita da carteira no mês ÷ receita no início do mês, com cross sell, upsell, downsell e churn): abaixo de 100% = 0 · 100–104,99% = 40 · 105–109,99% = 60 · 110–119,99% = 80 · 120–129,99% = 100 · 130–149,99% = 150 · 150% ou mais = 200.'],
    ['Posição', 'Maior total de pontos; empate decide pela maior Satisfação, depois pelo maior Health Score.'],
    ['Trimestre', 'O trimestre acumulado soma os pontos que a pessoa fez em cada mês do trimestre (cada mês vale até 600). O prêmio trimestral exige no mínimo 800 pontos somados no trimestre. Mês em que a pessoa ficou fora do ranking (abaixo do mínimo de clientes do cargo) soma 0. A matriz vale desde outubro/26; o mês corrente entra parcial e muda até o último dia.'],
    ['Mês', 'No mês, o Health Score é a média do placar de cada dia; Renovação, Vendas e NRR são os números do mês. O mês corrente é parcial até o último dia.'],
  ],
};

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  const q = req.query || {};
  try {
    if (q.tri && /^\d{4}-T[1-4]$/.test(q.tri)) {
      const [mapa, cardsRaw] = await Promise.all([data.vendasMapa().catch(() => null), data.rankingCards().catch(() => null)]);
      const r = await consolidarTrimestre(q.tri, mapa, cardsRaw ? RR.cardsPorMes(cardsRaw) : null);
      res.status(200).json({ generatedAt: Date.now(), tipo: 'tri', ...r, cardsDisponivel: !!cardsRaw, vendasDisponivel: !!mapa, meses: await mesesDisponiveis(), regras: REGRAS });
      return;
    }
    if (q.mes && /^\d{4}-\d{2}$/.test(q.mes)) {
      const [mapa, cardsRaw] = await Promise.all([data.vendasMapa().catch(() => null), data.rankingCards().catch(() => null)]);
      const r = await consolidarMes(q.mes, mapa, cardsRaw ? RR.cardsPorMes(cardsRaw) : null);
      res.status(200).json({ generatedAt: Date.now(), tipo: 'mes', ...r, meses: await mesesDisponiveis(), regras: REGRAS });
      return;
    }
    let captured = null, status = 200;
    const fake = { setHeader() {}, status(s) { status = s; return this; }, json(o) { captured = o; return this; } };
    // _internal: traz o mapa de vendas (só no servidor); em paralelo, os cards do Ranking (Renovação e NRR)
    const [, cardsRaw] = await Promise.all([data({ ...req, _internal: true, query: {} }, fake), data.rankingCards().catch(() => null)]);
    if (status !== 200 || !captured) { res.status(status || 500).json(captured || { error: 'Falha ao montar o ranking.' }); return; }
    const lista = calcular(captured, null, cardsRaw ? RR.cardsPorMes(cardsRaw) : null);
    delete captured._vendas;
    const dia = diaBR(captured.generatedAt || Date.now());
    let fotoNova = false;
    try { fotoNova = await garantirFoto(dia, lista); } catch { /* foto é opcional */ }
    if (q.snap) { res.status(200).json({ ok: true, dia, fotoNova, pessoas: lista.length }); return; }

    // variação vs. a foto mais antiga dos últimos 7 dias (sem contar hoje)
    let anterior = null, anteriorPos = null;
    try {
      const ds = []; for (let i = 7; i >= 1; i--) ds.push(diaBR(Date.now() - i * 86400000));
      const fs = await lerFotos(ds);
      if (fs.length) anterior = fs[0];
      anteriorPos = fs.find((f) => f.em) || null; // posição: só fotos do ranking de pontos (com 'em', desde 26/10/26)
    } catch { /* opcional */ }
    const antMap = new Map((anterior ? anterior.pessoas : []).map((p) => [chave(p), p]));
    const posMap = posElegiveis(anteriorPos ? anteriorPos.pessoas : []);
    for (const p of lista) {
      const a = antMap.get(chave(p));
      p.anterior = a ? { dia: anterior.dia, score: a.score, posicao: a.posicao } : null;
      // variação compara só a base (4 pilares): o bônus de vendas zera na virada do mês e fotos antigas não têm b
      const antBase = a ? (a.b !== undefined ? a.b : a.score) : null;
      p.deltaScore = antBase != null && p.base != null ? p.base - antBase : null;
      // posição só compara com placar do ranking de pontos (fotos com 'em', a partir de 26/10/26); antes a posição era de outra regra
      const ap = posMap.get(chave(p));
      p.deltaPosicao = ap && p.posicao ? ap - p.posicao : null; // positivo = subiu
    }
    res.status(200).json({ generatedAt: captured.generatedAt, tipo: 'hoje', dia, anteriorDia: anterior ? anterior.dia : null, anteriorPosDia: anteriorPos ? anteriorPos.dia : null, pessoas: lista, meses: await mesesDisponiveis(), regras: REGRAS });
  } catch (e) {
    res.status(500).json({ error: 'ranking_error', message: String(e.message || e) });
  }
};

module.exports.calcular = calcular;
module.exports.consolidarMes = consolidarMes;
module.exports.consolidarTrimestre = consolidarTrimestre;
module.exports.triDe = triDe;
module.exports.ordenar = ordenar;
module.exports.somar = somar;
