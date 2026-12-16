// BIBIT · /api/colab — resumo por COLABORADOR pro resumo de segunda no WhatsApp (Bruno, 09/10/26).
// Mesma conta da aba "Colaborador" do painel (medida por pessoa em cada pilar), servida pronta pra tarefa
// agendada: por pessoa → placar nos 4 pilares, o que está abaixo da meta (cliente × pilar), silêncio nos
// grupos, tarefas atrasadas, pareceres da IA e a MENSAGEM já montada (markdown do WhatsApp).
// Reusa /api/data (fonte única). O WhatsApp de cada um vem da lista "Time - Operação" (espaço RH):
// só os campos Pessoa e WhatsApp são lidos — nada mais daquela lista sai daqui.
//
// GET /api/colab               → todas as pessoas
// GET /api/colab?pessoa=<id>   → uma pessoa (id do usuário no ClickUp)
// GET /api/colab?texto=1       → só { nome, whatsapp, mensagem } por pessoa (o que a tarefa de segunda envia)

const data = require('./data');

const CLICKUP = 'https://api.clickup.com/api/v2';
const RH_LISTS = ['901713574991']; // Time - Operação
const CF_RH_PESSOA = '202d0b1a-6350-4835-adaf-820bf094dd10';
const CF_RH_WHATSAPP = '4e85aad8-c307-4016-8d52-dd4c13c44064';

// ---- regras (iguais ao app.js) ----
const PILARES = ['trafego', 'satisfacao', 'produtividade', 'contato'];
const LBL = { trafego: 'Resultado', satisfacao: 'Satisfação', produtividade: 'Produtividade', contato: 'Relacionamento' };
const EMOJI = { trafego: '📈', satisfacao: '😊', produtividade: '✅', contato: '💬' };
const META = { trafego: 70, satisfacao: 9, produtividade: 95, contato: 70 };
const PAPEL_LBL = { trafego: 'Tráfego', social: 'Social Media', rp: 'RP', audiovisual: 'Audiovisual', webdesign: 'Web Designer' };
const FORA_PLACAR = ['willian pereira', 'will', 'gabriel beltrao', 'gabriel beltrão', 'joao ribas', 'romulo alcantra', 'romulo alcantara', 'emmanuel']; // João Ribas saiu em 17/11/26; Rômulo Alcantra (videomaker) saiu em dez/26; Emmanuel é SDR (comercial), fora do Health Score (André, 16/12/26)
// Produtividade por pessoa = MÊS VIGENTE (André, 09/11/26): mesma régua do "Produtividade Diária"/painéis individuais —
// tarefas com prazo dentro do mês corrente; atrasada = aberta já vencida ou concluída depois do prazo. (Antes: janela móvel de 30 dias.)
const ALERTA_RX = /cancel|encerr|reclama|insatisf|sem resposta|urg[êe]nc|cobran/i;

const norm = (n) => String(n || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const foraPlacar = (nome) => { const n = norm(nome); return FORA_PLACAR.some((x) => n === norm(x) || n.startsWith(norm(x) + ' ')); };
const pid = (p) => String(p.id || p.name);
const chave = (n) => { const f = norm(String(n || '').split(' ')[0]); return f === 'will' ? 'willian' : f; };
const stKey = (c) => norm(c.status).replace(/[^a-z]/g, '');
const flagDe = (c) => (c.healthScore && c.healthScore.flag) ? c.healthScore.flag : c.flag;
const BRT = 'America/Sao_Paulo';
const dayKey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: ms % 864e5 === 0 ? 'UTC' : BRT, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const fmtCurto = (ms) => new Date(ms).toLocaleDateString('pt-BR', { timeZone: ms % 864e5 === 0 ? 'UTC' : BRT, day: '2-digit', month: '2-digit' }); // data sem hora do ClickUp = 00:00 UTC
const fmtNota = (n) => (n == null ? '—' : n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const pct = (n) => (n == null ? '—' : n.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%');
const fmtV = (k, v) => (v == null ? '—' : k === 'satisfacao' ? fmtNota(v) : k === 'produtividade' ? pct(v) : `${Math.round(v)} pts`);
const fmtLac = (k, v) => (k === 'satisfacao' ? fmtNota(v) : k === 'produtividade' ? v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' p.p.' : `${Math.round(v)} pts`);
const cls = (k, v) => (v == null ? 'na' : k === 'satisfacao' ? (v >= 9 ? 'g' : v >= 8 ? 'y' : 'r') : k === 'produtividade' ? (v >= 95 ? 'g' : v >= 85 ? 'y' : 'r') : (v >= 70 ? 'g' : v >= 50 ? 'y' : 'r'));
const fmtPts = (n) => `${Math.round(n)} pts`;
const pctE = (n) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
const AREA_LBL = { social: 'Social', audiovisual: 'Audiovisual', rp: 'RP' };
const FRENTE_LBL = { trafego: 'Tráfego', social: 'Social', audiovisual: 'Audiovisual', rp: 'RP', webdesign: 'Web' };
const BOLA = { green: '🟢', yellow: '🟡', red: '🔴' };

const isOpen = (t) => !t.status || !['done', 'closed'].includes(t.status.type);
const hoje = () => dayKey(Date.now());
const isLate = (t) => !t.foraProd && isOpen(t) && t.dueDate && dayKey(t.dueDate) < hoje(); // etiqueta "fora da produtividade" nunca é atraso
const descartada = (t) => /descart|cancel/i.test((t.status && t.status.label) || '');
const mesAtual = () => hoje().slice(0, 7);
const noMes = (t) => !!t.dueDate && dayKey(t.dueDate).slice(0, 7) === mesAtual();
const concluida = (t) => !isOpen(t) && !descartada(t) && !!t.dateClosed;
const conclFora = (t) => concluida(t) && t.dueDate && dayKey(t.dateClosed) > dayKey(t.dueDate);

function equipeDe(c) {
  if (c.equipe && c.equipe.length) return c.equipe;
  const seen = new Set(); const out = [];
  for (const k of Object.keys(c.team || {})) for (const p of c.team[k] || []) if (!seen.has(pid(p))) { seen.add(pid(p)); out.push(p); }
  return out;
}

// no cliente, a pessoa é SÓ Web Designer (não está em social/tráfego/RP/AV) → contato opcional
function contatoOpcional(c, id) {
  const t = c.team || {}; const em = (l) => (l || []).some((p) => pid(p) === id);
  return em(t.webdesign) && !em(t.social) && !em(t.trafego) && !em(t.rp) && !em(t.audiovisual);
}
// medida da pessoa num cliente, por pilar (porta fiel de medidaPilar/medidaColab do app.js)
function medida(k, c, a, tasksOf) {
  const hs = c.healthScore;
  if (k === 'trafego') { // Resultado: a frente da pessoa (tráfego, social, audiovisual ou rp)
    const t = c.team || {}; const em = (l) => (l || []).some((p) => pid(p) === a.id);
    const frente = em(t.trafego) ? 'trafego' : em(t.social) ? 'social' : em(t.audiovisual) ? 'audiovisual' : em(t.rp) ? 'rp' : em(t.webdesign) ? 'webdesign' : null; // webdesign = IQW
    const fr = (hs && hs.pilares && hs.pilares.trafego.frentes) || {};
    if (!frente || !fr[frente] || fr[frente].nota == null) return null;
    const n = fr[frente].nota;
    const base = { valor: n, lacuna: Math.max(0, META.trafego - n), cls: cls(k, n), frente };
    if (frente === 'trafego') {
      const det = (hs.pilares.trafego.detalhe || []).filter((f) => f.valor != null && !f.frente).map((f) => `${f.rotulo} ${f.rotulo === 'ROAS' ? f.valor.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + 'x' : 'R$ ' + f.valor.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}`).join(' · ');
      return { ...base, txt: `tráfego: nota ${fmtPts(n)}${det ? ' · ' + det : ''}`, curto: `tráfego ${fmtPts(n)}` };
    }
    if (frente === 'webdesign') return { ...base, txt: `web: nota ${fmtPts(n)} · ${fr[frente].n} projeto(s) avaliado(s) nos últimos 90 dias`, curto: `web ${fmtPts(n)}` };
    // conteúdo (Social / Audiovisual / RP): o resultado é o ENGAJAMENTO dos posts da área (André, 30/10/26)
    const pq = (c.conteudo && c.conteudo[frente] && c.conteudo[frente].porque) || {};
    const tx = pq.medTxE != null ? pq.medTxE : pq.txE;
    const area = AREA_LBL[frente];
    const nPosts = fr[frente].n;
    const txt = tx != null
      ? `engajamento ${area} ${pctE(tx)} no post típico (${nPosts} post${nPosts === 1 ? '' : 's'} em 30 dias) → ${fmtPts(n)}`
      : `engajamento ${area}: nota ${fmtPts(n)} (${nPosts} post${nPosts === 1 ? '' : 's'} em 30 dias)`;
    return { ...base, txt, curto: tx != null ? `engajamento ${pctE(tx)}` : `engajamento ${fmtPts(n)}`, prox: pq.proximaFaixa || null, area };
  }
  if (k === 'satisfacao') {
    const pp = (c.metrics && c.metrics.porPapel) || {}; const t = c.team || {};
    const em = (l) => (l || []).some((x) => pid(x) === a.id);
    const papel = em(t.trafego) ? 'tr' : em(t.social) ? 'so' : em(t.rp) ? 'rp' : em(t.audiovisual) ? 'av' : em(t.webdesign) ? 'wd' : null; // wd = CSAT - WD (por entrega)
    // a nota é a que o cliente deu a ESTA pessoa (quem estava no papel no card de envio), não ao papel (André, 07/12/26);
    // web designer: só o CSAT - WD dela
    const minhas = papel && papel !== 'wd' ? notasDaPessoa(c, a) : null;
    const nota = papel === 'wd' ? pp.wd : minhas ? minhas[papel] : null;
    const v = nota != null && nota > 0 ? nota : null;
    if (v == null) return null;
    const PAP = { tr: 'tráfego', so: 'social', rp: 'RP', av: 'audiovisual', wd: 'web design' };
    return { valor: v, lacuna: Math.max(0, 9 - v), cls: cls(k, v), txt: `nota ${fmtNota(v)} ao ${PAP[papel]} no CSAT`, papel: PAP[papel] };
  }
  if (k === 'produtividade') {
    // tarefa sem prazo fica fora (André, 26/10/26); só tarefas com prazo no MÊS VIGENTE (André, 09/11/26) — começa o mês em 100%
    const ts = tasksOf(c.id).filter((t) => noMes(t) && !t.foraProd && !descartada(t) && (t.assignees || []).some((p) => pid(p) === a.id)); // etiqueta "fora da produtividade" não entra (André, 17/11/26)
    const abertas = ts.filter(isOpen), concl = ts.filter(concluida);
    const lateAb = abertas.filter(isLate), lateCo = concl.filter(conclFora);
    const total = abertas.length + concl.length; if (!total) return null;
    const v = Math.floor(((total - lateAb.length - lateCo.length) / total) * 1000 + 1e-9) / 10; // trunca, nunca sobe de faixa
    const partes = []; if (lateAb.length) partes.push(`${lateAb.length} aberta${lateAb.length === 1 ? '' : 's'} vencida${lateAb.length === 1 ? '' : 's'}`); if (lateCo.length) partes.push(`${lateCo.length} concluída${lateCo.length === 1 ? '' : 's'} fora do prazo`);
    return { valor: v, lacuna: Math.max(0, 95 - v), cls: cls(k, v), txt: partes.join(' + ') || 'tudo no prazo', lateAb: lateAb.length, lateCo: lateCo.length, vencidas: lateAb.sort((x, y) => x.dueDate - y.dueDate) };
  }
  if (k === 'contato') {
    const eq = c.contato && c.contato.equipe; if (!eq) return null;
    const p = equipeDe(c).find((x) => pid(x) === a.id); if (!p) return null;
    const f = chave(p.name);
    const ps = eq.pessoas.find((x) => chave(x.nome) === f);
    // webdesigner (Bruno, 09/10/26): presença no grupo não é obrigatória — silêncio não conta; o que ela escrever é avaliado normal
    if (!ps && contatoOpcional(c, a.id)) return null;
    if (!ps) { const v = eq.grupo.msgsCliente ? 0 : 50; return { valor: v, lacuna: 70 - v, cls: cls(k, v), txt: eq.grupo.msgsCliente ? `sem mensagem sua no grupo em 7 dias · o cliente mandou ${eq.grupo.msgsCliente}` : 'sem mensagem sua · grupo parado na semana', calado: true, msgsCliente: eq.grupo.msgsCliente }; }
    const lentas = ps.respostas ? (ps.respostas - ps.respostas2h) / ps.respostas : 0; const v = Math.round(100 - lentas * 60);
    return { valor: v, lacuna: Math.max(0, 70 - v), cls: cls(k, v), txt: `${ps.msgs} msg em ${ps.diasAtivos} dia${ps.diasAtivos === 1 ? '' : 's'} · ${ps.respostas} resposta${ps.respostas === 1 ? '' : 's'}${ps.respostas ? ` (${ps.respostas2h} em até 2h úteis)` : ''}`, lentas: ps.respostas - ps.respostas2h, respostas: ps.respostas };
  }
  return null;
}

// notas de CSAT dadas a esta pessoa no cliente (data.js grava por nome normalizado de quem estava no papel)
function notasDaPessoa(c, a) {
  const pp = (c.metrics && c.metrics.porPessoa) || {};
  return pp[norm(a.p && a.p.name)] || pp[norm(a.id)] || null;
}
// papel da pessoa no cliente (mesma ordem de prioridade da medida)
function papelDe(c, id) {
  const t = c.team || {}; const em = (l) => (l || []).some((x) => pid(x) === id);
  return em(t.trafego) ? 'tr' : em(t.social) ? 'so' : em(t.rp) ? 'rp' : em(t.audiovisual) ? 'av' : em(t.webdesign) ? 'wd' : null;
}

// ação sugerida (regra fixa, Falconi: fato → ação)
function acao(x) {
  const m = x.m;
  if (x.k === 'contato') {
    if (m.calado && m.msgsCliente) return `responda hoje e deixe combinado um retorno fixo na semana`;
    if (m.calado) return `puxe assunto: mande o status da semana no grupo`;
    return `responda em até 2h úteis — ${m.lentas} de ${m.respostas} resposta${m.respostas === 1 ? '' : 's'} passaram disso`;
  }
  if (x.k === 'satisfacao') return `ligue pro cliente e pergunte o que faltou no ${m.papel}`;
  if (x.k === 'produtividade') return m.lateAb ? `replaneje o prazo hoje ou conclua${m.vencidas[0] ? ` (${m.vencidas[0].name}, desde ${fmtCurto(m.vencidas[0].dueDate)})` : ''}` : `entregue dentro do prazo combinado — ${m.lateCo} ${m.lateCo === 1 ? 'saiu atrasada' : 'saíram atrasadas'} no mês`;
  if (x.k === 'trafego') {
    const faixa = m.cls === 'r' ? 'vermelha' : 'amarela';
    if (m.frente === 'trafego') return `revise a campanha esta semana — a nota está na faixa ${faixa}`;
    if (m.frente === 'webdesign') return `revise as entregas de web com o cliente — a nota está na faixa ${faixa}`;
    const p = m.prox;
    const alvo = p ? `pra chegar a ${pctE(p.limite)} (${p.pontos} pts) faltam ~${p.faltaInteracoes} interaç${p.faltaInteracoes === 1 ? 'ão' : 'ões'} por post` : `a nota está na faixa ${faixa}`;
    return `${alvo} — puxe conversa nos posts (pergunta, enquete, chamada pra salvar e compartilhar)`;
  }
  return '';
}

function colaboradores(clients, tasksOf, excluir = foraPlacar) {
  const map = new Map();
  const add = (p, c, papel) => {
    if (!p || excluir(p.name)) return;
    const id = pid(p);
    if (!map.has(id)) map.set(id, { id, p, papeis: new Set(), clientes: new Map() });
    const a = map.get(id); a.clientes.set(c.id, c); if (papel) a.papeis.add(papel);
  };
  for (const c of clients) {
    for (const p of equipeDe(c)) add(p, c, null);
    for (const [k, l] of Object.entries(c.team || {})) for (const p of l || []) add(p, c, k);
    for (const t of tasksOf(c.id)) if (isOpen(t) || concluida(t)) for (const p of t.assignees || []) add(p, c, null);
  }
  return [...map.values()].map((a) => ({ ...a, papeis: [...a.papeis], clientes: [...a.clientes.values()].sort((x, y) => x.name.localeCompare(y.name, 'pt-BR')) }));
}

// média por pilar PONDERADA pela mensalidade dos clientes (André, 28/10/26) — mesma conta da aba Colaborador e do Ranking
function resumo(a, tasksOf) {
  const por = {}; const abaixo = [];
  for (const k of PILARES) {
    const vals = [];
    for (const c of a.clientes) { const m = medida(k, c, a, tasksOf); if (!m) continue; vals.push({ v: m.valor, w: c.mensalidade > 0 ? c.mensalidade : 0 }); if (m.lacuna > 0) abaixo.push({ k, c, m, rel: m.lacuna / META[k] }); }
    const media = vals.length ? require('./_healthscore').mediaPonderada(vals) : null;
    const frentes = k === 'trafego' ? [...new Set(a.clientes.map((c) => { const m = medida(k, c, a, tasksOf); return m && m.frente; }).filter(Boolean))] : [];
    por[k] = { aplica: k !== 'trafego' || vals.length > 0, frentes, media, n: vals.length, cls: cls(k, media), meta: META[k], falta: media == null ? null : Math.max(0, META[k] - media), abaixo: abaixo.filter((x) => x.k === k).length };
  }
  abaixo.sort((x, y) => (x.m.cls === y.m.cls ? y.rel - x.rel : x.m.cls === 'r' ? -1 : y.m.cls === 'r' ? 1 : 0));
  return { por, abaixo };
}

// pontos de atenção do cliente que não dependem da pessoa (entram no "projeto a projeto")
function pontosCliente(c, id) {
  const p = [];
  // campanha parada é assunto de tráfego: só aparece pra quem é do tráfego no cliente
  const doTrafego = ((c.team && c.team.trafego) || []).some((x) => pid(x) === id);
  if (doTrafego && c.campanha && c.campanha.rodando === false) p.push('sem campanha rodando');
  // CSAT (André, 07/12/26): cada um vê só o CSAT que é dele — a web designer, o CSAT da Web; os demais, o mensal.
  // Só marca quando o cliente RECEBEU e não respondeu; cliente novo que ainda não recebeu o 1º CSAT não é pendência.
  const m = c.metrics || {};
  if (papelDe(c, id) === 'wd') { if (m.wd && !m.wd.respostas && m.wd.semResposta) p.push('não respondeu o CSAT da web'); }
  else if (!m.respostas && m.semResposta) p.push('nunca respondeu CSAT');
  if (c.contato && c.contato.resumo && ALERTA_RX.test(c.contato.resumo)) p.push('sinal de alerta no WhatsApp');
  if (stKey(c) === 'atrasado') p.push('pagamento atrasado');
  if (stKey(c) === 'encerramento') p.push('em encerramento');
  return p;
}

function mensagem(x, quando) {
  const primeiro = x.nome.split(' ')[0];
  const L = [];
  L.push(`🤖 *Resumo da semana · Painel de Health Score*`);
  L.push(`${quando} · ${primeiro} · ${x.clientes} cliente${x.clientes === 1 ? '' : 's'} (${x.flags.green} 🟢 · ${x.flags.yellow} 🟡 · ${x.flags.red} 🔴)`);
  L.push('');
  L.push('*Seu placar*');
  for (const k of PILARES) {
    const p = x.pilares[k]; if (!p.aplica) continue;
    // produtividade sem tarefa com prazo no mês = 100% (André, 09/11/26) — igual ao painel individual, que começa o mês em 100%
    if (p.media == null && k === 'produtividade') { L.push(`${EMOJI[k]} ${LBL[k]}: 100% · nenhuma tarefa com prazo no mês ✓`); continue; }
    if (p.media == null) { L.push(`${EMOJI[k]} ${LBL[k]}: sem dado`); continue; }
    const rot = k === 'trafego' && p.frentes && p.frentes.length ? `${LBL[k]} (${p.frentes.map((f) => FRENTE_LBL[f] || f).join(' + ')})` : LBL[k];
    const base = k === 'produtividade' && p.fonte === 'ranking' ? ` · ${p.atrasadas} de ${p.totais} tarefa${p.totais === 1 ? '' : 's'} do mês atrasada${p.atrasadas === 1 ? '' : 's'}` : '';
    if (k === 'produtividade' && p.fonte === 'ranking' && !p.totais) { L.push(`${EMOJI[k]} ${LBL[k]}: 100% · nenhuma tarefa com prazo no mês ✓`); continue; }
    L.push(`${EMOJI[k]} ${rot}: ${fmtV(k, p.media)}${base} (meta ${fmtV(k, p.meta)}) ${p.falta > 0 ? `— falta ${fmtLac(k, p.falta)}` : '✓'}`);
  }
  L.push('');
  if (x.atacar.length) {
    L.push('*O que atacar nesta semana*');
    x.atacar.forEach((t, i) => L.push(`${i + 1}. *${t.cliente}* — ${t.fato} → ${t.acao}`));
  } else L.push('*O que atacar nesta semana*\nNada abaixo da meta — semana pra manter. 🥂');
  L.push('');
  L.push('*Projeto a projeto*');
  const com = x.porCliente.filter((c) => c.pontos.length);
  const ok = x.porCliente.length - com.length;
  for (const c of com.slice(0, 12)) L.push(`${BOLA[c.flag] || '⚪'} ${c.cliente} · ${c.pontos.join(' · ')}`);
  if (com.length > 12) L.push(`_+ ${com.length - 12} com pontos menores_`);
  if (ok) L.push(`_+ ${ok} em dia ✓_`);
  if (x.foiBem.length) { L.push(''); L.push('*Foi bem* 👏'); for (const f of x.foiBem) L.push(`• ${f}`); }
  L.push('');
  L.push('_Resumo automático de segunda, gerado a partir do Painel de Health Score. Qualquer dúvida, fala com o Will._');
  return L.join('\n');
}

async function whatsapps(token) {
  const out = new Map(); // userId -> digits
  for (const list of RH_LISTS) {
    try {
      const r = await fetch(`${CLICKUP}/list/${list}/task?include_closed=false&subtasks=false`, { headers: { Authorization: token } });
      if (!r.ok) continue;
      const j = await r.json();
      for (const t of j.tasks || []) {
        const cf = (id) => (t.custom_fields || []).find((f) => f.id === id);
        const pessoa = cf(CF_RH_PESSOA); const tel = cf(CF_RH_WHATSAPP);
        const u = pessoa && Array.isArray(pessoa.value) && pessoa.value[0] ? pessoa.value[0] : null;
        const dig = tel && tel.value ? String(tel.value).replace(/\D/g, '') : '';
        if (!u || dig.length < 12) continue;
        // o painel identifica a pessoa pelo nome de usuário (sem id numérico) — guarda pelas duas chaves
        out.set(String(u.id), dig); if (u.username) out.set(norm(u.username), dig); out.set(norm(t.name), dig);
      }
    } catch (e) { /* sem RH = sem número, segue */ }
  }
  return out;
}

// Produtividade OFICIAL da pessoa = card "Ranking - MM/AA - NOME" do mês vigente (André, 09/11/26): o Make
// "Produtividade Diária" (5470796) grava Tarefas Totais / Tarefas Atrasadas todo dia — mesmo número dos painéis individuais.
const CF_RK_PESSOA = '202d0b1a-6350-4835-adaf-820bf094dd10';
const CF_RK_TOTAIS = '3d9a9019-b6e7-44e5-9c11-3151138c956a';    // Tarefas Totais
const CF_RK_ATRASADAS = 'daf6f735-e7e3-4bed-bdc4-32a13ab4dc73'; // Tarefas Atrasadas
function prodRanking(cards) {
  const out = new Map(); if (!Array.isArray(cards)) return out;
  const [ano, mes] = hoje().split('-'); const rotulo = `${mes}/${ano.slice(2)}`;
  for (const t of cards) {
    if (!String(t.name || '').includes(rotulo)) continue;
    const cf = (id) => { const f = (t.custom_fields || []).find((x) => x.id === id); return f ? f.value : null; };
    const n = (v) => (v == null || v === '' ? null : Number(v));
    const totais = n(cf(CF_RK_TOTAIS)), atrasadas = n(cf(CF_RK_ATRASADAS));
    if (totais == null || !Number.isFinite(totais)) continue;
    const pctV = totais > 0 ? Math.floor(((totais - (atrasadas || 0)) / totais) * 1000 + 1e-9) / 10 : 100;
    const v = { pct: pctV, totais, atrasadas: atrasadas || 0, card: t.url || null };
    const pes = cf(CF_RK_PESSOA); const u = Array.isArray(pes) && pes[0];
    if (u && u.id) out.set(String(u.id), v);
    if (u && u.username) out.set(norm(u.username), v);
    out.set(norm(String(t.name).replace(/^.*\d{2}\/\d{2}\s*-\s*/, '')), v);
  }
  return out;
}
const rkDe = (rk, a) => rk.get(String(a.id)) || rk.get(norm(a.p.name)) || [...rk.entries()].find(([k]) => k.split(' ')[0] === norm(a.p.name).split(' ')[0])?.[1] || null;

module.exports = async (req, res) => {
  let captured = null, status = 200;
  const fake = { setHeader() {}, status(s) { status = s; return this; }, json(o) { captured = o; return this; } };
  await data(req, fake);
  if (status !== 200 || !captured) { res.status(status || 500).json(captured || { error: 'Falha ao montar o resumo.' }); return; }

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');

  const token = process.env.CLICKUP_API_TOKEN || process.env.CLICKUP_TOKEN;
  const [tel, rkCards] = await Promise.all([whatsapps(token), data.rankingCards().catch(() => null)]);
  const rk = prodRanking(rkCards);
  const clients = captured.clients.filter((c) => stKey(c) !== 'briefing');
  const tasksOf = (id) => captured.tasks.filter((t) => t.clienteId === id);
  const want = (req.query && req.query.pessoa) || null;
  const soTexto = !!(req.query && req.query.texto);
  const quando = new Date(captured.generatedAt).toLocaleDateString('pt-BR', { timeZone: BRT, weekday: 'long', day: '2-digit', month: '2-digit' }).replace(/^./, (s) => s.toUpperCase());

  const pessoas = colaboradores(clients, tasksOf).filter((a) => !want || a.id === want).map((a) => {
    const r0 = resumo(a, tasksOf); const por = r0.por; let abaixo = r0.abaixo;
    const ofi = rkDe(rk, a);
    if (ofi) {
      por.produtividade = { ...por.produtividade, aplica: true, media: ofi.pct, cls: cls('produtividade', ofi.pct), falta: Math.max(0, 95 - ofi.pct), fonte: 'ranking', totais: ofi.totais, atrasadas: ofi.atrasadas };
      if (!ofi.atrasadas) abaixo = abaixo.filter((x) => x.k !== 'produtividade'); // Ranking sem atraso no mês = nada a cobrar por cliente
    }
    const flags = { green: 0, yellow: 0, red: 0 }; for (const c of a.clientes) { const f = flagDe(c); if (flags[f] != null) flags[f]++; }
    // no máximo 3 itens e, enquanto der, um por cliente (o item mais grave de cada um)
    const usados = new Set(); const top = []; for (const x of abaixo) { if (top.length >= 3) break; if (usados.has(x.c.id)) continue; usados.add(x.c.id); top.push(x); }
    for (const x of abaixo) { if (top.length >= 3) break; if (!top.includes(x)) top.push(x); }
    const atacar = top.map((x) => ({ cliente: x.c.name, clienteId: x.c.id, pilar: LBL[x.k], valor: fmtV(x.k, x.m.valor), falta: fmtLac(x.k, x.m.lacuna), fato: x.m.txt, acao: acao(x), cls: x.m.cls }));
    const porCliente = a.clientes.map((c) => {
      const pontos = [];
      for (const x of abaixo.filter((x) => x.c.id === c.id)) pontos.push(x.k === 'contato' && x.m.calado ? 'sem mensagem sua' : x.k === 'produtividade' ? x.m.txt : x.k === 'trafego' && x.m.curto ? x.m.curto : `${LBL[x.k].toLowerCase()} ${fmtV(x.k, x.m.valor)}`);
      pontos.push(...pontosCliente(c, a.id));
      return { cliente: c.name, clienteId: c.id, flag: flagDe(c) || null, pontos };
    }).sort((x, y) => y.pontos.length - x.pontos.length || x.cliente.localeCompare(y.cliente, 'pt-BR'));
    const calados = abaixo.filter((x) => x.k === 'contato' && x.m.calado).map((x) => ({ cliente: x.c.name, msgsCliente: x.m.msgsCliente || 0 }));
    const atrasadas = [].concat(...a.clientes.map((c) => tasksOf(c.id).filter((t) => isLate(t) && (t.assignees || []).some((p) => pid(p) === a.id)).map((t) => ({ cliente: c.name, tarefa: t.name, vence: fmtCurto(t.dueDate), url: t.url || null })))).slice(0, 20);
    const pareceres = []; let ultimoParecer = 0;
    for (const c of a.clientes) { const pr = c.contato && c.contato.pareceres; if (!pr) continue; ultimoParecer = Math.max(ultimoParecer, pr.em || 0); for (const y of pr.pessoas || []) if (chave(y.nome) === chave(a.p.name)) pareceres.push({ cliente: c.name, nota: y.nota, texto: y.parecer }); }
    pareceres.sort((x, y) => x.nota - y.nota);
    const foiBem = [];
    const bons = pareceres.filter((p) => p.nota >= 80).sort((x, y) => y.nota - x.nota);
    if (bons.length) foiBem.push(`${bons.slice(0, 2).map((p) => `${p.cliente} (${p.nota})`).join(' e ')} — grupo${bons.length === 1 ? '' : 's'} bem avaliado${bons.length === 1 ? '' : 's'} pela IA`);
    const verdesOk = porCliente.filter((c) => c.flag === 'green' && !c.pontos.length).length;
    if (verdesOk) foiBem.push(`${verdesOk} cliente${verdesOk === 1 ? '' : 's'} em Green Flag sem nenhum ponto aberto`);
    const x = { id: a.id, nome: a.p.name, papeis: a.papeis.map((k) => PAPEL_LBL[k] || k), whatsapp: tel.get(a.id) || tel.get(norm(a.p.name)) || null, clientes: a.clientes.length, flags, pilares: por, atacar, abaixo: abaixo.map((y) => ({ cliente: y.c.name, pilar: LBL[y.k], valor: fmtV(y.k, y.m.valor), falta: fmtLac(y.k, y.m.lacuna), cls: y.m.cls, detalhe: y.m.txt })), calados, atrasadas, pareceres, ultimoParecer: ultimoParecer || null, porCliente, foiBem };
    x.mensagem = mensagem(x, quando);
    return x;
  }).sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'));

  res.status(200).json({ generatedAt: captured.generatedAt, quando, pessoas: soTexto ? pessoas.map((p) => ({ id: p.id, nome: p.nome, whatsapp: p.whatsapp, mensagem: p.mensagem })) : pessoas });
};

// reutilizado por /api/acoes-dia (números do Time - Operação)
module.exports.whatsapps = whatsapps;
// reutilizado por /api/ranking (mesma medida por pessoa × cliente × pilar)
Object.assign(module.exports, { colaboradores, medida, resumo, equipeDe, PILARES, LBL, META, PAPEL_LBL, norm, pid, stKey, flagDe, cls, isOpen, isLate, concluida, conclFora, noMes });
module.exports._prodRanking = prodRanking;
