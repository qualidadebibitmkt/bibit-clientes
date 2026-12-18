// bibit-clientes — proxy agregador ClickUp
// Segurança: whitelist explícita de campos. Campos financeiros/contratuais do
// Growth (valores, cobranças, CNPJ, closer etc.) NÃO são extraídos aqui,
// portanto nunca chegam ao navegador, mesmo em chamada direta a /api/data.
// EXCEÇÃO (Bruno, 17/09/26): o campo LTV da Growth (R$) SAI ao navegador — único
// valor em R$ exposto; entra na ficha, na adega (card + ordenação) e no ranking do HS.
// EXCEÇÃO (André, 28/10/26): o Valor Recorrente da Growth (mensalidade, R$) também SAI ao navegador — a leitura da
// carteira passou a ser proporcional à receita (ver carteiraPorFlag em _healthscore.js); entra na ficha, na adega,
// no Health Score, nas abas de pilar e no Ranking (peso da média por pessoa).

const CLICKUP = 'https://api.clickup.com/api/v2';
const vendas = require('./_vendas');

const LISTS = {
  social:     { id: '901712537466', name: 'Social Media' },
  audiovisual:{ id: '901713096559', name: 'Audiovisual' },
  rp:         { id: '901713096611', name: 'RP Manager' },
  trafego:    { id: '901713096709', name: 'Tráfego Pago' },
  webdesign:  { id: '901713153156', name: 'Web Designer' },
};
const GROWTH_LIST = '901712531318';
const CROSS_LIST = '901713519081';   // vendas de expansão — nome, mês, valor e quanto já foi recebido (André, 26/10/26)
const UPSELL_LIST = '901713575176';
// Valor recorrente (Growth e Upsell): usado no NRR em % e, desde 28/10/26 (André), exposto ao navegador como
// `mensalidade` — é o peso do cliente na leitura da carteira por receita. O valor das VENDAS (cross/upsell) aparece nas
// Expansões por decisão do André (26/10/26), como o LTV (Bruno, 17/09/26).
const CF_VALOR_REC = '65f9eee2-b80d-4a6b-959f-61395ae91b02';
const CSAT_LIST = '901713333681'; // CSAT - Envios
// CSAT - WD (André, 23/10/26): enviado ao cliente após CADA entrega de web (LP, Website, E-Commerce). Vira a nota de
// Satisfação da Web Designer (porPapel.wd) e o bloco "web" na ficha do cliente. NÃO entra no CSAT geral do cliente
// (que segue só com o CSAT - Envios mensal) — decisão pendente do André.
const CSAT_WD_LIST = '901714454129';
const CF_CSAT_WD = 'efeba1c8-217b-45d5-b739-94b32733ee69'; // CSAT - Web Designer

// Custom fields — CSAT - Envios (mesmo campo Cliente do restante do workspace)
const CF_NPS = '93264d0a-8fe6-429a-b8e8-1366e21fcf55';
const CF_CSAT_NOTAS = [
  'be7c4a7a-7781-456c-b151-248507fb1f5e', // Gestor de Tráfego
  '8e179fe1-98ef-4237-b617-2f9123a78f17', // Social Media
  '465fa81c-df60-48cb-8cab-a2aa33f1a2fc', // RP Manager (UGC/Influencer)
  '5214a872-383d-4a0b-bc6d-088c5a86bbc1', // Videomaker
];
// QUEM estava em cada papel quando o CSAT foi enviado (campos de pessoa do card de envio). A nota de cada função vai pra
// essa pessoa, não pra quem ocupa o papel hoje (André, 07/12/26: o Fabrício herdava as notas dadas ao Will e ao João).
const CF_CSAT_PESSOA = {
  tr: '87311103-02d3-4fe4-9883-eb06d11b35cb', // Gestor de Tráfego
  so: 'b767dbfb-1371-4370-baee-508e67fa9ba7', // Social Media
  rp: 'e80a5d48-4318-4629-9864-2d73a4553226', // RP Manager
  av: 'fe5ed51e-a64c-4d78-bd9f-cf2e1f584543', // Audiovisual
};
const chavePessoa = (n) => String(n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
// card enviado e sem resposta (pra "nunca respondeu CSAT" só valer quando o cliente de fato recebeu e não respondeu)
const ENVIADO_SEM_RESPOSTA = /aguardando|descart/i;

// Custom fields — space Operação
const CF_CLIENTE = 'b8d37b88-3192-4ec7-be2e-5efac5401179';
const CF_DATA_AGENDAMENTO = 'df70c49b-b84b-418f-a0f9-df8c53e24fe2';
// IQC (André, 22/10/26): id do post no Meta (gravado pelo publicador) e tipo do post — só ids/rótulos saem ao navegador
const CF_ID_POST_META = '8e5227c0-2a2d-4200-8d3c-8e9477c64c75';
const CF_TIPO_POST = 'd94df729-10bc-4f9f-9abd-3755ccff3254';
// "IG: 123 | FB: 456_789" (IG+FB / carrossel) ou só "123" (foto / reel). Post só de Facebook (tem "_") não tem insight do Instagram.
// link do Instagram colado no "ID Post Meta" (post publicado à mão, fora do publicador — André, 26/10/26): guarda o
// código do post; uma automação do Make troca o link pelo ID e preenche a data de publicação (/api/iqc?acao=links-pendentes)
function igShortcodeDe(txt) { const m = String(txt || '').match(/instagram\.com\/(?:[^/?#]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/i); return m ? m[1] : null; }
function igIdDe(txt) {
  const s = String(txt || '').trim(); if (!s) return null;
  if (/IG:/i.test(s)) { const m = s.match(/IG:\s*([0-9]+)/i); return m ? m[1] : null; }
  return /^[0-9]+$/.test(s) ? s : null;
}

// Custom fields — lista Growth (apenas os aprovados)
const CF_FLAG = 'b56ccf8c-4a74-46f5-b339-5cd577653866';
const CF_PLANO = 'd644e75e-5728-494e-abda-69189f33bf52';
const CF_PRODUTOS = 'e7ac6859-bf2e-4df7-ad65-2fcb4704cbae';
const CF_TIPO_RELATORIO = '29f288d5-6338-48f3-b033-68eef6d15a28';
const CF_CIDADE = 'ebdd891f-6f16-4c30-a0e7-da86cabb7670';
const CF_SITE = '0bf6e82a-641d-4f67-a32f-7156c8fcf03a';
const CF_INSTAGRAM = 'b304b434-41fd-4a1a-9622-7cca5495491b';
const CF_GRUPO_WA = '634d52ca-a2a9-477d-9c55-6089c0ef27b2';
const CF_BRIEFING = 'fb0154b3-3c6c-4041-b193-79490bb7bad1';
const CF_DATA_EXEC = 'db1abd50-bc00-4097-92b9-ec639fbe3b04';
const CF_LTV = '0da302e9-b65c-4453-84b8-07bbec61ab62'; // LTV (R$) — exposto por decisão do Bruno (17/09/26)
// Health Score — campos "HS ·" gravados pelo Make (cenário 6155088) toda segunda
const CF_REPORTEI_ID = '790eac6d-2df3-4d45-9151-4a68be61e4ff'; // só sim/não sai ao navegador (diagnóstico do tráfego)
const CF_WA_GRUPO_ID = '8785b661-44ce-467c-8743-47b8a98f03e0'; // wa_grupo_id (só pra achar a hora da análise no buffer)
const CF_HS_CPM = '5b496091-9725-4dae-8cef-7dd468458105';
const CF_HS_ROAS = 'f5a25347-e2d8-443f-9017-7bdc62af5814';
const CF_HS_CONVERSA = '3a7e3d8a-f76b-437b-a474-9bc615f8aeda';
const CF_HS_LEAD = '0cc186ba-9053-4266-9a2b-9c304c8e6e5d';
const CF_HS_ATUALIZADO = '02aa0b63-6f5d-423d-b299-1cb0e181513d';
// coleta direto da Meta (André, 07/12/26) — ver api/_meta-trafego.js
const CF_HS_PERFIL = '3654cba5-58a0-4052-86f8-eaf8dd6e2aca';
const CF_HS_INTERACAO = '04a2b14e-4863-481d-bb52-816996f34d75';
const CF_HS_SITE = '5c86a6eb-6ea6-44b5-9227-cb7ea12952fc';
const CF_HS_OBJETIVOS = '24cafbff-2f06-489e-af5c-bd9afc90cbab';
const { calcularTodos, FAIXAS: HS_FAIXAS, CARENCIA_TRAFEGO_DIAS, diasUteisExec, carteiraPorFlag } = require('./_healthscore');
const HS_VALIDADE_DIAS = 10; // métrica de tráfego mais velha que isso = campanha parada (coleta é semanal, segunda 9h30)
const CF_DATA_SAIDA = 'b969da4a-8bae-4f4c-9f8b-2919620a98e0';
const CF_TEAM = {
  social: 'b767dbfb-1371-4370-baee-508e67fa9ba7',
  webdesign: '4497197e-817e-4d95-9251-044a259fbfcd',
  trafego: '87311103-02d3-4fe4-9883-eb06d11b35cb',
  rp: 'e80a5d48-4318-4629-9864-2d73a4553226',
  audiovisual: 'fe5ed51e-a64c-4d78-bd9f-cf2e1f584543',
};

const TESTE_CLIENTE_OPTION = '7085131e-1d41-4dcf-8bbe-dc2d6d2e9330';

// ---------- helpers ----------
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();

function getCF(task, id) {
  return (task.custom_fields || []).find((f) => f.id === id) || null;
}
function cfDropdown(cf) {
  if (!cf || cf.value === undefined || cf.value === null || cf.value === '') return null;
  const opts = cf.type_config?.options || [];
  // A API do ClickUp retorna orderindex (número) ou o uuid da opção — cobrimos os dois.
  const byIndex = opts.find((o) => o.orderindex === Number(cf.value));
  const byId = opts.find((o) => o.id === cf.value);
  const o = byId || byIndex || null;
  return o ? { id: o.id, name: o.name.trim(), color: o.color || null } : null;
}
function cfDate(cf) {
  if (!cf || !cf.value) return null;
  const n = Number(cf.value);
  return Number.isFinite(n) ? n : null;
}
function cfNumber(cf) {
  if (!cf || cf.value === undefined || cf.value === null || cf.value === '') return null;
  const n = Number(cf.value);
  return Number.isFinite(n) ? n : null;
}
function cfText(cf) {
  if (!cf || cf.value === undefined || cf.value === null) return null;
  return String(cf.value).trim() || null;
}
function cfUsers(cf) {
  const v = cf?.value;
  if (!Array.isArray(v)) return [];
  return v.map((u) => person(u)).filter(Boolean);
}
function cfLabels(cf) {
  const v = cf?.value;
  if (!Array.isArray(v)) return [];
  const opts = cf.type_config?.options || [];
  return v
    .map((id) => opts.find((o) => o.id === id)?.label)
    .filter(Boolean);
}
function person(u) {
  if (!u) return null;
  const name = u.username || u.email || 'Sem nome';
  const initials =
    u.initials ||
    name
      .split(/\s+/)
      .map((p) => p[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  return { name, initials, color: u.color || null, foto: u.profilePicture || null };
}

// ---------- ClickUp fetch ----------
async function fetchAllTasks(token, listId, includeClosed = false) {
  const out = [];
  for (let page = 0; page < 20; page++) {
    const url = `${CLICKUP}/list/${listId}/task?page=${page}&include_closed=${includeClosed}&subtasks=true`;
    // o ClickUp devolve 500/502/503/429 de vez em quando; uma página falhando derrubava o painel inteiro (28/09/26) — tenta 3x com espera
    let res;
    for (let tent = 0; tent < 3; tent++) {
      res = await fetch(url, { headers: { Authorization: token } });
      if (res.status === 401 || res.status === 403) throw Object.assign(new Error('unauthorized'), { code: 'unauthorized' });
      if (res.ok || (res.status < 500 && res.status !== 429)) break;
      await new Promise((r) => setTimeout(r, 400 * (tent + 1)));
    }
    if (!res.ok) throw new Error(`ClickUp ${res.status} na lista ${listId}`);
    const json = await res.json();
    out.push(...(json.tasks || []));
    if (json.last_page || (json.tasks || []).length === 0) break;
  }
  return out;
}

// ---------- shaping ----------
// Will (Head/Estrategista, id 101174603) não entra nas contas das tarefas de Social Media (André, 17/11/26): as tarefas
// dele são as de Estratégia. Nos cards de Social ele sai de `assignees` (base de toda conta por pessoa: produtividade,
// atrasadas, vínculo pessoa–cliente) e continua em `assigneesAll`, que é só o que o painel mostra como responsável.
const FORA_CONTA_SOCIAL = new Set(['101174603']);
function shapeOperacaoTask(task, listKey) {
  const cliente = cfDropdown(getCF(task, CF_CLIENTE));
  const todos = (task.assignees || []).filter(Boolean);
  const naConta = listKey === 'social' ? todos.filter((u) => !FORA_CONTA_SOCIAL.has(String(u.id))) : todos;
  return {
    id: task.id,
    name: task.name,
    url: task.url,
    listKey,
    listName: LISTS[listKey].name,
    status: task.status
      ? { label: task.status.status, color: task.status.color || null, type: task.status.type || null }
      : null,
    dueDate: task.due_date ? Number(task.due_date) : null,
    dateClosed: Number(task.date_done) || Number(task.date_closed) || null, // quando foi concluída (pra "concluída fora do prazo")
    // etiqueta "fora da produtividade" no ClickUp (André, 17/11/26): atraso que não foi da equipe (ex.: falha da automação
    // de post no Facebook) — a tarefa sai da Produtividade por inteiro: nem no total, nem como atrasada, de cliente e de pessoa.
    foraProd: (task.tags || []).some((g) => norm(g && g.name) === 'FORA DA PRODUTIVIDADE'),
    // etiqueta "collab" (André, 26/11/26): post publicado no perfil de um creator com o cliente como colaborador — a automação
    // do Make põe a etiqueta ao trocar o link pelo ID; as métricas vêm da lista de collabs da Meta (sem alcance)
    collab: (task.tags || []).some((g) => norm(g && g.name) === 'COLLAB'),
    dataAgendamento: cfDate(getCF(task, CF_DATA_AGENDAMENTO)),
    // data usada no calendário: agendamento explícito, ou vencimento quando é um post de social
    calDate: cfDate(getCF(task, CF_DATA_AGENDAMENTO)) ||
      (listKey === 'social' && /(^|\s)POST/i.test(task.name) && task.due_date ? Number(task.due_date) : null),
    clienteId: cliente ? cliente.id : null,
    clienteName: cliente ? cliente.name : null,
    assignees: naConta.map(person).filter(Boolean),
    assigneesAll: todos.map(person).filter(Boolean),
    assigneeIds: naConta.map((u) => u.id).filter(Boolean),
    // IQC: só nas listas de conteúdo
    igId: ['social', 'audiovisual', 'rp'].includes(listKey) ? igIdDe(cfText(getCF(task, CF_ID_POST_META))) : null,
    igLink: ['social', 'audiovisual', 'rp'].includes(listKey) ? igShortcodeDe(cfText(getCF(task, CF_ID_POST_META))) : null,
    tipoPost: ['social', 'audiovisual', 'rp'].includes(listKey) ? (cfDropdown(getCF(task, CF_TIPO_POST))?.name || null) : null,
  };
}

function shapeCliente(task) {
  const opt = cfDropdown(getCF(task, CF_CLIENTE));
  const flag = cfDropdown(getCF(task, CF_FLAG));
  const flagKey = flag ? norm(flag.name).toLowerCase().replace(/\s+/g, '') : null; // green|yellow|red
  return {
    // id da opção do dropdown Cliente = chave de join com as tarefas da Operação
    id: opt ? opt.id : `name:${norm(task.name)}`,
    name: (opt ? opt.name : task.name).trim(),
    matchName: norm(opt ? opt.name : task.name),
    flag: ['green', 'yellow', 'red'].includes(flagKey) ? flagKey : null,
    plano: cfDropdown(getCF(task, CF_PLANO))?.name || null,
    produtos: cfLabels(getCF(task, CF_PRODUTOS)),
    tipoRelatorio: cfDropdown(getCF(task, CF_TIPO_RELATORIO))?.name || null,
    status: (task.status && task.status.status) || null,
    cidade: cfText(getCF(task, CF_CIDADE)),
    site: cfText(getCF(task, CF_SITE)),
    instagram: cfText(getCF(task, CF_INSTAGRAM)),
    grupoWhatsApp: cfText(getCF(task, CF_GRUPO_WA)),
    _waGrupo: cfText(getCF(task, CF_WA_GRUPO_ID)),
    briefing: cfText(getCF(task, CF_BRIEFING)),
    dataEntradaExec: cfDate(getCF(task, CF_DATA_EXEC)),
    ltv: (() => { const v = cfNumber(getCF(task, CF_LTV)); return v != null && v > 0 ? v : null; })(), // 0 = campo limpo
    _dataSaida: cfDate(getCF(task, CF_DATA_SAIDA)),
    _valorRec: cfNumber(getCF(task, CF_VALOR_REC)),
    temReportei: !!cfText(getCF(task, CF_REPORTEI_ID)),
    squad: cfDropdown((task.custom_fields || []).find((f) => f.name === 'Squad'))?.name || null, // dropdown "Squad" da Growth (lido pelo nome; opcional)
    equipe: cfUsers((task.custom_fields || []).find((f) => f.name === 'Equipe')), // campo "Equipe" do Growth (lido pelo nome)
    contato: (() => { // pilar de contato (análise semanal do grupo de WhatsApp) — lido pelo nome do campo
      const byName = (n) => (task.custom_fields || []).find((f) => f.name === n);
      const nota = cfNumber(byName('HS · Contato'));
      // 0 = campo limpo (ClickUp grava 0 ao limpar número); a IA nunca grava 0 (Make aplica mínimo 1)
      // e o 1 é o 0 gravado (convenção do _iec.js: notaClickUp = max(1, nota)) — volta a ser 0 no painel e no score
      return { nota: nota != null && nota > 0 ? (nota <= 1 ? 0 : nota) : null, resumo: cfText(byName('HS · Resumo WhatsApp')) || null };
    })(),
    hs: (() => {
      const n = (id) => { const v = cfNumber(getCF(task, id)); return v != null && v > 0 ? v : null; }; // 0 = sem dado
      const at = cfDate(getCF(task, CF_HS_ATUALIZADO));
      const objetivos = String(cfText(getCF(task, CF_HS_OBJETIVOS)) || '').split(',').map((x) => x.trim()).filter(Boolean);
      const o = { cpm: n(CF_HS_CPM), roas: n(CF_HS_ROAS), custoConversa: n(CF_HS_CONVERSA), custoLead: n(CF_HS_LEAD), custoPerfil: n(CF_HS_PERFIL), custoInteracao: n(CF_HS_INTERACAO), custoSite: n(CF_HS_SITE), objetivos: objetivos.length ? objetivos : null, atualizadoEm: at };
      const temMetrica = !!(o.cpm || o.roas || o.custoConversa || o.custoLead || o.custoPerfil || o.custoInteracao || o.custoSite);
      // Métrica com mais de 10 dias = a coleta semanal não gravou nada desde então (Reportei devolveu "sem dados
      // no período", ou seja, o cliente parou de anunciar) — não vale como tráfego da semana (Bruno, 28/09/26).
      if (temMetrica && at && Date.now() - at > HS_VALIDADE_DIAS * 864e5) return null;
      return temMetrica ? o : null;
    })(),
    // campanha de anúncios rodando? null = não dá pra saber (sem Reportei ID / nunca coletado)
    campanha: (() => {
      if (!cfText(getCF(task, CF_REPORTEI_ID))) return null;
      const at = cfDate(getCF(task, CF_HS_ATUALIZADO));
      // Reportei ID preenchido e NUNCA coletado (sem integração Meta no Reportei, caso Mare Nostrum) = não está
      // rodando anúncios (André, 21/10/26) — passada a carência de 10 dias úteis em execução, zera o tráfego
      if (!at) return { rodando: false, coletadoEm: null, desde: null, nuncaColetado: true };
      const n = (id) => { const v = cfNumber(getCF(task, id)); return v != null && v > 0; };
      const temMetrica = n(CF_HS_CPM) || n(CF_HS_ROAS) || n(CF_HS_CONVERSA) || n(CF_HS_LEAD) || n(CF_HS_PERFIL) || n(CF_HS_INTERACAO) || n(CF_HS_SITE);
      const velha = Date.now() - at > HS_VALIDADE_DIAS * 864e5;
      if (temMetrica && !velha) return { rodando: true, coletadoEm: at, desde: null };
      // parada: "desde" = última semana com investimento (a data da métrica velha) quando dá pra saber
      return { rodando: false, coletadoEm: at, desde: temMetrica ? at : null };
    })(),
    team: {
      social: cfUsers(getCF(task, CF_TEAM.social)),
      webdesign: cfUsers(getCF(task, CF_TEAM.webdesign)),
      trafego: cfUsers(getCF(task, CF_TEAM.trafego)),
      rp: cfUsers(getCF(task, CF_TEAM.rp)),
      audiovisual: cfUsers(getCF(task, CF_TEAM.audiovisual)),
    },
  };
}


// ---------- matching de cliente por nome da task ----------
const STOP = new Set(['BIBIT','MARKETING','SOCIAL','MEDIA','POST','POSTS','CALENDARIO','PLANO','DOSE','PRATA','OURO','DIAMANTE','PLATINA','PERSONALIZADO','ANTIGO','ONLINE','PARA','COM','DOS','DAS']);
const tokens = (s) => norm(s).split(/[^A-Z0-9]+/).filter((t) => t.length >= 3 && !STOP.has(t));

function buildClientMatcher(clients) {
  // maiores nomes primeiro: match mais específico vence
  const bySize = [...clients].sort((a, b) => b.matchName.length - a.matchName.length);
  const withTokens = clients.map((c) => ({ c, toks: tokens(c.matchName) })).filter((x) => x.toks.length);
  return (taskName) => {
    const tn = norm(taskName);
    // 1) nome do cliente contido no nome da task, com fronteira de palavra
    for (const c of bySize) {
      const re = new RegExp('(^|[^A-Z0-9])' + c.matchName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^A-Z0-9])');
      if (re.test(tn)) return c;
    }
    // 2) interseção de tokens (cobre "Mythic" -> MYTHIC BEER, "Casa da Roça" -> CACHAÇA CASA DA ROÇA)
    const tt = new Set(tokens(tn));
    let best = null, bestScore = 0, bestHits = 0;
    for (const { c, toks } of withTokens) {
      const hits = toks.filter((t) => tt.has(t));
      const score = hits.length / toks.length;
      const strong = hits.some((t) => t.length >= 5) || hits.length >= 2 || (hits.length === toks.length && hits.length > 0);
      if (score >= 0.5 && strong && (score > bestScore || (score === bestScore && hits.length > bestHits))) {
        best = c; bestScore = score; bestHits = hits.length;
      }
    }
    return best;
  };
}

// ---------- handler ----------
// Memória de 2 min por instância (27/10/26, cota do Upstash): /api/hs, /api/ranking, /api/colab, /api/iqc… chamam este
// cálculo por dentro, e cada cálculo faz centenas de leituras no Redis. Chamadas seguidas reaproveitam o mesmo resultado
// (inclusive as simultâneas, que esperam o mesmo cálculo). Cada chamador recebe uma cópia, pra ninguém alterar a do outro.
const MEMO_MS = 120000;
const _memo = {};
module.exports = async (req, res) => {
  const chave = req && req._internal ? 'interno' : 'publico';
  const agora = Date.now();
  let m = _memo[chave];
  if (!m || agora - m.em > MEMO_MS) {
    const cap = { status: 200, headers: {}, body: undefined };
    const fake = { setHeader(k, v) { cap.headers[k] = v; }, status(s) { cap.status = s; return this; }, json(o) { cap.body = o; return this; } };
    m = _memo[chave] = { em: agora, p: calcular(req, fake).then(() => cap) };
    m.p.then((c) => { if (c.status !== 200 && _memo[chave] === m) delete _memo[chave]; }, () => { if (_memo[chave] === m) delete _memo[chave]; });
  }
  const cap = await m.p;
  for (const [k, v] of Object.entries(cap.headers)) res.setHeader(k, v);
  res.status(cap.status).json(cap.body === undefined ? null : structuredClone(cap.body));
};

async function calcular(req, res) {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  const token = process.env.CLICKUP_API_TOKEN || process.env.CLICKUP_TOKEN;
  if (!token) {
    res.status(500).json({
      error: 'missing_token',
      hint: 'Configure a variável de ambiente CLICKUP_API_TOKEN no projeto da Vercel e faça redeploy.',
    });
    return;
  }

  try {
    const listKeys = Object.keys(LISTS);
    let vendasFalhou = false;
    const safe = (p) => p.catch(() => []); // sem permissão nas listas de venda? painel segue vivo, sem expansões
    const safeV = (p) => p.catch(() => { vendasFalhou = true; return []; }); // idem, marcando que as vendas do Ranking ficaram indisponíveis
    const [growthTasks, csatTasks, crossTasks, upsellTasks, wdTasks, ...opResults] = await Promise.all([
      fetchAllTasks(token, GROWTH_LIST),
      fetchAllTasks(token, CSAT_LIST, true), // respostas fechadas também contam
      safeV(fetchAllTasks(token, CROSS_LIST, true)),
      safeV(fetchAllTasks(token, UPSELL_LIST, true)),
      safe(fetchAllTasks(token, CSAT_WD_LIST, true)), // CSAT - WD (respondidos estão concluídos)
      ...listKeys.map((k) => fetchAllTasks(token, LISTS[k].id)),
    ]);

    const now = Date.now();
    const clients = growthTasks
      .map(shapeCliente)
      .filter((c) => c.id !== TESTE_CLIENTE_OPTION && c.matchName !== 'TESTE CLIENTE')
      // (09/09/26) quem decide presença na adega é o STATUS, não a Data de Saída:
      // encerramento aparece mesmo com saída passada; churn nunca aparece.
      .filter((c) => !/churn/i.test(c.status || '')) // churn nunca entra na adega (regra do Bruno, 09/09/26)
      .map(({ _dataSaida, ...c }) => c)  // _valorRec sai adiante, depois do NRR
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    const matcher = buildClientMatcher(clients);

    const tasks = [];
    listKeys.forEach((k, i) => {
      for (const t of opResults[i]) {
        const shaped = shapeOperacaoTask(t, k);
        if (shaped.clienteId === TESTE_CLIENTE_OPTION) continue;
        // Nas tasks de post o dropdown Cliente costuma vir vazio:
        // o cliente está no NOME da task ("Post 8 - Garrafaria Serra Negra - 08/26").
        if (!shaped.clienteId) {
          const c = matcher(shaped.name);
          if (c) { shaped.clienteId = c.id; shaped.clienteName = c.name; }
        }
        shaped._parent = t.parent || null;
        tasks.push(shaped);
      }
    });
    // ---- cliente errado na tarefa (26/10/26, caso "Post 5 - Wetz Beverages" marcado como SALVA) ----
    // Subtarefa de post cujo dropdown Cliente diverge do calendário-pai: se o NOME da tarefa confirma o cliente do pai,
    // vale o do pai (erro de preenchimento). Toda divergência fica listada pra corrigir no ClickUp.
    const divergenciasCliente = [];
    {
      const porId = new Map(tasks.map((x) => [x.id, x]));
      const nomeCli = new Map(clients.map((c) => [c.id, c.name]));
      for (const x of tasks) {
        const pai = x._parent ? porId.get(x._parent) : null;
        const peloNome = matcher(x.name);
        if (pai && pai.clienteId && x.clienteId && pai.clienteId !== x.clienteId) {
          const corrige = peloNome && peloNome.id === pai.clienteId;
          divergenciasCliente.push({ taskId: x.id, nome: x.name, url: x.url, marcado: x.clienteName, doCalendario: nomeCli.get(pai.clienteId) || pai.clienteName, corrigidoNoPainel: !!corrige });
          if (corrige) { x.clienteId = pai.clienteId; x.clienteName = pai.clienteName; }
        } else if (!pai && x.clienteId && peloNome && peloNome.id !== x.clienteId && norm(x.name).includes(peloNome.matchName)) {
          divergenciasCliente.push({ taskId: x.id, nome: x.name, url: x.url, marcado: x.clienteName, peloNome: peloNome.name, corrigidoNoPainel: false });
        }
      }
      for (const x of tasks) delete x._parent;
    }

    // ---- métricas por cliente (CSAT - Envios): mesma regra do painel da operação ----
    // REGRA (André, 14/12/26): vale a ÚLTIMA RESPOSTA do cliente — não mais a média de todas (supera 07/12/26).
    // CSAT: média das notas preenchidas (>0) da resposta mais recente. NPS: o "NPS Geral" dessa mesma resposta.
    // Quem nunca respondeu fica sem nota (não entra na média da carteira). Fórmulas do ClickUp não são usadas.
    // Por função e por pessoa: a nota mais recente que o cliente deu àquele papel / àquela pessoa.
    const agg = new Map(); // clienteOptionId -> { soma, n, npsSoma, npsN, respostas, ultima }
    for (const t of csatTasks) {
      const cli = cfDropdown(getCF(t, CF_CLIENTE));
      let key = cli ? cli.id : null;
      if (!key) {
        const m = matcher(t.name);
        if (m) key = m.id;
      }
      if (!key || key === TESTE_CLIENTE_OPTION) continue;
      const notas = CF_CSAT_NOTAS.map((id) => cfNumber(getCF(t, id))).filter((n) => n != null && n > 0);
      const nps = cfNumber(getCF(t, CF_NPS));
      const novoAgg = () => ({ soma: 0, n: 0, npsSoma: 0, npsN: 0, respostas: 0, semResposta: 0, ultima: 0, det: [], pp: { tr: [0, 0], so: [0, 0], rp: [0, 0], av: [0, 0] }, pes: {}, ult: null, ppU: {}, pesU: {} });
      if (!notas.length && nps == null) { // envio sem resposta não entra na nota, mas conta como "enviado e não respondido"
        if (ENVIADO_SEM_RESPOSTA.test((t.status && t.status.status) || '')) { if (!agg.has(key)) agg.set(key, novoAgg()); agg.get(key).semResposta += 1; }
        continue;
      }
      if (!agg.has(key)) agg.set(key, novoAgg());
      const a = agg.get(key);
      for (const nota of notas) { a.soma += nota; a.n += 1; }
      if (nps != null) { a.npsSoma += nps; a.npsN += 1; }
      a.respostas += 1;
      // DATA DA RESPOSTA (fix 08/09/26, caso Venga Vino): o card de envio nasce dias/semanas
      // antes de ser respondido — a resposta entra quando a automação preenche as notas e
      // conclui o card. Usamos a conclusão; fallback: última atualização; nunca a criação.
      const created = Number(t.date_closed) || Number(t.date_done) || Number(t.date_updated) || Number(t.date_created) || 0;
      if (created > a.ultima) a.ultima = created;
      if (!a.ult || created >= a.ult.q) a.ult = { q: created, notas, nps: nps ?? null }; // a resposta mais recente é a que vale
      // detalhe da resposta: notas por papel, na ordem dos campos (tráfego, social, rp, av)
      const [ntr, nso, nrp, nav] = CF_CSAT_NOTAS.map((id) => cfNumber(getCF(t, id)));
      a.det.push({ q: created || null, tr: ntr, so: nso, rp: nrp, av: nav, nps: nps ?? null });
      // médias individuais por função (todas as respostas, não só as 12 exibidas)
      const acc = (k, v) => { if (v != null && v > 0) { a.pp[k][0] += v; a.pp[k][1] += 1; } };
      acc('tr', ntr); acc('so', nso); acc('rp', nrp); acc('av', nav);
      // última nota de cada função (a mais recente em que o cliente avaliou aquele papel)
      for (const [k, v] of [['tr', ntr], ['so', nso], ['rp', nrp], ['av', nav]]) if (v != null && v > 0 && (!a.ppU[k] || created >= a.ppU[k].q)) a.ppU[k] = { q: created, v };
      // nota por PESSOA: a de cada função vai pra quem estava no campo daquele papel no card de envio
      for (const [k, v] of [['tr', ntr], ['so', nso], ['rp', nrp], ['av', nav]]) {
        if (v == null || v <= 0) continue;
        for (const u of cfUsers(getCF(t, CF_CSAT_PESSOA[k]))) {
          const pk = chavePessoa(u.name); if (!pk) continue;
          const e = a.pes[pk] || (a.pes[pk] = { tr: [0, 0], so: [0, 0], rp: [0, 0], av: [0, 0] });
          e[k][0] += v; e[k][1] += 1;
          const eu = a.pesU[pk] || (a.pesU[pk] = {});
          if (!eu[k] || created >= eu[k].q) eu[k] = { q: created, v }; // última nota dada a ESTA pessoa neste papel
        }
      }
    }
    const media1 = ([soma, n]) => (n ? Math.floor((soma / n) * 10 + 1e-9) / 10 : null);
    const round1 = (x) => Math.round(x * 10) / 10;
    for (const c of clients) {
      const a = agg.get(c.id);
      const u = a && a.ult ? a.ult : null; // última resposta
      const uCsat = u && u.notas.length ? u.notas.reduce((x, y) => x + y, 0) / u.notas.length : null;
      const uNps = u ? u.nps : null;
      c.metrics = a && a.respostas ? {
        csat: uCsat != null ? Math.floor(uCsat * 10 + 1e-9) / 10 : null, // trunca: 8,96 aparece 8,9 (abaixo de 9, coerente com a faixa)
        nps: uNps != null ? round1(uNps) : null,
        // valores exatos pro score: a faixa vale sobre o número real (8,96 não vira 9,0 → 80 pts); arredonda só na tela
        csatExato: uCsat, npsExato: uNps,
        respostas: a.respostas,
        ultimaResposta: a.ultima || null,
        detalhe: a.det.sort((x, y) => (y.q || 0) - (x.q || 0)).slice(0, 12),
        porPapel: Object.fromEntries(Object.keys(a.pp).map((k) => [k, a.ppU[k] ? a.ppU[k].v : null])), // última nota dada a cada função
        // por pessoa (nome normalizado) → { tr, so, rp, av }: a última nota dada enquanto ELA estava no papel
        porPessoa: Object.fromEntries(Object.keys(a.pes).map((pk) => [pk, Object.fromEntries(['tr', 'so', 'rp', 'av'].map((k) => [k, a.pesU[pk] && a.pesU[pk][k] ? a.pesU[pk][k].v : null]))])),
        semResposta: a.semResposta,
      } : { csat: null, nps: null, respostas: 0, ultimaResposta: null, detalhe: [], porPapel: { tr: null, so: null, rp: null, av: null }, porPessoa: {}, semResposta: a ? a.semResposta : 0 };
    }
    // ---- CSAT - WD: nota por entrega de web (LP / Website / E-Commerce) ----
    // Só respostas (nota > 0). Tipo da entrega vem do nome: "CSAT - <tipo> - <cliente> - <contato>".
    const wdAgg = new Map();
    const wdSemResp = new Map();
    for (const t of wdTasks) {
      const nota = cfNumber(getCF(t, CF_CSAT_WD));
      const cli = cfDropdown(getCF(t, CF_CLIENTE));
      let key = cli ? cli.id : null;
      if (!key) { const m = matcher(t.name); if (m) key = m.id; }
      if (!key || key === TESTE_CLIENTE_OPTION) continue;
      if (nota == null || nota <= 0) { if (/aguardando/i.test((t.status && t.status.status) || '')) wdSemResp.set(key, (wdSemResp.get(key) || 0) + 1); continue; }
      const tipo = (String(t.name || '').split(' - ')[1] || '').trim() || null;
      const q = Number(t.date_closed) || Number(t.date_done) || Number(t.date_updated) || null;
      if (!wdAgg.has(key)) wdAgg.set(key, []);
      wdAgg.get(key).push({ q, tipo, nota, taskId: t.id });
    }
    for (const c of clients) {
      const e = (wdAgg.get(c.id) || []).sort((x, y) => (y.q || 0) - (x.q || 0));
      const media = e.length ? Math.floor((e.reduce((s, x) => s + x.nota, 0) / e.length) * 10 + 1e-9) / 10 : null; // trunca como as outras funções
      c.metrics.wd = { nota: media, respostas: e.length, semResposta: wdSemResp.get(c.id) || 0, ultimaResposta: e[0] ? e[0].q : null, entregas: e };
      c.metrics.porPapel.wd = media;
    }

    // ---- Expansões (cross/upsell) e NRR % ----
    // Unidade = a venda (card raiz; parcelas/subtarefas não duplicam). Cliente casado
    // pelo campo Cliente quando existir, senão pelo nome do card (mesmo matcher).
    // Valor da venda (André, 26/10/26): cross = "Valor da Venda"; upsell = "Diferença" (a mais por mês). Recebido = parcelas
    // em "encerrado/recebido" (venda parcelada) ou o card inteiro, quando ele está recebido — mesma régua do Ranking.
    const CF_VALOR_VENDA = '01454349-1cb6-4e8a-a665-7d7e74420d64', CF_DIFERENCA = 'bd43ec2a-261f-4d79-af88-20a54a323f20';
    const RECEBIDO = /encerrado\s*\/\s*recebido/i;
    const stTxt = (t) => String((t.status && t.status.status) || '');
    const filhosDe = new Map();
    for (const t of crossTasks) if (t.parent) { if (!filhosDe.has(t.parent)) filhosDe.set(t.parent, []); filhosDe.get(t.parent).push(t); }
    const expMap = new Map();   // clientId -> [{nome, quando, origem, valor, recebido, situacao}]
    const upRecMap = new Map(); // clientId -> soma de valor RECORRENTE dos upsells (interno)
    const addVenda = (t, origem) => {
      if (t.parent) return; // parcela — a venda é o pai
      const cli = cfDropdown(getCF(t, CF_CLIENTE));
      let c = cli ? clients.find((x) => x.id === cli.id) : null;
      if (!c) c = matcher(t.name);
      if (!c) return;
      if (!expMap.has(c.id)) expMap.set(c.id, []);
      // upsell: mesma ordem do Ranking (_vendas.js) — Diferença; senão Plano Atual − Plano Antigo; senão Valor da Venda
      const CF_PLANO_ATUAL = 'd159b59c-0bcb-44c4-a360-951884e72045', CF_PLANO_ANTIGO = 'ac36c53a-d748-4e3c-bfa6-a21cda34b8d1';
      const filhos = origem === 'cross' ? (filhosDe.get(t.id) || []) : [];
      let valor;
      if (origem === 'cross') {
        valor = cfNumber(getCF(t, CF_VALOR_VENDA));
        if (!(valor > 0) && filhos.length) { const soma = filhos.reduce((a, f) => a + (cfNumber(getCF(f, CF_VALOR_VENDA)) || 0), 0); valor = soma > 0 ? soma : valor; } // venda só com valor nas parcelas
      } else {
        const dif = cfNumber(getCF(t, CF_DIFERENCA)); const pa = cfNumber(getCF(t, CF_PLANO_ATUAL)), pb = cfNumber(getCF(t, CF_PLANO_ANTIGO));
        valor = dif != null ? dif : pa != null && pb != null ? pa - pb : cfNumber(getCF(t, CF_VALOR_VENDA));
      }
      let recebido = null, situacao = stTxt(t) || null;
      if (filhos.length) {
        const rec = filhos.filter((f) => RECEBIDO.test(stTxt(f)));
        recebido = rec.reduce((a, f) => a + (cfNumber(getCF(f, CF_VALOR_VENDA)) || 0), 0);
        situacao = rec.length === filhos.length ? 'recebido' : rec.length ? `${rec.length} de ${filhos.length} parcelas recebidas` : `${filhos.length} parcelas · nenhuma recebida`;
      } else if (RECEBIDO.test(stTxt(t))) { recebido = valor; situacao = 'recebido'; }
      else recebido = 0;
      expMap.get(c.id).push({
        nome: t.name,
        quando: Number(t.due_date || t.date_created) || null,
        origem, valor: valor != null && (valor > 0 || (origem === 'upsell' && valor < 0)) ? valor : null, recebido, situacao,
      });
      // REGRA DA CASA (Bruno, 01/09/26): cross-sell é SEMPRE venda pontual — nunca
      // entra no NRR. Só UPSELL expande mensalidade (via campo Valor Recorrente).
      if (origem === 'upsell') {
        const vr = cfNumber(getCF(t, CF_VALOR_REC));
        if (vr) upRecMap.set(c.id, (upRecMap.get(c.id) || 0) + vr);
      }
    };
    for (const t of crossTasks) addVenda(t, 'cross');
    for (const t of upsellTasks) addVenda(t, 'upsell');

    for (const c of clients) {
      c.expansoes = (expMap.get(c.id) || []).sort((a, b) => (b.quando || 0) - (a.quando || 0));
      // NRR do cliente: mensalidade atual vs a reconstituída sem os UPSELLS recorrentes
      // registrados. Sem downsell rastreável por card, contrações não aparecem — por isso
      // o rótulo no painel é "por upsells registrados". Sai só o percentual.
      const atual = c._valorRec;
      const upRec = upRecMap.get(c.id) || 0;
      if (atual != null && atual > 0) {
        const base = atual - upRec;
        c.nrr = base > 0 ? Math.round((atual / base) * 100) : null;
      } else c.nrr = null;
      // mensalidade (Valor Recorrente, R$) — peso do cliente na carteira por receita (André, 28/10/26); 0/vazio = sem valor
      c.mensalidade = atual != null && atual > 0 ? atual : null;
    }

    // ---- Health Score (3 pilares por enquanto) ----
    // produtividade no servidor (André, 20/10/26 — mesma regra da aba Produtividade):
    // (abertas + concluídas nos últimos 30 dias − abertas vencidas − concluídas fora do prazo) ÷ (abertas + concluídas 30d).
    // "descartado" não é conclusão. Sem nenhuma tarefa = 100. Datas comparadas pelo dia em BRT
    // (vencimento sem hora vem à meia-noite UTC e é lido em UTC, igual ao front).
    const fmtBRT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
    const fmtUTC = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
    const diaDe = (ms) => (ms % 864e5 === 0 ? fmtUTC : fmtBRT).format(new Date(ms));
    const hojeKey = diaDe(now);
    const JANELA_CONCL_MS = 30 * 864e5;
    const isOpenT = (t) => !t.status || !['done', 'closed'].includes(t.status.type);
    const isLateT = (t) => !t.foraProd && isOpenT(t) && t.dueDate && diaDe(t.dueDate) < hojeKey;
    const descartadaT = (t) => /descart|cancel/i.test((t.status && t.status.label) || '');
    const concluidaT = (t) => !isOpenT(t) && !descartadaT(t) && t.dateClosed && now - t.dateClosed <= JANELA_CONCL_MS;
    const conclForaT = (t) => concluidaT(t) && t.dueDate && diaDe(t.dateClosed) > diaDe(t.dueDate);
    // tarefa SEM PRAZO fica fora da Produtividade (André, 26/10/26: "não deve existir tarefa sem prazo, é erro de
    // processo") — antes contava como "no prazo" e inflava a nota (Rock Brewing e Verano: 64 de 107 sem prazo).
    // Sem nenhuma tarefa com prazo, o pilar fica sem dado (fora do score).
    const prodDe = (cid) => {
      const ts = tasks.filter((t) => t.clienteId === cid && t.dueDate && !t.foraProd); // etiqueta "fora da produtividade" não entra
      const abertas = ts.filter(isOpenT), concl = ts.filter(concluidaT);
      const total = abertas.length + concl.length;
      if (!total) return null;
      const late = abertas.filter(isLateT).length + concl.filter(conclForaT).length;
      return Math.floor(((total - late) / total) * 1000 + 1e-9) / 10; // trunca: 94,96% vira 94,9% (60), nunca sobe de faixa (auditoria 27/10)
    };
    // campanha parada (André, 21/10/26): zera o tráfego depois de 10 dias úteis em execução (14/12/26; antes 7 corridos). Antes da execução (novo cliente,
    // briefing, estratégia, kickoff) e em paralisado, campanha parada nunca conta — o tráfego fica fora (André, 26/10/26)
    const stKey = (c) => String(c.status || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
    const SEM_CARGA_TRAFEGO = new Set(['novocliente', 'briefing', 'almadamarca', 'estrategia', 'campanhaestrategica', 'kickoff', 'paralisado']);
    const tarefasDe = (cid) => { const ts = tasks.filter((t) => t.clienteId === cid); return { abertas: ts.filter(isOpenT).length, concluidas30d: ts.filter(concluidaT).length, semPrazo: ts.filter((t) => isOpenT(t) && !t.dueDate).length }; };
    // Resultado (André, 22/10/26): performance de conteúdo por área (IQC) entra no pilar junto com o tráfego.
    // Métricas por post vivem no Redis; se o Redis não responder, o pilar segue só com tráfego.
    let conteudoPorCliente = {};
    try {
      const IQC = require('./_iqc'); const wa0 = require('./_wa');
      if (wa0.redisReady()) {
        const posts = IQC.postsDoPainel({ clients, tasks });
        if (posts.length) {
          const [regs, segs, cfg] = await Promise.all([IQC.lerRegistros(posts.map((p) => p.taskId)), IQC.lerSeguidores(posts.map((p) => p.clienteId)), IQC.lerConfig()]);
          const avaliados = posts.map((p) => IQC.avaliarPost(p, regs[p.taskId], segs[p.clienteId] || null, cfg, now));
          // seguidores do perfil (foto mais recente) na ficha do cliente
          for (const c of clients) { const sg = segs[c.id]; c.seguidores = sg && sg.seguidores > 0 ? { n: sg.seguidores, em: sg.em || null, username: sg.username || null } : null; }
          conteudoPorCliente = IQC.conteudoPorCliente(avaliados, now, 30);
        }
      }
    } catch (e) { conteudoPorCliente = {}; }
    // IQW (André, 23/10/26): qualidade das entregas de web vira a frente "webdesign" do Resultado (só conhecimento; fora do Ranking)
    try {
      const IQW = require('./_iqw'); const wa1 = require('./_wa');
      if (wa1.redisReady()) {
        const wd = IQW.webdesignPorCliente((await IQW.lerTodos()).map(IQW.avaliar), now, 90);
        for (const [cid, v] of Object.entries(wd)) { if (!conteudoPorCliente[cid]) conteudoPorCliente[cid] = {}; conteudoPorCliente[cid].webdesign = { nota: v.nota, n: v.n, porque: v.porque }; }
      }
    } catch (e) { /* IQW é opcional */ }
    for (const c of clients) c.conteudo = conteudoPorCliente[c.id] ? Object.fromEntries(Object.entries(conteudoPorCliente[c.id]).map(([k, v]) => [k, { nota: v.nota, n: v.n, porque: v.porque || null }])) : null;
    // validade da nota de Relacionamento (auditoria 26/10/26): a análise é diária; se o grupo não é analisado há mais de
    // 3 dias (automação parada), a nota velha sai do score em vez de pesar 25% calada — igual ao tráfego sem coleta
    try {
      const waV = require('./_wa');
      const comG = clients.filter((c) => c._waGrupo && c.contato && c.contato.nota != null);
      if (waV.redisReady() && comG.length) {
        const out = await waV.redisPipeline(comG.map((c) => ['GET', 'wa:last:' + waV.normGrupo(c._waGrupo)]));
        comG.forEach((c, i) => { const v = Number(out[i] && out[i].result) || null; if (v && now - v > 3 * 864e5) { c.contato.vencido = { ultimaAnalise: v }; } });
      }
    } catch (e) { /* sem Redis: segue com a nota do ClickUp */ }
    const hsResultados = calcularTodos(clients.map((c) => ({
      id: c.id, tipoRelatorio: c.tipoRelatorio, hs: c.hs, conteudo: c.conteudo,
      csat: c.metrics?.csatExato ?? c.metrics?.csat ?? null, nps: c.metrics?.npsExato ?? c.metrics?.nps ?? null, prodPct: prodDe(c.id),
      contato: c.contato?.vencido ? null : (c.contato?.nota ?? null),
      campanhaParada: !!(c.campanha && c.campanha.rodando === false) && !SEM_CARGA_TRAFEGO.has(stKey(c)),
      diasExec: diasUteisExec(c.dataEntradaExec),
    })));
    for (const c of clients) { c.healthScore = hsResultados[c.id] || null; c.tarefas30d = tarefasDe(c.id); }

    // ---- hora da última análise de contato (marcada pelo Make ao ler a transcrição) ----
    try {
      const wa = require('./_wa');
      const comGrupo = clients.filter((c) => c._waGrupo);
      if (wa.redisReady() && comGrupo.length) {
        const out = await wa.redisPipeline(comGrupo.map((c) => ['GET', 'wa:last:' + wa.normGrupo(c._waGrupo)]));
        comGrupo.forEach((c, i) => { const v = out[i] && out[i].result; if (v && c.contato) c.contato.atualizadoEm = Number(v) || null; });
        // métricas por pessoa da Bibit nos últimos 7 dias (do buffer) + parecer individual da IA (gravado pelo Make)
        // Só números e nomes saem ao navegador — nenhum texto de mensagem.
        const DIAS = 7, hoje = Date.now();
        const cmds = [];
        // + IEC diário (André, 21/10/26): últimos 14 registros wa:iec:<grupo>:<dia> gravados pelo /api/iec
        const IEC_DIAS = 14;
        for (const c of comGrupo) { const g = wa.normGrupo(c._waGrupo); for (let i = 0; i <= DIAS; i++) cmds.push(['LRANGE', wa.keyFor(g, wa.dayKey(hoje - i * 86400000)), '0', '-1']); cmds.push(['GET', 'wa:parecer:' + g]); for (let i = 0; i < IEC_DIAS; i++) cmds.push(['GET', `wa:iec:${g}:${wa.dayKeyBR(hoje - i * 86400000)}`]); }
        const r2 = await wa.redisPipeline(cmds);
        let k = 0;
        for (const c of comGrupo) {
          const msgs = [];
          // janela de 7 × 24h exatas (as chaves são por dia UTC: lê 8 dias e corta pelo horário — auditoria 27/10)
          for (let i = 0; i <= DIAS; i++) { const r = r2[k++]; for (const raw of ((r && r.result) || [])) { try { const m = JSON.parse(raw); if (!(m.t >= hoje - DIAS * 86400000)) continue; msgs.push(m); } catch {} } }
          const par = r2[k++]; let pareceres = null; try { pareceres = par && par.result ? JSON.parse(par.result) : null; } catch {}
          if (pareceres && !(pareceres.pessoas || []).length && pareceres.raw) pareceres.pessoas = wa.parsePareceres(pareceres.raw); // docs gravados antes do parser aceitar "|" no nome
          if (pareceres) delete pareceres.raw; // texto da IA não vai ao navegador além do parecer por pessoa
          const hist = [];
          for (let i = 0; i < IEC_DIAS; i++) { const r = r2[k++]; if (r && r.result) { try { hist.push(JSON.parse(r.result)); } catch {} } }
          hist.sort((a, b) => (a.dia < b.dia ? 1 : -1));
          msgs.sort((a, b) => a.t - b.t);
          await wa.carregarEquipe(); // cache de 10 min em memória
          const met = wa.metricasEquipe(msgs, hoje, c.name);
          if (c.contato) {
            c.contato.equipe = { ...met, semana: msgs.length }; c.contato.pareceres = pareceres;
            const ult = hist[0] || null;
            // registros gravados antes da correção de 26/10/26 podem trazer "pergunta do cliente sem resposta" que na
            // verdade era mensagem da Bibit: sem nenhum dia com mensagem do cliente, esse alerta é impossível — sai
            if (ult && ult.criterios && ult.criterios.presenca && !ult.criterios.presenca.dias) {
              ult.alertas = (ult.alertas || []).filter((a) => !/^pergunta do cliente sem resposta/i.test(a.tipo || ''));
              // o nível do alerta acompanha o que sobrou (antes ficava ALTO sem alerta visível e travava a expansão — auditoria 27/10)
              const ORD = ['CRÍTICO', 'ALTO', 'MODERADO', 'BAIXO'];
              ult.nivelAlerta = ORD.find((n) => ult.alertas.some((a) => a.nivel === n)) || null;
            }
            // só números, rótulos e os textos já curados (resumo/alertas) saem ao navegador — nunca a transcrição
            c.contato.iec = ult ? {
              dia: ult.dia, em: ult.em, iec: ult.iec, classificacao: ult.classificacao, delta: ult.delta, evolucao: ult.evolucao, anterior: ult.anterior,
              criterios: ult.criterios, tetos: ult.tetos, tetoAplicado: ult.tetoAplicado, alertas: ult.alertas, resolvidos: ult.resolvidos, nivelAlerta: ult.nivelAlerta, ultimas24h: ult.ultimas24h,
              historico: hist.map((h) => ({ dia: h.dia, iec: h.iec, classificacao: h.classificacao, nivelAlerta: h.nivelAlerta })).reverse(),
            } : null;
          }
        }
      }
    } catch (e) { /* opcional */ }

    // ---- Snapshot diário dos scores (tendência da aba Health Score) ----
    // Grava 1 foto por dia no Redis (mesmo buffer do WhatsApp), expira em 120 dias.
    // Best-effort: se o Redis não estiver configurado, o painel segue sem tendência.
    try {
      const wa = require('./_wa');
      if (wa.redisReady()) {
        const dia = wa.dayKeyBR(now); // dia de Brasília (antes UTC: depois das 21h a foto caía no dia seguinte)
        const key = 'hs:snap:' + dia;
        const foto = {};
        // r = mensalidade do dia (André, 28/10/26): deixa a tendência e o "Flag há" serem lidos em receita, não só em clientes
        for (const c of clients) if (c.healthScore && c.healthScore.score != null && !c.healthScore.insuficiente) foto[c.id] = { s: c.healthScore.score, f: c.healthScore.flag, p: Object.fromEntries(Object.entries(c.healthScore.pilares).map(([k, v]) => [k, v.nota])), r: c.mensalidade || 0 };
        const ja = await wa.redis(['EXISTS', key]);
        if (!ja) await wa.redisPipeline([['SET', key, JSON.stringify(foto)], ['EXPIRE', key, String(120 * 86400)]]);
      }
    } catch (e) { /* snapshot é opcional */ }

    res.status(200).json({
      generatedAt: now,
      // _waGrupo (id do grupo de WhatsApp) nunca vai pro navegador; só chamadas internas de outro endpoint
      // (req._internal, ex. /api/acoes-dia) recebem o id como waGrupo
      clients: clients.map(({ matchName, _valorRec, _waGrupo, ...c }) => (req._internal && _waGrupo ? { ...c, waGrupo: _waGrupo } : c)),
      tasks,
      divergenciasCliente,
      // carteira por receita (André, 28/10/26): receita, % e nº de clientes por flag (+ fatia "sem score"), meta 70/20/10 em R$
      // e média da carteira ponderada pela mensalidade — fonte única em _healthscore.js (o front aplica a mesma regra nos filtros)
      carteira: carteiraPorFlag(clients),
      // faixas de pontos do tráfego (fonte única _healthscore.js) — o painel explica "por que a nota está assim" (André, 28/10/26)
      regrasTrafego: { faixas: { roas: HS_FAIXAS.roas, custoConversa: HS_FAIXAS.custoConversa, custoLead: HS_FAIXAS.custoLead, cpm: HS_FAIXAS.cpm, custoPerfil: HS_FAIXAS.custoPerfil, custoInteracao: HS_FAIXAS.custoInteracao, custoSite: HS_FAIXAS.custoSite }, carenciaDias: CARENCIA_TRAFEGO_DIAS },
      // pilar Vendas do Ranking (André, 26/10/26): só chamadas internas (/api/ranking) recebem o mapa por pessoa,
      // e mesmo lá o R$ não sai do servidor — o ranking converte em pontos/faixa antes de responder
      // lista de vendas que não respondeu → null (painel mostra "vendas indisponíveis", não "não vendeu")
      ...(req._internal ? { _vendas: vendasFalhou ? null : vendas.porPessoa(crossTasks, upsellTasks) } : {}),
    });
  } catch (err) {
    if (err.code === 'unauthorized') {
      res.status(500).json({
        error: 'unauthorized',
        hint: 'O token do ClickUp foi recusado. Verifique CLICKUP_API_TOKEN na Vercel.',
      });
      return;
    }
    res.status(500).json({ error: 'clickup_error', message: err.message });
  }
}

// pilar Vendas do Ranking (André, 26/10/26): mapa por pessoa direto das listas Cross-Sell e Upsell, sem montar o painel
// inteiro — usado pelo ranking consolidado do mês (/api/ranking?mes=). Só no servidor; o R$ não sai daqui.
module.exports.vendasMapa = async function vendasMapa() {
  const token = process.env.CLICKUP_API_TOKEN || process.env.CLICKUP_TOKEN;
  if (!token) return null;
  let falhou = false;
  const [cross, upsell] = await Promise.all([
    fetchAllTasks(token, CROSS_LIST, true).catch(() => { falhou = true; return []; }),
    fetchAllTasks(token, UPSELL_LIST, true).catch(() => { falhou = true; return []; }),
  ]);
  if (falhou) return null;
  return vendas.porPessoa(cross, upsell);
};

// Ranking do Dashboard (André, 26/10/26): lê os cards "Ranking - MM/AA - NOME" (lista Ranking - Operação) só pra pegar
// o % de Renovação Contratual e o NRR Individual que o Make calcula — nada é gravado no ClickUp. null se não der pra ler.
const RANKING_LIST = '901713545639';
module.exports.rankingCards = async function rankingCards() {
  const token = process.env.CLICKUP_API_TOKEN || process.env.CLICKUP_TOKEN;
  if (!token) return null;
  try { return await fetchAllTasks(token, RANKING_LIST, true); } catch { return null; }
};
