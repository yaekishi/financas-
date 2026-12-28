'use strict';
/* Finanças — PWA pessoal. Os dados ficam no localStorage deste aparelho e
   sincronizam com a aba "Estado" da planilha do Apps Script (nuvem).
   Nenhum valor real, URL ou senha vive neste código (repositório público). */

var STORAGE_KEY = 'financas-novo-v1';

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function garantirAutomacoes(e) {
  if (!e.regrasSetor || typeof e.regrasSetor !== 'object' || Array.isArray(e.regrasSetor)) e.regrasSetor = {};
  if (!Array.isArray(e.historicoCiclos)) e.historicoCiclos = [];
  if (e.ultimoCicloVisto === undefined) e.ultimoCicloVisto = null;
  if (!e.salarioPorCiclo || typeof e.salarioPorCiclo !== 'object' || Array.isArray(e.salarioPorCiclo)) e.salarioPorCiclo = {};
  if (!e.transferenciaFernandaPorCiclo || typeof e.transferenciaFernandaPorCiclo !== 'object' || Array.isArray(e.transferenciaFernandaPorCiclo)) e.transferenciaFernandaPorCiclo = {};
  if (!e.transferenciaFernandaPagaPorCiclo || typeof e.transferenciaFernandaPagaPorCiclo !== 'object' || Array.isArray(e.transferenciaFernandaPagaPorCiclo)) e.transferenciaFernandaPagaPorCiclo = {};
  if (!e.fixasValoresPorCiclo || typeof e.fixasValoresPorCiclo !== 'object' || Array.isArray(e.fixasValoresPorCiclo)) e.fixasValoresPorCiclo = {};
  if (!e.cartoesValoresPorCiclo || typeof e.cartoesValoresPorCiclo !== 'object' || Array.isArray(e.cartoesValoresPorCiclo)) e.cartoesValoresPorCiclo = {};
  /* Saldo acumulado removido: campos antigos são ignorados/limpos. */
  delete e.saldoInicial; delete e.saldoInicialCiclo; delete e.saldoAtualPendente;
  (e.poupancas || []).forEach(function (p) {
    if (p.ultimoAporteCiclo === undefined) p.ultimoAporteCiclo = null;
  });
  return e;
}
function estadoInicial() {
  var fixasSeed = [
    { nome: 'Aluguel' }, { nome: 'Eletricidade', variavel: true, vencimento: 30 },
    { nome: 'Leasing (carro)', vencimento: 1 }, { nome: 'Plano celular — Sidney' },
    { nome: 'Plano celular — Fernanda' }, { nome: 'Internet' },
    { nome: 'Seguro do imóvel' }, { nome: 'Seguro Ravena', frequencia: 'trimestral', mesAncora: 11 },
    { nome: 'Academia' }, { nome: 'ChatGPT' },
    { nome: 'Mensalidade terreiro (Pix)', valor: 100, moeda: 'BRL', inicioCiclo: '2026-12-22' }
  ];
  return {
    versao: 1,
    fixas: fixasSeed.map(function (f) {
      return { id: f.nome.indexOf('terreiro') >= 0 ? 'mensalidade-terreiro-pix' : uid(), nome: f.nome,
        valor: Number(f.valor) || 0, moeda: f.moeda || 'SEK', inicioCiclo: f.inicioCiclo || null,
        vencimento: f.vencimento || null, variavel: !!f.variavel,
        frequencia: f.frequencia || 'mensal', mesAncora: f.mesAncora };
    }),
    valoresVariaveisPorCiclo: {}, /* { ciclo: { fixaId: valorInformado } } */
    fixasValoresPorCiclo: {}, /* { ciclo: { fixaId: valor } } independente por ciclo */
    cartoesValoresPorCiclo: {}, /* { ciclo: { cartaoId: fatura } } independente por ciclo */
    pagosPorCiclo: {}, /* { '2026-12-22': { fixaId: true } } */
    cartoesPagosPorCiclo: {}, /* { ciclo: { cartaoId: true } } */
    parceladosPagosPorCiclo: {}, /* { ciclo: { parceladoId: true } } */
    cartoes: [
      { id: 'amex', nome: 'SAS Amex Premium', tipo: 'credito', moeda: 'SEK', fatura: 0, vencimento: null },
      { id: 'klarna', nome: 'Klarna Crédito', tipo: 'credito', moeda: 'SEK', fatura: 0, vencimento: null },
      { id: 'nubank', nome: 'Nubank', tipo: 'credito', moeda: 'BRL', fatura: 0, vencimento: null },
      { id: 'swedbank', nome: 'Swedbank débito', tipo: 'debito', moeda: 'SEK', fatura: 0, vencimento: null }
    ],
    parcelados: [
      { id: uid(), nome: 'Notebook', valorMes: 0, parcelaAtual: 0, parcelaTotal: 12 }
    ],
    compras: [], /* {id, data, loja, valor, moeda, cartaoId, origem, setor, descricao, titular} */
    poupancas: [
      { id: uid(), nome: 'Emergência', meta: 0, guardado: 0, aporteMensal: 0 },
      { id: uid(), nome: 'PC gamer', meta: 0, guardado: 0, aporteMensal: 0 }
    ],
    regrasSetor: {}, /* { lojaNormalizada: setor } classificação que aprende */
    historicoCiclos: [], /* snapshots de ciclos fechados */
    ultimoCicloVisto: null, /* chave do último ciclo aberto (virada) */
    salarioPorCiclo: {}, /* { ciclo: salarioImputado } pedido a cada ciclo */
    transferenciaFernandaPorCiclo: {}, /* { ciclo: valor } variável, depende da sobra */
    transferenciaFernandaPagaPorCiclo: {}, /* { ciclo: true } transferência confirmada */
    acesso: null, /* {editorHash, leitorHash} SHA-256 das senhas do app; null = sem login */
    atualizadoEm: 0, /* timestamp ms da última alteração; 0 = nunca sincronizou */
    config: { url: '', senha: '' }
  };
}

var estado;
try {
  var salvo = localStorage.getItem(STORAGE_KEY);
  estado = salvo ? JSON.parse(salvo) : estadoInicial();
  if (!estado || estado.versao !== 1) estado = estadoInicial();
} catch (e) {
  estado = estadoInicial();
}

/* Migração: separa plano celular em Sidney/Fernanda, remove Mercado,
   marca Eletricidade como variável e Seguro Ravena como trimestral. */
(function migrar() {
  if (!estado.valoresVariaveisPorCiclo) estado.valoresVariaveisPorCiclo = {};
  estado.fixas = estado.fixas.filter(function (f) { return f.nome !== 'Mercado'; });
  var novas = [];
  estado.fixas.forEach(function (f) {
    if (f.nome === 'Plano celular') {
      novas.push({ id: f.id + '-sidney', nome: 'Plano celular — Sidney', valor: 229, vencimento: f.vencimento || null, frequencia: 'mensal' });
      novas.push({ id: f.id + '-fernanda', nome: 'Plano celular — Fernanda', valor: 220, vencimento: f.vencimento || null, frequencia: 'mensal' });
    } else {
      if (f.nome === 'Eletricidade') { f.variavel = true; if (!f.vencimento) f.vencimento = 30; }
      if (f.nome === 'Seguro Ravena') { f.frequencia = 'trimestral'; if (f.mesAncora === undefined) f.mesAncora = 11; }
      novas.push(f);
    }
  });
  estado.fixas = novas;
  /* v70: mensalidade do terreiro via Pix, fixa em R$ fora das contas SEK.
     A flag evita recriar se Sidney remover o item depois. */
  if (!estado.fixaTerreiroV70) {
    var terreiro = estado.fixas.filter(function (f) {
      return /terreiro/i.test(f.nome || '');
    })[0];
    if (terreiro) {
      terreiro.moeda = 'BRL';
      if (!(Number(terreiro.valor) > 0)) terreiro.valor = 100;
      if (!terreiro.inicioCiclo) terreiro.inicioCiclo = '2026-12-22';
      if (!terreiro.frequencia) terreiro.frequencia = 'mensal';
    } else {
      estado.fixas.push({ id: 'mensalidade-terreiro-pix',
        nome: 'Mensalidade terreiro (Pix)', valor: 100, moeda: 'BRL',
        inicioCiclo: '2026-12-22', vencimento: null, variavel: false,
        frequencia: 'mensal' });
    }
    estado.fixaTerreiroV70 = true;
  }
  if (!estado.poupancas) estado.poupancas = [
    { id: 'poup-emergencia', nome: 'Emergência', meta: 0, guardado: 0, aporteMensal: 0 },
    { id: 'poup-pc', nome: 'PC gamer', meta: 0, guardado: 0, aporteMensal: 0 }
  ];
  estado.compras.forEach(function (c) {
    if (c.id === 'dez-klarna' && !c.setor) { c.setor = 'Eletrônicos'; c.descricao = 'Notebook (parcela 8/12)'; }
    if (c.id === 'dez-swedbank' && !c.setor) { c.setor = 'Pet'; c.descricao = 'Pet sitter da Ravena'; }
  });
  estado.cartoes.forEach(function (c) {
    if (!c.tipo) c.tipo = (c.id === 'swedbank' || /débito|debito/i.test(c.nome)) ? 'debito' : 'credito';
  });
  if (!estado.cartoesPagosPorCiclo) estado.cartoesPagosPorCiclo = {};
  garantirParcelados();
  if (typeof estado.atualizadoEm !== 'number') estado.atualizadoEm = 0;
  if (!estado.config) estado.config = { url: '', senha: '' };
  if (!estado.acesso || typeof estado.acesso !== 'object' ||
      (!estado.acesso.editorHash && !estado.acesso.leitorHash)) estado.acesso = null;
  if (!estado.compras) estado.compras = [];
  garantirAutomacoes(estado);
  estado.compras.forEach(function (c) {
    if (c.setor === undefined) c.setor = null;
    if (c.descricao === undefined) c.descricao = '';
    if (c.titular === undefined) c.titular = '';
  });
})();

var SETORES = ['Mercado','Restaurante','Lazer','Roupas','Carro e gasolina','Saúde','Casa','Eletrônicos','Pet','Assinaturas','Outros'];
var CORES_SETOR = {
  'Mercado':'#34c759','Restaurante':'#ff9f0a','Lazer':'#bf5af2','Roupas':'#ff6482',
  'Carro e gasolina':'#0a84ff','Saúde':'#64d2ff','Casa':'#ffd60a','Assinaturas':'#5e5ce6',
  'Eletrônicos':'#64d2ff','Pet':'#30d158','Outros':'#98989f','Sem setor':'#48484f'
};
function sugerirSetor(texto) {
  var t = String(texto || '').toLowerCase();
  var mapa = [
    [/mercado|ica|coop|willys|hemköp|hemkop|lidl|supermercado|energético|energetico|café|cafe/, 'Mercado'],
    [/restaurante|pizza|burger|hambúrguer|hamburguer|lanche|sushi|kebab|mcdonald|bar\b/, 'Restaurante'],
    [/gasolina|combustível|combustivel|diesel|pedágio|pedagio|estacionamento|oficina|pneu/, 'Carro e gasolina'],
    [/roupa|camiseta|tênis|tenis|calça|calca|vestido|jaqueta|sapato/, 'Roupas'],
    [/cinema|jogo|game|playstation|steam|show|teatro|boliche/, 'Lazer'],
    [/farmácia|farmacia|remédio|remedio|médico|medico|dentista|vitamina/, 'Saúde'],
    [/netflix|spotify|assinatura|hbo|disney|youtube|chatgpt|icloud/, 'Assinaturas'],
    [/casa|móvel|movel|ferramenta|limpeza|ikea|construção|construcao/, 'Casa']
  ];
  for (var i = 0; i < mapa.length; i++) if (mapa[i][0].test(t)) return mapa[i][1];
  return 'Outros';
}
function enviarClassificacao(compra) {
  if (!podeEditar()) return; /* leitor nunca escreve no script */
  if (!estado.config.url || !estado.config.senha) return;
  fetch(estado.config.url, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ segredo: estado.config.senha, acao: 'classificar',
      id: compra.id, descricao: compra.descricao || '', setor: compra.setor || '' })
  }).catch(function () { /* fire-and-forget */ });
}
function normalizarLoja(loja) {
  return String(loja || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}
function aprenderRegraSetor(compra, setor) {
  if (!podeEditar() || !compra || !setor) return;
  garantirAutomacoes(estado);
  var chave = normalizarLoja(compra.loja);
  if (chave) estado.regrasSetor[chave] = setor;
}
function aplicarRegraSetor(compra) {
  if (!podeEditar() || !compra || compra.setor) return false;
  garantirAutomacoes(estado);
  var setor = estado.regrasSetor[normalizarLoja(compra.loja)];
  if (!setor) return false;
  compra.setor = setor;
  return true;
}
function classificarCompra(compra, setor, descricao) {
  if (!podeEditar()) return;
  compra.setor = setor;
  if (descricao !== undefined) compra.descricao = descricao;
  aprenderRegraSetor(compra, setor);
  /* Outras pendentes da mesma loja já saem da fila sozinhas. */
  var outras = [];
  estado.compras.forEach(function (c) {
    if (c !== compra && aplicarRegraSetor(c)) outras.push(c);
  });
  salvar(); renderCompras(); enviarClassificacao(compra);
  outras.forEach(enviarClassificacao);
}
function cartoesPagosDoCiclo(chave) {
  if (!estado.cartoesPagosPorCiclo) estado.cartoesPagosPorCiclo = {};
  if (!estado.cartoesPagosPorCiclo[chave]) estado.cartoesPagosPorCiclo[chave] = {};
  return estado.cartoesPagosPorCiclo[chave];
}
/* Fatura estimada: soma das compras REAIS (não históricas) do cartão no
   ciclo. Regra dos totais: vale a fatura digitada; só se ela estiver
   zerada e houver compras é que a estimada entra, com selo "estimada". */
function faturaEstimadaCartao(cartao, ciclo) {
  return comprasDoCiclo(cartao.id, ciclo)
    .filter(function (c) { return !ehHistorico(c); })
    .reduce(function (soma, c) { return soma + (Number(c.valor) || 0); }, 0);
}
/* Fatura independente por ciclo: valor gravado naquele ciclo manda;
   sem valor próprio, o global do cartão é só a referência inicial
   (projeção). Editar grava só no ciclo visualizado. */
function faturaNoCiclo(cartao, ciclo) {
  garantirAutomacoes(estado);
  var doCiclo = estado.cartoesValoresPorCiclo[ciclo.chave] || {};
  return doCiclo[cartao.id] !== undefined
    ? (Number(doCiclo[cartao.id]) || 0) : (Number(cartao.fatura) || 0);
}
function faturaEfetivaCartao(cartao, ciclo) {
  var digitada = faturaNoCiclo(cartao, ciclo);
  var estimada = faturaEstimadaCartao(cartao, ciclo);
  var usaEstimada = digitada === 0 && estimada > 0;
  return { valor: usaEstimada ? estimada : digitada, digitada: digitada,
    estimada: estimada, usaEstimada: usaEstimada };
}
function totaisCartoes(ciclo) {
  var pagos = cartoesPagosDoCiclo(ciclo.chave);
  var r = { sek: 0, sekPago: 0, brl: 0, brlPago: 0, sekEstimada: false, brlEstimada: false };
  estado.cartoes.forEach(function (c) {
    var f = faturaEfetivaCartao(c, ciclo);
    var v = f.valor;
    if (c.moeda === 'BRL') { r.brl += v; if (pagos[c.id]) r.brlPago += v; if (f.usaEstimada) r.brlEstimada = true; }
    else { r.sek += v; if (pagos[c.id]) r.sekPago += v; if (f.usaEstimada) r.sekEstimada = true; }
  });
  return r;
}

/* ---------- Backup redundante no aparelho ----------
   A config (URL/senha) e o estado completo ficam em TRÊS cópias neste
   aparelho: localStorage, IndexedDB e Cache Storage — mais um cookie de
   longa duração só com a URL (a senha NUNCA vai pro cookie). Se o iOS
   limpar uma cópia, ao abrir o app restaura das outras. Nada disso vai
   pro GitHub; pra nuvem continua subindo só o estado, sem config.
   Atenção: abrir pelo Safari e pelo ícone da tela inicial são
   armazenamentos separados no iOS — a redundância vale dentro de cada um. */
var IDB_NOME = 'financas-novo';
var IDB_STORE = 'kv';
var IDB_CHAVE_ESTADO = 'estado';
var CACHE_BACKUP = 'financas-config';
var COOKIE_URL = 'financas-url';
var backupCopias = { localStorage: false, indexedDB: false, cache: false, cookieUrl: false };
try { backupCopias.localStorage = !!localStorage.getItem(STORAGE_KEY); } catch (e) { /* sem localStorage */ }
var backupVerificado = false; /* só espelha nas cópias depois de conferir o que já existe */
var backupLeituraFalhou = false;
var armazenamentoPersistente = false;
var configNaAbertura = JSON.stringify(estado.config || {});
var configMexidaAntesVerificar = false;
var filaBackup = Promise.resolve();
var seqBackup = 0;
var promessaIdb = null;

function temConfig(e) {
  return !!(e && e.config && e.config.url && e.config.url.trim() && e.config.senha);
}
function estadoSemDados(e) {
  return !e || (!temConfig(e) && !(e.atualizadoEm > 0));
}
function estadoValido(e) {
  return !!(e && e.versao === 1 && Array.isArray(e.fixas) && Array.isArray(e.cartoes));
}
function normalizarEstado(e) {
  garantirAutomacoes(e);
  if (!e.valoresVariaveisPorCiclo) e.valoresVariaveisPorCiclo = {};
  if (!e.fixasValoresPorCiclo) e.fixasValoresPorCiclo = {};
  if (!e.cartoesValoresPorCiclo) e.cartoesValoresPorCiclo = {};
  if (!e.pagosPorCiclo) e.pagosPorCiclo = {};
  if (!e.cartoesPagosPorCiclo) e.cartoesPagosPorCiclo = {};
  if (!e.parceladosPagosPorCiclo) e.parceladosPagosPorCiclo = {};
  if (!e.compras) e.compras = [];
  if (!e.poupancas) e.poupancas = [
    { id: 'poup-emergencia', nome: 'Emergência', meta: 0, guardado: 0, aporteMensal: 0 },
    { id: 'poup-pc', nome: 'PC gamer', meta: 0, guardado: 0, aporteMensal: 0 }
  ];
  if (!e.config) e.config = { url: '', senha: '' };
  if (typeof e.atualizadoEm !== 'number') e.atualizadoEm = 0;
  if (!e.acesso || typeof e.acesso !== 'object' ||
      (!e.acesso.editorHash && !e.acesso.leitorHash)) e.acesso = null;
  e.compras.forEach(function (c) {
    if (c.setor === undefined) c.setor = null;
    if (c.descricao === undefined) c.descricao = '';
    if (c.titular === undefined) c.titular = '';
  });
  e.cartoes.forEach(function (c) {
    if (!c.tipo) c.tipo = (c.id === 'swedbank' || /débito|debito/i.test(c.nome)) ? 'debito' : 'credito';
  });
  return e;
}
function atualizarStatusBackup() {
  var el = document.getElementById('backup-local-status');
  if (!el) return;
  var copias = (backupCopias.localStorage ? 1 : 0) +
               (backupCopias.indexedDB ? 1 : 0) +
               (backupCopias.cache ? 1 : 0);
  var txt;
  if (!backupVerificado) txt = 'Backup no aparelho: verificando cópias…';
  else if (copias > 0) {
    txt = 'Backup no aparelho: ativo (' + copias + (copias === 1 ? ' cópia' : ' cópias') +
      (backupCopias.cookieUrl ? ' + URL em cookie' : '') + ')';
  } else txt = 'Backup no aparelho: indisponível neste navegador';
  if (armazenamentoPersistente) txt += ' · armazenamento persistente';
  el.textContent = txt;
}
function mostrarAvisoRestaurado(txt) {
  var el = document.getElementById('aviso-restaurado');
  if (!el) return;
  el.textContent = txt;
  el.style.display = '';
}
function comTimeout(promessa, ms, valorTimeout) {
  return Promise.race([
    promessa,
    new Promise(function (resolve) { setTimeout(function () { resolve(valorTimeout); }, ms); })
  ]);
}

/* --- IndexedDB --- */
function idbAbrir() {
  if (promessaIdb) return promessaIdb;
  promessaIdb = new Promise(function (resolve) {
    var req;
    try {
      if (!window.indexedDB) { resolve(null); return; }
      req = indexedDB.open(IDB_NOME, 1);
    } catch (e) { resolve(null); return; }
    req.onupgradeneeded = function () {
      try { req.result.createObjectStore(IDB_STORE); } catch (e) { /* já existe */ }
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { promessaIdb = null; resolve(null); };
    req.onblocked = function () { promessaIdb = null; resolve(null); };
  });
  return promessaIdb;
}
/* Retorna {ok, valor}: ok=false é erro de leitura/escrita, diferente de vazio. */
function idbTransacao(modo, operacao) {
  return idbAbrir().then(function (db) {
    if (!db) return { ok: false, valor: null };
    return new Promise(function (resolve) {
      var tx, req;
      try {
        tx = db.transaction(IDB_STORE, modo);
        req = operacao(tx.objectStore(IDB_STORE));
      } catch (e) { resolve({ ok: false, valor: null }); return; }
      var valor = null, deuErro = false;
      req.onsuccess = function () { valor = req.result; };
      req.onerror = function () { deuErro = true; };
      tx.oncomplete = function () { resolve({ ok: !deuErro, valor: valor }); };
      tx.onerror = function () { resolve({ ok: false, valor: null }); };
      tx.onabort = function () { resolve({ ok: false, valor: null }); };
    });
  }).catch(function () { return { ok: false, valor: null }; });
}

/* --- Cache Storage (o service worker preserva este cache e nunca serve esta chave) --- */
function urlChaveBackup() {
  try { return new URL('config-backup.json', location.href).href; }
  catch (e) { return null; }
}
function cacheGravar(json) {
  var chave = urlChaveBackup();
  if (!window.caches || typeof Response === 'undefined' || !chave) return Promise.resolve(false);
  return caches.open(CACHE_BACKUP).then(function (c) {
    return c.put(chave, new Response(json, { headers: { 'Content-Type': 'application/json' } }));
  }).then(function () { return true; }).catch(function () { return false; });
}
function cacheLer() {
  var chave = urlChaveBackup();
  if (!window.caches || !chave) return Promise.resolve({ ok: false, valor: null });
  return caches.open(CACHE_BACKUP).then(function (c) {
    return c.match(chave);
  }).then(function (resp) {
    if (!resp) return { ok: true, valor: null };
    return resp.text().then(function (txt) { return { ok: true, valor: txt }; });
  }).catch(function () { return { ok: false, valor: null }; });
}

/* --- Cookie só com a URL (senha nunca) --- */
function lerCookieUrl() {
  try {
    var partes = document.cookie ? document.cookie.split(';') : [];
    for (var i = 0; i < partes.length; i++) {
      var p = partes[i].trim();
      if (p.indexOf(COOKIE_URL + '=') === 0) {
        return decodeURIComponent(p.slice(COOKIE_URL.length + 1));
      }
    }
  } catch (e) { /* cookie indisponível */ }
  return '';
}
function gravarCookieUrl(url) {
  try {
    var caminho = location.pathname.replace(/[^\/]*$/, '') || '/';
    var base = COOKIE_URL + '=' + encodeURIComponent(url || '') +
      '; path=' + caminho + '; SameSite=Lax' +
      (location.protocol === 'https:' ? '; Secure' : '');
    document.cookie = url ? base + '; max-age=' + (60 * 60 * 24 * 365 * 10)
                          : base + '; max-age=0';
    backupCopias.cookieUrl = !!url && lerCookieUrl() === url;
  } catch (e) { backupCopias.cookieUrl = false; }
}

/* Espelha o estado nas cópias assíncronas, em fila e só a escrita mais nova. */
function gravarBackupRedundante(json) {
  if (!backupVerificado) return Promise.resolve(false);
  /* Leitura do backup falhou e a config atual está vazia: não sobrescreve
     uma cópia que pode ser a única com a config salva. */
  if (backupLeituraFalhou && !temConfig(estado)) return Promise.resolve(false);
  var minhaSeq = ++seqBackup;
  filaBackup = filaBackup.then(function () {
    if (minhaSeq !== seqBackup) return false; /* já tem escrita mais nova na fila */
    return Promise.all([
      comTimeout(idbTransacao('readwrite', function (store) {
        return store.put(json, IDB_CHAVE_ESTADO);
      }), 5000, { ok: false }).then(function (r) { return r.ok; }),
      comTimeout(cacheGravar(json), 5000, false)
    ]).then(function (res) {
      backupCopias.indexedDB = res[0];
      backupCopias.cache = res[1];
      atualizarStatusBackup();
      return res[0] || res[1];
    });
  }).catch(function () { return false; });
  return filaBackup;
}

function pedirArmazenamentoPersistente() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().then(function (ok) {
        armazenamentoPersistente = !!ok;
        atualizarStatusBackup();
      }).catch(function () { /* segue sem */ });
    }
  } catch (e) { /* segue sem */ }
}

/* Ao abrir: confere as cópias. Se o localStorage zerou (ou está atrás do
   backup), restaura estado/config automaticamente. Se a config foi
   limpada de propósito, as cópias foram espelhadas vazias e nada volta. */
function verificarBackupRedundante() {
  pedirArmazenamentoPersistente();
  atualizarStatusBackup();
  return Promise.all([
    comTimeout(idbTransacao('readonly', function (store) {
      return store.get(IDB_CHAVE_ESTADO);
    }), 3000, { ok: false, valor: null }),
    comTimeout(cacheLer(), 3000, { ok: false, valor: null })
  ]).then(function (res) {
    var candidatos = [];
    res.forEach(function (r, i) {
      if (!r.ok) { backupLeituraFalhou = true; return; }
      if (i === 0) backupCopias.indexedDB = !!r.valor;
      else backupCopias.cache = !!r.valor;
      if (r.valor) {
        try {
          var obj = JSON.parse(r.valor);
          if (estadoValido(obj)) candidatos.push(obj);
        } catch (e) { /* cópia corrompida: ignora */ }
      }
    });
    candidatos.sort(function (a, b) { return (b.atualizadoEm || 0) - (a.atualizadoEm || 0); });
    var candidato = candidatos[0] || null;
    var restaurou = false;
    if (candidato && !configMexidaAntesVerificar) {
      if (estadoSemDados(estado) || (candidato.atualizadoEm || 0) > (estado.atualizadoEm || 0)) {
        var configAtual = estado.config;
        estado = normalizarEstado(candidato);
        garantirParcelados();
        /* Config preenchida neste aparelho é a mais recente: ela vence. */
        if (temConfig({ config: configAtual })) estado.config = configAtual;
        restaurou = true;
      } else if (!temConfig(estado) && temConfig(candidato)) {
        estado.config = candidato.config;
        restaurou = true;
      }
    }
    if (!restaurou && !temConfig(estado) && !configMexidaAntesVerificar) {
      var urlCookie = lerCookieUrl();
      if (urlCookie) {
        estado.config = { url: urlCookie, senha: '' };
        backupCopias.cookieUrl = true;
        restaurou = true;
      }
    }
    backupVerificado = true;
    if (restaurou) {
      persistir(); /* regrava a cópia que sumiu */
      renderTudo();
      verificarAcessoAposEstado();
      if (temConfig(estado) || estado.config.url) {
        mostrarAvisoRestaurado('Configuração restaurada do backup do aparelho');
      }
      if (!estaBloqueado()) {
        iniciarHeartbeat();
        if (configPreenchida()) reconciliarNuvem().then(sincronizar);
      }
    } else if (!(backupLeituraFalhou && estadoSemDados(estado))) {
      persistir(); /* semeia/atualiza as cópias com o estado atual */
    }
    atualizarStatusBackup();
    return restaurou;
  }).catch(function () {
    backupVerificado = true;
    atualizarStatusBackup();
    return false;
  });
}

function persistir() {
  var json = JSON.stringify(estado);
  try {
    localStorage.setItem(STORAGE_KEY, json);
    backupCopias.localStorage = true;
  } catch (e) { backupCopias.localStorage = false; }
  var configAtualJson = JSON.stringify(estado.config || {});
  if (!backupVerificado && configAtualJson !== configNaAbertura) {
    configMexidaAntesVerificar = true;
  }
  /* Antes de conferir o backup, não apaga o cookie da URL com config vazia. */
  if (backupVerificado || configAtualJson !== configNaAbertura) {
    gravarCookieUrl(estado.config && estado.config.url ? estado.config.url.trim() : '');
  }
  gravarBackupRedundante(json);
  atualizarStatusBackup();
}

/* Toda alteração local passa por aqui: carimba atualizadoEm, grava no
   aparelho e agenda o envio pra nuvem (debounce). Aplicar estado vindo
   da nuvem usa persistir() direto, pra não reenviar o que acabou de baixar. */
function salvar() {
  if (!podeEditar()) { persistir(); return; } /* leitor: só aparelho, nunca nuvem */
  estado.atualizadoEm = Date.now();
  persistir();
  agendarEnvioNuvem();
}

/* ---------- Acesso / login (editor x somente leitura) ----------
   estado.acesso guarda só os hashes SHA-256 das senhas do app:
   { editorHash, leitorHash }. Sem acesso definido, o app abre direto
   (primeiro uso / aparelho novo). Com acesso, abrir pede a senha:
   a de edição libera tudo; a de visualização entra em somente leitura.
   Os hashes sobem pra nuvem junto do estado, então valem em qualquer
   aparelho que baixar os dados. A senha digitada nunca é guardada;
   só o modo ('editor'/'leitor') fica no localStorage da sessão, lembrando o login neste aparelho. */
var CHAVE_SESSAO = 'financas-modo-acesso';
var modoAcesso = null; /* 'editor' | 'leitor' | null (bloqueado) */
var pessoaLogin = null; /* quem foi selecionado na tela de login: 'editor' (Sidney) | 'leitor' (Fernanda) */

function acessoDefinido() {
  return !!(estado.acesso && (estado.acesso.editorHash || estado.acesso.leitorHash));
}
function podeEditar() {
  return !acessoDefinido() || modoAcesso === 'editor';
}
function estaBloqueado() {
  return acessoDefinido() && !modoAcesso;
}
function modoDaSessao() {
  try {
    var m = localStorage.getItem(CHAVE_SESSAO);
    return (m === 'editor' || m === 'leitor') ? m : null;
  } catch (e) { return null; }
}
function guardarModoSessao(modo) {
  try {
    if (modo) localStorage.setItem(CHAVE_SESSAO, modo);
    else localStorage.removeItem(CHAVE_SESSAO);
  } catch (e) { /* sessão indisponível: pede senha de novo */ }
}

/* SHA-256 em hex. Usa crypto.subtle quando disponível (HTTPS) e cai
   pra implementação pura em JS fora de contexto seguro. */
function sha256Hex(texto) {
  var bytes = new TextEncoder().encode(texto);
  if (window.crypto && crypto.subtle && crypto.subtle.digest) {
    return crypto.subtle.digest('SHA-256', bytes).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
    });
  }
  return Promise.resolve(sha256HexSync(texto));
}
function sha256HexSync(texto) {
  var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  var utf8 = unescape(encodeURIComponent(texto));
  var bytes = [];
  for (var i = 0; i < utf8.length; i++) bytes.push(utf8.charCodeAt(i) & 0xff);
  var bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (var j = 7; j >= 0; j--) bytes.push(Math.floor(bitLen / Math.pow(2, j * 8)) & 0xff);
  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
  for (var bloco = 0; bloco < bytes.length; bloco += 64) {
    var w = new Array(64);
    for (var t = 0; t < 16; t++) {
      w[t] = (bytes[bloco + t * 4] << 24) | (bytes[bloco + t * 4 + 1] << 16) |
             (bytes[bloco + t * 4 + 2] << 8) | bytes[bloco + t * 4 + 3];
    }
    for (var t2 = 16; t2 < 64; t2++) {
      var s0 = rotr(w[t2 - 15], 7) ^ rotr(w[t2 - 15], 18) ^ (w[t2 - 15] >>> 3);
      var s1 = rotr(w[t2 - 2], 17) ^ rotr(w[t2 - 2], 19) ^ (w[t2 - 2] >>> 10);
      w[t2] = (w[t2 - 16] + s0 + w[t2 - 7] + s1) | 0;
    }
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (var t3 = 0; t3 < 64; t3++) {
      var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      var ch = (e & f) ^ (~e & g);
      var temp1 = (h + S1 + ch + K[t3] + w[t3]) | 0;
      var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      var maj = (a & b) ^ (a & c) ^ (b & c);
      var temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    H = [(H[0] + a) | 0, (H[1] + b) | 0, (H[2] + c) | 0, (H[3] + d) | 0,
         (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + h) | 0];
  }
  return H.map(function (x) {
    return ('0000000' + (x >>> 0).toString(16)).slice(-8);
  }).join('');
}

/* Aplica o modo na tela: selo, bloqueio e controles desabilitados.
   No modo leitura, tudo que edita fica desabilitado/oculto; sobram
   navegação, sincronizar e sair. */
function aplicarPermissoes() {
  var leitor = acessoDefinido() && modoAcesso === 'leitor';
  document.body.classList.toggle('somente-leitura', leitor);
  document.body.classList.toggle('bloqueado', estaBloqueado());
  document.getElementById('selo-leitura').style.display = leitor ? '' : 'none';
  document.getElementById('tela-login').style.display = estaBloqueado() ? '' : 'none';
  if (estaBloqueado() && !pessoaLogin) atualizarEscolhaLogin();
  document.getElementById('btn-sair-config').style.display = acessoDefinido() ? '' : 'none';
  document.getElementById('acesso-status').textContent = acessoDefinido()
    ? 'Login ativo neste aparelho' + (leitor ? ' — você entrou em somente leitura.' :
        modoAcesso === 'editor' ? ' — você entrou com acesso de edição.' : '.') +
      ' Pra trocar as senhas, toque em Definir senhas e preencha as duas de novo.'
    : 'Nenhuma senha de acesso definida: o app abre direto, sem login.';
  if (leitor || estaBloqueado()) { fecharModal('modal-conexao'); fecharModal('modal-acesso'); fecharModal('modal-valor'); }
  atualizarResumoConexao();
  var permitidos = { 'btn-sync': 1, 'btn-sync2': 1, 'btn-sair-config': 1,
    'btn-sair-leitura': 1, 'btn-login': 1, 'login-senha': 1 };
  document.querySelectorAll('input, select, button').forEach(function (el) {
    var permitido = permitidos[el.id] || el.closest('#abas') || el.closest('#tela-login') ||
      el.classList.contains('btn-info') || el.closest('#modal-info') ||
      el.classList.contains('cartao-nome-btn') || el.closest('#modal-cartao-detalhes') ||
      el.classList.contains('btn-voltar') || el.classList.contains('inicio-card') ||
      el.classList.contains('ciclo-nav-btn') ||
      el.classList.contains('inicio-nubank');
    if (leitor && !permitido) {
      el.disabled = true;
      el.dataset.bloqueadoLeitura = '1';
    } else if (el.dataset.bloqueadoLeitura) {
      el.disabled = false;
      delete el.dataset.bloqueadoLeitura;
    }
  });
}

/* Tela de login em duas etapas: primeiro selecionar quem é
   (Sidney = admin/editor, Fernanda = somente leitura), depois a
   senha daquela pessoa. Se só um acesso estiver definido, vai
   direto pra senha dele, sem mostrar a escolha. */
function atualizarEscolhaLogin() {
  var temEditor = !!(estado.acesso && estado.acesso.editorHash);
  var temLeitor = !!(estado.acesso && estado.acesso.leitorHash);
  document.getElementById('btn-login-sidney').style.display = temEditor ? '' : 'none';
  document.getElementById('btn-login-fernanda').style.display = temLeitor ? '' : 'none';
  if (temEditor && !temLeitor) selecionarPessoaLogin('editor', true);
  else if (temLeitor && !temEditor) selecionarPessoaLogin('leitor', true);
  else if (!pessoaLogin) {
    document.getElementById('login-escolha').style.display = '';
    document.getElementById('login-senha-box').style.display = 'none';
  }
}
function selecionarPessoaLogin(modo, semFoco) {
  pessoaLogin = modo;
  document.getElementById('login-escolha').style.display = 'none';
  document.getElementById('login-senha-box').style.display = '';
  document.getElementById('login-pessoa-txt').textContent = modo === 'editor'
    ? 'Olá, Sidney! Digite a senha admin pra entrar.'
    : 'Olá, Fernanda! Digite sua senha pra entrar.';
  document.getElementById('login-senha').value = '';
  document.getElementById('login-erro').textContent = '';
  /* Com um acesso só, não há pra quem trocar. */
  var dois = estado.acesso && estado.acesso.editorHash && estado.acesso.leitorHash;
  document.getElementById('btn-login-voltar').style.display = dois ? '' : 'none';
  if (!semFoco) setTimeout(function () { document.getElementById('login-senha').focus(); }, 50);
}
function voltarEscolhaLogin() {
  pessoaLogin = null;
  document.getElementById('login-senha').value = '';
  document.getElementById('login-erro').textContent = '';
  atualizarEscolhaLogin();
}
function mostrarLogin() {
  modoAcesso = null;
  pessoaLogin = null;
  document.getElementById('login-senha').value = '';
  document.getElementById('login-erro').textContent = '';
  aplicarPermissoes();
  atualizarEscolhaLogin();
}
function sair() {
  pararHeartbeat();
  fecharModal('modal-conexao'); fecharModal('modal-acesso'); fecharModal('modal-valor');
  guardarModoSessao(null);
  if (typeof timerEnvioNuvem !== 'undefined') clearTimeout(timerEnvioNuvem);
  if (acessoDefinido()) mostrarLogin();
  else { modoAcesso = 'editor'; aplicarPermissoes(); }
}
function tentarLogin() {
  var senha = document.getElementById('login-senha').value;
  var erro = document.getElementById('login-erro');
  if (!pessoaLogin) { erro.textContent = 'Selecione quem é você.'; return; }
  if (!senha) { erro.textContent = 'Digite a senha.'; return; }
  sha256Hex(senha).then(function (hash) {
    /* Só a senha da pessoa selecionada entra: Sidney com a admin
       (editor), Fernanda com a de visualização (leitor). */
    var esperado = estado.acesso &&
      (pessoaLogin === 'editor' ? estado.acesso.editorHash : estado.acesso.leitorHash);
    var modo = (esperado && hash === esperado) ? pessoaLogin : null;
    if (!modo) {
      erro.textContent = 'Senha incorreta. Tente de novo.';
      document.getElementById('login-senha').value = '';
      return;
    }
    modoAcesso = modo;
    pessoaLogin = null;
    guardarModoSessao(modo);
    document.getElementById('login-senha').value = '';
    erro.textContent = '';
    verificarViradaCiclo();
    renderTudo();
    iniciarHeartbeat();
    /* Entrou: sincroniza (leitor só baixa; editor reconcilia normal). */
    if (configPreenchida()) reconciliarNuvem().then(sincronizar);
  });
}
/* Estado novo chegou (nuvem/backup): se trouxe senhas de acesso e esta
   sessão ainda não fez login, bloqueia na tela de login. É o fluxo do
   aparelho novo da Fernanda: configura, baixa, e aí entra com a senha
   de visualização. */
function verificarAcessoAposEstado() {
  if (!acessoDefinido()) {
    modoAcesso = 'editor';
    aplicarPermissoes();
  } else if (!modoDaSessao()) {
    mostrarLogin();
  } else {
    modoAcesso = modoDaSessao();
    aplicarPermissoes();
  }
}
function inicializarAcesso() {
  if (!acessoDefinido()) modoAcesso = 'editor'; /* primeiro uso: abre normal */
  else modoAcesso = modoDaSessao(); /* null = pede login */
}

document.getElementById('btn-login-sidney').addEventListener('click', function () { selecionarPessoaLogin('editor'); });
document.getElementById('btn-login-fernanda').addEventListener('click', function () { selecionarPessoaLogin('leitor'); });
document.getElementById('btn-login-voltar').addEventListener('click', voltarEscolhaLogin);
document.getElementById('btn-login').addEventListener('click', tentarLogin);
document.getElementById('login-senha').addEventListener('keydown', function (ev) {
  if (ev.key === 'Enter') tentarLogin();
});
document.getElementById('btn-sair-config').addEventListener('click', sair);
document.getElementById('btn-sair-leitura').addEventListener('click', sair);
document.getElementById('btn-definir-acesso').addEventListener('click', function () {
  if (!podeEditar()) return;
  var editor = document.getElementById('acesso-editor').value;
  var editor2 = document.getElementById('acesso-editor2').value;
  var leitor = document.getElementById('acesso-leitor').value;
  var leitor2 = document.getElementById('acesso-leitor2').value;
  var msg = document.getElementById('acesso-msg');
  if (editor.length < 4 || leitor.length < 4) {
    msg.textContent = 'Use senhas com pelo menos 4 caracteres (melhor: senhas fortes, elas protegem os dados).';
    return;
  }
  if (editor !== editor2) { msg.textContent = 'A confirmação da senha de edição não bate.'; return; }
  if (leitor !== leitor2) { msg.textContent = 'A confirmação da senha de visualização não bate.'; return; }
  if (editor === leitor) { msg.textContent = 'As duas senhas precisam ser diferentes uma da outra.'; return; }
  Promise.all([sha256Hex(editor), sha256Hex(leitor)]).then(function (hashes) {
    estado.acesso = { editorHash: hashes[0], leitorHash: hashes[1] };
    modoAcesso = 'editor';
    guardarModoSessao('editor');
    ['acesso-editor', 'acesso-editor2', 'acesso-leitor', 'acesso-leitor2'].forEach(function (id) {
      document.getElementById(id).value = '';
    });
    salvar(); /* sobe pra nuvem: o aparelho da Fernanda recebe os hashes */
    renderTudo();
    msg.textContent = 'Senhas de acesso definidas. Na próxima abertura o app pede login; ' +
      'a Fernanda entra com a senha de visualização, em somente leitura.';
  });
});


/* ---------- Popups de configuração ----------
   URL/senha do script e definição de senhas de acesso ficam atrás de
   popup: na aba Config só aparecem resumo mascarado e botão. */
function abrirModal(id) {
  if (!podeEditar() || estaBloqueado()) return; /* leitor nunca abre */
  var fundo = document.getElementById(id);
  if (!fundo) return;
  fundo.style.display = '';
  var primeiro = fundo.querySelector('input');
  if (primeiro) setTimeout(function () { primeiro.focus(); }, 50);
}
function fecharModal(id) {
  var fundo = document.getElementById(id);
  if (fundo) fundo.style.display = 'none';
}
function atualizarResumoConexao() {
  var el = document.getElementById('conexao-resumo');
  if (!el) return;
  var temUrl = !!(estado.config && estado.config.url && estado.config.url.trim());
  var temSenha = !!(estado.config && estado.config.senha);
  el.textContent = temUrl
    ? 'URL configurada •••' + (temSenha ? ' · senha definida •••' : ' · sem senha')
    : 'URL não configurada';
}
document.getElementById('btn-abrir-conexao').addEventListener('click', function () { abrirModal('modal-conexao'); });
document.getElementById('btn-abrir-acesso').addEventListener('click', function () { abrirModal('modal-acesso'); });
document.querySelectorAll('[data-fechar]').forEach(function (btn) {
  btn.addEventListener('click', function () { fecharModal(btn.dataset.fechar); });
});
['modal-conexao', 'modal-acesso', 'modal-valor'].forEach(function (id) {
  document.getElementById(id).addEventListener('click', function (ev) {
    if (ev.target === this) fecharModal(id); /* toque no fundo fecha */
  });
});
document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape') { fecharModal('modal-conexao'); fecharModal('modal-acesso'); fecharModal('modal-valor'); }
});

/* ---------- Heartbeat da conexão ("life bit") ----------
   Ping leve (GET, o doGet do script responde "ok") ao abrir após o
   login, a cada 60s com o app visível, ao voltar online e ao salvar
   a config. Nunca expõe URL/senha; não pinga bloqueado nem oculto. */
var timerHeartbeat = null;
var heartbeatEmAndamento = false;
function definirHeartbeat(classe, texto) {
  [['heartbeat-topo', 'heartbeat-topo-txt'], ['heartbeat-config', 'heartbeat-config-txt']]
    .forEach(function (par) {
      var caixa = document.getElementById(par[0]);
      var rotulo = document.getElementById(par[1]);
      if (caixa) caixa.className = caixa.id === 'heartbeat-topo'
        ? 'heartbeat ' + classe : 'heartbeat ' + classe;
      if (rotulo) rotulo.textContent = texto;
    });
}
function horaCompletaAgora() {
  var d = new Date();
  function dois(n) { return ('0' + n).slice(-2); }
  return dois(d.getHours()) + ':' + dois(d.getMinutes()) + ':' + dois(d.getSeconds());
}
function pingHeartbeat() {
  if (estaBloqueado() || document.hidden || heartbeatEmAndamento) return;
  var url = (estado.config && estado.config.url || '').trim();
  if (!url) { definirHeartbeat('sem-url', 'URL não configurada'); return; }
  heartbeatEmAndamento = true;
  definirHeartbeat('verificando', 'Verificando…');
  var opcoes = { method: 'GET', cache: 'no-store' };
  var timerTimeout = null;
  if (typeof AbortController !== 'undefined') {
    var controlador = new AbortController();
    opcoes.signal = controlador.signal;
    timerTimeout = setTimeout(function () { controlador.abort(); }, 8000);
  }
  fetch(url, opcoes).then(function (r) {
    return r.text().then(function (txt) { return { ok: r.ok, txt: txt }; });
  }).then(function (resp) {
    if (resp.ok && resp.txt.trim() === 'ok') {
      definirHeartbeat('ok', 'Conectado · sincronizado às ' + horaCompletaAgora());
      /* Heartbeat ok = sincroniza compras e estado, mostrando o status. */
      sincronizar();
      if (typeof reconciliarNuvem === 'function') reconciliarNuvem();
    } else {
      definirHeartbeat('erro', 'Sem resposta do script');
    }
  }).catch(function () {
    definirHeartbeat('erro', 'Sem resposta do script');
  }).then(function () {
    if (timerTimeout) clearTimeout(timerTimeout);
    heartbeatEmAndamento = false;
  });
}
function iniciarHeartbeat() {
  pararHeartbeat();
  if (estaBloqueado()) return;
  pingHeartbeat();
  timerHeartbeat = setInterval(pingHeartbeat, 60000);
}
function pararHeartbeat() {
  if (timerHeartbeat) { clearInterval(timerHeartbeat); timerHeartbeat = null; }
}
document.addEventListener('visibilitychange', function () {
  if (!document.hidden) pingHeartbeat(); /* voltou a ficar visível: confere já */
});

/* ---------- Salário e ciclo ----------
   Recebe dia 22; se 22 for sábado, dia 21; se domingo, dia 23. */
function payday(ano, mes) { /* mes: 0-11 */
  var d = new Date(ano, mes, 22);
  var diaSemana = d.getDay(); /* 0 domingo, 6 sábado */
  if (diaSemana === 6) d.setDate(21);
  else if (diaSemana === 0) d.setDate(23);
  return d;
}

function cicloAtual(hoje) {
  hoje = hoje || new Date();
  var inicioDia = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  var salarioMes = payday(hoje.getFullYear(), hoje.getMonth());
  var inicio, proximo;
  if (inicioDia >= salarioMes) {
    inicio = salarioMes;
    proximo = payday(hoje.getFullYear(), hoje.getMonth() + 1);
  } else {
    inicio = payday(hoje.getFullYear(), hoje.getMonth() - 1);
    proximo = salarioMes;
  }
  var diasRestantes = Math.round((proximo - inicioDia) / 86400000);
  return { inicio: inicio, proximo: proximo, diasRestantes: diasRestantes, chave: chaveData(inicio) };
}

/* Navegação de ciclos: o ciclo VISUALIZADO é só estado de tela
   (deslocamento em meses a partir do ciclo real). Não grava como
   atual, não dispara virada — virada continua só no ciclo real.
   Todas as abas renderizam o ciclo visualizado; editar nele grava
   nos mapas por ciclo (pagamentos, salário, transferência). */
var deslocamentoCiclo = 0;
function cicloVisto() {
  var atual = cicloAtual();
  if (!deslocamentoCiclo) {
    atual.deslocamento = 0;
    return atual;
  }
  var inicio = payday(atual.inicio.getFullYear(), atual.inicio.getMonth() + deslocamentoCiclo);
  var proximo = payday(inicio.getFullYear(), inicio.getMonth() + 1);
  var hoje = new Date(); hoje = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  return { inicio: inicio, proximo: proximo, chave: chaveData(inicio),
    deslocamento: deslocamentoCiclo,
    diasRestantes: Math.max(0, Math.round((proximo - hoje) / 86400000)),
    diasAteInicio: Math.max(0, Math.round((inicio - hoje) / 86400000)) };
}
function navegarCiclo(delta) {
  deslocamentoCiclo += delta;
  renderTudo();
}
function irCicloHoje() {
  deslocamentoCiclo = 0;
  renderTudo();
}
/* Snapshot do ciclo fechado (histórico), se existir. */
function snapshotDoCiclo(ciclo) {
  garantirAutomacoes(estado);
  return (estado.historicoCiclos || []).filter(function (h) { return h.chave === ciclo.chave; })[0] || null;
}
/* Ciclo passado sem nenhum dado guardado: avisa e mostra as contas
   atuais só como referência, sem inventar histórico. */
function cicloSemDados(ciclo) {
  if (snapshotDoCiclo(ciclo)) return false;
  garantirAutomacoes(estado);
  var mapas = [estado.pagosPorCiclo, estado.cartoesPagosPorCiclo,
    estado.salarioPorCiclo, estado.transferenciaFernandaPorCiclo,
    estado.valoresVariaveisPorCiclo, estado.fixasValoresPorCiclo,
    estado.cartoesValoresPorCiclo];
  for (var i = 0; i < mapas.length; i++) {
    var m = mapas[i] && mapas[i][ciclo.chave];
    if (m && (typeof m !== 'object' || Object.keys(m).length)) return false;
  }
  return !estado.compras.some(function (c) {
    var d = new Date(c.data);
    return !isNaN(d) && d >= ciclo.inicio && d < ciclo.proximo;
  });
}

function chaveData(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

var MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function fmtData(d) { return d.getDate() + ' ' + MESES[d.getMonth()]; }

function fmtValor(v, moeda) {
  var n = Number(v) || 0;
  var txt = n.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return moeda === 'BRL' ? 'R$ ' + txt : txt + ' kr';
}

/* ---------- Inputs de valor: padrão único no app inteiro ----------
   Mesmo visual (classe .input-valor), teclado numérico no iPhone
   (type=text + inputmode=decimal, pra aceitar vírgula e a formatação
   com espaço de milhar — type=number rejeitaria "1 234,56"),
   sufixo de moeda discreto e formatação ao sair do campo. */
function parseValor(txt) {
  if (typeof txt === 'number') return txt;
  var s = String(txt === null || txt === undefined ? '' : txt)
    .replace(/R\$|kr|SEK|BRL/gi, '')
    .replace(/[\s\u00A0\u202F]/g, '');
  if (!s || !/^-?[\d.,]+$/.test(s)) return NaN;
  var temVirgula = s.indexOf(',') >= 0, temPonto = s.indexOf('.') >= 0;
  if (temVirgula && temPonto) {
    /* O último separador é o decimal; o outro é milhar.
       "1.234,56" e "1,234.56" viram 1234.56. */
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (temVirgula) {
    var partes = s.split(',');
    s = partes.length > 2
      ? partes.slice(0, -1).join('') + '.' + partes[partes.length - 1]
      : s.replace(',', '.');
  } else if (temPonto && s.split('.').length > 2) {
    var p = s.split('.');
    s = p.slice(0, -1).join('') + '.' + p[p.length - 1];
  }
  return parseFloat(s);
}
function fmtValorInput(v) {
  var n = Number(v) || 0;
  return n.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .replace(/[\u00A0\u202F]/g, ' ');
}
function prepararInputValor(input, moeda, inteiro) {
  input.type = 'text';
  input.inputMode = inteiro ? 'numeric' : 'decimal';
  input.setAttribute('inputmode', input.inputMode);
  input.setAttribute('autocomplete', 'off');
  input.classList.add('input-valor');
  input.dataset.inteiro = inteiro ? '1' : '';
  var wrap = input.parentNode;
  if (!wrap || !wrap.classList || !wrap.classList.contains('campo-valor-wrap')) {
    wrap = document.createElement('span');
    wrap.className = 'campo-valor-wrap';
    if (input.parentNode) input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
  }
  var sufixo = wrap.querySelector('.campo-valor-sufixo');
  if (!sufixo) {
    sufixo = document.createElement('span');
    sufixo.className = 'campo-valor-sufixo';
    sufixo.setAttribute('aria-hidden', 'true');
    wrap.appendChild(sufixo);
  }
  sufixo.textContent = inteiro ? '' : (moeda === 'BRL' ? 'R$' : 'kr');
  sufixo.style.display = inteiro ? 'none' : '';
  input.classList.toggle('com-sufixo', !inteiro);
  if (!input.dataset.valorPreparado) {
    input.dataset.valorPreparado = '1';
    /* Formata ao sair do campo, sem atrapalhar a digitação. */
    input.addEventListener('blur', function () {
      if (!String(input.value).trim()) return;
      var v = parseValor(input.value);
      if (isNaN(v)) return;
      input.value = input.dataset.inteiro
        ? String(Math.round(v)) : fmtValorInput(v);
    });
  }
  return wrap;
}
function definirValorInput(input, v) {
  input.value = (v === '' || v === null || v === undefined) ? '' : fmtValorInput(v);
}


/* ---------- Automações de ciclo ----------
   Virada: ao abrir num ciclo novo, fecha o anterior (snapshot), avança
   parcelados e lança aporte automático das poupanças — uma vez por
   ciclo, só no aparelho editor. Leitor só vê o resultado. */
var MESES_LONGOS = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
function cicloPorChave(chave) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(chave || ''));
  if (!m) return null;
  var inicio = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  var proximo = payday(inicio.getFullYear(), inicio.getMonth() + 1);
  var atual = cicloAtual();
  return { inicio: inicio, proximo: proximo, chave: chave,
    deslocamento: (inicio.getFullYear() - atual.inicio.getFullYear()) * 12 +
      (inicio.getMonth() - atual.inicio.getMonth()),
    diasRestantes: Math.max(0, Math.round((proximo - new Date()) / 86400000)) };
}
/* Transferência pra Fernanda: valor variável por ciclo, entra no total
   do mês (fixas + cartões SEK + transferência) e a sobra recalcula
   depois dela. A sugestão por % usa a sobra ANTES da transferência. */
function transferenciaDoCiclo(ciclo) {
  garantirAutomacoes(estado);
  if (ciclo.chave in estado.transferenciaFernandaPorCiclo)
    return Math.max(0, Number(estado.transferenciaFernandaPorCiclo[ciclo.chave]) || 0);
  var snap = snapshotDoCiclo(ciclo);
  return snap ? Math.max(0, Number(snap.transferenciaFernanda) || 0) : 0;
}
function transferenciaConfirmada(ciclo) {
  garantirAutomacoes(estado);
  if (ciclo.chave in estado.transferenciaFernandaPagaPorCiclo)
    return !!estado.transferenciaFernandaPagaPorCiclo[ciclo.chave];
  var snap = snapshotDoCiclo(ciclo);
  return !!(snap && snap.transferenciaFernandaConfirmada);
}
function definirTransferencia(ciclo, valor) {
  garantirAutomacoes(estado);
  var anterior = transferenciaDoCiclo(ciclo);
  estado.transferenciaFernandaPorCiclo[ciclo.chave] = Math.max(0, Number(valor) || 0);
  /* Mudou o valor, a confirmação antiga não vale mais. */
  if (anterior !== estado.transferenciaFernandaPorCiclo[ciclo.chave])
    estado.transferenciaFernandaPagaPorCiclo[ciclo.chave] = false;
}
function moedaFixa(f) { return f && f.moeda === 'BRL' ? 'BRL' : 'SEK'; }
function totaisGeraisCiclo(ciclo) {
  var pagos = (estado.pagosPorCiclo && estado.pagosPorCiclo[ciclo.chave]) || {};
  var totalFixas = 0, fixasPagas = 0, totalFixasBrl = 0, fixasBrlPagas = 0;
  estado.fixas.forEach(function (f) {
    if (!devidoNesteCiclo(f, ciclo)) return;
    var v = valorNoCiclo(f, ciclo);
    if (moedaFixa(f) === 'BRL') {
      totalFixasBrl += v;
      if (pagos[f.id]) fixasBrlPagas += v;
    } else {
      totalFixas += v;
      if (pagos[f.id]) fixasPagas += v;
    }
  });
  var tc = totaisCartoes(ciclo);
  var porSetor = {};
  estado.compras.forEach(function (c) {
    var d = new Date(c.data);
    if (isNaN(d) || d < ciclo.inicio || d >= ciclo.proximo) return;
    if (c.moeda === 'BRL') return; /* Nubank fora das contas */
    if (ehHistorico(c) && !c.setor) return;
    var chave = c.setor || 'Sem setor';
    porSetor[chave] = (porSetor[chave] || 0) + (Number(c.valor) || 0);
  });
  var transferencia = transferenciaDoCiclo(ciclo);
  var transferenciaPaga = transferenciaConfirmada(ciclo) ? transferencia : 0;
  /* Passado com snapshot: os totais fechados mandam (valores de hoje
     podem ter mudado). O falta-pagar continua dinâmico: confirmar um
     pagamento no ciclo passado reduz o que falta. */
  var snap = (ciclo.deslocamento || 0) < 0 ? snapshotDoCiclo(ciclo) : null;
  if (snap) {
    var pagoDyn = fixasPagas + tc.sekPago + transferenciaPaga;
    var totalSnap = Number(snap.totalMes) || 0;
    return { totalFixas: Number(snap.totalFixas) || 0, fixasPagas: fixasPagas,
      totalFixasBrl: snap.totalFixasBrl !== undefined ? Number(snap.totalFixasBrl) || 0 : totalFixasBrl,
      fixasBrlPagas: fixasBrlPagas,
      totalCartoes: Number(snap.totalCartoes) || 0, cartoesPagos: tc.sekPago,
      cartoesEstimada: false,
      transferencia: transferencia, transferenciaPaga: transferenciaPaga,
      totalMes: totalSnap,
      faltaPagar: Math.min(totalSnap, Math.max(0, totalSnap - pagoDyn)),
      porSetor: snap.porSetor || porSetor, snapshot: true };
  }
  return { totalFixas: totalFixas, fixasPagas: fixasPagas,
    totalFixasBrl: totalFixasBrl, fixasBrlPagas: fixasBrlPagas,
    totalCartoes: tc.sek, cartoesPagos: tc.sekPago, cartoesEstimada: tc.sekEstimada,
    transferencia: transferencia, transferenciaPaga: transferenciaPaga,
    totalMes: totalFixas + tc.sek + transferencia,
    faltaPagar: (totalFixas - fixasPagas) + (tc.sek - tc.sekPago) + (transferencia - transferenciaPaga),
    porSetor: porSetor };
}
function mostrarAvisoCiclo(txt) {
  var el = document.getElementById('aviso-ciclo');
  if (!el) return;
  el.textContent = txt;
  el.style.display = '';
}
function verificarViradaCiclo() {
  garantirAutomacoes(estado);
  if (estaBloqueado() || !podeEditar()) return false; /* leitor nunca grava */
  var atual = cicloAtual();
  if (!estado.ultimoCicloVisto) {
    /* Primeiro registro (ou estado importado antigo): só anota o ciclo
       atual, sem fechar nada — virada só com ciclo anterior registrado. */
    estado.ultimoCicloVisto = atual.chave;
    persistir();
    return false;
  }
  if (estado.ultimoCicloVisto === atual.chave) return false;
  var anterior = cicloPorChave(estado.ultimoCicloVisto);
  if (!anterior || anterior.inicio >= atual.inicio) {
    estado.ultimoCicloVisto = atual.chave;
    persistir();
    return false;
  }
  var ciclosPassados = Math.max(1,
    (atual.inicio.getFullYear() - anterior.inicio.getFullYear()) * 12 +
    (atual.inicio.getMonth() - anterior.inicio.getMonth()));
  /* Snapshot do ciclo que fechou (idempotente por chave). Cada ciclo é
     independente: a sobra fica só como histórico, sem somar no seguinte. */
  var tAnterior = totaisGeraisCiclo(anterior);
  var snapAnterior = estado.historicoCiclos.filter(function (h) { return h.chave === anterior.chave; })[0];
  if (!snapAnterior) {
    snapAnterior = { chave: anterior.chave,
      rotulo: MESES_LONGOS[anterior.inicio.getMonth()] + '/' + anterior.inicio.getFullYear(),
      totalFixas: tAnterior.totalFixas, totalFixasBrl: tAnterior.totalFixasBrl,
      totalCartoes: tAnterior.totalCartoes, totalMes: tAnterior.totalMes,
      transferenciaFernanda: tAnterior.transferencia,
      transferenciaFernandaConfirmada: transferenciaConfirmada(anterior),
      faltaPagar: tAnterior.faltaPagar, porSetor: tAnterior.porSetor, fechadoEm: new Date().toISOString() };
    estado.historicoCiclos.push(snapAnterior);
    estado.historicoCiclos.sort(function (a, b) { return a.chave < b.chave ? -1 : 1; });
  }
  var salarioAnterior = salarioDoCiclo(anterior);
  if (salarioAnterior) {
    snapAnterior.salario = salarioAnterior;
    snapAnterior.sobraCiclo = salarioAnterior - (Number(snapAnterior.totalMes) || 0);
  }
  if (snapAnterior.transferenciaFernanda === undefined)
    snapAnterior.transferenciaFernanda = transferenciaDoCiclo(anterior);
  if (snapAnterior.transferenciaFernandaConfirmada === undefined)
    snapAnterior.transferenciaFernandaConfirmada = transferenciaConfirmada(anterior);
  delete snapAnterior.saldoAnterior; delete snapAnterior.saldo; delete snapAnterior.deficit;
  /* Parcelados avançam uma parcela por ciclo passado, sem passar do total. */
  garantirParcelados();
  var avancaram = [];
  estado.parcelados.forEach(function (parc) {
    if (parc.parcelaAtual < parc.parcelaTotal) {
      parc.parcelaAtual = Math.min(parc.parcelaTotal, parc.parcelaAtual + ciclosPassados);
      avancaram.push(parc.nome + ' ' + parc.parcelaAtual + '/' + parc.parcelaTotal);
    }
  });
  /* Aporte automático: uma vez por ciclo, por meta. */
  var aportes = [];
  (estado.poupancas || []).forEach(function (poup) {
    var aporte = Number(poup.aporteMensal) || 0;
    if (aporte > 0 && poup.ultimoAporteCiclo !== atual.chave) {
      poup.guardado = (Number(poup.guardado) || 0) + aporte * ciclosPassados;
      poup.ultimoAporteCiclo = atual.chave;
      aportes.push(poup.nome + ' +' + fmtValor(aporte * ciclosPassados, 'SEK'));
    }
  });
  estado.ultimoCicloVisto = atual.chave;
  salvar();
  var aviso = 'Ciclo novo: ' + MESES_LONGOS[atual.inicio.getMonth()] + ' — anterior fechado.';
  if (avancaram.length) aviso += ' Parcelados: ' + avancaram.join(', ') + '.';
  if (aportes.length) aviso += ' Aporte automático: ' + aportes.join(', ') + '.';
  mostrarAvisoCiclo(aviso);
  return true;
}
/* Previsão até o próximo salário: falta pagar + ritmo diário de compras
   reais em SEK do ciclo × dias restantes. É estimativa, não promessa. */
function previsaoMes(ciclo, faltaPagar) {
  if ((ciclo.deslocamento || 0) !== 0)
    return { valor: faltaPagar, mediaDiaria: 0, comprasReais: 0, diasPassados: 0 };
  var hoje = new Date();
  hoje = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  var diasPassados = Math.max(1, Math.round((hoje - ciclo.inicio) / 86400000) + 1);
  var comprasReais = 0;
  estado.compras.forEach(function (c) {
    if (ehHistorico(c) || c.moeda === 'BRL') return;
    var d = new Date(c.data);
    if (!isNaN(d) && d >= ciclo.inicio && d < ciclo.proximo) comprasReais += Number(c.valor) || 0;
  });
  var mediaDiaria = comprasReais / diasPassados;
  return { valor: faltaPagar + mediaDiaria * ciclo.diasRestantes,
    mediaDiaria: mediaDiaria, comprasReais: comprasReais, diasPassados: diasPassados };
}

/* ---------- Topo ---------- */
function renderTopo() {
  var c = cicloVisto();
  var meses = MESES_LONGOS;
  var titulo = 'Ciclo de ' + meses[c.inicio.getMonth()] +
    (c.inicio.getFullYear() !== new Date().getFullYear() ? '/' + c.inicio.getFullYear() : '');
  var detalhe;
  if (!c.deslocamento) {
    detalhe = fmtData(c.inicio) + ' → ' + fmtData(c.proximo) +
      ' · próximo salário em <strong>' + c.diasRestantes +
      (c.diasRestantes === 1 ? ' dia' : ' dias') + '</strong>';
  } else if (c.deslocamento < 0) {
    detalhe = fmtData(c.inicio) + ' → ' + fmtData(c.proximo) + ' · ciclo anterior';
    if (cicloSemDados(c))
      detalhe += '<div class="ciclo-aviso">Sem dados registrados neste ciclo — mostrando as contas atuais como referência.</div>';
  } else {
    detalhe = fmtData(c.inicio) + ' → ' + fmtData(c.proximo) +
      ' · <strong>ciclo futuro — projeção</strong> com as contas atuais';
  }
  document.getElementById('ciclo-info').innerHTML =
    '<div class="ciclo-titulo">' + titulo + '</div>' +
    '<div class="ciclo-datas">' + detalhe + '</div>';
  var btnHoje = document.getElementById('btn-ciclo-hoje');
  if (btnHoje) btnHoje.style.display = c.deslocamento ? '' : 'none';
  return c;
}

/* ---------- Aba Fixas ---------- */
function pagosDoCiclo(chave) {
  if (!estado.pagosPorCiclo[chave]) estado.pagosPorCiclo[chave] = {};
  return estado.pagosPorCiclo[chave];
}

/* Trimestral: cobra no mês âncora e a cada 3 meses (ex.: dez, mar, jun, set).
   O ciclo é identificado pelo salário que o abre; a conta entra no ciclo
   cujo período contém o vencimento daquele mês. Simplificação: usa o mês
   do início do ciclo + 1 quando o vencimento é no começo do mês seguinte. */
function devidoNesteCiclo(f, ciclo) {
  if (f.inicioCiclo && ciclo.chave < f.inicioCiclo) return false;
  if (f.frequencia !== 'trimestral') return true;
  var mes = ciclo.inicio.getMonth();
  /* vencimento dia 1-21 cai no mês seguinte ao início do ciclo */
  if (f.vencimento && f.vencimento <= 21) mes = (mes + 1) % 12;
  var ancora = (f.mesAncora === undefined ? 11 : f.mesAncora);
  return ((mes - ancora) % 3 + 3) % 3 === 0;
}
function proximaCobrancaTxt(f, ciclo) {
  var meses = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
  var d = new Date(ciclo.inicio.getFullYear(), ciclo.inicio.getMonth(), 1);
  for (var i = 1; i <= 3; i++) {
    var t = new Date(d.getFullYear(), d.getMonth() + i, 1);
    var fake = { inicio: new Date(t.getFullYear(), t.getMonth() - (f.vencimento && f.vencimento <= 21 ? 1 : 0), 22) };
    if (devidoNesteCiclo(f, fake)) return meses[t.getMonth()];
  }
  return '';
}
/* Variável: perto do vencimento (5 dias antes até pagar) pede o valor do mês. */
function precisaInformarValor(f, ciclo, pagos) {
  if ((ciclo.deslocamento || 0) !== 0) return false; /* aviso só no ciclo atual */
  if (!f.variavel || pagos[f.id]) return false;
  var informados = estado.valoresVariaveisPorCiclo[ciclo.chave] || {};
  if (informados[f.id] !== undefined) return false;
  if (!f.vencimento) return true;
  var hoje = new Date(); hoje = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  var venc = new Date(hoje.getFullYear(), hoje.getMonth(), f.vencimento);
  if (venc < ciclo.inicio) venc = new Date(hoje.getFullYear(), hoje.getMonth() + 1, f.vencimento);
  var dias = Math.round((venc - hoje) / 86400000);
  return dias <= 5;
}
/* Valor da fixa independente por ciclo: variável informado manda;
   depois o valor gravado naquele ciclo; sem valor próprio, o global
   é só a referência inicial (projeção). Editar grava só no ciclo. */
function valorNoCiclo(f, ciclo) {
  garantirAutomacoes(estado);
  var informados = (estado.valoresVariaveisPorCiclo || {})[ciclo.chave] || {};
  if (informados[f.id] !== undefined) return Number(informados[f.id]) || 0;
  var doCiclo = estado.fixasValoresPorCiclo[ciclo.chave] || {};
  return doCiclo[f.id] !== undefined
    ? (Number(doCiclo[f.id]) || 0) : (Number(f.valor) || 0);
}

var ICONES_ITENS = {
  'aluguel': 'data:image/webp;base64,UklGRs4DAABXRUJQVlA4IMIDAAAQEwCdASpgAGAAPrFQoE2nJCKiI5QM+OAWCWMAxEVm++j9lyLJjnQT2fqaKc+TBcTQU8HR60mXpP7j22teQ1FnY9jaVWPOzifuGGdy0DdQ1S61COcvD/J/d+DJsBrupp8lEhNUnOXQGSeHZBxZy/kHDArKTvl6TCZHNwk5JYrJUHqeYRQnCyUCvz3VjDajiclj3pwwavQ9MACJnMA0AIUpwAD++U8/gSVqvwWxhjMziEx/R4fC7UzjWJHvd1f77Dy3L3eYqvk4XajmdTzAOwQHx84dNL0Ubc0t+WqZIL/ZdGbnbkYyi012IokVNlRBO0jmRYMe48nH6Q8mK/3QtHuNJBuvEdOh6/VFJ5FfEwZ+GIoBbNsjqQIQKZ+G0nvHNJroLqMA0+pDnAsBrbIrBNDEhwc5pCoZDTyOFVmwzRGhOPfwUJMSa8BKnYH2kbHQg//4kDmblwaPUz5BgMghpyEKsJfb5y96nwIpCnogthRwLI2l6+QCmb1eYoEirMMiblnaihdiH3egQvqV5134dBgaYUroBb3T+YMWWPx28YNaC4sst4zSR23SSX3v9wbWNjwno3Cr3eBgTplmo/LZGGzoHqs2bA6Aiq6kxvHL3zmLQWmVS0e7kPMrM23i5d6X7/iOox0JK+dYPsW6mxTWOPqFxb5tT422FGI3T32hvQF+jtSTFlLiKcOyAD0T1ArMK8zNzuTLXSt7ZSiKKXobTfvn3Zy/9Z5wgZwHhWt1yyeC5OsOTroH+4lLCHQ6mrr49EwkOVrZMk+zSKVSTuEGLiZ5YZQ3Q0mshNEuCcuv1zMrVmxvbmzTnrYaDib6pqV4bB96F9oMCbw1FWMN5JU5dGQB6fexFf3nPTV/7ttAEelLwTi4u9b/bWT5rFRADsti7CJ+gc49dWoWCTtUDW1epii65LEYUNQgkAQtKsKYgND14zEIqIUDS82W6P6HN6/VpvlM4rRgQPfzRMqMsbr6yV8sRF27FAspf9fY0EeNpCl4c7tGngQ1bg1WVKwfOtuAmk03bjEK37CwH8R5B+7ZPfHF8p6g4LC85F4q9veNTwRFBePi2Qih0jnTBmv918xW/T/pOcqVQ+pbjkOivUP4/18H4kxa9S0v6GHQPP/J6ODcKGDdenG+s0O2sHBqjGpQ2iMazExn2s1bLaJadh4BhZwW2I5avZWY30bz0r5BUpKgWXOIx9ObXXqYHX2nWBmhbOEETfVCf3CyRLSm17d8Hj70NXAG/AGiitZOZzejgBlPp9/urg2wEKCthrdwMX1Q5IAAAA==',
  'eletricidade': 'data:image/webp;base64,UklGRq4DAABXRUJQVlA4IKIDAAAQEwCdASpgAGAAPrFWoE0nJKMiI5gM+OAWCWMAyMzQQJj++lXCcjxxmehHMz/yQ/WBePREhOYKB4z+URq4o6tlQWqXiJHM2WHqzrWg5SV5F3eLGQRN+jGpwe1qjGQjslmf6xsJcPUKAiRKh7TshvU5LRkfvz0a+8J/A9h/XYgfKxEXgE1R3EXQWhbpmCBnAZq20gDlVpgmfJ8ltOAV1y4gAAD++WcfqyIGcpQ54k8HTsu/2GLdA2bAY9ROKmB291UlIpp9EO0NLWRqNiIlB8mArZzvgd+1juhJFuF2CHDDTXoQr5m05dpR3urxOA6NnvBp/Eqcu3LqDUBGGv+bQQ4eGJDQljxvPO4IjE3KZLNwDQvzRsdPFr9JWTvo/7pmQEXQ4/DyJ8iUR4pwVxQFUDT3CgiYNPUJXighm+DDkcvoERQiFbuoCSNXSrknRLR78tjsKkTT/a6nEOkJxQ2QgW6ZJk27aO1qyHv8wY8Z+hIFfMooDSnTpwfwucZsau9KiVHx00O+yK921OnAMt5gmwdj8BHsI80XLBdnR5BBZaQ37Ns2xV3TGt+UlSh9Lb+OBCcr7IZlO7yD5TdI9fqT0Q1MSDlTouDnpT2LCyGpSoFJuvnel30DeX8YduE+9D2zyO9t2ZjNXkoS25bW8kwVGpvyuYd9GFInC1g51dA+JdZB5aXrLf9t3eSnNzoDSNeOY9NzWKeimdEVRMDR0jBqkhoME4TLapwWARhfeqYdlnlyY9LQODPceTyO+sfq4twYdIjPqetPA/EA8/3MhuSB+4URlITGVghft4T9TQFz6tsdVAO5iJjntycP4toDG69louIQGesj+r8D1loU8a+moEPBiCvZ6cYB/jM5CbWhcuXGD/nm5AOHBvOeYDOFq/5a/JOUFbdILT2paSpP2PXmhbrxwCl8n44CAhFJ8hmMYCNkUqCtG/uXXj1q4A+g5oFp2i3F1ARU5ZbUam+ZiHoQTGITT+z5xU1E6Mg9r4dfZ0hkkhCBeuxGKn6d0Wh4haB+j048b+jMorZxrQITItcmhhMtKY/RW0kQd7OMQVTOuTyMAEAR1scDqqQ1CnhbU+zv/1C2b9Ws/y/pjUaLpAgt/8oFpG0XbPbflyUWVpiCfo3GMYnvbfZIpF5yn8vtXda4gVIHGH3uNEBxStolAouON04OUcvKJ6xCcRwso98cFqzi3D1biTR08i/lRukMPDSMGzhOaSaQXdtOl4fNsDNstLAAAAA=',
  'leasing': 'data:image/webp;base64,UklGRrQDAABXRUJQVlA4IKgDAADwEgCdASpgAGAAPrFWoU6nJKKiIcvA4BYJYwDMjKpE1aliMJTPOIfTotB/tKpS3vzdet1+DGJ+O/PX8j55l6QnxWaCZPrGmJiIKGu0qLIu/4YMwmcftaTcU2CykJtAecibeqbgd7HmrDyZK3vwwujl6Cocx5/6S69HR//uip6cYQTeU1gIPr8QWEKm4bSpPzLeRQZ7KlTvCWUdVnNt0qAAAP76aKvOzZn8qYAzJCJlgLIrDuYWyorm69oAIkDOXHo82C8rP2IbzykDGHot/UH9AGOK3QJm2VDoN7N2vL4ZX3RGpZ+7zmf0nh331hRSQCaer0AlX7cZn2gbTwGVbLc9ypdPAAaeG3ksbBGnKzUJX1g7il5WJQrLvAxlpZa/iAmQVkQkCbzprkvIA9b6uy3LkWY1ARF5aqJ+muzUQ3OGd9NeKpO2y55KNJYFNlBa7ef3BCzepVIlVMv8oBv1cJiZhlN+25cpU/kRvCDfjWrOJCCJ9ku3gJodL3KyD4nFBfcGL0z4sc8/Wa1hD+zF6Di0gU5euUt+/lvjbAf99EYISyWNUyHXzqaKMlQ4rKY9OnNyj7fCLEBtrWPUzNQdFjCPVm8M5I5XPSuxsi0f0b8WpF5o99K1AHRqHEYb6AW4G9lecPkVMNBhhkKWk1k37J99u8o2bBcsG0XRDQ79XOCVCRP8LX+CxylxvREgPF/Nxx601JGOkPTNj6yBK06wadic1hzgxqutBQel7rVDVSsz0DnJspxhsv/UpEqMVC2Qqedwq7k01/oqss+1zTWxD5EhQ0Rk8AyTrNkkFj/L325dN8mFOiP26B5/FlMdwr75uLjoay/KxF3Ox/OZ0P1n3w6agkrLIEGoxRM8hfkLEv/cH8KivP4b5S4fSK/UmFL7yjLU1m5oza7kiZwzkMifaUaGYCxTYak8jyy4SZaMMSMY1byJ/Xp+f2CQdpCtXKg8N25qSzUfBHVWmKpzuPaircJqg3XH7J0CFuffKaGRxGP+i5gSLEHuHmyrEE3MhYO7lAW8DrJmxr6T60SbWygvfYnDQwFnSe5fJVg40q6TzEbqi2e5c0qcislUzU1cJsVIZdtiIa5Lc0qjIQdYzPMxInH+WoFNcTqLffpz1AtfyV6hmhIziKTf0Z9YO8ENABr/MwkpqSgNmQdylm5A/jpE257c/xnsDE66xd3uCvmzdZXYYJ6bVfQsYuAEbfWNC9V0cZG9dnmVVrx9zjsMdfJJBmIC0qAkiXFAAAA=',
  'celular': 'data:image/webp;base64,UklGRiwDAABXRUJQVlA4ICADAABQEQCdASpgAGAAPp1CmUmlpCKhN/XtULATiWM/nR8tGr0fp7/8Q1FLg/0lge74vpRvLEokjY0Q8hHsf87YLR38f29+F8OKwYhJreHf5zb0vnwME2rGWgx5lt6QIdEj+Z5Jn+x0Iz0LxcXjK9Xzarn1mg/JixG63PHVIDBhz75uhCMtxmpYPSvB4qQQ2quFnSboAAAA/vkEZ51dV3ZFYuFrl3nifCXQbZLrTGiV/f3/H5ItHWdhKmh0rVtnSRu/ByUZxDgcNxn42rrElxn/8v/5f92fFC6eSGeCxH9JmQdYerp4uX0TG8W+/+B7aV1vWiRbZtTxBCev0PTRk1jZzWui2N8Pq7XaUcT9JXbydfEsco/WQLTTs7lweIbzV0Sv7izafy2Bk50f/P/v6TJR1KbIDFwf3Uv22g6ZNVeyxGXO0vhkDo1Tt/+B9Dk09niU/xrY8xpvf+wSPfHK3p3CP6Hls53s3++E+K+Co6nCI68Mi8ZIGud9hInM3G+gfqtoIZHoQR0fpw7eDeQmdt4kcKMsL2VrBaYkBDVOpIberH509fvl18LfHoJXtzoK4FgWm82QJiX/er8zUBxKfisDqaLhGy0pXgBXTagkfmcOr4X/9mSTYFHyx6aKx2JIk+IiDVXASZYDAj8w6lZ94aeIlDkiTZkId/fW3tz5XWh2UwU8SCm7K3zhHjyMaoDU597IRaM6/r5dZHOdt6okP+niGifh5+4CQRvRmp47FX6+TzKP+DscpCbCfUyKFvzHebLO7PMRkXzV44SfSMlh6P6FmqDPjbNkyMbuiJrtPwc7fy5+/drYMxNN2NHY/x/f1sgpRIASrMNmUayD6nwRTb6aNr/r6czi+j/iyAov8jN+nvQpyLg/5H/KAPiSy/pEX+cu5ObsklCthHTb/S5QbGlzuOSz4a+rGMF7ak/6cXn7ag9WDzWXu5FTfFbS618O+gSmBzZfwMNxLg5cWpIhqQFDObAmoyUSESOTBpEaslKffA64vGVZomzgOpAtmKoa4H4EC92nu1GtmfeFtfiI6caDVnmcDkIk4/4/I2pNCEowB9KwAA==',
  'internet': 'data:image/webp;base64,UklGRnIEAABXRUJQVlA4IGYEAABwFQCdASpgAGAAPrFWok6nJCKiIcog4BYJYwEGAYWvvRPKFCsN+AKngti+n8SGnImf/sB6M/qb0b0R5lNC2IFJe6qXqUNf9iME1OuQ/Zdf55Z0khnt9VAkCWGaVviK0/3KI0ZUpoGAEA1p3IJWjXqL+6v1XcG1yisKoUaYIiGyEIvASav0Jn0QmY8pr9frn5ScsG/jvCoYHsWzmKMseh/mAW92dvQB9LhVJU3JUzXXyYRjWwAA/v2ZkFl5tMqUL8CWiusXB2Gb3FO0S1xl8pd+oyso04Po3qjQ7qZD2pqfPglWeYB2moD0b304D3rN71GZzh5ffvY2V/b+r7DcZujyBeX5LN8n9eRJSJak1f6+70YkHszW/88ar1ftBfHFaisJgj5VEG0MhiaHydo1oco9AMs6WFHTyU2CuhHd8Oq2Ibdii8PnRNRYFlrIVH2gcXzd3Og4G+3F9/dtv9mwBnHKUBULR7kMIN19d6s2o5s6mqdSPVndFhDysfh6Fk+htnERd/gsEx/AWxLP76Y4ZHIz509EYGQtNdkMSoiNqVVDTFO/tnUzUUVq7lxnN81/JRgvJfCMMoQlKWqqXxYpPk9G2ZFZ3ngYFqXPEktGd2lcl8rwcTLXLqUsMC/O9cOl/xwt8vOb8SodcQIakvx9dwqGGjydiCh2lzMW+cT1wdzkEbE6BgTVzSjdO2M7eLxJYvqWT2hbZTiBVQ7XzXxsPtqiBsAsQ6wpJjHf7QdBuR3qYSPLMxjXwVlsWuRz6FXzhtl75rvfliMxafbyxUTAxc/VN17667XFwHrmJ+3G8Uy3rxwTdGefv5gTPOHTfuuA57OB5E+LimgFT+To2iWQ0X5R14IIf35J3Suc5SKc7qQ3ZRTRk/OSeP32F/ArPD3DZ1xcI+rqReu4fS4jv9PbR72/ohn8yj3tgumvJK/glT3pQv9ZSYvlbfw8zzy4XpMJyhJkVkGRQ8WQmiAOkbMhqoBLQYbBP9lsW1WCflILrLeBw9Ix9BWj1tDijkCAX8cXICLuYXCgbgXOKPuoUTiQjRiORMY8bsr5me5IKRDnHlipoL44cDjTmtz834zLan0lZxfp8G5J6zO52vsSVEPLy+EFTXeT8wpjXr2m2foHUBzdvknDLLHpokPBPJZSyb9vcLQLz+duS0Bit3K/jITad4Uts2EMj/bFczoCtJfp01vB5/CltOETo0lvTK+wSDAqN0qm6wt3Vrc+LAUB0qMsf/QzORAGiAM8ggY/TLzc6v7cO2PmjYLD6g5vfIWQoAz7T3pfqNDCRME/8tfv/B6NH/Ell7DdsOYeijMbw+7VtQitiV7O+aBvzyE3RkgByTbqBibxf2jHThUqF4W0gk/9JmL1e0F9RdE4zyKfg4CXlB40NTM41dYqKLqcUMCRk3hr7U5U+kShnwKEbY3MCr842eo2tpaenAy65EQOMMjWHrnDorhL+NMen02Y/YcUFRNxOFd6s598WdAjAh/SEIcz3IR/X2MwAAAA',
  'seguro-imovel': 'data:image/webp;base64,UklGRpgEAABXRUJQVlA4IIwEAABwFgCdASpgAGAAPrFUoE4nJKKiJXVZ4OAWCWMAxYSER8H1/8+BzlwbP/XIi1vHv6Geh16m9g/9bEefwFEeU5pXsNWlqXMibYrU3Re5YE1jy7J77XpquEh/lCiCX+KsnAs2mvM0aAVljPCXspwJ9xUQEZJspDm/RtRGcwHiwj28dZUjJ8a9TrL7PN7E0mVkQSRWaAMUyL6Jpm+14tMhGXmay/DEPNCO9qM4NB/lhjrCzBLBkAKkNb/MVtSbgAD+/dqZWYB0/eyI+zz3VG1urDyK0kFvAiCwdK1etJCcHl08BBQ115bpU5LFdUiPSOT1X6BBSh0eMOGgRjTUJRma3IhJG/2cdZgEzbzH/MmTcPfPTn9qLA4K4uVnmZkMtGp3Ky4BrJ7ltVkuoDrG2mEf8Ul2sSxCxhB5VgIiDkm244r7vnFDZDfYS/YyxMAtDtyEY/ZzZbGKAr2eRUvKYAFsogu45ZiTyb3x0MjmlE49VQBt58jvTtGqF7Jn/KX9VbhZy2RvebdWrHTenYAc7lQQ8tRogiMHBggJp17CABvVwzRiHLm480HrDBEy5MgQxgFTYhcMUv2c3pHSMle9NecCTGrwea5JI8mE2UHa+OEhPabmo0BlR1VmZ16+2htLAPqdSUXgwWUz0he/KHw5LZfSzOtaDE5y5VFfKUvbOAxv9mpeWxLftpt7XV5aQ+DyAz6dMb7aeRLYs7v4UaPYq1t88X+HuG+hSCCbde6Lw9bfqMtQoHwmgN8gCC1YjisttWDKiVqpF3eSx3lMDzdSbIJ7tsWyFVUJFnFAge54Ug7xkbiyp/0JsKcPqcJjNNU58NS4HkmCVkXKWz/3nNHg0XxHlcGp+IdmAIcWf/bxUOnZQfhV63JC/AlVY11qBvbV+uAxOvXT8aIwV74fzoRfiBRUsOLlXZwpSmHz3zlsVq9qE660+rrBMgaMFVR4JHEwlGn+CMEvS2KfTgXprTbGkbNUO+QtekX4rzKjgl85zPj+4pGUJYqfZMH4EQ1XDCkQsI3ZvvvcKb83lERILcmOGqWfm94A3DV2SkGOITj9fPmgY4D6ZIRUa2UOCX8bRNeZe7z7OX4PDmRzEySQlJz/OZk/WIQLJccmH3crCYHC/cz+FYDgX3W9mNHeTWoRbb/74tqQpg09HIhrR/45ctDJspQxfObaAnfR54J7dphl133iH/UrCec/ejLcA+GoTfyrHbjpkQZ6+6PtOx+VFw8T3LFE6P6rm3rJ6gCMg7VqkMBB0JNA+l9Tx/Aw3Fa7jRlkXAG7UbvK6n9BqDPumcJoMcEkgYGvLJU54Xud5YLHRqEt1SIzAszJFJKflWHMZJ7wMRjZNb1+yK9WMZ3/mqBdA1eKVKO2uJwmwvBuQMnQHIUaX8AesPTU5ixDpGagm3QwCwhN76fOnNTC5QLvTCH9gu8zZDmhtQwHs2V5RBGQG5KnBCzVuXlLF3659QKX/sjPWahpGkXYEscf2/gCcnrDgMB9JLUIfL/8Zj3zU+dxqnz6g6mRnIb3douWurdSpZTLgusoLiGcFqCcTAFctBGnYAA=',
  'ravena': 'data:image/webp;base64,UklGRgoEAABXRUJQVlA4IP4DAAAQFACdASpgAGAAPrFQoEynJKMiJHM96OAWCWMAyQizxaT5FYqPSEuuKHT6zQPKR9Wmmis3lMu0I2gkmZBYYhIuPvhhS6ibZoxOUFkW86noHt9kQsX8sKdhNbvTNK7gNIDVxM8NdrzC0eMZgwYbhYLFwTWEZeLuGX3OsKL/2Q5R1A9kFatTQl7tvsRKnl0edQHEwTyreLweSBv+pl9MBEweTlFsItOsbLYAAP75Zx7Ze9VCNwrdY3HRzUqpmnV+NE//8k1quaGysd5ySsVa3pLO48/AOl5PZmjLjcpCmW1YJi1na63Tgjkp7BavIuZKOq7nekflRCEjWlmU5vYwkcE5H3WwaRxJpHm9DzqPMHkvpeRZuzRFey7o6RjQ9eAYu/VaXFnUJIkIS3HHFO5K9ylX7iNd/BNbDB6CumVuNDwEXeWFNb0ixBjtyV9NoMWY+D79Kvz+SqTKkV69Iviju6NoShRTYedqogvucUIG0FkBKp+2JuLEOkTLFp8sUOf5qgkwmmFpH4b2yPn8ULzLHt2mNcxwBGYB+xxwQ6IMb/Oy9b7qIfI0sAweI9TWmSKhM41wWw8AgttNUrm8OvVN941sb1VFiuRQLerPm3LB3bau1UOvU/P2+VniRYAyPH0+tjXlnZQ8w71S0j9UUWTRp+PauEPytiJ/Mhn1dQ7nd0BHJH+FbcmDO0ghx9IAWW9e7OMvmI5LRBVYqJRX5G23DtEo+lIg0qnRA6vVG6z6UWfHba3c67FejVRj6nsMlIrLhOkgf07+J8sZ2G+VWEjEJUhVTDHEbQZueIIgqOC2JV9IEcx0ycsvLRgLNQHr/P8+O1SetfbM5D7avLgSV/GE6S1K9+F174ExhGEfNd1q2DvologTH35aeOnfK+8QoFwfm1yL+X+nShYD/ppLeC6gTvI5Sdnjf80/LOv+xR1IJCVDUbtIgp3/WD8KcKbDLFBLCpf/dksyKg0xyOvHC+iJizGhdaaMgYfuZcacshNAbTLKx+WM6R7hT++854loPeQ2XC0GVuP/YA1GYp7BIbcKd/mcxEhbWL/U65JidyuJJ9wIKo9cRI6CEYo+KHC8yRq2EP/iLFL/6ZK+1xz9TdrtYwFEeGJDaus+S+tYrx5H/Ed287eOJsWOJES9HCSx5nHCmMz8EC1aeyd7UGT7mQ/JDHx+/QyTfHoXuMOpFTYMfxTCSerINqVH7SqzQbg1uRACBMsJdhx633D75LraHUQVzGyi6ejhLoBYgsztgAbMlO0UPU9gOkrBuchkacykrM8pSXxfeF0kbWW09ESLkkkZwfTX39q/PdBCnOJUAYmm+0VEti9ZFBevx2HHHnC6iWQgMzvgPjJu0k75752TGtQAAA==',
  'academia': 'data:image/webp;base64,UklGRqQDAABXRUJQVlA4IJgDAABQEgCdASpgAGAAPrFEnkmnI6ahLjQOYOAWCWMAwJjsyAjvjikuNrTotIDWfwhz43EmhKMx+So3SvGoxEk9mkRam0Ab+/5Wn/nF5ODoJ7OyuDgEMDOyWRUQ7avScWxj7hOoUJl9DzzXAMp5m2dtdiWqZ5OjP8z9NVWSjRLXcFedHqwNrG3/0tF+f2Awx3d85bk0wDRXB3c9QSMKQAD++9moT3J5wDDGFiSK9qeq5YJTvVkVWe+XbR8sRKX9xgMrWzv7FFedznDCUXaujG+HjMZ9oS/dwms+AleD2JRfTUIv3dtCDa9FKYOYzxW/QtbtVctxosYW4QtHDONvvC6JMkXcuvggul7H9Vh5kVX2wYwbeQnsdB4OprQSldZwTRsqEwwnL6jPDO06hXVhfCIjDPSn017mn/SiuRxh4qFQcMtYe2OUnXQU0DgmNv3SJIqXBeJSsPA9gMvPOWyP+rU1MaMtAIrVz5g8ORqzZP80sy10nU/mwvpD5XskbnkcWxRkcGMIenwcoSgsgalNA7+EO6TCT0oSsZIiItlDX3eCY5rIHBGo8DquzMjP6HSETyLlKynek5Fz8XUWsyOjr2CkpqXyR/z8vEduT35N+KxvlOgMmg/rlloO+C598cF5/aRRZvbvDJdO9Jsgb4290TdJUPlUqQ1Ml57GlyZVjh6smb+NdzQeaXJXP1pGhOdVCWPdjz6WmcQf4aXllF6uZnYkPUg5JdeyIOEls3qDxaaKPiwGTvkJd0y6uCC7+44j9S4y2orPp9doOz0YbzBfNKTno0VO3cXvNk0zr5Log7CNWWBLa7w6+zWroNuxqKatPM6IbgueBT6nzyN7dqrfbrZMw5Tkx1biahwwuXsSofQgMD8OjbUsY+6g3/CLaXlgzEoSBiMeiqjtcuKemuEEfX0oLzKrWBMar8uw28tKdDPi34L3Ir1aCEqnH/hE6mm3XYpBvdTnE/7DpJ2xqkAXrYelnHmP8oohp978zmNPxjm2eIH0FeWvOhxZRdEoHPQqaWqb9iiySGzSv6uU8uuDTZM6OCWym9VaoFjrFT1narEfV82Jl4cI/nYDBO/NKxZYcfh/TEA8v7r0b2BIWLKgIdeb2rnbtTQ3qnfg1RluZ2MEZC+aFnmkJucFdRwoGyHknxz+GJl5A17QaTLLH3POBCAnm/JBqKxqc6TY62eaxwCUMYS1rVrgKQnpSrzbypt/e2ba1Bewsnn9SxeAAA==',
  'chatgpt': 'data:image/webp;base64,UklGRjAEAABXRUJQVlA4ICQEAABwFQCdASpgAGAAPrFInkwnI6KiKBVeMOAWCUAY3ZEgd4Ebyi3eywRqTGQ3MPeIjTlzOPKL9QewQb7hhaIuPpmaxhQ5AolsFiFysiJon3PAcrJRZJHlSvkSCKDMfNcqWHOZi+4ZHGqH4BqSQ6IFMZSGzd4pY5AkIlhSPo5CJl5RJKkmJAgiKxrkp5ImjTJIhOrBs8I/DXDi8wWXQ43nt4ux3WjNdOsqSlygGkAA00e37Tm39gAA/v0DeLS0XEvkaPYzl/ThFsQh5RFkXItwCWvqlcgnW9sqGX7pSO+1NKxn8QsrzpcOYuj54qmOEAdnPCWzDv2Czkho4F+Lz8eqxowlWah6IIis2IljObodBc3tx6Btn64khDOoxRiGRdwSfcVLzbzWXkWnzb7uE1itGYCp7zLSqQuap2xwUFfS6WLr4vXmGHHGBsIypEqE0zL2nW+Oo7a0WdvLPPGtqPiVJLObYY21BJQjxnrW1I2UUzBh7WxoP7rEj96AFeAwMYOBC15ykUcc0S7eElQuWaunwwEFTk9y3anEhfXi3l+rn8OArV5luyG5gLwmCQtNiyyQ6KkntulQAb04DgpywRPWXOx59FC64m7VaNo88Bvp2+ccpKLab/kzYdb83b/u3BBFCWMYwFEOmzDwrNMtk5aVcEOc5PuL+N7pEO/XHdFwsyrF7D7yl2ZWJdmK8jiWnSxsM3CNDFDNSggQctMyDK6vqGQprRAP0Z9rOBNvGCiYnu5IsIDo3tUAGaw3UGVBcJ6u9UjWrQtqqpxU9cm0acaRW8sqrPHT/RUbVc/Za+xBEsAm/nm+CjCPIozyIXwF+mAn5KVxstGbms69Fder2uvKkQ8Ptz9mAdGcetI47YAbK7gqHpEEXtjv3EZUppi/g4oK5PS0uQFl86HXDjkjPlpjnQZvxL09Ibx14xadXD+JrKQ+r/6yJtKF3cWHvfkZu1RHqsp78Nd+SJkttorbBSZw5KaSRQ1A7kPT4/Mp7j4PnetKe0Eq1dQCXfk/Wfo3IX+6DxoKOP3yFGvK37jolwO+OZxKfcgLBBgGLTOaMZeP5srkl1+F7NzkT2UYALV8J1wxTtaKraFuSz0CXfqL7pAPVen3KWAQhTYCSUzVwR0PPYbMjaTwkCqBz4NsXwV/QvIIItsag+3fHDt5S4nEL3vyTbYQWFSN+lHY6dMcorR+R475/5ydmyQMC802fD4UWIqJkCSDDAe4ooqlm2TS+nqjIjDTjn4BXxWqYSCwz/JgmITRfCfYXbJ9cFYuHupmxbcB62EVbeYq9Ys2/VtkpO/mItmEB6M4iGln62kGx9eOBCH9en5oiYwfXYuMypDsB9jpQjY2Mh+BLmZ9tM04/zd8386OMRvaVbItHgMGhp6SgQVYsLlEkEQkU0tHJnNKkaHFvfq4AAAA',
  'amex': 'data:image/webp;base64,UklGRuIDAABXRUJQVlA4INYDAAAQFACdASpgAGAAPrFIn0wnI6KiKBHPGOAWCWNsRFk9VnSlsqEln5eeAvL306EhslV5T/QtSQokKc4F0GpeS4NGhPwZ9+tIxgqLpcaYV0rQsun4NkHAoAwlQzAQgPP6AR8i+wsVnan+trA3AC60KWJrHsnqsdqhbodihBbNOHXjN+MBFNaKrOr4Piuq2KSgMn6ERS6FjKwtIOBYQBvIYYkyrZj612dky0vgAP76DQrqxfPt9qJ5rLghw+ilubGLZdhPn9VYppP0unY1o6MqBi1imP7zYcEO/1Cj0avJQKlCn83RZiH+mxR7OkwcHXSv/z91/P36uf2gGNxz4LZ4CIbvtQFYdfOhTY9MU7Sz2PXuq1ZH7lfc/YbFQHV4kX7OqKIVaJtu2YwOiYHYXAYoGbX6iP2PbAlTxmK6DHcDPwlqNBXvPUczCGOAVEpeItfOrlNxD32pkoGj5DzLxBz2cKBuA4RKf3h09SP4il0CA8ISWMZvDkCazrNHkD6XkfZboFEw0RtazT8S7A1ctUcwH8tJ8AaaEYPsHAH9unWC9eNuZylXnedd4dM9w4YP6CIKUtbVj8bFmjO4scXQQD9xr3x4ntZSxoFaVEsQAN/rLPtyLwgVvkRqz4mmxhYfZFPnw5vuyNZr6Mbio0Yr6vsGU2PhYb1FpuB5mVkmEVScHlRdM5WYeZKH+hjNiUwL8dxQS3z5NVyDM8XcSNedIhUGVTnwyYXCxW9/5lAr9eXckB/Lp9kXasDul/gosTxNA3s29RiZ7mtu5JVUYYXR9/iutY2Xp7Gbz/u/BIzSdKZWjkwj6mlTGnbwYARDT43VmR5nJddZeohPwmUK0bQ68b80dpJmhBuRucj6TeRZZ0joY0WmO96FGQcRqjHbh1d1qFc5YYiOgDLXGEAvc/qS9y8wPRv9NRu4Wzi9CzhOq2R7Z1blCd40pHvaTP1GuNitUoVskkDDYK5D96jtGo1PjfnS12a34SAodUeI16ribcQit4tL2PC9w3bHc/J+38hrdUCKtxJoRmiEh0ihMN8jwAT1oDI7yhs9xSvDRIwArtlzGi9+HMY7uPxcJDwT40mobJXBbVSbqB4AlglNIffuS32rSOfxhI0+qM8po0x6p+ds4SGpTOxAz5OwkG3Ktk0GGQ9BRB9kshNo7D5tE9QXN8B1c+adY1JH+LmKs3C0RhI5zt2iPxvuQk/p8yQ86uNTCmZ4T8NijYc6ONdpXLcTdUTwCGudKZYvQqI+qEDdnBMpS6lp5R2fM8xQxWJcbELddFhf3fjG93wrt2DK4PtSPpBxJeRHEr1RQAAA',
  'klarna': 'data:image/webp;base64,UklGRuwDAABXRUJQVlA4IOADAACwFACdASpgAGAAPqlGnkmmJCMhLVRPOMAVCWNsilb2qZbYFA89n1ed906rd22ESPTQiO8C38ymzXtCaimhwqGtdbh8Rn1kzaQHR7qiDlHjWtzW6EZ4swu2TAPH+L5eP3pyMpaxgSuoapIQya7Lk7OHH2oY6cwRDCJvrXHFjbb27s11+H2lKqB+G7PtmY12JOnvIr1f3WKSkSV8gLGlML1Z7QMzaziZ1ZhKVjNRaAAA/v2ZqAx9cxbe/iCb3Vk9TxVCVC+QhsZB6KnOPzB2HL7JZe/Ug2q0JkIcmoZGBe7nedrkTEmNRComva4JqSbCwyEsoG4X8ftyKpsnfyVXvc9oBtguEioJj/HHNr4ziGay4NK9icRWCcNzFVrelWuXreXmRZy0k1XB76H16cWvLxbW+gTjzo1D8qKwGqnY67D91260f40+B2szBsywAACb2YYdOSOolg/pqOODsvzG+gFOgl1DrFS67Nrp9vfjk9kwwzH3EjFnubfGGpiiNGfSnowT/mTFxXSBi3jUBmB4duZKT6vp0qlDoD344NH2SuUk2oRGpHOCWzd6uqt4gtK9HlBOL39p5t7Ai5VVTFwTQ9FyGYH+HCPDMOCQxHvbH/T+QY3lMOs9Neyfg0ZV5DOX0Mms/tUcH6AV38yyQ7aOQymcVZmWDo2MnwpNKr0VrZswFAL3QlGtf1FyuccC65UVZpi32SQpFmnk0BUZ6/Ii6gpeoblb4alL9vo6iv1mM84AJU/nVwHWjXgckHnkLYc6ZcvuFGdgQF8zr+ZP6FtZcmdM0jYoqL/U86DIh87kH2kLZW8Q9UV6Sjs+C4ZxUTL+ph35TTparuIBWkBxYns3uve8Tn3Vo45eA4I4Dm5nJJMV386FF7qlIyVkHEcEZ+r1bWA8O4a4a69A/S32vQkHeSkbD78wjB+SytCdVtl6a6CbfpxPwYR53MeMXM3Gabi/vRQXYCF2W7H/FS8qtBexl9NcT9xGAJJdpMCfyxUjvCUz6UV5qFAG0mD2vb1k/c1CxQ+2H7g3/uBJPZQr3mTWD+mymNkRTrs76PEPfzKU/NvA4MIxJ6npIStW+QPrBjVo+O8fQlB0rusiJy60FYgxhet9JJUp9aNolEHuKeOfAAMfjcWDVdHpwD0zdrzIR/0E3SJMHM5d82YwX7iwsVwMNsz6+PEpba0xq5zw4Vx7C9TSEQ6UvdVdoPDdNGV30g+kostD/dRWulhUSX8FycHNBU+kMVY0cQQ2u58rczKld65r+TmvfpOgqtX8FixD9GtbIpky5GQVBBGeBHlAhIxEKPJdenemUO6oI6mD9MeqwAAAAA==',
  'nubank': 'data:image/webp;base64,UklGRuIEAABXRUJQVlA4INYEAACwFwCdASpgAGAAPrFQoEwnJKMiJlksIOAWCWIAwcQh7neSkm3tPKFfy0AXO+6caoWaAiVHlddKfMAYfrNoiD5Mvjs6k+WNQHkqzHR9zsf/ojhuQ7j550Wj9+D9xrU8+/R5zPg8LCoFyAtxXHf1x48eS6iybVI1jsaxtf087fvoejZ7K4XDCxKUCMtZS5ZBtmydVf/Y+KG/CpfMz4ADQqAosc1P8EvSaJxxibA+/vzWlaGttQwDVg3I5SHOuj6mJblsBBl/KAAA/v6G6Kyvi2V+xjaQnMdo0p76avRPoCM5Dz18nkLHqmB5+cdgyyJJmo+Seh+CU/x6VPAw1nruXC7CeqKzfNn/iH6A39Vgazc3cFflsfoBzCTigcD+AHau9n8YYd2K8/hdnvKXxNuPpGKD4c+BDx/jbA4rHzb7KGlUtnQppDj6IQtHLpnz73OsUdRZl2m1F3ev+l5W5Vj+vzvn+xZr0UNbwC8zGXQ/QoVmiSxZu1w0Eax48QN/JFyVuG3PvWyTKVhte3sDf9eu4NlAWA8k3fPHgyn0/+UIeN2m/fdUCkovtNu+COjre/TD5fLzlO/YN4RPXGulF7MvNB1GksEpb5Cni3FXojpVJkGENfmld2WlJ/mZv0z9A0QFn1dxbMm5fn+vbG4NuSHRm/TJs+XSS3lhTpTamo1PbJvpw37YTo5rhJdillIntiwAX6U8WCeBR6xY+h3OnLnpHnvl1v26XEMSq94fFl1sd3KRlG1DS5XPRrKt8d/Hv/hMpG+7mfJmbovuNviA3F/MdmOpaFfrB1gT0u24xXFlFqwCigvGcDmSYWiASjJBUB68idF+KPvoti8+yGdDADJKetqDEPGNUqrIf0Ic1nqqJc0f7JJNreYtGD8JFaxt1/mKoHEmCjw4fZArCG6MLmQsCi/iCkhodycCU3vfxW2fmDNXzkg3eZv6FhAUomkPYkHsaaqY8G8jKG6ecqxP5rBd0XsL7nvJma2F4og2++G9UjT0bSltL12wOszUsRwLoQERQvI9vQ7Di8HRkKvKqj2LHfgH9eMH2LdqiikjI5NYdqYBHy3bE9Fd3WX7QI6If1gN4hflrLIPCEfBKT97Ww72zWQQbOxz9KgiNpIRD+sWfMlv+yeK0BLntFJjk1eQvmzSwBk0xl9gmNbZBDl9TqGaDqFqyT8s2k+GM2G8sgzpyB1P7TAReudotenxA8GKru7mKVt4pdQIhO5TBS0GP1kYuIigRnNwh7CEbp6mZkc495u57wmWyMj/wIcn38AeokVv8kzOg1U19RIhv3NjFF4d0FuWa/e31+uLMlRolKDfhULRkUeaiUbpK7bV4OiyJnq2g2FQtBTK0eBQkKQ76F0YVs8fkDrnq/xP16XaxvAIrVijhWuDYbO96bGGVKeZj/w5CDC5PsRP8OC9qFCEMVh2jgFhs/8yTJp5N6mZA6Nr32+Y/dt99qUREL6jmtfecZNm+WUSAogScFNuVx0OqEadRu8QldMEnGPp6pO04gUxmb4tAxfOwioHVoqvwrYyNBtCZR6pGLfUI7sunci/zxZrIkHSvX+rVNgJhrEuoFpsVH2wE4CldbieRuU/JHJumhsQSVFxpAxJgHVScUxZuCycSQETe98XwV7aV9w9Ykcq+7fKdTS9AAAAAA==',
  'swedbank': 'data:image/webp;base64,UklGRggEAABXRUJQVlA4IPwDAADwEwCdASpgAGAAPrFSoE4nJCKiI5QMeOAWCUAXDI5SwBJt5fTJuCLuuUK8tH8qP1ERfWbvh/aisZ2IJW+1SNhScIKlR/sv2H2L6vDonmmgDsUACI90xxWPNGqqbdiwCMvnGDk+iKwk6a4yoGi8qaPPQoFsES84oPmKWVI/I84n/SZ3QDo0WUy5KFodryii47R4RgqxFikf+ojd4dlpuFUcB6idxX7qaAAA/vtlV/UOaqyGzTzrKG1WxFLdjFMkXrzfAJtd6p7szZUt4AOKMY2/4BofqxiarK1YJLP0GqEpPfgzfijiCz2HfQzKsW+hSECnLcW3DroExft4Nnl8tk2u0XPbRL1DwvI16vklcUMcWJRrOeO/fHoVp8wICMcaKXjdGghygPIhvdGJCKYb3mc1satzBl9G/5OIT1AGXQUvitF6E0OBwRkAkX9oguuKFvX1ju0lT9rweXigjnsD9SbpjjqE+X7W2ZDpUk3P6eOyKdBstiEmfk6up2I4h15MG2D2gZmu+pCKO2xsLtp3m7H1CAgLCRME7t8flAN8hyabNLrRbFOfXqEFNkUlSzi1DOcIfLAfBYmYUp4ggIeOCRgdantYvn2nZjI3EnFN4HQyI+/G5808chrVDFXVj4skp2rNfNCh8C7z83crv2dZqhW4nWpKjWBD7cZAaQmtjPkOXlx3hcxZ3bPWqz70dsfTmjkVDdWtJCo2MosfGZNDjVxaFUgqJvw4UPRoBNxVUt0SzK/i2Vn6QrDWjiJ+mVGNdgA2PrcP2KD5Io6PydswjleZiXzflAPcD33WZJsWKJRnZGwGzg6+C2KD8QkQJ44ywkPqw2m1/5c1G16IGgCsaA54WmBYLCIrmHbPU7G7F/hwnUOmovblNOTN+zNVDSM9EwwNyhb2ns+bnWJu1bd6rWqKKC/acUdwI53/TvKxAGn5uU6+Ii870znUdErOGrSQgx8vGGAJ7bl/OhWEJIYEZPLDbnHVUcgpbR+c0FLusapQtIuxuVGoAF7h7SOH7I0Gkkp6Q99ABhOAMqNWAMrt0Hy4AuGzesQSQieiSa1YTXmuoGK0jOY5V5MnLDOYchF6+azMvCQl4LBfYxOwYEdFDWZ3mSYvohZ8rFr0Hoi2xMnf9FRJ3FQ7qv1z/P2z3HLUwTWNysFRHA8iDjmKFqYUeuEdhXjLu6MW0zAbtdkRK9EFx+3u6HSsYWlzNAsW/ePtCCaFOTIQv7U84LUOXEgYTAZOxHLWAS3zIzf5s0rs9Dd+cmaRv0vNvJD6MIjIF/WO516sVA5BA6lt1geC4SZ/z7T1S/RhrpWJGKiBY/Fz6zWIryAGtcKVdaMaYhhDrMZP7wM6rBVNFzm86y53AAA=',
  'notebook': 'data:image/webp;base64,UklGRlAEAABXRUJQVlA4IEQEAABwFgCdASpgAGAAPrFInEqnJCKhrjMOyOAWCWIAwFwTlgmgR7wb/vPABoBueN05IkEPgU+WHdYqpgsyS4z7ProzsCn7/rEkqW8lg/+/u+aKCneuQIsHjaL6YqeGMSgK/1xov/WNQorJMqzspaWgZ1eiz7ul/Z14URBLUcbEb0kTNDo5ic30QHCE4tY23oSaH/RFnUv3NuDku4B6FWpJAShxaRY8DlDGUo7AsIUZYiWgIOmYh1yJhCwZW7yYAAD++2XGuKqm0gAFO3KdPClzUbYHRhHdgoHvrxJW/at6gsO5AaHLN+4T8y/Zgj7X0Fj9CPiFQEYy3xHrjGGjuyWaDPiyqE9RiVHwPkQDr19vlheFUhZAUJDeBY5lBKSNNCy9gdJVoi7JPGgSO5JfPSN6RfNIwlvfep+iFJkBRf9Q2Tf/NmMe/CL9ZXcdxvWIxqq5LkoF13T9gpSz9lNsOXjBUdOJq8Q+9lJUyOtTw+i5/dRmzUqF/nva6FK2Gnrx2IMowYkzpvDjsdkywTIFfuwbcEIjiLAXLCltQZXhuVpRjqrISt9/ZtD9e646evjbmIfi+M+uPaTqdsYyxPOWK/feCiZbrQMo0C9brLKzhimj0FYhvM0GpfZlvGgw1T9MkQHwQs1ZzuAZKu01wpG/JFoFGeT3yV8G4PpI85QCU3plz9qEQHioRVyDR4zBCRbsTlMRiwZgBFd3muXKBISEdh/P+sjdJTcz1m7LrrPYovgg1tTEDiJK1SrKAt4SQcz6143+3Tl1JSwlmUSAQnRXeOv6HvvXb5A6oSOd4bD9XmIf3lW2lUq9fqDkOqMW9Tu/+G/vzHrOwU8mXwozRxsKVz8bBo7kfKc9tzwHBHxFmpvoCqzWocxfIh1yPN1RpBsYKmMuF9tO1rU9wNHsgjwHN2UXY7me4FNVNHbU0KdpKri4qqq6CzPaQ8A6PakTxBVWqe6ffnrj/xFH+lfPytwmLHK5K3/g11op+Pj4SOzuFhhD8HchGXCjrKzvJUGY/hv4hbuxZfWWOUSkg7z0JM+sKZtQjDp/0GzWcZqlTyZTMuNdYjC9McY4c1QOOtAblYRDrMkkxyXZ9kJBTlQ2lw60kwGfxWbhF09uWZRuAssRW5+hyrS6GruM76cJ4z1ksaHn/iyj4SjQCQOMaAb6UNAReuoDCfOTMuM90Q+AMdp7Yb5IBbIShIWCgugPfjLFFBNu2iT5Jx3pE2JsAvN4BnBXVHfI0b40q2TvxRN/R5gVkIO2U4EhhNDuZMb+mQbWlZr2M+3GRg4ni9m2b1hhxW7tSXPYEtNPKLFdUF7+o8culLyvgR2TnBO4SRbAZBepA8P9nv7s2HwQsgGYS/ldxUqULm5xKGhQnMd2hGo0tNSb+83z1ExfHfM86dX6sCMt6OnGUTxvSoFmaAaj76O1PLDn+zYOXP0KJxB/yZQwiso+0ITPT/Vt+8gAAAA='
,
  'terreiro': 'data:image/webp;base64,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'
};
function iconeItem(nome) {
  var n = (nome || '').toLowerCase();
  if (n.indexOf('aluguel') >= 0) return ICONES_ITENS.aluguel;
  if (n.indexOf('eletric') >= 0) return ICONES_ITENS.eletricidade;
  if (n.indexOf('leasing') >= 0 || n.indexOf('carro') >= 0) return ICONES_ITENS.leasing;
  if (n.indexOf('celular') >= 0) return ICONES_ITENS.celular;
  if (n.indexOf('internet') >= 0) return ICONES_ITENS.internet;
  if (n.indexOf('ravena') >= 0) return ICONES_ITENS.ravena;
  if (n.indexOf('seguro') >= 0) return ICONES_ITENS['seguro-imovel'];
  if (n.indexOf('academia') >= 0) return ICONES_ITENS.academia;
  if (n.indexOf('chatgpt') >= 0) return ICONES_ITENS.chatgpt;
  if (n.indexOf('terreiro') >= 0) return ICONES_ITENS.terreiro;
  if (n.indexOf('notebook') >= 0 || n.indexOf('laptop') >= 0) return ICONES_ITENS.notebook;
  if (n.indexOf('amex') >= 0 || n.indexOf('sas') >= 0) return ICONES_ITENS.amex;
  if (n.indexOf('notebook') >= 0 || n.indexOf('laptop') >= 0) return ICONES_ITENS.klarna;
  if (n.indexOf('klarna') >= 0) return ICONES_ITENS.klarna;
  if (n.indexOf('nubank') >= 0) return ICONES_ITENS.nubank;
  if (n.indexOf('swedbank') >= 0) return ICONES_ITENS.swedbank;
  return null;
}
function imgIcone(nome, classe) {
  var src = iconeItem(nome); if (!src) return null;
  var img = document.createElement('img');
  img.className = classe; img.alt = ''; img.src = src;
  return img;
}
/* Botão de confirmação de pagamento (substitui o tick): discreto quando
   não pago, verde "Pago ✓" quando pago; tocar de novo desfaz. */
function botaoPagamento(pago, rotulo, aoClicar, desabilitado) {
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-pagamento' + (pago ? ' pago' : '');
  btn.textContent = pago ? 'Pago ✓' : 'Confirmar pagamento';
  btn.setAttribute('aria-label', pago
    ? 'Desfazer pagamento de ' + rotulo
    : 'Confirmar pagamento de ' + rotulo);
  btn.setAttribute('aria-pressed', pago ? 'true' : 'false');
  btn.disabled = !!desabilitado || !podeEditar();
  btn.addEventListener('click', function () {
    if (btn.disabled || !podeEditar()) return;
    aoClicar();
  });
  return btn;
}

/* Popup de valor (fixa ou fatura do cartão): o campo não fica aberto
   no item; um botão discreto ✏️ abre este popup com Salvar/Cancelar. */
var valorEditando = null; /* { tipo: 'fixa'|'cartao'|'poupanca'|'salario'|'transferencia', id, variavel, campo, ciclo } */
function abrirPopupValorFixa(f, variavel, ciclo) {
  if (!podeEditar()) return;
  ciclo = ciclo || cicloVisto();
  valorEditando = { tipo: 'fixa', id: f.id, variavel: !!variavel, ciclo: ciclo.chave };
  document.getElementById('modal-valor-titulo').textContent = f.nome;
  document.getElementById('modal-valor-desc').textContent = variavel
    ? (ciclo.deslocamento
        ? 'Valor desta conta no ciclo de ' + MESES_LONGOS[ciclo.inicio.getMonth()] + '. Grava só neste ciclo.'
        : 'Informe o valor deste mês. Ele entra no total deste ciclo e grava só nele.')
    : 'Valor desta conta no ciclo de ' + MESES_LONGOS[ciclo.inicio.getMonth()] + '. Grava só neste ciclo — os outros não mudam.' +
      (moedaFixa(f) === 'BRL' ? ' Fica separado em R$, fora das contas em SEK.' : '');
  document.getElementById('modal-valor-rotulo').textContent =
    variavel ? 'Valor deste mês' : 'Valor';
  var input = document.getElementById('modal-valor-input');
  prepararInputValor(input, moedaFixa(f));
  definirValorInput(input, valorNoCiclo(f, ciclo));
  abrirModal('modal-valor');
  setTimeout(function () { input.focus(); input.select(); }, 60);
}
function abrirPopupValorCartao(cartao, ciclo) {
  if (!podeEditar()) return;
  ciclo = ciclo || cicloVisto();
  valorEditando = { tipo: 'cartao', id: cartao.id, variavel: false, ciclo: ciclo.chave };
  document.getElementById('modal-valor-titulo').textContent = cartao.nome;
  document.getElementById('modal-valor-desc').textContent =
    'Fatura do ciclo de ' + MESES_LONGOS[ciclo.inicio.getMonth()] +
    ' (grava só neste ciclo). Ela entra no total do mês' +
    (cartao.moeda === 'BRL' ? ' separada em R$, fora das contas em SEK.' : '.');
  document.getElementById('modal-valor-rotulo').textContent = 'Fatura deste ciclo';
  var input = document.getElementById('modal-valor-input');
  prepararInputValor(input, cartao.moeda);
  definirValorInput(input, faturaNoCiclo(cartao, ciclo));
  abrirModal('modal-valor');
  setTimeout(function () { input.focus(); input.select(); }, 60);
}
function abrirPopupValorPoupanca(poup, campo) {
  if (!podeEditar()) return;
  var rotulos = { meta: 'Meta', guardado: 'Guardado', aporteMensal: 'Aporte/mês' };
  var descricoes = {
    meta: 'Quanto você quer juntar nesta meta.',
    guardado: 'Quanto já está guardado nesta meta.',
    aporteMensal: 'Aporte mensal automático na virada do ciclo.'
  };
  valorEditando = { tipo: 'poupanca', id: poup.id, campo: campo };
  document.getElementById('modal-valor-titulo').textContent = poup.nome;
  document.getElementById('modal-valor-desc').textContent = descricoes[campo] || '';
  document.getElementById('modal-valor-rotulo').textContent = rotulos[campo] || 'Valor';
  var input = document.getElementById('modal-valor-input');
  prepararInputValor(input, 'SEK');
  definirValorInput(input, poup[campo]);
  abrirModal('modal-valor');
  setTimeout(function () { input.focus(); input.select(); }, 60);
}

/* Salário imputado por ciclo: o app solicita a cada ciclo novo
   (sem salário registrado pro ciclo = pede no Início e nas Fixas). */
function salarioDoCiclo(ciclo) {
  garantirAutomacoes(estado);
  var v = Number(estado.salarioPorCiclo[ciclo.chave]);
  if (v > 0) return v;
  var snap = snapshotDoCiclo(ciclo);
  v = snap ? Number(snap.salario) : 0;
  return v > 0 ? v : null;
}
function abrirPopupSalario(ciclo) {
  if (!podeEditar()) return;
  ciclo = ciclo || cicloVisto();
  valorEditando = { tipo: 'salario', ciclo: ciclo.chave };
  document.getElementById('modal-valor-titulo').textContent = 'Salário deste ciclo';
  document.getElementById('modal-valor-desc').textContent =
    (ciclo.deslocamento > 0 ? 'Quanto vai ser o salário do ciclo de ' : 'Quanto caiu de salário no ciclo de ') +
    MESES_LONGOS[ciclo.inicio.getMonth()] +
    '? Com ele o app mostra quanto já está comprometido e quanto sobra.';
  document.getElementById('modal-valor-rotulo').textContent = 'Salário';
  var input = document.getElementById('modal-valor-input');
  prepararInputValor(input, 'SEK');
  var atual = salarioDoCiclo(ciclo);
  if (atual) definirValorInput(input, atual); else input.value = '';
  abrirModal('modal-valor');
  setTimeout(function () { input.focus(); input.select(); }, 60);
}
function abrirPopupTransferencia(ciclo) {
  if (!podeEditar()) return;
  ciclo = ciclo || cicloVisto();
  valorEditando = { tipo: 'transferencia', ciclo: ciclo.chave };
  document.getElementById('modal-valor-titulo').textContent = 'Transferência pra Fernanda';
  document.getElementById('modal-valor-desc').textContent =
    'Valor deste ciclo. Ele entra no total do mês e a sobra recalcula depois dele.';
  document.getElementById('modal-valor-rotulo').textContent = 'Transferência';
  var input = document.getElementById('modal-valor-input');
  prepararInputValor(input, 'SEK');
  definirValorInput(input, transferenciaDoCiclo(ciclo));
  abrirModal('modal-valor');
  setTimeout(function () { input.focus(); input.select(); }, 60);
}
function salvarPopupValor() {
  if (!podeEditar() || !valorEditando) return;
  var input = document.getElementById('modal-valor-input');
  var v = parseValor(input.value);
  if (isNaN(v) || v < 0) v = 0;
  if (valorEditando.tipo === 'salario') {
    if (!(v > 0)) { input.focus(); return; } /* salário precisa ser positivo */
    garantirAutomacoes(estado);
    estado.salarioPorCiclo[valorEditando.ciclo] = v;
    valorEditando = null;
    fecharModal('modal-valor');
    salvar(); renderInicio(); renderFixas(); renderFernanda();
    return;
  }
  if (valorEditando.tipo === 'transferencia') {
    var cicloTransf = cicloPorChave(valorEditando.ciclo) || cicloVisto();
    definirTransferencia(cicloTransf, v);
    valorEditando = null;
    fecharModal('modal-valor');
    salvar(); renderFernanda(); renderInicio(); renderFixas();
    return;
  }
  if (valorEditando.tipo === 'cartao') {
    var cartao = estado.cartoes.filter(function (x) { return x.id === valorEditando.id; })[0];
    if (!cartao) { valorEditando = null; fecharModal('modal-valor'); return; }
    garantirAutomacoes(estado);
    var chaveCartao = valorEditando.ciclo || cicloVisto().chave;
    if (!estado.cartoesValoresPorCiclo[chaveCartao]) estado.cartoesValoresPorCiclo[chaveCartao] = {};
    estado.cartoesValoresPorCiclo[chaveCartao][cartao.id] = v;
    valorEditando = null;
    fecharModal('modal-valor');
    salvar(); renderCartoes(); renderFixas();
    return;
  }
  if (valorEditando.tipo === 'poupanca') {
    var poup = estado.poupancas.filter(function (x) { return x.id === valorEditando.id; })[0];
    if (!poup) { valorEditando = null; fecharModal('modal-valor'); return; }
    poup[valorEditando.campo] = v;
    valorEditando = null;
    fecharModal('modal-valor');
    salvar(); renderPoupancas();
    return;
  }
  var f = estado.fixas.filter(function (x) { return x.id === valorEditando.id; })[0];
  if (!f) { valorEditando = null; fecharModal('modal-valor'); return; }
  if (valorEditando.variavel) {
    var ciclo = cicloPorChave(valorEditando.ciclo) || cicloVisto();
    if (!estado.valoresVariaveisPorCiclo) estado.valoresVariaveisPorCiclo = {};
    if (!estado.valoresVariaveisPorCiclo[ciclo.chave]) estado.valoresVariaveisPorCiclo[ciclo.chave] = {};
    estado.valoresVariaveisPorCiclo[ciclo.chave][f.id] = v;
  } else {
    garantirAutomacoes(estado);
    var chaveFixa = valorEditando.ciclo || cicloVisto().chave;
    if (!estado.fixasValoresPorCiclo[chaveFixa]) estado.fixasValoresPorCiclo[chaveFixa] = {};
    estado.fixasValoresPorCiclo[chaveFixa][f.id] = v;
  }
  valorEditando = null;
  fecharModal('modal-valor');
  salvar(); renderFixas();
}
document.getElementById('btn-valor-salvar').addEventListener('click', salvarPopupValor);
document.getElementById('btn-valor-cancelar').addEventListener('click', function () {
  valorEditando = null;
  fecharModal('modal-valor');
});
prepararInputValor(document.getElementById('modal-valor-input'), 'SEK');
prepararInputValor(document.getElementById('compra-valor'), 'SEK');
document.getElementById('modal-valor-input').addEventListener('keydown', function (ev) {
  if (ev.key === 'Enter') salvarPopupValor();
});

function renderFixas() {
  var ciclo = cicloVisto();
  var pagos = pagosDoCiclo(ciclo.chave);
  var lista = document.getElementById('lista-fixas');
  lista.innerHTML = '';

  var ordenadas = estado.fixas.filter(function (f) {
    return !(f.inicioCiclo && ciclo.chave < f.inicioCiclo);
  }).sort(function (a, b) {
    var pa = pagos[a.id] ? 1 : 0, pb = pagos[b.id] ? 1 : 0;
    if (pa !== pb) return pa - pb; /* não pagas primeiro */
    var va = a.vencimento || 99, vb = b.vencimento || 99;
    return va - vb;
  });

  var total = 0, totalPago = 0, totalBrl = 0, totalBrlPago = 0, qtdPagas = 0, qtdDevidas = 0;
  estado.fixas.forEach(function (f) {
    if (!devidoNesteCiclo(f, ciclo)) return;
    qtdDevidas++;
    if (moedaFixa(f) === 'BRL') {
      totalBrl += valorNoCiclo(f, ciclo);
      if (pagos[f.id]) totalBrlPago += valorNoCiclo(f, ciclo);
    } else {
      total += valorNoCiclo(f, ciclo);
      if (pagos[f.id]) totalPago += valorNoCiclo(f, ciclo);
    }
    if (pagos[f.id]) qtdPagas++;
  });

  ordenadas.forEach(function (f) {
    var devido = devidoNesteCiclo(f, ciclo);
    var pago = !!pagos[f.id];
    var li = document.createElement('li');
    if (pago) li.className = 'pago';
    if (!devido) li.className = 'fora-do-ciclo';


    var corpo = document.createElement('div');
    corpo.className = 'item-corpo';
    var nome = document.createElement('div');
    nome.className = 'nome';
    nome.textContent = f.nome;
    var sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = !devido
      ? 'Trimestral · próxima cobrança em ' + proximaCobrancaTxt(f, ciclo)
      : (f.vencimento ? 'Vence dia ' + f.vencimento + ' · ' : '') +
        (f.frequencia === 'trimestral' ? 'Trimestral · ' : '') +
        (f.variavel ? 'Variável · ' : '') + fmtValor(valorNoCiclo(f, ciclo), moedaFixa(f));
    corpo.appendChild(nome); corpo.appendChild(sub);

    var acoes = document.createElement('div');
    acoes.className = 'acoes-item';
    acoes.appendChild(botaoPagamento(pago, f.nome, function () {
      if (!devido) return;
      if (pagos[f.id]) delete pagos[f.id]; else pagos[f.id] = true;
      salvar(); renderFixas();
    }, !devido));
    if (podeEditar()) {
      var btnValor = document.createElement('button');
      btnValor.type = 'button';
      btnValor.className = 'btn-editar-valor';
      btnValor.textContent = '✏️';
      btnValor.title = 'Editar valor';
      btnValor.setAttribute('aria-label', 'Editar valor de ' + f.nome);
      btnValor.addEventListener('click', function () {
        abrirPopupValorFixa(f, !!f.variavel, ciclo);
      });
      acoes.appendChild(btnValor);
    }
    corpo.appendChild(acoes);

    if (devido && precisaInformarValor(f, ciclo, pagos)) {
      var aviso = document.createElement('div');
      aviso.className = 'aviso-valor';
      aviso.textContent = '⚠️ Informe o valor deste mês (perto do vencimento).';
      corpo.appendChild(aviso);
      if (podeEditar()) {
        var btnInformar = document.createElement('button');
        btnInformar.type = 'button';
        btnInformar.className = 'btn-informar-valor';
        btnInformar.textContent = 'Informar valor deste mês';
        btnInformar.addEventListener('click', function () { abrirPopupValorFixa(f, true, ciclo); });
        corpo.appendChild(btnInformar);
      }
    }

    var remover = document.createElement('button');
    remover.className = 'remover';
    remover.textContent = '×';
    remover.setAttribute('aria-label', 'Remover ' + f.nome);
    remover.addEventListener('click', function () {
      if (!podeEditar()) return;
      if (!confirm('Remover "' + f.nome + '" das contas fixas?')) return;
      estado.fixas = estado.fixas.filter(function (x) { return x.id !== f.id; });
      delete pagos[f.id];
      salvar(); renderFixas();
    });

    var iconeF = imgIcone(f.nome, 'icone-item');
    if (iconeF) li.appendChild(iconeF);
    li.appendChild(corpo); li.appendChild(remover);
    lista.appendChild(li);
  });

  /* Resumo enxuto: cada valor aparece uma vez; linha zerada some e
     "tudo pago" substitui os zeros repetidos. */
  function detalhePago(totalGrupo, pagoGrupo, moeda) {
    var faltaGrupo = totalGrupo - pagoGrupo;
    if (totalGrupo <= 0) return '';
    if (faltaGrupo <= 0) return 'tudo pago ✓';
    if (pagoGrupo <= 0) return 'nada pago ainda';
    return 'pago ' + fmtValor(pagoGrupo, moeda || 'SEK') + ' · falta ' + fmtValor(faltaGrupo, moeda || 'SEK');
  }
  var tg = totaisGeraisCiclo(ciclo);
  if (tg.snapshot) { total = tg.totalFixas; }
  document.getElementById('fixas-total').textContent = fmtValor(total, 'SEK');
  var detFixas = document.getElementById('fixas-detalhe');
  detFixas.textContent = detalhePago(total, totalPago);
  detFixas.style.display = detFixas.textContent ? '' : 'none';
  if (tg.snapshot && tg.totalFixasBrl !== undefined) totalBrl = tg.totalFixasBrl;
  var linhaFixasBrl = document.getElementById('fixas-brl-linha');
  if (linhaFixasBrl) {
    linhaFixasBrl.style.display = totalBrl > 0 ? '' : 'none';
    document.getElementById('fixas-brl').textContent = fmtValor(totalBrl, 'BRL');
    var detFixasBrl = document.getElementById('fixas-brl-detalhe');
    detFixasBrl.textContent = detalhePago(totalBrl, totalBrlPago, 'BRL');
    detFixasBrl.style.display = detFixasBrl.textContent ? '' : 'none';
  }
  var tc = totaisCartoes(ciclo);
  if (tg.snapshot) tc = { sek: tg.totalCartoes, sekPago: tg.cartoesPagos, sekEstimada: false,
    brl: tc.brl, brlPago: tc.brlPago };
  document.getElementById('mes-cartoes').textContent = fmtValor(tc.sek, 'SEK') + (tc.sekEstimada ? ' (estimada)' : '');
  var detCartoes = document.getElementById('mes-cartoes-detalhe');
  detCartoes.textContent = detalhePago(tc.sek, tc.sekPago);
  detCartoes.style.display = detCartoes.textContent ? '' : 'none';
  var transferencia = transferenciaDoCiclo(ciclo);
  var transferenciaPaga = transferenciaConfirmada(ciclo) ? transferencia : 0;
  document.getElementById('mes-fernanda').textContent = fmtValor(transferencia, 'SEK');
  var detFernanda = document.getElementById('mes-fernanda-detalhe');
  detFernanda.textContent = transferencia <= 0 ? 'defina na aba Fernanda 💗'
    : transferenciaPaga >= transferencia ? 'transferido ✓' : 'a transferir';
  detFernanda.style.display = '';
  document.getElementById('mes-total').textContent = fmtValor(total + tc.sek + transferencia, 'SEK');
  var faltaMes = (total - totalPago) + (tc.sek - tc.sekPago) + (transferencia - transferenciaPaga);
  var faltaEl = document.getElementById('mes-falta');
  var faltaLinha = document.getElementById('mes-falta-linha');
  if (faltaMes <= 0) {
    document.getElementById('mes-falta-rotulo').textContent = 'Tudo pago ✓';
    faltaEl.textContent = '';
    faltaLinha.classList.add('tudo-pago');
  } else {
    document.getElementById('mes-falta-rotulo').textContent = 'Falta pagar no mês';
    faltaEl.textContent = fmtValor(faltaMes, 'SEK');
    faltaLinha.classList.remove('tudo-pago');
  }
  var prev = previsaoMes(ciclo, faltaMes);
  /* Previsão só aparece se acrescenta informação (não repete falta/zero). */
  var mostrarPrev = prev.valor > 0.005 && Math.abs(prev.valor - faltaMes) > 0.005;
  document.getElementById('mes-previsao').textContent = mostrarPrev ? fmtValor(prev.valor, 'SEK') : '';
  document.getElementById('mes-previsao-linha').style.display = mostrarPrev ? '' : 'none';
  var linhaBrl = document.getElementById('mes-brl-linha');
  linhaBrl.style.display = tc.brl > 0 ? '' : 'none';
  document.getElementById('mes-brl').textContent = fmtValor(tc.brl, 'BRL') +
    (tc.brlPago >= tc.brl && tc.brl > 0 ? ' · pago ✓' : tc.brlPago > 0 ? ' · pago ' + fmtValor(tc.brlPago, 'BRL') : '');
  var pct = total > 0 ? Math.round(totalPago / total * 100) : 0;
  document.getElementById('fixas-barra').style.width = pct + '%';
  document.getElementById('fixas-progresso-txt').textContent =
    qtdPagas + ' de ' + qtdDevidas + ' contas pagas neste ciclo';
  document.getElementById('fixas-progresso-pct').textContent = pct + '%';
  renderSalarioCard(document.getElementById('fixas-salario'), ciclo,
    { totalMes: total + tc.sek + transferencia, faltaPagar: faltaMes }, true);
  aplicarPermissoes();
}

function campoNumero(rotulo, valor, aoMudar, min, max) {
  var inteiro = min !== undefined;
  var label = document.createElement('label');
  label.textContent = rotulo;
  var input = document.createElement('input');
  input.placeholder = inteiro ? '0' : '0,00';
  input.disabled = !podeEditar();
  if (inteiro) {
    input.value = valor === '' || valor === null || valor === undefined ? '' : String(Math.round(Number(valor) || 0));
  } else {
    definirValorInput(input, valor);
  }
  input.addEventListener('change', function () {
    if (!podeEditar()) return;
    var v = parseValor(input.value);
    aoMudar(isNaN(v) ? 0 : v);
  });
  label.appendChild(prepararInputValor(input, 'SEK', inteiro));
  return label;
}

/* ---------- Aba Cartões ---------- */
/* Estado antigo (local, nuvem ou backup) pode não ter os campos novos. */
function garantirParcelados() {
  if (!Array.isArray(estado.parcelados)) estado.parcelados = [];
  if (!estado.parceladosPagosPorCiclo || typeof estado.parceladosPagosPorCiclo !== 'object')
    estado.parceladosPagosPorCiclo = {};
  estado.parcelados.forEach(function (p) {
    if (!p.id) p.id = uid();
    if (p.nome === undefined) p.nome = 'Parcelado';
    p.valorMes = Number(p.valorMes) || 0;
    p.parcelaTotal = Math.max(1, Math.round(Number(p.parcelaTotal) || 1));
    p.parcelaAtual = Math.min(p.parcelaTotal, Math.max(0, Math.round(Number(p.parcelaAtual) || 0)));
  });
}
function parceladosPagosDoCiclo(chave) {
  garantirParcelados();
  if (!estado.parceladosPagosPorCiclo[chave]) estado.parceladosPagosPorCiclo[chave] = {};
  return estado.parceladosPagosPorCiclo[chave];
}
/* parcelaAtual = parcelas já pagas. Ex.: 8/12 -> já pagou 8, faltam 4. */
function contasParcelado(p, ciclo) {
  var total = Math.max(1, Math.round(Number(p.parcelaTotal) || 1));
  var atual = Math.min(total, Math.max(0,
    Math.round(Number(p.parcelaAtual) || 0) + ((ciclo && ciclo.deslocamento) || 0)));
  var valor = Number(p.valorMes) || 0;
  var faltam = total - atual;
  var termino = null;
  if (faltam > 0) {
    var d = new Date(ciclo.inicio.getFullYear(), ciclo.inicio.getMonth() + faltam, 1);
    termino = MESES[d.getMonth()] + '/' + d.getFullYear();
  }
  return { total: total, atual: atual, valor: valor, faltam: faltam,
    pct: Math.round(atual / total * 100),
    jaPagou: atual * valor, faltaValor: faltam * valor,
    ativo: faltam > 0, termino: termino };
}
function totalParcelados(ciclo) {
  garantirParcelados();
  return estado.parcelados.reduce(function (s, p) {
    return s + (contasParcelado(p, ciclo || cicloVisto()).ativo ? (Number(p.valorMes) || 0) : 0);
  }, 0);
}

function comprasDoCiclo(cartaoId, ciclo) {
  return estado.compras.filter(function (c) {
    if (c.cartaoId !== cartaoId) return false;
    var d = new Date(c.data);
    return !isNaN(d) && d >= ciclo.inicio && d < ciclo.proximo;
  }).sort(function (a, b) { return new Date(b.data) - new Date(a.data); });
}

/* Detalhes das compras de um cartão (toque no nome/ícone do card).
   Hoje pode haver só o total importado da planilha antiga; quando o
   Wallet/Apple Pay alimentar, as compras detalhadas aparecem aqui.
   Somente leitura também abre: é só visualização. */
function abrirDetalhesCartao(cartao) {
  var ciclo = cicloVisto();
  var compras = comprasDoCiclo(cartao.id, ciclo);
  var reais = compras.filter(function (c) { return !ehHistorico(c); });
  var totalCompras = compras.reduce(function (soma, c) { return soma + (Number(c.valor) || 0); }, 0);
  document.getElementById('modal-cartao-titulo').textContent = cartao.nome;
  var resumo = document.getElementById('modal-cartao-resumo');
  var faturaDet = faturaEfetivaCartao(cartao, ciclo);
  resumo.innerHTML =
    '<div class="resumo-linha"><span>Fatura deste ciclo</span><strong></strong></div>' +
    '<div class="resumo-linha"><span>Estimada pelas compras</span><strong></strong></div>' +
    '<div class="resumo-linha"><span>Compras neste ciclo</span><strong></strong></div>';
  var valores = resumo.querySelectorAll('strong');
  valores[0].textContent = fmtValor(faturaDet.valor, cartao.moeda) + (faturaDet.usaEstimada ? ' (estimada)' : '');
  valores[1].textContent = fmtValor(faturaDet.estimada, cartao.moeda);
  valores[2].textContent = fmtValor(totalCompras, cartao.moeda);
  var vazio = document.getElementById('modal-cartao-vazio');
  if (!reais.length) {
    vazio.textContent = 'Ainda sem compras detalhadas — quando o Apple Pay registrar, elas aparecem aqui.' +
      (compras.length ? ' Por enquanto só o total importado da planilha antiga, abaixo.' : '');
    vazio.style.display = '';
  } else {
    vazio.style.display = 'none';
  }
  var ul = document.getElementById('lista-compras-cartao');
  ul.innerHTML = '';
  compras.forEach(function (c) {
    var li = document.createElement('li');
    var d = new Date(c.data);
    li.innerHTML = '<div class="item-corpo"><div class="nome"></div><div class="sub"></div></div><strong></strong>';
    li.querySelector('.nome').textContent = c.loja || 'Compra';
    var partes = [];
    if (ehHistorico(c)) partes.push('Importado da planilha antiga');
    if (c.titular) partes.push(c.titular);
    partes.push(d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }));
    if (c.origem === 'applepay') partes.push('Apple Pay');
    if (c.setor) partes.push(c.setor);
    if (c.descricao) partes.push('“' + c.descricao + '”');
    li.querySelector('.sub').textContent = partes.join(' · ');
    li.querySelector('strong').textContent = fmtValor(c.valor, c.moeda || cartao.moeda);
    ul.appendChild(li);
  });
  var modal = document.getElementById('modal-cartao-detalhes');
  modal.style.display = ''; modal.classList.add('aberto');
}

function renderCartoes() {
  var ciclo = cicloVisto();
  var pagosCartao = cartoesPagosDoCiclo(ciclo.chave);
  var tc = totaisCartoes(ciclo);
  var tgCartoes = totaisGeraisCiclo(ciclo);
  if (tgCartoes.snapshot) tc = { sek: tgCartoes.totalCartoes, sekPago: tgCartoes.cartoesPagos,
    sekEstimada: false, brl: tc.brl, brlPago: tc.brlPago };
  document.getElementById('cartoes-total').textContent = fmtValor(tc.sek, 'SEK') + (tc.sekEstimada ? ' (estimada)' : '');
  document.getElementById('cartoes-pago').textContent = fmtValor(tc.sekPago, 'SEK');
  document.getElementById('cartoes-falta').textContent = fmtValor(tc.sek - tc.sekPago, 'SEK');
  document.getElementById('cartoes-brl-linha').style.display = tc.brl > 0 ? '' : 'none';
  document.getElementById('cartoes-brl').textContent = fmtValor(tc.brl, 'BRL');
  var wrap = document.getElementById('lista-cartoes');
  wrap.innerHTML = '';

  estado.cartoes.forEach(function (cartao) {
    var card = document.createElement('div');
    card.className = 'card';

    var pagoCartao = !!pagosCartao[cartao.id];
    if (pagoCartao) card.classList.add('pago');
    var cab = document.createElement('div');
    cab.className = 'cartao-cab';
    var h = document.createElement('h2'); h.textContent = cartao.nome;
    var moeda = document.createElement('span'); moeda.className = 'moeda';
    moeda.textContent = cartao.moeda + (pagoCartao ? ' · pago ✓' : ' · a pagar');
    /* Nome (e ícone) é botão: leva aos detalhes das compras do cartão */
    var btnNome = document.createElement('button');
    btnNome.type = 'button';
    btnNome.className = 'cartao-nome-btn';
    btnNome.title = 'Ver compras de ' + cartao.nome;
    btnNome.setAttribute('aria-label', 'Ver compras de ' + cartao.nome);
    var iconeC = imgIcone(cartao.nome, 'icone-item');
    if (iconeC) btnNome.appendChild(iconeC);
    btnNome.appendChild(h);
    var seta = document.createElement('span');
    seta.className = 'cartao-nome-seta'; seta.textContent = '›';
    seta.setAttribute('aria-hidden', 'true');
    btnNome.appendChild(seta);
    btnNome.addEventListener('click', function () { abrirDetalhesCartao(cartao); });
    cab.appendChild(btnNome); cab.appendChild(moeda);
    card.appendChild(cab);
    /* Fatura em destaque: é a informação principal do card */
    var linhaFatura = document.createElement('div');
    linhaFatura.className = 'cartao-fatura';
    var fatura = faturaEfetivaCartao(cartao, ciclo);
    linhaFatura.innerHTML = '<span>Fatura</span><strong></strong>';
    linhaFatura.querySelector('span').textContent = fatura.usaEstimada ? 'Fatura (estimada)' : 'Fatura';
    linhaFatura.querySelector('strong').textContent = fmtValor(fatura.valor, cartao.moeda);
    card.appendChild(linhaFatura);
    if (fatura.estimada > 0) {
      var linhaEstimada = document.createElement('div');
      linhaEstimada.className = 'resumo-linha cartao-estimada';
      linhaEstimada.innerHTML = '<span>Estimada pelas compras</span><strong></strong>';
      linhaEstimada.querySelector('strong').textContent = fmtValor(fatura.estimada, cartao.moeda);
      card.appendChild(linhaEstimada);
      if (fatura.usaEstimada) {
        var notaEstimada = document.createElement('div');
        notaEstimada.className = 'muted cartao-estimada-nota';
        notaEstimada.textContent = 'Fatura digitada zerada: o total do mês usa a estimada. Digite a fatura no ✏️ quando fechar.';
        card.appendChild(notaEstimada);
      }
    }

    var acoesCartao = document.createElement('div');
    acoesCartao.className = 'acoes-item acoes-cartao';
    acoesCartao.appendChild(botaoPagamento(pagoCartao, 'fatura ' + cartao.nome, function () {
      if (pagosCartao[cartao.id]) delete pagosCartao[cartao.id]; else pagosCartao[cartao.id] = true;
      salvar(); renderCartoes(); renderFixas(); renderParcelados();
    }));
    if (podeEditar()) {
      var btnFatura = document.createElement('button');
      btnFatura.type = 'button';
      btnFatura.className = 'btn-editar-valor';
      btnFatura.textContent = '✏️';
      btnFatura.title = 'Editar fatura';
      btnFatura.setAttribute('aria-label', 'Editar fatura de ' + cartao.nome);
      btnFatura.addEventListener('click', function () { abrirPopupValorCartao(cartao); });
      acoesCartao.appendChild(btnFatura);
    }
    card.appendChild(acoesCartao);

    /* Compras reais do ciclo: resumo curto e tocável, sem repetir o
       histórico da planilha antiga (que continua na aba Compras) e sem
       duplicar o valor quando ele é igual ao da fatura. */
    var comprasReais = comprasDoCiclo(cartao.id, ciclo).filter(function (c) { return !ehHistorico(c); });
    if (comprasReais.length > 0) {
      var totalCompras = comprasReais.reduce(function (s, c) { return s + (Number(c.valor) || 0); }, 0);
      var btnCompras = document.createElement('button');
      btnCompras.type = 'button';
      btnCompras.className = 'cartao-compras-resumo';
      var rotulo = comprasReais.length + (comprasReais.length === 1 ? ' compra neste ciclo' : ' compras neste ciclo');
      btnCompras.innerHTML = '<span></span><strong></strong>';
      btnCompras.querySelector('span').textContent = rotulo + ' ›';
      if (Math.abs(totalCompras - faturaNoCiclo(cartao, ciclo)) > 0.005) {
        btnCompras.querySelector('strong').textContent = fmtValor(totalCompras, cartao.moeda);
      }
      btnCompras.addEventListener('click', function () { irParaAba('compras'); });
      card.appendChild(btnCompras);
    }

    if (cartao.id === 'klarna') {
      var linhaP = document.createElement('div');
      linhaP.className = 'resumo-linha cartao-parcelados-linha';
      linhaP.innerHTML = '<span>Parcelados (mês)</span><strong></strong>';
      linhaP.querySelector('strong').textContent = fmtValor(totalParcelados(ciclo), 'SEK');
      card.appendChild(linhaP);
      var btnParc = document.createElement('button');
      btnParc.type = 'button';
      btnParc.className = 'btn-parcelados-discreto';
      btnParc.textContent = 'Parcelados ›';
      btnParc.addEventListener('click', function () { irParaAba('parcelados'); });
      card.appendChild(btnParc);
    }

    wrap.appendChild(card);
  });

  /* Select de cartão da compra manual */
  var select = document.getElementById('compra-cartao');
  var atual = select.value;
  select.innerHTML = '';
  if (!estado.poupancas) estado.poupancas = [
    { id: 'poup-emergencia', nome: 'Emergência', meta: 0, guardado: 0, aporteMensal: 0 },
    { id: 'poup-pc', nome: 'PC gamer', meta: 0, guardado: 0, aporteMensal: 0 }
  ];
  estado.cartoes.forEach(function (c) {
    var opt = document.createElement('option');
    opt.value = c.id; opt.textContent = c.nome;
    select.appendChild(opt);
  });
  if (atual) select.value = atual;
  atualizarSufixoCompra();
  aplicarPermissoes();
}
function atualizarSufixoCompra() {
  var select = document.getElementById('compra-cartao');
  var cartao = estado.cartoes.filter(function (c) { return c.id === select.value; })[0];
  prepararInputValor(document.getElementById('compra-valor'), cartao ? cartao.moeda : 'SEK');
}

/* ---------- Apple Pay / sincronização ---------- */
function mapearCartao(nomeBruto) {
  var n = String(nomeBruto || '').toLowerCase();
  if (n.indexOf('amex') >= 0 || n.indexOf('american') >= 0 || n.indexOf('sas') >= 0) return 'amex';
  if (n.indexOf('klarna') >= 0) return /débito|debito|debit/.test(n) ? null : 'klarna';
  if (n.indexOf('nubank') >= 0 || n.indexOf('nu pagamentos') >= 0) return 'nubank';
  if (n.indexOf('swedbank') >= 0 || n.indexOf('bankkort') >= 0) return 'swedbank';
  return null;
}

/* ---------- Banco de dados na nuvem (aba Estado da planilha) ----------
   O estado completo sobe pro Apps Script; conflito = último que salvou
   vence (timestamp atualizadoEm), sem merge. A config (URL/senha) nunca
   sobe: é removida da cópia enviada e preservada ao baixar. */
var timerEnvioNuvem = null;
var ultimoEnviadoEm = 0; /* atualizadoEm da última versão confirmada na nuvem */

function configPreenchida() {
  return !!(estado.config && estado.config.url && estado.config.url.trim() && estado.config.senha);
}
function statusNuvem(txt) {
  var el = document.getElementById('nuvem-status');
  if (el) el.textContent = txt;
}
function horaAgora() {
  var d = new Date();
  return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
}

/* POST pro script com parse e erro detalhado (compartilhado). */
function postScript(payload) {
  return fetch(estado.config.url.trim(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload)
  }).then(function (r) {
    return r.text().then(function (txt) {
      try { return JSON.parse(txt); }
      catch (e) { throw new Error('resposta não-JSON (HTTP ' + r.status + '): ' + txt.slice(0, 80)); }
    });
  }).then(function (dados) {
    if (dados && dados.erro === 'segredo invalido') {
      throw new Error('senha não bate com a do script');
    }
    return dados;
  });
}

function agendarEnvioNuvem() {
  if (!podeEditar()) return; /* leitor nunca envia estado */
  if (!configPreenchida()) return;
  clearTimeout(timerEnvioNuvem);
  timerEnvioNuvem = setTimeout(function () { enviarEstado(); }, 2000);
}

/* Envia o estado atual (sem config). Retorna Promise<boolean>. */
function enviarEstado() {
  if (!podeEditar()) { statusNuvem('Somente leitura: nada é enviado deste aparelho.'); return Promise.resolve(false); }
  if (!configPreenchida()) { statusNuvem('Preencha a URL e a senha acima pra usar a nuvem.'); return Promise.resolve(false); }
  if (estado.atualizadoEm && estado.atualizadoEm === ultimoEnviadoEm) {
    statusNuvem('Dados já estão salvos na nuvem.');
    return Promise.resolve(true);
  }
  var copia = JSON.parse(JSON.stringify(estado));
  delete copia.config; /* URL e senha nunca sobem */
  var enviadoEm = estado.atualizadoEm || 0;
  statusNuvem('Salvando na nuvem…');
  return postScript({ segredo: estado.config.senha, acao: 'salvarEstado',
    estado: copia, atualizadoEm: enviadoEm }).then(function (dados) {
    if (!dados || !dados.ok) throw new Error('resposta inesperada: ' + JSON.stringify(dados).slice(0, 100));
    if (dados.gravado === false) {
      /* Nuvem tinha versão mais nova: ela vence, baixa e aplica. */
      statusNuvem('A nuvem tinha uma versão mais nova — baixando ela…');
      return baixarEstado().then(function () { return false; });
    }
    ultimoEnviadoEm = enviadoEm;
    statusNuvem('Dados salvos na nuvem às ' + horaAgora() + '.');
    return true;
  }).then(function () { if (btnSync2) btnSync2.classList.remove('sincronizando'); }).catch(function (err) { if (btnSync2) btnSync2.classList.remove('sincronizando');
    statusNuvem('Sem internet ou script inacessível (' + (err && err.message ? err.message : err) +
      ') — fica no aparelho e sobe depois.');
    return false;
  });
}

/* Aplica estado vindo da nuvem preservando a config local. */
function aplicarEstadoNuvem(novo, atualizadoEm) {
  var configLocal = estado.config;
  estado = novo;
  estado.config = configLocal;
  estado.atualizadoEm = atualizadoEm || novo.atualizadoEm || 0;
  if (!estado.cartoesPagosPorCiclo) estado.cartoesPagosPorCiclo = {};
  garantirParcelados();
  if (!estado.valoresVariaveisPorCiclo) estado.valoresVariaveisPorCiclo = {};
  if (!estado.compras) estado.compras = [];
  if (!estado.acesso || typeof estado.acesso !== 'object' ||
      (!estado.acesso.editorHash && !estado.acesso.leitorHash)) estado.acesso = null;
  garantirAutomacoes(estado);
  ultimoEnviadoEm = estado.atualizadoEm;
  persistir(); /* sem salvar(): não carimba nem reenvia */
  verificarViradaCiclo(); /* editor fecha ciclo atrasado vindo da nuvem; leitor não grava */
  renderTudo();
  verificarAcessoAposEstado();
}

/* Baixa da nuvem e substitui o aparelho. Retorna Promise<boolean>. */
function baixarEstado() {
  if (!configPreenchida()) { statusNuvem('Preencha a URL e a senha acima pra usar a nuvem.'); return Promise.resolve(false); }
  statusNuvem('Baixando da nuvem…');
  return postScript({ segredo: estado.config.senha, acao: 'lerEstado' }).then(function (dados) {
    if (!dados || !dados.ok) throw new Error('resposta inesperada: ' + JSON.stringify(dados).slice(0, 100));
    if (!dados.estado) { statusNuvem('A nuvem ainda está vazia — envie os dados deste aparelho primeiro.'); return false; }
    aplicarEstadoNuvem(dados.estado, dados.atualizadoEm);
    statusNuvem('Dados da nuvem aplicados às ' + horaAgora() + '.');
    return true;
  }).catch(function (err) {
    statusNuvem('Não consegui baixar (' + (err && err.message ? err.message : err) + ') — nada foi alterado neste aparelho.');
    return false;
  });
}

/* Ao abrir (e ao voltar online): quem tiver o atualizadoEm maior vence. */
function reconciliarNuvem() {
  if (estaBloqueado()) return Promise.resolve();
  if (!configPreenchida()) return Promise.resolve();
  return postScript({ segredo: estado.config.senha, acao: 'lerEstado' }).then(function (dados) {
    if (!dados || !dados.ok) throw new Error('resposta inesperada');
    var nuvemEm = dados.atualizadoEm || 0;
    if (!podeEditar()) {
      /* Leitor: só baixa, nunca envia — mesmo se o aparelho estiver "mais novo". */
      if (dados.estado && nuvemEm > (estado.atualizadoEm || 0)) {
        aplicarEstadoNuvem(dados.estado, nuvemEm);
        statusNuvem('Dados atualizados a partir da nuvem às ' + horaAgora() + ' (somente leitura).');
      } else {
        statusNuvem('Somente leitura: dados conferidos com a nuvem.');
      }
      return;
    }
    if (dados.estado && nuvemEm > (estado.atualizadoEm || 0)) {
      aplicarEstadoNuvem(dados.estado, nuvemEm);
      statusNuvem('Dados atualizados a partir da nuvem às ' + horaAgora() + '.');
    } else if (!dados.estado || (estado.atualizadoEm || 0) > nuvemEm) {
      if (!estado.atualizadoEm) { /* primeira subida de dados antigos */
        estado.atualizadoEm = Date.now();
        persistir();
      }
      return enviarEstado();
    } else {
      ultimoEnviadoEm = nuvemEm;
      statusNuvem('Dados já estão salvos na nuvem.');
    }
  }).catch(function (err) {
    statusNuvem('Sem internet ou script inacessível (' + (err && err.message ? err.message : err) +
      ') — fica no aparelho e sobe depois.');
  });
}

function sincronizar() {
  if (estaBloqueado()) return;
  var statusEl = document.getElementById('sync-status');
  var status2El = document.getElementById('sync-status2');
  var status = { set textContent(v) {
                   statusEl.textContent = v;
                   if (!status2El) return;
                   if (/^Sincronizando/.test(v)) status2El.textContent = '🟡 Sincronizando…';
                   else if (/sincronizado|compra|classifica/.test(v) && !/Não consegui|não bate|inesperada|Cole a URL/.test(v))
                     status2El.textContent = '🟢 Sincronizado às ' + horaCompletaAgora().slice(0, 5);
                   else status2El.textContent = '🔴 ' + v;
                 },
                 get textContent() { return statusEl.textContent; } };
  var url = estado.config.url.trim();
  if (!url) { status.textContent = 'Cole a URL do Apps Script e salve antes de sincronizar.'; return; }
  status.textContent = 'Sincronizando…';
  var btnSync2 = document.getElementById('btn-sync2');
  if (btnSync2) btnSync2.classList.add('sincronizando');
  postScript({ segredo: estado.config.senha, acao: 'compras' }).then(function (dados) {
    if (!dados || !Array.isArray(dados.compras)) {
      status.textContent = 'Resposta inesperada do script: ' + JSON.stringify(dados).slice(0, 120);
      return;
    }
    var existentes = {};
    estado.compras.forEach(function (c) { existentes[c.id] = c; });
    var novas = 0, atualizadas = 0;
    dados.compras.forEach(function (c) {
      if (!c.id) return;
      var local = existentes[String(c.id)];
      if (local) {
        /* classificação vinda do script (WhatsApp/IA) vence a local */
        if (c.setor && c.setor !== local.setor) { local.setor = c.setor; aprenderRegraSetor(local, c.setor); atualizadas++; }
        if (c.descricao && c.descricao !== local.descricao) { local.descricao = c.descricao; atualizadas++; }
        if (c.titular && c.titular !== local.titular) { local.titular = c.titular; atualizadas++; }
        return;
      }
      var cartaoId = mapearCartao(c.cartao);
      if (!cartaoId) return; /* cartão desconhecido: ignora (ex.: Klarna débito) */
      var nova = {
        id: String(c.id), data: c.data, loja: c.loja || 'Compra',
        valor: Number(c.valor) || 0,
        /* Nubank é sempre BRL, mesmo se a planilha trouxer SEK do atalho antigo. */
        moeda: cartaoId === 'nubank' ? 'BRL' : (c.moeda || 'SEK'),
        cartaoId: cartaoId, origem: 'applepay',
        setor: c.setor || null, descricao: c.descricao || '', titular: c.titular || ''
      };
      aplicarRegraSetor(nova); /* loja conhecida já entra classificada, fora da fila */
      estado.compras.push(nova);
      existentes[nova.id] = nova;
      novas++;
    });
    if (novas > 0 || atualizadas > 0) salvar(); /* sem mudança, não carimba nem sobe */
    renderCartoes(); renderCompras();
    status.textContent = (novas === 0 && atualizadas === 0)
      ? 'Tudo já estava sincronizado (' + dados.compras.length + ' compras no script).'
      : [novas ? novas + (novas === 1 ? ' compra nova' : ' compras novas') : '',
         atualizadas ? atualizadas + ' classificação(ões) atualizada(s)' : '']
        .filter(Boolean).join(' · ') + '.';
  }).catch(function (err) {
    status.textContent = (err && /senha não bate/.test(err.message))
      ? 'Senha não bate com a do script. Confira a senha na Config e no código.'
      : 'Não consegui falar com o script (' + (err && err.message ? err.message : err) +
        '). Confira a URL completa (termina em /exec), a implantação (acesso: qualquer pessoa) e a internet.';
  });
}

/* ---------- Eventos ---------- */
document.getElementById('btn-add-fixa').addEventListener('click', function () {
  if (!podeEditar()) return;
  var nome = prompt('Nome da conta fixa:');
  if (!nome || !nome.trim()) return;
  estado.fixas.push({ id: uid(), nome: nome.trim(), valor: 0, moeda: 'SEK', vencimento: null });
  salvar(); renderFixas();
});

document.getElementById('btn-add-parcelado').addEventListener('click', function () {
  if (!podeEditar()) return;
  var nome = prompt('Nome do parcelado (ex.: TV, celular):');
  if (!nome || !nome.trim()) return;
  garantirParcelados();
  estado.parcelados.push({ id: uid(), nome: nome.trim(), valorMes: 0, parcelaAtual: 0, parcelaTotal: 12 });
  salvar(); renderParcelados(); renderCartoes();
});

document.getElementById('compra-cartao').addEventListener('change', atualizarSufixoCompra);
document.getElementById('btn-add-compra').addEventListener('click', function () {
  if (!podeEditar()) return;
  var loja = document.getElementById('compra-loja').value.trim();
  var valor = parseValor(document.getElementById('compra-valor').value);
  var cartaoId = document.getElementById('compra-cartao').value;
  if (!loja || isNaN(valor) || valor <= 0) { alert('Preencha loja e um valor maior que zero.'); return; }
  var cartao = estado.cartoes.filter(function (c) { return c.id === cartaoId; })[0];
  var compraManual = {
    id: 'manual-' + uid(), data: new Date().toISOString(), loja: loja,
    valor: valor, moeda: cartao ? cartao.moeda : 'SEK', cartaoId: cartaoId, origem: 'manual', setor: null, descricao: '', titular: ''
  };
  aplicarRegraSetor(compraManual);
  estado.compras.push(compraManual);
  document.getElementById('compra-loja').value = '';
  document.getElementById('compra-valor').value = '';
  salvar(); renderCartoes(); renderCompras();
});

document.getElementById('btn-salvar-cfg').addEventListener('click', function () {
  if (!podeEditar()) return;
  estado.config.url = document.getElementById('cfg-url').value.trim();
  estado.config.senha = document.getElementById('cfg-senha').value;
  persistir(); /* config não carimba atualizadoEm: quem decide é a reconciliação */
  document.getElementById('sync-status').textContent = 'Salvo neste aparelho.';
  atualizarResumoConexao();
  pingHeartbeat();
  reconciliarNuvem();
});

document.getElementById('btn-sync').addEventListener('click', function () {
  estado.config.url = document.getElementById('cfg-url').value.trim();
  estado.config.senha = document.getElementById('cfg-senha').value;
  persistir();
  reconciliarNuvem().then(sincronizar);
});

document.getElementById('btn-enviar-nuvem').addEventListener('click', function () {
  if (!podeEditar()) return;
  estado.config.url = document.getElementById('cfg-url').value.trim();
  estado.config.senha = document.getElementById('cfg-senha').value;
  persistir();
  if (!estado.atualizadoEm) { estado.atualizadoEm = Date.now(); persistir(); }
  ultimoEnviadoEm = 0; /* força o envio mesmo se achar que já subiu */
  enviarEstado();
});

document.getElementById('btn-baixar-nuvem').addEventListener('click', function () {
  if (!podeEditar()) return;
  estado.config.url = document.getElementById('cfg-url').value.trim();
  estado.config.senha = document.getElementById('cfg-senha').value;
  persistir();
  if (!confirm('Baixar os dados da nuvem e substituir os deste aparelho?')) return;
  baixarEstado();
});

document.getElementById('btn-exportar').addEventListener('click', function () {
  if (!podeEditar()) return;
  var blob = new Blob([JSON.stringify(estado, null, 2)], { type: 'application/json' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'financas-backup.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

document.getElementById('importar-arquivo').addEventListener('change', function (ev) {
  if (!podeEditar()) return;
  var arquivo = ev.target.files[0];
  if (!arquivo) return;
  var leitor = new FileReader();
  leitor.onload = function () {
    try {
      var dados = JSON.parse(leitor.result);
      if (!dados || dados.versao !== 1) throw new Error('formato');
      estado = dados;
      if (!estado.config) estado.config = { url: '', senha: '' };
  if (!estado.acesso || typeof estado.acesso !== 'object' ||
      (!estado.acesso.editorHash && !estado.acesso.leitorHash)) estado.acesso = null;
      if (typeof estado.atualizadoEm !== 'number') estado.atualizadoEm = 0;
      if (!estado.cartoesPagosPorCiclo) estado.cartoesPagosPorCiclo = {};
      garantirParcelados();
      garantirAutomacoes(estado);
      if (!estado.valoresVariaveisPorCiclo) estado.valoresVariaveisPorCiclo = {};
      (estado.compras || []).forEach(function (c) {
        if (c.setor === undefined) c.setor = null;
        if (c.descricao === undefined) c.descricao = '';
        if (c.titular === undefined) c.titular = '';
      });
      if (!estado.acesso || typeof estado.acesso !== 'object' ||
          (!estado.acesso.editorHash && !estado.acesso.leitorHash)) estado.acesso = null;
      salvar(); renderTudo(); verificarAcessoAposEstado();
      alert('Backup importado.');
    } catch (e) {
      alert('Arquivo inválido.');
    }
  };
  leitor.readAsText(arquivo);
});

/* Navegação por abas */
function irParaAba(nome) {
  var abaRodape = nome === 'parcelados' ? 'cartoes' : nome;
  document.querySelectorAll('#abas button').forEach(function (b) {
    var ativa = b.dataset.aba === abaRodape;
    b.classList.toggle('ativa', ativa);
    if (ativa) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('.aba').forEach(function (sec) { sec.classList.remove('ativa'); });
  var alvo = document.getElementById('aba-' + nome);
  if (alvo) alvo.classList.add('ativa');
  abaAtual = nome;
  if (typeof RENDER_ABA !== 'undefined' && RENDER_ABA[nome]) { RENDER_ABA[nome](); aplicarPermissoes(); }
  window.scrollTo(0, 0);
}
document.querySelectorAll('#abas button').forEach(function (btn) {
  btn.addEventListener('click', function () { irParaAba(btn.dataset.aba); });
});
document.getElementById('btn-voltar-cartoes').addEventListener('click', function () { irParaAba('cartoes'); });

function tipoDoCartao(id) {
  var c = estado.cartoes.filter(function (x) { return x.id === id; })[0];
  return c ? (c.tipo || 'credito') : 'credito';
}
function nomeDoCartao(id) {
  var c = estado.cartoes.filter(function (x) { return x.id === id; })[0];
  return c ? c.nome : id;
}
function ehHistorico(c) {
  return c.historico || String(c.id).indexOf('dez-') === 0 ||
    (c.loja || '').indexOf('planilha antiga') >= 0;
}
function renderCompras() {
  var ciclo = cicloVisto();
  var doCiclo = estado.compras.filter(function (c) {
    var d = new Date(c.data); return d >= ciclo.inicio && d < ciclo.proximo;
  }).sort(function (a, b) { return new Date(b.data) - new Date(a.data); });
  var tot = { credito: 0, debito: 0, brl: 0 };
  doCiclo.forEach(function (c) {
    if (c.moeda === 'BRL') tot.brl += Number(c.valor) || 0;
    else tot[tipoDoCartao(c.cartaoId)] += Number(c.valor) || 0;
  });
  document.getElementById('compras-credito').textContent = fmtValor(tot.credito, 'SEK');
  document.getElementById('compras-debito').textContent = fmtValor(tot.debito, 'SEK');
  document.getElementById('compras-brl').textContent = fmtValor(tot.brl, 'BRL');
  [['credito', 'lista-compras-credito'], ['debito', 'lista-compras-debito']].forEach(function (par) {
    var ul = document.getElementById(par[1]); ul.innerHTML = '';
    var itens = doCiclo.filter(function (c) { return tipoDoCartao(c.cartaoId) === par[0]; });
    if (!itens.length) { ul.innerHTML = '<li class="muted">Nenhuma compra neste ciclo.</li>'; return; }
    itens.forEach(function (c) {
      var li = document.createElement('li');
      var d = new Date(c.data);
      li.innerHTML = '<div class="item-corpo"><div class="nome"></div><div class="sub"></div></div><strong></strong>';
      li.querySelector('.nome').textContent = c.loja || 'Compra';
      li.querySelector('.sub').textContent = (c.titular ? c.titular + ' · ' : '') +
        nomeDoCartao(c.cartaoId) + ' · ' +
        d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) +
        (c.origem === 'applepay' ? ' · Apple Pay' : '') +
        ' · ' + (c.setor || 'sem setor') + (c.descricao ? ' · “' + c.descricao + '”' : '');
      li.querySelector('strong').textContent = fmtValor(c.valor, c.moeda || 'SEK');
      ul.appendChild(li);
    });
  });
  renderFila(doCiclo);
  renderGraficoSetores(doCiclo);
  renderGraficoEvolucao(ciclo);
  aplicarPermissoes();
}

function renderFila(doCiclo) {
  var pendentes = doCiclo.filter(function (c) { return !c.setor && !ehHistorico(c); });
  document.getElementById('fila-titulo').textContent =
    'Aguardando classificação (' + pendentes.length + ')';
  document.getElementById('card-fila').style.display = pendentes.length ? '' : 'none';
  var wrap = document.getElementById('lista-fila');
  wrap.innerHTML = '';
  pendentes.forEach(function (c) {
    var item = document.createElement('div');
    item.className = 'fila-item';
    var cab = document.createElement('div');
    cab.className = 'resumo-linha';
    cab.innerHTML = '<span class="nome"></span><strong></strong>';
    cab.querySelector('.nome').textContent = (c.loja || 'Compra') +
      (c.titular ? ' · ' + c.titular : '') + ' · ' + nomeDoCartao(c.cartaoId);
    cab.querySelector('strong').textContent = fmtValor(c.valor, c.moeda || 'SEK');
    item.appendChild(cab);
    var input = document.createElement('input');
    input.type = 'text'; input.placeholder = 'O que foi? Ex.: cigarro, energético, roupas…';
    input.value = c.descricao || '';
    item.appendChild(input);
    var sugestao = document.createElement('div');
    sugestao.className = 'muted';
    item.appendChild(sugestao);
    var chips = document.createElement('div');
    chips.className = 'chips';
    SETORES.forEach(function (setor) {
      var chip = document.createElement('button');
      chip.className = 'chip'; chip.textContent = setor;
      chip.style.borderColor = CORES_SETOR[setor];
      chip.addEventListener('click', function () {
        if (!podeEditar()) return;
        classificarCompra(c, setor, input.value.trim());
      });
      chips.appendChild(chip);
    });
    item.appendChild(chips);
    function atualizarSugestao() {
      var sug = sugerirSetor(input.value + ' ' + (c.loja || ''));
      sugestao.textContent = input.value.trim() ? 'Sugestão: ' + sug + ' (toque no chip pra confirmar)' : '';
      chips.querySelectorAll('.chip').forEach(function (ch) {
        ch.classList.toggle('sugerido', ch.textContent === sug && !!input.value.trim());
      });
    }
    input.addEventListener('input', atualizarSugestao);
    atualizarSugestao();
    wrap.appendChild(item);
  });
}

function renderGraficoSetores(doCiclo) {
  var porSetor = {}, totalSek = 0, totalBrl = 0;
  doCiclo.forEach(function (c) {
    if (ehHistorico(c) && !c.setor) return; /* totais antigos sem classificação: fora do gráfico */
    var v = Number(c.valor) || 0;
    if (c.moeda === 'BRL') { totalBrl += v; return; }
    var chave = c.setor || 'Sem setor';
    porSetor[chave] = (porSetor[chave] || 0) + v;
    totalSek += v;
  });
  var entradas = Object.keys(porSetor).map(function (k) { return [k, porSetor[k]]; })
    .sort(function (a, b) { return b[1] - a[1]; });
  var graf = document.getElementById('grafico-setores');
  var leg = document.getElementById('legenda-setores');
  document.getElementById('setores-brl').textContent =
    totalBrl > 0 ? 'Nubank fora do gráfico: ' + fmtValor(totalBrl, 'BRL') + ' neste ciclo.' : '';
  if (!entradas.length || totalSek <= 0) {
    graf.innerHTML = '<p class="muted">Sem compras em SEK neste ciclo ainda.</p>';
    leg.innerHTML = ''; return;
  }
  /* Donut SVG */
  var R = 70, C = 2 * Math.PI * R, acumulado = 0, circulos = '';
  entradas.forEach(function (e) {
    var frac = e[1] / totalSek;
    circulos += '<circle cx="90" cy="90" r="' + R + '" fill="none" stroke="' + (CORES_SETOR[e[0]] || '#98989f') +
      '" stroke-width="26" stroke-dasharray="' + (frac * C) + ' ' + C +
      '" stroke-dashoffset="' + (-acumulado * C) + '" transform="rotate(-90 90 90)"/>';
    acumulado += frac;
  });
  graf.innerHTML = '<svg viewBox="0 0 180 180" class="donut" role="img" aria-label="Gráfico de setores">' +
    circulos +
    '<text x="90" y="86" text-anchor="middle" class="donut-total">' + fmtValor(totalSek, 'SEK') + '</text>' +
    '<text x="90" y="106" text-anchor="middle" class="donut-sub">no ciclo</text></svg>';
  leg.innerHTML = '';
  entradas.forEach(function (e) {
    var pct = Math.round(e[1] / totalSek * 100);
    var linha = document.createElement('div');
    linha.className = 'setor-linha';
    linha.innerHTML = '<span class="ponto"></span><span class="setor-nome"></span>' +
      '<span class="setor-barra"><span></span></span><strong></strong>';
    linha.querySelector('.ponto').style.background = CORES_SETOR[e[0]] || '#98989f';
    linha.querySelector('.setor-nome').textContent = e[0];
    var barra = linha.querySelector('.setor-barra span');
    barra.style.width = pct + '%'; barra.style.background = CORES_SETOR[e[0]] || '#98989f';
    linha.querySelector('strong').textContent = fmtValor(e[1], 'SEK') + ' · ' + pct + '%';
    leg.appendChild(linha);
  });
}

/* Evolução: total do mês de cada ciclo fechado + ciclo atual (barras SVG). */
function renderGraficoEvolucao(ciclo) {
  var el = document.getElementById('grafico-evolucao');
  if (!el) return;
  garantirAutomacoes(estado);
  var atual = totaisGeraisCiclo(ciclo);
  var pontos = estado.historicoCiclos
    .filter(function (h) { return h.chave !== ciclo.chave; })
    .map(function (h) {
      var c = cicloPorChave(h.chave);
      return { rotulo: c ? MESES[c.inicio.getMonth()] : h.chave, valor: Number(h.totalMes) || 0, atual: false };
    });
  pontos.push({ rotulo: MESES[ciclo.inicio.getMonth()], valor: atual.totalMes, atual: true });
  pontos = pontos.slice(-8);
  var max = Math.max.apply(null, pontos.map(function (p) { return p.valor; }).concat([1]));
  var larguraBarra = 44, alturaMax = 110, largura = Math.max(220, pontos.length * larguraBarra + 16);
  var svg = '<svg viewBox="0 0 ' + largura + ' 150" class="grafico-evolucao-svg" role="img" aria-label="Evolução do total por ciclo">';
  pontos.forEach(function (p, i) {
    var h = Math.max(3, Math.round(p.valor / max * alturaMax));
    var x = 8 + i * larguraBarra, y = 122 - h;
    svg += '<rect x="' + x + '" y="' + y + '" width="30" height="' + h + '" rx="5" fill="' +
      (p.atual ? '#bf5af2' : '#3a4358') + '"/>' +
      '<text x="' + (x + 15) + '" y="' + (y - 5) + '" text-anchor="middle" class="evolucao-valor">' +
      Math.round(p.valor).toLocaleString('sv-SE') + '</text>' +
      '<text x="' + (x + 15) + '" y="140" text-anchor="middle" class="evolucao-rotulo">' + p.rotulo + '</text>';
  });
  svg += '</svg>';
  el.innerHTML = svg + (pontos.length === 1
    ? '<p class="muted">Só o ciclo atual por enquanto — os próximos ciclos entram aqui ao fechar.</p>' : '');
}

/* ---------- Aba Parcelados ---------- */
function campoTexto(rotulo, valor, aoMudar) {
  var label = document.createElement('label');
  label.textContent = rotulo;
  var input = document.createElement('input');
  input.type = 'text';
  input.value = valor || '';
  input.disabled = !podeEditar();
  input.addEventListener('change', function () {
    if (!podeEditar()) return;
    var v = input.value.trim();
    if (v) aoMudar(v); else input.value = valor || '';
  });
  label.appendChild(input);
  return label;
}

document.getElementById('btn-klarna-parcelados').addEventListener('click', function () {
  if (!podeEditar()) return;
  var pagosCartao = cartoesPagosDoCiclo(cicloVisto().chave);
  if (pagosCartao['klarna']) delete pagosCartao['klarna']; else pagosCartao['klarna'] = true;
  salvar(); renderParcelados(); renderCartoes(); renderFixas();
});

function renderParcelados() {
  garantirParcelados();
  var ciclo = cicloVisto();
  var klarnaPago = !!cartoesPagosDoCiclo(ciclo.chave)['klarna'];
  var wrap = document.getElementById('lista-parcelados');
  wrap.innerHTML = '';

  var ativos = 0, totalRestante = 0, pagosCiclo = 0, proximo = null;
  estado.parcelados.forEach(function (p) {
    var c = contasParcelado(p, ciclo);
    if (!c.ativo) return;
    ativos++;
    totalRestante += c.faltaValor;
    if (klarnaPago) pagosCiclo++;
    if (!proximo || c.faltam < proximo.contas.faltam)
      proximo = { nome: p.nome, contas: c };
  });
  document.getElementById('parcelados-total-mes').textContent = fmtValor(totalParcelados(ciclo), 'SEK');
  document.getElementById('parcelados-total-restante').textContent = fmtValor(totalRestante, 'SEK');
  document.getElementById('parcelados-ativos').textContent = String(ativos);
  document.getElementById('parcelados-proximo').textContent = proximo
    ? proximo.nome + ' · ' + proximo.contas.termino : '—';
  document.getElementById('parcelados-ciclo-status').textContent = ativos
    ? (klarnaPago ? pagosCiclo + ' de ' + ativos + ' pagas ✓ (Klarna pago)' : 'a pagar (fatura Klarna em aberto)') : '—';
  var btnKlarna = document.getElementById('btn-klarna-parcelados');
  if (btnKlarna) {
    btnKlarna.className = 'btn-pagamento' + (klarnaPago ? ' pago' : '');
    btnKlarna.textContent = klarnaPago ? 'Pago ✓' : 'Confirmar pagamento';
    btnKlarna.setAttribute('aria-label', klarnaPago
      ? 'Desfazer pagamento da fatura Klarna deste ciclo'
      : 'Confirmar pagamento da fatura Klarna deste ciclo');
    btnKlarna.setAttribute('aria-pressed', klarnaPago ? 'true' : 'false');
    btnKlarna.disabled = !podeEditar();
  }
  var txtKlarna = document.getElementById('klarna-parcelados-status');
  if (txtKlarna) txtKlarna.textContent = klarnaPago
    ? 'Fatura Klarna deste ciclo paga ✓ — parcelas pagas'
    : 'Fatura Klarna deste ciclo a pagar — parcelas em aberto';

  if (estado.parcelados.length === 0) {
    var vazio = document.createElement('div');
    vazio.className = 'card vazio';
    vazio.textContent = 'Nenhum parcelado por aqui.';
    wrap.appendChild(vazio);
  }

  /* Ativos primeiro (quem termina antes, primeiro); quitados por último. */
  var ordenados = estado.parcelados.slice().sort(function (a, b) {
    var ca = contasParcelado(a, ciclo), cb = contasParcelado(b, ciclo);
    if (ca.ativo !== cb.ativo) return ca.ativo ? -1 : 1;
    return ca.faltam - cb.faltam;
  });

  ordenados.forEach(function (p) {
    var c = contasParcelado(p, ciclo);
    var pagoCiclo = klarnaPago && c.ativo;
    var card = document.createElement('div');
    card.className = 'card parcelado-card' + (c.ativo ? '' : ' quitado') + (pagoCiclo ? ' pago' : '');

    var cab = document.createElement('div');
    cab.className = 'cartao-cab';
    var icone = imgIcone(p.nome, 'icone-item') || imgIcone('Klarna', 'icone-item');
    if (icone) cab.appendChild(icone);
    var h = document.createElement('h2'); h.textContent = p.nome;
    cab.appendChild(h);
    var valorMes = document.createElement('span'); valorMes.className = 'moeda';
    valorMes.textContent = fmtValor(c.valor, 'SEK') + '/mês';
    cab.appendChild(valorMes);
    card.appendChild(cab);

    var barra = document.createElement('div');
    barra.className = 'barra';
    var preenchido = document.createElement('div');
    preenchido.style.width = c.pct + '%';
    barra.appendChild(preenchido);
    card.appendChild(barra);

    var detalhes = document.createElement('div');
    detalhes.className = 'parcelado-detalhes';
    function detalhe(rotulo, valor, classe) {
      var d = document.createElement('div');
      d.className = 'parcelado-detalhe';
      var r = document.createElement('span'); r.textContent = rotulo;
      var v = document.createElement('strong'); v.textContent = valor;
      if (classe) v.className = classe;
      d.appendChild(r); d.appendChild(v);
      detalhes.appendChild(d);
    }
    detalhe('Parcela', c.atual + '/' + c.total + ' · ' + c.pct + '% pago');
    detalhe('Já pagou', fmtValor(c.jaPagou, 'SEK'), 'verde');
    detalhe('Ainda falta', c.ativo
      ? c.faltam + '× ' + fmtValor(c.valor, 'SEK') + ' = ' + fmtValor(c.faltaValor, 'SEK')
      : fmtValor(0, 'SEK'), c.ativo ? 'amarelo' : 'verde');
    detalhe('Término previsto', c.ativo ? c.termino : 'quitado 🎉');
    detalhe('Neste ciclo', !c.ativo ? '—' : pagoCiclo ? 'parcela paga ✓' : 'parcela a pagar',
      pagoCiclo ? 'verde' : 'amarelo');
    detalhe('Valor total', fmtValor(c.total * c.valor, 'SEK'));
    card.appendChild(detalhes);

    var campos = document.createElement('div');
    campos.className = 'campos';
    campos.appendChild(campoTexto('Nome', p.nome, function (v) {
      p.nome = v; salvar(); renderParcelados();
    }));
    campos.appendChild(campoNumero('Valor/mês', p.valorMes, function (v) {
      p.valorMes = Math.max(0, v); salvar(); renderParcelados(); renderCartoes();
    }));
    campos.appendChild(campoNumero('Parcela atual', p.parcelaAtual, function (v) {
      p.parcelaAtual = Math.min(p.parcelaTotal, Math.max(0, Math.round(v)));
      salvar(); renderParcelados(); renderCartoes();
    }, 0, 99));
    campos.appendChild(campoNumero('Total parcelas', p.parcelaTotal, function (v) {
      p.parcelaTotal = Math.max(1, Math.round(v));
      if (p.parcelaAtual > p.parcelaTotal) p.parcelaAtual = p.parcelaTotal;
      salvar(); renderParcelados(); renderCartoes();
    }, 1, 99));
    card.appendChild(campos);

    var remover = document.createElement('button');
    remover.className = 'btn secundario so-editor';
    remover.textContent = 'Remover parcelado';
    remover.addEventListener('click', function () {
      if (!podeEditar()) return;
      if (!confirm('Remover o parcelado "' + p.nome + '"?')) return;
      estado.parcelados = estado.parcelados.filter(function (x) { return x.id !== p.id; });
      salvar(); renderParcelados(); renderCartoes();
    });
    card.appendChild(remover);
    wrap.appendChild(card);
  });
  aplicarPermissoes();
}

var ICONES_POUPANCA = {
  pc: 'data:image/webp;base64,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',
  emergencia: 'data:image/webp;base64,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'
};
function iconePoupanca(nome) {
  var n = (nome || '').toLowerCase();
  if (n.indexOf('pc') >= 0 || n.indexOf('gamer') >= 0 || n.indexOf('computador') >= 0) return ICONES_POUPANCA.pc;
  if (n.indexOf('emerg') >= 0) return ICONES_POUPANCA.emergencia;
  return null;
}
function renderPoupancas() {
  var wrap = document.getElementById('lista-poupancas');
  wrap.innerHTML = '';
  var totGuardado = 0, totAporte = 0;
  estado.poupancas.forEach(function (p) {
    totGuardado += Number(p.guardado) || 0;
    totAporte += Number(p.aporteMensal) || 0;
    var meta = Number(p.meta) || 0, guardado = Number(p.guardado) || 0;
    var falta = Math.max(0, meta - guardado);
    var pct = meta > 0 ? Math.min(100, Math.round(guardado / meta * 100)) : 0;
    var meses = (falta > 0 && p.aporteMensal > 0) ? Math.ceil(falta / p.aporteMensal) : null;
    var card = document.createElement('div');
    card.className = 'card poup-card';
    card.innerHTML = '<div class="poup-topo"><img class="poup-icone" alt=""><div class="poup-titulos">' +
      '<div class="resumo-linha"><strong class="nome"></strong><strong class="pct"></strong></div></div></div>' +
      '<div class="barra"><div></div></div><div class="muted info"></div><div class="campos"></div>';
    card.querySelector('.nome').textContent = p.nome;
    var icone = iconePoupanca(p.nome);
    var img = card.querySelector('.poup-icone');
    if (icone) img.src = icone; else img.remove();
    card.querySelector('.pct').textContent = meta > 0 ? pct + '%' : '';
    card.querySelector('.barra div').style.width = pct + '%';
    card.querySelector('.info').textContent =
      fmtValor(guardado, 'SEK') + (meta > 0 ? ' de ' + fmtValor(meta, 'SEK') + ' · faltam ' + fmtValor(falta, 'SEK') : ' guardados · defina a meta') +
      (meses !== null ? ' · no ritmo atual, ~' + meses + (meses === 1 ? ' mês' : ' meses') : '') +
      (meta > 0 && falta === 0 ? ' · meta atingida 🎉' : '') +
      (p.aporteMensal > 0 ? ' · aporte automático na virada do ciclo' +
        (p.ultimoAporteCiclo === cicloAtual().chave ? ' (já lançado neste ciclo)' : '') : '');
    var campos = card.querySelector('.campos');
    campos.className = 'poup-valores';
    [['Meta', 'meta'], ['Guardado', 'guardado'], ['Aporte/mês', 'aporteMensal']].forEach(function (par) {
      var linha = document.createElement('div');
      linha.className = 'resumo-linha poup-valor-linha';
      var rot = document.createElement('span'); rot.textContent = par[0];
      var dir = document.createElement('span'); dir.className = 'poup-valor-dir';
      var val = document.createElement('strong');
      val.textContent = fmtValor(Number(p[par[1]]) || 0, 'SEK');
      dir.appendChild(val);
      if (podeEditar()) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-editar-valor';
        btn.textContent = '✏️';
        btn.title = 'Editar ' + par[0].toLowerCase();
        btn.setAttribute('aria-label', 'Editar ' + par[0].toLowerCase() + ' de ' + p.nome);
        (function (campo) {
          btn.addEventListener('click', function () { abrirPopupValorPoupanca(p, campo); });
        })(par[1]);
        dir.appendChild(btn);
      }
      linha.appendChild(rot); linha.appendChild(dir);
      campos.appendChild(linha);
    });
    var aportar = document.createElement('button');
    aportar.className = 'btn primario so-editor';
    aportar.textContent = 'Aportar neste ciclo' + (p.aporteMensal ? ' (' + fmtValor(p.aporteMensal, 'SEK') + ')' : '');
    aportar.addEventListener('click', function () {
      if (!podeEditar()) return;
      var v = p.aporteMensal > 0 ? p.aporteMensal : parseValor(prompt('Valor do aporte (kr):') || '');
      if (!v || isNaN(v)) return;
      p.guardado = (Number(p.guardado) || 0) + v;
      p.ultimoAporteCiclo = cicloAtual().chave; /* não duplicar com o automático */
      salvar(); renderPoupancas();
    });
    card.appendChild(aportar);
    var remover = document.createElement('button');
    remover.type = 'button';
    remover.className = 'poup-remover so-editor';
    remover.textContent = '✕';
    remover.title = 'Remover meta';
    remover.setAttribute('aria-label', 'Remover meta ' + p.nome);
    remover.addEventListener('click', function () {
      if (!podeEditar()) return;
      if (!confirm('Remover a meta "' + p.nome + '"?')) return;
      estado.poupancas = estado.poupancas.filter(function (x) { return x.id !== p.id; });
      salvar(); renderPoupancas();
    });
    card.appendChild(remover);
    wrap.appendChild(card);
  });
  document.getElementById('poup-total').textContent = fmtValor(totGuardado, 'SEK');
  document.getElementById('poup-aporte').textContent = fmtValor(totAporte, 'SEK');
  aplicarPermissoes();
}



/* Card do salário (Início e Fixas): solicita o salário a cada ciclo.
   Cada ciclo é independente: sobra = salário − total do mês, sem somar
   nada do mês anterior nem carregar falta pro seguinte. */
function renderSalarioCard(el, ciclo, t, compacto) {
  if (!el) return;
  el.innerHTML = '';
  el.className = 'salario-card' + (compacto ? ' compacto' : '');
  var salario = salarioDoCiclo(ciclo);
  var topo = document.createElement('div'); topo.className = 'salario-topo';
  var rot = document.createElement('span'); rot.className = 'inicio-rotulo';
  rot.textContent = compacto ? 'Salário do ciclo' : '💰 Salário do ciclo';
  topo.appendChild(rot);
  if (podeEditar() && salario) {
    var acoes = document.createElement('span'); acoes.className = 'salario-acoes';
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'btn-editar-valor salario-editar';
    btn.textContent = '✏️'; btn.title = 'Editar salário';
    btn.setAttribute('aria-label', 'Editar salário deste ciclo');
    btn.addEventListener('click', function () { abrirPopupSalario(ciclo); });
    acoes.appendChild(btn);
    topo.appendChild(acoes);
  }
  el.appendChild(topo);

  if (!salario) {
    var pergunta = document.createElement('div');
    pergunta.className = 'salario-pergunta';
    pergunta.textContent = ciclo.deslocamento > 0
      ? 'Quanto vai ser o salário deste ciclo?'
      : 'Quanto foi o salário deste ciclo?';
    el.appendChild(pergunta);
    var ajuda = document.createElement('div');
    ajuda.className = 'salario-ajuda';
    ajuda.textContent = podeEditar()
      ? 'Impute o salário deste ciclo pra ver quanto já está comprometido e quanto sobra.'
      : 'Ainda não foi imputado neste ciclo.';
    el.appendChild(ajuda);
    if (podeEditar()) {
      var form = document.createElement('div'); form.className = 'salario-form';
      var wrap = document.createElement('label'); wrap.className = 'salario-campo';
      var txt = document.createElement('span'); txt.textContent = 'Salário deste ciclo';
      var inputSalario = document.createElement('input');
      inputSalario.className = 'salario-input-salario'; inputSalario.placeholder = '0,00';
      inputSalario.setAttribute('aria-label', 'Salário deste ciclo');
      wrap.appendChild(txt);
      wrap.appendChild(prepararInputValor(inputSalario, 'SEK'));
      form.appendChild(wrap);
      var btnSalvar = document.createElement('button');
      btnSalvar.type = 'button'; btnSalvar.className = 'btn primario salario-btn';
      btnSalvar.textContent = 'Imputar salário';
      function imputar() {
        if (!podeEditar()) return;
        var vSalario = parseValor(inputSalario.value);
        if (!(vSalario > 0)) { inputSalario.focus(); return; }
        garantirAutomacoes(estado);
        estado.salarioPorCiclo[ciclo.chave] = vSalario;
        salvar(); renderInicio(); renderFixas(); renderFernanda();
      }
      btnSalvar.addEventListener('click', imputar);
      inputSalario.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') imputar(); });
      form.appendChild(btnSalvar);
      el.appendChild(form);
    }
    return;
  }

  var comprometido = t.totalMes;
  var sobra = salario - comprometido;
  var pct = Math.round(comprometido / salario * 100);
  var sobraEl = document.createElement('div');
  sobraEl.className = 'salario-sobra ' + (sobra >= 0 ? 'verde' : 'vermelho');
  sobraEl.textContent = (sobra >= 0 ? 'Sobra ' : 'Falta ') + fmtValor(Math.abs(sobra), 'SEK');
  el.appendChild(sobraEl);
  var detalhe = document.createElement('div');
  detalhe.className = 'salario-detalhe';
  detalhe.textContent = 'Salário ' + fmtValor(salario, 'SEK') +
    ' − comprometido ' + fmtValor(comprometido, 'SEK') + ' (' + pct + '% do salário)' +
    (t.faltaPagar > 0 ? ' · falta pagar ' + fmtValor(t.faltaPagar, 'SEK') : ' · tudo pago ✓');
  el.appendChild(detalhe);
  var barra = document.createElement('div'); barra.className = 'barra salario-barra';
  var fill = document.createElement('div');
  fill.style.width = Math.min(100, Math.max(0, pct)) + '%';
  if (sobra < 0) fill.className = 'estourado';
  barra.appendChild(fill);
  el.appendChild(barra);
  var legenda = document.createElement('div');
  legenda.className = 'salario-legenda';
  legenda.textContent = pct + '% do salário comprometido' +
    (ciclo.deslocamento > 0 ? ' · ciclo futuro — projeção'
      : ciclo.deslocamento < 0 ? ' · ciclo anterior'
      : ' · ' + ciclo.diasRestantes + (ciclo.diasRestantes === 1 ? ' dia' : ' dias') + ' pro próximo salário');
  el.appendChild(legenda);
}

/* ---------- Aba Início (menu principal com resumos) ---------- */
function renderInicio() {
  var ciclo = cicloVisto();
  var t = totaisGeraisCiclo(ciclo);
  var tc = totaisCartoes(ciclo);
  if (t.snapshot) tc = { sek: t.totalCartoes, sekPago: t.cartoesPagos, sekEstimada: false,
    brl: tc.brl, brlPago: tc.brlPago };
  var nome = modoAcesso === 'leitor' ? 'Fernanda' : 'Sidney';
  var hora = new Date().getHours();
  var saudacao = hora < 6 ? 'Boa noite' : hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  document.getElementById('inicio-saudacao').textContent = saudacao + ', ' + nome + '!';
  document.getElementById('inicio-ciclo').textContent =
    'Ciclo de ' + MESES_LONGOS[ciclo.inicio.getMonth()] +
    (ciclo.inicio.getFullYear() !== new Date().getFullYear() ? '/' + ciclo.inicio.getFullYear() : '');
  document.getElementById('inicio-ciclo-datas').textContent =
    fmtData(ciclo.inicio) + ' → ' + fmtData(ciclo.proximo) +
    (ciclo.deslocamento > 0 ? ' · ciclo futuro — projeção'
      : ciclo.deslocamento < 0 ? ' · ciclo anterior'
      : ' · próximo salário em ' + ciclo.diasRestantes +
        (ciclo.diasRestantes === 1 ? ' dia' : ' dias'));
  /* Anel: quanto do ciclo já passou. */
  var hoje = new Date(); hoje = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  var totalDias = Math.max(1, Math.round((ciclo.proximo - ciclo.inicio) / 86400000));
  var passados = Math.min(totalDias, Math.max(0, Math.round((hoje - ciclo.inicio) / 86400000)));
  var circ = 2 * Math.PI * 36;
  var salario = salarioDoCiclo(ciclo);
  var anel = document.getElementById('inicio-anel-progresso');
  if (salario) {
    /* Anel = % do salário já comprometido; dias ficam nas datas do hero. */
    var pctSalario = Math.round(t.totalMes / salario * 100);
    anel.style.strokeDasharray = (Math.min(100, Math.max(0, pctSalario)) / 100 * circ) + ' ' + circ;
    document.getElementById('inicio-dias').textContent = pctSalario + '%';
    document.getElementById('inicio-dias-rotulo').textContent = 'do salário comprometido';
  } else if (ciclo.deslocamento < 0) {
    anel.style.strokeDasharray = circ + ' ' + circ;
    document.getElementById('inicio-dias').textContent = '‹';
    document.getElementById('inicio-dias-rotulo').textContent = 'ciclo anterior';
  } else if (ciclo.deslocamento > 0) {
    anel.style.strokeDasharray = '0 ' + circ;
    document.getElementById('inicio-dias').textContent = String(ciclo.diasAteInicio);
    document.getElementById('inicio-dias-rotulo').textContent =
      ciclo.diasAteInicio === 1 ? 'dia até lá' : 'dias até lá';
  } else {
    anel.style.strokeDasharray = (passados / totalDias * circ) + ' ' + circ;
    document.getElementById('inicio-dias').textContent = String(ciclo.diasRestantes);
    document.getElementById('inicio-dias-rotulo').textContent =
      ciclo.diasRestantes === 1 ? 'dia pro salário' : 'dias pro salário';
  }
  renderSalarioCard(document.getElementById('inicio-salario'), ciclo, t, false);

  /* Total do mês + status. */
  document.getElementById('inicio-total').textContent = fmtValor(t.totalMes, 'SEK');
  var status = document.getElementById('inicio-total-status');
  if (t.faltaPagar <= 0) {
    status.textContent = 'Tudo pago ✓ — ciclo tranquilo';
    status.className = 'inicio-total-status verde';
  } else {
    status.textContent = 'Falta pagar ' + fmtValor(t.faltaPagar, 'SEK');
    status.className = 'inicio-total-status amarelo';
  }
  var pagoMes = t.totalMes - t.faltaPagar;
  document.getElementById('inicio-total-barra').style.width =
    (t.totalMes > 0 ? Math.min(100, Math.max(0, pagoMes / t.totalMes * 100)) : 0) + '%';

  /* Transferência pra Fernanda: valor + status (entra no total). */
  document.getElementById('inicio-fernanda-valor').textContent = fmtValor(t.transferencia, 'SEK');
  document.getElementById('inicio-fernanda-detalhe').textContent = t.transferencia <= 0
    ? 'Defina o valor deste ciclo — depende de quanto sobra'
    : transferenciaConfirmada(ciclo) ? 'Transferido ✓ · já no total do mês'
    : 'A transferir · já no total do mês';

  /* Fixas: total + pagas x/y. */
  var pagos = pagosDoCiclo(ciclo.chave);
  var qtdDevidas = 0, qtdPagas = 0;
  estado.fixas.forEach(function (f) {
    if (!devidoNesteCiclo(f, ciclo)) return;
    qtdDevidas++; if (pagos[f.id]) qtdPagas++;
  });
  document.getElementById('inicio-fixas-valor').textContent = fmtValor(t.totalFixas, 'SEK');
  document.getElementById('inicio-fixas-detalhe').textContent =
    qtdPagas + ' de ' + qtdDevidas + ' pagas' +
    (qtdDevidas && qtdPagas === qtdDevidas ? ' ✓' : '') +
    (t.totalFixasBrl > 0 ? ' · + ' + fmtValor(t.totalFixasBrl, 'BRL') + ' à parte' : '');

  /* Cartões: faturas SEK + status. */
  var pagosCartao = cartoesPagosDoCiclo(ciclo.chave);
  var cartoesSek = estado.cartoes.filter(function (c) { return c.moeda !== 'BRL'; });
  var cartoesPagos = cartoesSek.filter(function (c) { return pagosCartao[c.id]; }).length;
  document.getElementById('inicio-cartoes-valor').textContent =
    fmtValor(tc.sek, 'SEK') + (tc.sekEstimada ? ' (estimada)' : '');
  document.getElementById('inicio-cartoes-detalhe').textContent =
    cartoesPagos + ' de ' + cartoesSek.length + ' faturas pagas' +
    (cartoesSek.length && cartoesPagos === cartoesSek.length ? ' ✓' : '');

  /* Compras: crédito/débito do ciclo + maior setor. */
  var credito = 0, debito = 0;
  estado.compras.forEach(function (c) {
    var d = new Date(c.data);
    if (isNaN(d) || d < ciclo.inicio || d >= ciclo.proximo || c.moeda === 'BRL') return;
    if (tipoDoCartao(c.cartaoId) === 'debito') debito += Number(c.valor) || 0;
    else credito += Number(c.valor) || 0;
  });
  document.getElementById('inicio-compras-valor').textContent = fmtValor(credito + debito, 'SEK');
  var setores = Object.keys(t.porSetor).map(function (k) { return [k, t.porSetor[k]]; })
    .sort(function (a, b) { return b[1] - a[1]; });
  document.getElementById('inicio-compras-detalhe').textContent =
    'Crédito ' + fmtValor(credito, 'SEK') + ' · Débito ' + fmtValor(debito, 'SEK') +
    (setores.length ? ' · maior: ' + setores[0][0] : '');

  /* Parcelados: total/mês + próximo a terminar. */
  garantirParcelados();
  var proximoParc = null, ativosParc = 0;
  estado.parcelados.forEach(function (p) {
    var c = contasParcelado(p, ciclo);
    if (!c.ativo) return;
    ativosParc++;
    if (!proximoParc || c.faltam < proximoParc.contas.faltam)
      proximoParc = { nome: p.nome, contas: c };
  });
  document.getElementById('inicio-parcelados-valor').textContent =
    fmtValor(totalParcelados(ciclo), 'SEK') + '/mês';
  document.getElementById('inicio-parcelados-detalhe').textContent = proximoParc
    ? 'Próximo a terminar: ' + proximoParc.nome + ' · ' + proximoParc.contas.termino
    : 'Nenhum parcelado ativo';

  /* Poupanças: guardado total + meta mais perto. */
  var guardadoTotal = 0, metaPerto = null;
  (estado.poupancas || []).forEach(function (p) {
    guardadoTotal += Number(p.guardado) || 0;
    var meta = Number(p.meta) || 0;
    if (meta > 0) {
      var pct = Math.min(100, Math.round((Number(p.guardado) || 0) / meta * 100));
      if (!metaPerto || pct > metaPerto.pct) metaPerto = { nome: p.nome, pct: pct };
    }
  });
  document.getElementById('inicio-poupancas-valor').textContent = fmtValor(guardadoTotal, 'SEK');
  document.getElementById('inicio-poupancas-detalhe').textContent = metaPerto
    ? 'Mais perto: ' + metaPerto.nome + ' · ' + metaPerto.pct + '% da meta'
    : 'Defina uma meta pra acompanhar';

  /* Previsão até o salário. */
  var prev = previsaoMes(ciclo, t.faltaPagar);
  document.getElementById('inicio-previsao-valor').textContent = fmtValor(prev.valor, 'SEK');
  var prevDetalhe = ciclo.deslocamento
    ? (ciclo.deslocamento > 0 ? 'Projeção do ciclo futuro' : 'Ciclo anterior')
    : 'Falta pagar + ritmo de compras · ' + ciclo.diasRestantes +
      (ciclo.diasRestantes === 1 ? ' dia' : ' dias') + ' restantes';
  if (salario) {
    var prevTotal = (t.totalMes - t.faltaPagar) + prev.valor;
    var prevSobra = salario - prevTotal;
    prevDetalhe = 'No ritmo atual: ' + Math.round(prevTotal / salario * 100) +
      '% do salário · ' + (prevSobra >= 0 ? 'sobraria ' : 'faltaria ') +
      fmtValor(Math.abs(prevSobra), 'SEK');
  }
  document.getElementById('inicio-previsao-detalhe').textContent = prevDetalhe;

  /* Mini gráfico: top 3 setores com barrinhas neon. */
  var lista = document.getElementById('inicio-setores-lista');
  lista.innerHTML = '';
  if (!setores.length) {
    var vazio = document.createElement('span');
    vazio.className = 'inicio-setores-vazio';
    vazio.textContent = 'Sem compras classificadas neste ciclo ainda — quando o Apple Pay registrar, os setores aparecem aqui.';
    lista.appendChild(vazio);
  } else {
    var maior = setores[0][1] || 1;
    setores.slice(0, 3).forEach(function (e) {
      var linha = document.createElement('span');
      linha.className = 'inicio-setor-linha';
      var ponto = document.createElement('span'); ponto.className = 'ponto';
      ponto.style.background = CORES_SETOR[e[0]] || '#98989f';
      var nomeSetor = document.createElement('span'); nomeSetor.className = 'inicio-setor-nome';
      nomeSetor.textContent = e[0];
      var barra = document.createElement('span'); barra.className = 'inicio-setor-barra';
      var fill = document.createElement('span');
      fill.style.width = Math.max(4, Math.round(e[1] / maior * 100)) + '%';
      fill.style.background = CORES_SETOR[e[0]] || '#98989f';
      barra.appendChild(fill);
      var valor = document.createElement('strong'); valor.textContent = fmtValor(e[1], 'SEK');
      linha.appendChild(ponto); linha.appendChild(nomeSetor);
      linha.appendChild(barra); linha.appendChild(valor);
      lista.appendChild(linha);
    });
  }

  /* Nubank: cantinho discreto, fora das contas. */
  var nub = document.getElementById('inicio-nubank');
  nub.style.display = tc.brl > 0 ? '' : 'none';
  nub.textContent = 'Nubank — fora das contas: ' + fmtValor(tc.brl, 'BRL') +
    (tc.brlPago >= tc.brl && tc.brl > 0 ? ' · pago ✓' : '') + ' ›';
  aplicarPermissoes();
}
document.querySelectorAll('#aba-inicio [data-ir]').forEach(function (btn) {
  btn.addEventListener('click', function () { irParaAba(btn.dataset.ir); });
});

/* ---------- Aba Fernanda (transferência variável) ---------- */
function renderFernanda() {
  var ciclo = cicloVisto();
  var t = totaisGeraisCiclo(ciclo);
  var valor = t.transferencia;
  var confirmada = transferenciaConfirmada(ciclo);
  var salario = salarioDoCiclo(ciclo);
  /* Sobra antes da transferência = base da sugestão por %. */
  var sobraAntes = salario ? salario - (t.totalMes - valor) : null;
  var sobraDepois = salario ? salario - t.totalMes : null;

  document.getElementById('fernanda-valor').textContent = fmtValor(valor, 'SEK');
  var status = document.getElementById('fernanda-status');
  status.textContent = valor <= 0 ? 'Defina o valor deste ciclo 💗'
    : confirmada ? 'Transferido ✓' : 'A transferir';
  status.className = 'fernanda-status' + (confirmada && valor > 0 ? ' verde' : '');

  var box = document.getElementById('fernanda-sobra-box');
  box.innerHTML = '';
  function linhaSobra(rotulo, v, destaque) {
    var linha = document.createElement('div');
    linha.className = 'fernanda-sobra-linha' + (destaque ? ' destaque' : '');
    var r = document.createElement('span'); r.textContent = rotulo;
    var forte = document.createElement('strong');
    forte.textContent = (v < 0 ? '−' : '') + fmtValor(Math.abs(v), 'SEK');
    if (v < 0) forte.className = 'vermelho';
    linha.appendChild(r); linha.appendChild(forte);
    box.appendChild(linha);
  }
  if (!salario) {
    var aviso = document.createElement('p');
    aviso.className = 'muted fernanda-aviso';
    aviso.textContent = ciclo.deslocamento > 0
      ? 'Impute o salário deste ciclo futuro (no Início) pra ver a sobra projetada e as sugestões por %.'
      : 'Impute o salário deste ciclo (no Início) pra ver a sobra e as sugestões por %.';
    box.appendChild(aviso);
  } else {
    linhaSobra('Sobra antes da transferência', sobraAntes, false);
    linhaSobra('Sobra depois da transferência', sobraDepois, true);
  }

  /* Botões rápidos: % da sobra antes da transferência. */
  var pcts = document.getElementById('fernanda-percentuais');
  pcts.innerHTML = '';
  if (podeEditar()) {
    var tituloPct = document.createElement('span');
    tituloPct.className = 'fernanda-pct-titulo';
    tituloPct.textContent = 'Sugestão pela sobra:';
    pcts.appendChild(tituloPct);
    [25, 50, 75, 100].forEach(function (pct) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip fernanda-pct';
      btn.dataset.pct = String(pct);
      btn.textContent = pct + '%';
      var sugerido = sobraAntes !== null && sobraAntes > 0
        ? Math.round(sobraAntes * pct) / 100 : null;
      btn.disabled = sugerido === null;
      if (sugerido !== null)
        btn.title = pct + '% da sobra = ' + fmtValor(sugerido, 'SEK');
      btn.setAttribute('aria-label', sugerido !== null
        ? 'Transferir ' + pct + '% da sobra (' + fmtValor(sugerido, 'SEK') + ')'
        : 'Transferir ' + pct + '% da sobra');
      btn.addEventListener('click', function () {
        if (!podeEditar() || sugerido === null) return;
        definirTransferencia(ciclo, sugerido);
        salvar(); renderFernanda(); renderInicio(); renderFixas();
      });
      pcts.appendChild(btn);
    });
  }

  var btnConfirmar = document.getElementById('btn-fernanda-confirmar');
  btnConfirmar.textContent = confirmada ? 'Transferido ✓' : 'Confirmar transferência';
  btnConfirmar.className = 'btn-pagamento fernanda-confirmar' + (confirmada ? ' pago' : '');
  btnConfirmar.disabled = !podeEditar() || valor <= 0;
  btnConfirmar.setAttribute('aria-pressed', confirmada ? 'true' : 'false');
  btnConfirmar.setAttribute('aria-label', confirmada
    ? 'Desfazer confirmação da transferência pra Fernanda'
    : 'Confirmar transferência pra Fernanda');
  btnConfirmar.onclick = function () {
    if (!podeEditar() || valor <= 0) return;
    garantirAutomacoes(estado);
    estado.transferenciaFernandaPagaPorCiclo[ciclo.chave] = !confirmada;
    salvar(); renderFernanda(); renderInicio(); renderFixas();
  };

  /* Histórico: snapshots fechados (+ valores guardados sem snapshot). */
  var hist = document.getElementById('fernanda-historico');
  hist.innerHTML = '';
  var itens = {};
  (estado.historicoCiclos || []).forEach(function (h) {
    if (h.chave === ciclo.chave) return;
    itens[h.chave] = { rotulo: h.rotulo || h.chave,
      valor: Number(h.transferenciaFernanda) || 0,
      confirmada: !!h.transferenciaFernandaConfirmada };
  });
  Object.keys(estado.transferenciaFernandaPorCiclo || {}).forEach(function (chave) {
    if (chave === ciclo.chave || itens[chave]) return;
    var c = cicloPorChave(chave);
    itens[chave] = { rotulo: c ? MESES_LONGOS[c.inicio.getMonth()] + '/' + c.inicio.getFullYear() : chave,
      valor: Number(estado.transferenciaFernandaPorCiclo[chave]) || 0,
      confirmada: !!estado.transferenciaFernandaPagaPorCiclo[chave] };
  });
  var chaves = Object.keys(itens).sort().reverse();
  if (!chaves.length) {
    var vazio = document.createElement('p');
    vazio.className = 'muted';
    vazio.textContent = 'Nenhum ciclo anterior ainda — o histórico aparece aqui a cada virada de salário.';
    hist.appendChild(vazio);
  } else {
    chaves.forEach(function (chave) {
      var item = itens[chave];
      var linha = document.createElement('div');
      linha.className = 'resumo-linha fernanda-hist-linha';
      var rot = document.createElement('span');
      rot.textContent = item.rotulo + (item.valor > 0
        ? (item.confirmada ? ' · transferido ✓' : ' · não confirmado') : ' · sem transferência');
      var forte = document.createElement('strong');
      forte.textContent = fmtValor(item.valor, 'SEK');
      linha.appendChild(rot); linha.appendChild(forte);
      hist.appendChild(linha);
    });
  }
  aplicarPermissoes();
}
document.getElementById('btn-fernanda-editar').addEventListener('click', function () {
  abrirPopupTransferencia(cicloVisto());
});
document.getElementById('btn-ciclo-anterior').addEventListener('click', function () { navegarCiclo(-1); });
document.getElementById('btn-ciclo-proximo').addEventListener('click', function () { navegarCiclo(1); });
document.getElementById('btn-ciclo-hoje').addEventListener('click', function () { irCicloHoje(); });

var abaAtual = 'inicio';
var RENDER_ABA = { inicio: renderInicio, fixas: renderFixas, cartoes: renderCartoes, compras: renderCompras,
  fernanda: renderFernanda, parcelados: renderParcelados, poupancas: renderPoupancas };
function renderTudo() {
  renderTopo();
  if (RENDER_ABA[abaAtual]) RENDER_ABA[abaAtual]();
  document.getElementById('cfg-url').value = estado.config.url || '';
  document.getElementById('cfg-senha').value = estado.config.senha || '';
  aplicarPermissoes();
}

inicializarAcesso();
verificarViradaCiclo();
renderTudo();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(function (reg) {
    reg.update(); /* procura versão nova a cada abertura */
  }).catch(function () { /* offline opcional */ });
  var recarregou = false;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (recarregou) return; recarregou = true; location.reload();
  });
}

document.getElementById('btn-sync2').addEventListener('click', function () { sincronizar(); });
/* Ao abrir: confere o backup redundante do aparelho (restaura se o
   localStorage zerou) e reconcilia o estado com a nuvem. */
verificarBackupRedundante();
if (!estaBloqueado()) iniciarHeartbeat();
if (configPreenchida() && !estaBloqueado()) {
  setTimeout(function () { reconciliarNuvem().then(sincronizar); }, 800);
}
/* Voltou a internet: sobe o que ficou pendente (ou baixa, se a nuvem venceu). */
window.addEventListener('online', function () { pingHeartbeat(); reconciliarNuvem(); });


document.getElementById('btn-add-poupanca').addEventListener('click', function () {
  if (!podeEditar()) return;
  var nome = prompt('Nome da meta (ex.: Viagem, iPhone):');
  if (!nome || !nome.trim()) return;
  estado.poupancas.push({ id: uid(), nome: nome.trim(), meta: 0, guardado: 0, aporteMensal: 0 });
  salvar(); renderPoupancas();
});


/* Ícone de informação: detalhes explicativos escondidos num popup. */
document.querySelectorAll('.btn-info').forEach(function (btn) {
  btn.addEventListener('click', function () {
    document.getElementById('modal-info-txt').textContent = btn.dataset.info || '';
    var modal = document.getElementById('modal-info');
    modal.style.display = '';
    modal.classList.add('aberto');
  });
});
(function () {
  var modal = document.getElementById('modal-info');
  function fechar() { modal.style.display = 'none'; modal.classList.remove('aberto'); }
  modal.addEventListener('click', function (ev) {
    if (ev.target === modal || ev.target.closest('[data-fechar="modal-info"]')) fechar();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && modal.classList.contains('aberto')) fechar();
  });
})();


/* Botões Crédito/Débito abrem popup com os detalhes de todas as compras. */
document.querySelectorAll('[data-detalhes]').forEach(function (btn) {
  btn.addEventListener('click', function () {
    var tipo = btn.dataset.detalhes;
    document.getElementById('modal-detalhes-titulo').textContent =
      tipo === 'credito' ? 'Compras no crédito' : 'Compras no débito';
    document.getElementById('lista-compras-credito').style.display = tipo === 'credito' ? '' : 'none';
    document.getElementById('lista-compras-debito').style.display = tipo === 'debito' ? '' : 'none';
    var modal = document.getElementById('modal-detalhes');
    modal.style.display = ''; modal.classList.add('aberto');
  });
});
(function () {
  var modal = document.getElementById('modal-detalhes');
  function fechar() { modal.style.display = 'none'; modal.classList.remove('aberto'); }
  modal.addEventListener('click', function (ev) {
    if (ev.target === modal || ev.target.closest('[data-fechar="modal-detalhes"]')) fechar();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && modal.classList.contains('aberto')) fechar();
  });
})();


/* Popup de detalhes do cartão: fecha no fundo, no ✕ e no Esc. */
(function () {
  var modal = document.getElementById('modal-cartao-detalhes');
  function fechar() { modal.style.display = 'none'; modal.classList.remove('aberto'); }
  modal.addEventListener('click', function (ev) {
    if (ev.target === modal || ev.target.closest('[data-fechar="modal-cartao-detalhes"]')) fechar();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && modal.classList.contains('aberto')) fechar();
  });
})();


/* Botão atualizar: busca versão nova e recarrega sem fechar o app. */
function atualizarApp() {
  var status = document.getElementById('atualizar-status');
  status.textContent = 'Procurando atualização…';
  function recarregar() { location.reload(); }
  if (!('serviceWorker' in navigator)) { recarregar(); return; }
  navigator.serviceWorker.getRegistration().then(function (reg) {
    if (!reg) { recarregar(); return; }
    reg.update().then(function () {
      if (reg.waiting) reg.waiting.postMessage({ tipo: 'pular-espera' });
      status.textContent = 'Atualizando…';
      setTimeout(recarregar, 600);
    }).catch(recarregar);
  }).catch(recarregar);
}

document.getElementById('btn-atualizar-app').addEventListener('click', atualizarApp);
document.getElementById('btn-atualizar-config').addEventListener('click', atualizarApp);
