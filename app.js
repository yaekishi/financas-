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
    { nome: 'Academia' }, { nome: 'ChatGPT' }
  ];
  return {
    versao: 1,
    fixas: fixasSeed.map(function (f) {
      return { id: uid(), nome: f.nome, valor: 0, vencimento: f.vencimento || null,
        variavel: !!f.variavel, frequencia: f.frequencia || 'mensal', mesAncora: f.mesAncora };
    }),
    valoresVariaveisPorCiclo: {}, /* { ciclo: { fixaId: valorInformado } } */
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
function faturaEfetivaCartao(cartao, ciclo) {
  var digitada = Number(cartao.fatura) || 0;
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
      el.classList.contains('cartao-nome-btn') || el.closest('#modal-cartao-detalhes');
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
  return { inicio: inicio, proximo: proximo, chave: chave,
    diasRestantes: Math.max(0, Math.round((proximo - new Date()) / 86400000)) };
}
function totaisGeraisCiclo(ciclo) {
  var pagos = (estado.pagosPorCiclo && estado.pagosPorCiclo[ciclo.chave]) || {};
  var totalFixas = 0, fixasPagas = 0;
  estado.fixas.forEach(function (f) {
    if (!devidoNesteCiclo(f, ciclo)) return;
    var v = valorNoCiclo(f, ciclo);
    totalFixas += v;
    if (pagos[f.id]) fixasPagas += v;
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
  return { totalFixas: totalFixas, fixasPagas: fixasPagas,
    totalCartoes: tc.sek, cartoesPagos: tc.sekPago, cartoesEstimada: tc.sekEstimada,
    totalMes: totalFixas + tc.sek,
    faltaPagar: (totalFixas - fixasPagas) + (tc.sek - tc.sekPago),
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
  /* Snapshot do ciclo que fechou (idempotente por chave). */
  if (!estado.historicoCiclos.some(function (h) { return h.chave === anterior.chave; })) {
    var t = totaisGeraisCiclo(anterior);
    estado.historicoCiclos.push({ chave: anterior.chave,
      rotulo: MESES_LONGOS[anterior.inicio.getMonth()] + '/' + anterior.inicio.getFullYear(),
      totalFixas: t.totalFixas, totalCartoes: t.totalCartoes, totalMes: t.totalMes,
      faltaPagar: t.faltaPagar, porSetor: t.porSetor, fechadoEm: new Date().toISOString() });
    estado.historicoCiclos.sort(function (a, b) { return a.chave < b.chave ? -1 : 1; });
  }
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
  var c = cicloAtual();
  var meses = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
  document.getElementById('ciclo-info').innerHTML =
    '<strong style="font-size:1.15rem">Ciclo de ' + meses[c.inicio.getMonth()] + '</strong>' +
    ' <span class="muted">(salário de ' + meses[c.inicio.getMonth()] + ')</span><br>' +
    fmtData(c.inicio) + ' → ' + fmtData(c.proximo) + ' · próximo salário em <strong>' +
    c.diasRestantes + (c.diasRestantes === 1 ? ' dia' : ' dias') + '</strong>';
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
function valorNoCiclo(f, ciclo) {
  var informados = estado.valoresVariaveisPorCiclo[ciclo.chave] || {};
  return informados[f.id] !== undefined ? informados[f.id] : (Number(f.valor) || 0);
}

var ICONES_ITENS = {
  'aluguel': 'data:image/webp;base64,UklGRvoGAABXRUJQVlA4IO4GAACQIwCdASqQAJAAPpFEm0qlo6IhongNULASCWMAzqjHfbL4f2dmv0p/4nd788r56XRd+1B0W/rKf4mUe7zT3Izdwa/JoWZzy/ewfcm7PR/Amewj9VD8Kn0dSdgnWTwasWDudMDzK+kcoSr4wFIYU8TFUC3lrIgk5ftpdLd1XPP4xowq2ook40wdvfABcSlREaXzRcxPobp5tBM/lk8BgMAbGgTJ5vJOCsrnNjOuVYB7nOehipm9Y3pL/ZKA1fGk0D1EXScBJ8r9hqWXKc2loTBEFpwXvrguh8rQeRYwbp7Gp2GRGJGI0Rf5qPxoxEM+g/Wccu5wex72PBl6KvKSWvhLFkFdaN2dUU3BWeDmSGll+P4qllL1Y69vGOKC6YZlzhmQw76+AAD++sQ/xx1c6O1gZi4dSoHYCNAAMhlAFQc8d+Q/C25sXP7nKvR7d8r8oK401pyfcr/3Klg25zPSCvoFq3zAK4OzDTzfaifDsvWYtE+4M8QCkObGWyHmfXIby1sQNSUtiIKsEY8j4x0+y1zI3xSqy4PzzrbqixMEF5y5tdRDvLFiEbH6MgrveKmo2jRbtLllMxlsreLe4XcGvIgmYRhYOwT393hRmwiecxfwEZ6eMDElzJQZtBMsoY7Xq51xYHHuOr6DM5PcyjuhcCfOeDeACoshK3d/MSS/QYt9M3Ta1XksnDJwdOH4ZxF2P8VHYM5cgKJS23lbgft93GZrBuGs1DwKV/Vcs4S5zyBnWMG2tJERHpwEsLBGvPo8O4xrZ1DoDHAjGkbpDMdZaqscfprVaSTMTJvpBnux/XWvOZL5kY9/XccjPG9SQI/4mc11lmtb+wrfHptXY+B3or9U3w8SC+6LSp79vkQipjXYWhMVjs4RWAzQSp4/UR1aKcv5ItCRNPtV7+9PM4mQnWygwvVdquaSz7xljQaxWPhlmR9w0kx/xSV+R+tYSDGkybRUFAhCMwe/DfAqve/d2ikMk7GyeBBH3vqHqowv0H7yQrNQg8fAlY664JC9LhrIsIZMQ4HEHXqaFkcYct/EuFKwWt5kwapxbQm7PZWjabhNVHt44nRSoILw/wg5JYt2/bSTrzQNbyRnZWMBu40Kd0au96XG+A414seNR+esYLl9j9jpqy1W0UZSV/8KeY61qRHDZqdKdjplAAv7Djr5rk4R6hGcbSK7/AQR/THRoLmKi61SOb2/p+OwnX9Ty696Ov8vi7lYcQhYaq7UDq1Y90ncc7bxDGFMjmjsceEm/7rdaR8r6jvOv6A7ce0ICkkeuknrEzL9iCfr7JOa5ZJxrId96EFt0WOdrzMfudHYIwyqNZc7vteSjTS/xTF7QiBIqCMFz/jDgqupTBKO1k2l9PrFVz4d+5GdDkzy1mXo8taLmhH6VRqnu+NgNITD/wbr6IK/wHb1gsczAg8h2RUy3NspcgmC1KPHTPww4F+ztdKXu/SjpxLwPhNa5FOnYB1Wvtfk7ZDDtpiYl1r9a9k5dKt9eU9j9755tkWYndOVrDS9tVqXmRuF67Xh/46Zhf1wM3CAa51YiwBtT06xIaY0KbnKHHGG5lOStMrsR0FhQin/xTwqJCO9OAh37W/p/Tn5bXZe03f5i4lKr+V1hw0qZSVi2pT+QBd1NxG0dTUE6461Lok4LmKoZk7kYTRpV2Hx64KlHlZqpZMKeHuu3tTF2O/rhRM070x1lOhJZRVZvX+CNVTXyNvtoP2eaZ/gH3LbWnD4wk92bLQmfkVVwQSWHjey9AW66bW+v9VRfiuNSLCwtNH5JKO293dDwy0A/bc/WN0bYxNL5c5QXoxdiuEGQWDVUl/jqCkYBrSOE1mMZBNH/19pE6RSvJYWmDdLmyxFzt9tY3zw5YIkJXbKXkGE/JIwUO6mbHbOuYeeT7Bdl6XrE90hMjgpPtnl3tDUnhskfQuIuZ2xGWAi0HATM9o3neHAKr6DYLoYPHCAmP+gkL8PBV+5NBa1xhl9XnPZ0gn3UgbaGZZsEc9LBXiP14b+uXIl4qCyEPwygaT5+8UODROi4EE6lTsgTrdQKPpKHr67ZUBqIGMB8BRS4mTbQlSOB+AK9nDjJ/GDCr1AvJQ03yGf1AyUB4BY5ZtdiLjU2E5+f7mleBhzW/uSY9Zjvop2ZtOA4dU+4XXVwz+BTKQNd+B+TaCaAkTAswtUU1BoZGf6ZISlZIFe+iqOWDO2D8+jqD3Fdp7NwDF6Wdj4PtFq+XMTry/Uj2A4vOO5XIlsHzMTgKH2Bs08s6wcJkURrjE1jRUC0MLg5KlU2nkIJBSYWPiL/8PnYywL7pb1aRoK84R7zyLvNBIan4hj9zF068KDKMGWgfz/zKLp/4/4r65KbYfuO+4ZPziBJzQZ5qA9bgAA',
  'eletricidade': 'data:image/webp;base64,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',
  'leasing': 'data:image/webp;base64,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',
  'celular': 'data:image/webp;base64,UklGRoQFAABXRUJQVlA4IHgFAABQHwCdASqQAJAAPpE8kkelo6GhM1cqQLASCWUAzX0KrhTh6OA5M+36fP9F6f+fO6cB0XBp01V7xodmY7a5W/HePVN43HctyXYP6tTrROPfe3sROfnpLjaDGz3FOY5sJriO2bICL0NwZcnxARLtqHPSmDQo4i0w+fr8IsrpJ3Sa53/X1je8QF3IJZ8ipjlsAlFOdn91sHLWMYkP7Ggt4E3v5X7/fPWcQfO0V/lHOouKe9aCb6dzF8ZAysn9suKqByXyGkKbRzrsc2fDzg+ekJdVRBFW8SetH5y8K75YQR50MaKHdI75qI4CoX+j8sKyBGqTt2MQdPaH34oZVeKYiGX63F4AAP76DrfIGruMb02APal+fGP65Xp1+uw1YPcKqvnrPh8q3+XrzPBq5nwbK0aU+S0TVNOJjD4pzPcf0Y7J16oXQ9Fmp+fE8xfqmKT4LP9AwpwwZpmse3cAV5ceSGu0OjwC2E+sSXMTHmoBzqJBrDb+s1+avdTQ+t8r8/bCgsEf6zoFyyaLi4IYENaGI9wFFoj8DTiASzv+7RSlWlfb+DAo0CZQh01OjaMP0lpDVEyWrVnwkncOsEUrBggZnqq8PY3QuJsB8GxS4GJTItCcErt+In33BS93biCakgPr9zfGLa2q4yiNiJL1xPwpSaZsAYzhKY9vhhMLioro2kRs4MfaLl0q/bLrKkMYcTQ/6zXfHt2IediNSVIED4VO2PDPyu+Hka6YExDAmchR4xBp+DDNSeof6z5hvia9jMUDWHA8nZZsp6NGVQvaZ7P9BJ/xr3SD1fYZuvn+XgYlZv1sCT4eDu1EoNPff7atyHo5ZzmYQzAXQMhNwHEtzkc9nxJhi55tsJa0NJY3phkfYPsb6+u/v1Rw+US58Rdba4pXO4l3d6eu7RLFZHaLhbk03qxajg3jdEnt/BTF2Hb9Jf9JedQTbuN6Dq6kB9EEQx7B6emcTE8XZ2sNMdtLV7eGlhnZIowowz7ajPgm9sIEb5y1f9ONBWfL5+hgZfCLup106T8XRit+HQc5D+UKvzL/Oj59RyEowAx3fWjs4OQBEGoQoxZmE9P4+AEJ4rvzuyrEiSQ81AePgX99BWZYI+nDs0yQkMHSPFt7oGGWE+yErqYOlwZbTMLcJcERg9RUHlTVDgULurveFmFaulnGbpaS6cz+X/jcRVNHxYTDB6JtRbJiUZhaSsZ+eHrULIEQUg5CtdcsJf6W2IqyRV8lYrAAO5lQJjTKtxiO+vR7CwM2CLA4yQJopwJEfLRUioBl0n48cfjNtWbHkkw2VXBnPnHTcTol1wrkVS6WclygQUOdKb46bsghbUNUnIq4z9QRzgLOwF/BQLrAPCCnBRh1/0daWoO81jb/Hra0q6l8auDE1REtoGuCbhkRKRX8RH6KnCsEsiwu73vqe0oYJG/p2G9rjbUro2KGi47ez6tigZpRY63Fk8WajxrWyC4wqt7zFbBZYk+TiFvD21QL6oxzwn7olwkOu783dVurKbuzyZbmpxPI8Ivr7L/noav2dNpkdSdjizufdbybpj4f/TV/oTQ9e4C4p9yOjD/aAOh4QfsJLbDnrMHVgnF9UoqCNyHJsS9HNq7ZNO18qhI/onbAj+Y26AvYdGFG1lvkuZqLXPctRIEgnfRcXqxfqFc3kQ/jYrokqp5Oj1LksJBDTtNSi8Q9le8SZsTbWwULY3AMBaW9QVw3aT20znAVkrhPeSu1vFHwQMTtTkCeffeJMFJ4ks1lCLEBGcvv3dkDMPQaflCoVG96gKIAHDek7kgBfsghrwvLXPnKeejLioBUge11GZUGbAoZbI9bVcEZaUVrWlrRN3617mHEbDMb2nkgTlNzGA3YnkBRj+6Z3Z4AAA==',
  'internet': 'data:image/webp;base64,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',
  'seguro-imovel': 'data:image/webp;base64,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',
  'ravena': 'data:image/webp;base64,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',
  'academia': 'data:image/webp;base64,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',
  'chatgpt': 'data:image/webp;base64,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',
  'amex': 'data:image/webp;base64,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',
  'klarna': 'data:image/webp;base64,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',
  'nubank': 'data:image/webp;base64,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',
  'swedbank': 'data:image/webp;base64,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',
  'notebook': 'data:image/webp;base64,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'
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
var valorEditando = null; /* { tipo: 'fixa'|'cartao', id, variavel } */
function abrirPopupValorFixa(f, variavel, ciclo) {
  if (!podeEditar()) return;
  valorEditando = { tipo: 'fixa', id: f.id, variavel: !!variavel };
  document.getElementById('modal-valor-titulo').textContent = f.nome;
  document.getElementById('modal-valor-desc').textContent = variavel
    ? 'Informe o valor deste mês. Ele entra no total deste ciclo e vira a referência do próximo mês.'
    : 'Valor mensal desta conta fixa.';
  document.getElementById('modal-valor-rotulo').textContent =
    variavel ? 'Valor deste mês (kr)' : 'Valor (kr)';
  var input = document.getElementById('modal-valor-input');
  input.value = variavel ? '' : (f.valor === null || f.valor === undefined ? '' : f.valor);
  abrirModal('modal-valor');
  setTimeout(function () { input.focus(); input.select(); }, 60);
}
function abrirPopupValorCartao(cartao) {
  if (!podeEditar()) return;
  valorEditando = { tipo: 'cartao', id: cartao.id, variavel: false };
  document.getElementById('modal-valor-titulo').textContent = cartao.nome;
  document.getElementById('modal-valor-desc').textContent =
    'Fatura atual deste cartão. Ela entra no total do mês' +
    (cartao.moeda === 'BRL' ? ' separada em R$, fora das contas em SEK.' : '.');
  document.getElementById('modal-valor-rotulo').textContent =
    cartao.moeda === 'BRL' ? 'Fatura atual (R$)' : 'Fatura atual (kr)';
  var input = document.getElementById('modal-valor-input');
  input.value = cartao.fatura === null || cartao.fatura === undefined ? '' : cartao.fatura;
  abrirModal('modal-valor');
  setTimeout(function () { input.focus(); input.select(); }, 60);
}
function salvarPopupValor() {
  if (!podeEditar() || !valorEditando) return;
  var input = document.getElementById('modal-valor-input');
  var v = parseFloat(String(input.value).replace(',', '.'));
  if (isNaN(v) || v < 0) v = 0;
  if (valorEditando.tipo === 'cartao') {
    var cartao = estado.cartoes.filter(function (x) { return x.id === valorEditando.id; })[0];
    if (!cartao) { valorEditando = null; fecharModal('modal-valor'); return; }
    cartao.fatura = v;
    valorEditando = null;
    fecharModal('modal-valor');
    salvar(); renderCartoes(); renderFixas();
    return;
  }
  var f = estado.fixas.filter(function (x) { return x.id === valorEditando.id; })[0];
  if (!f) { valorEditando = null; fecharModal('modal-valor'); return; }
  if (valorEditando.variavel) {
    var ciclo = cicloAtual();
    if (!estado.valoresVariaveisPorCiclo) estado.valoresVariaveisPorCiclo = {};
    if (!estado.valoresVariaveisPorCiclo[ciclo.chave]) estado.valoresVariaveisPorCiclo[ciclo.chave] = {};
    estado.valoresVariaveisPorCiclo[ciclo.chave][f.id] = v;
  }
  f.valor = v; /* no variável, vira a referência do próximo mês */
  valorEditando = null;
  fecharModal('modal-valor');
  salvar(); renderFixas();
}
document.getElementById('btn-valor-salvar').addEventListener('click', salvarPopupValor);
document.getElementById('btn-valor-cancelar').addEventListener('click', function () {
  valorEditando = null;
  fecharModal('modal-valor');
});
document.getElementById('modal-valor-input').addEventListener('keydown', function (ev) {
  if (ev.key === 'Enter') salvarPopupValor();
});

function renderFixas() {
  var ciclo = cicloAtual();
  var pagos = pagosDoCiclo(ciclo.chave);
  var lista = document.getElementById('lista-fixas');
  lista.innerHTML = '';

  var ordenadas = estado.fixas.slice().sort(function (a, b) {
    var pa = pagos[a.id] ? 1 : 0, pb = pagos[b.id] ? 1 : 0;
    if (pa !== pb) return pa - pb; /* não pagas primeiro */
    var va = a.vencimento || 99, vb = b.vencimento || 99;
    return va - vb;
  });

  var total = 0, totalPago = 0, qtdPagas = 0, qtdDevidas = 0;
  estado.fixas.forEach(function (f) {
    if (!devidoNesteCiclo(f, ciclo)) return;
    qtdDevidas++;
    total += valorNoCiclo(f, ciclo);
    if (pagos[f.id]) { totalPago += valorNoCiclo(f, ciclo); qtdPagas++; }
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
        (f.variavel ? 'Variável · ' : '') + fmtValor(valorNoCiclo(f, ciclo), 'SEK');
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
      btnValor.addEventListener('click', function () { abrirPopupValorFixa(f, false, ciclo); });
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

  document.getElementById('fixas-total').textContent = fmtValor(total, 'SEK');
  document.getElementById('fixas-pago').textContent = fmtValor(totalPago, 'SEK');
  document.getElementById('fixas-falta').textContent = fmtValor(total - totalPago, 'SEK');
  var tc = totaisCartoes(ciclo);
  document.getElementById('mes-cartoes').textContent = fmtValor(tc.sek, 'SEK') + (tc.sekEstimada ? ' (estimada)' : '');
  document.getElementById('mes-total').textContent = fmtValor(total + tc.sek, 'SEK');
  var faltaMes = (total - totalPago) + (tc.sek - tc.sekPago);
  document.getElementById('mes-falta').textContent = fmtValor(faltaMes, 'SEK');
  var prev = previsaoMes(ciclo, faltaMes);
  document.getElementById('mes-previsao').textContent = fmtValor(prev.valor, 'SEK');
  var linhaBrl = document.getElementById('mes-brl-linha');
  linhaBrl.style.display = tc.brl > 0 ? '' : 'none';
  document.getElementById('mes-brl').textContent = fmtValor(tc.brl, 'BRL') +
    (tc.brlPago >= tc.brl && tc.brl > 0 ? ' · pago ✓' : tc.brlPago > 0 ? ' · pago ' + fmtValor(tc.brlPago, 'BRL') : '');
  var pct = total > 0 ? Math.round(totalPago / total * 100) : 0;
  document.getElementById('fixas-barra').style.width = pct + '%';
  document.getElementById('fixas-progresso-txt').textContent =
    qtdPagas + ' de ' + qtdDevidas + ' contas pagas neste ciclo (' + pct + '% do valor)';
  aplicarPermissoes();
}

function campoNumero(rotulo, valor, aoMudar, min, max) {
  var label = document.createElement('label');
  label.textContent = rotulo;
  var input = document.createElement('input');
  input.type = 'number';
  input.inputMode = 'decimal';
  input.step = '0.01';
  if (min !== undefined) { input.min = min; input.max = max; input.step = '1'; input.inputMode = 'numeric'; }
  input.value = valor === '' || valor === null || valor === undefined ? '' : valor;
  input.placeholder = '0';
  input.disabled = !podeEditar();
  input.addEventListener('change', function () {
    if (!podeEditar()) return;
    var v = parseFloat(String(input.value).replace(',', '.'));
    aoMudar(isNaN(v) ? 0 : v);
  });
  label.appendChild(input);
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
  var atual = Math.min(total, Math.max(0, Math.round(Number(p.parcelaAtual) || 0)));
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
function totalParcelados() {
  garantirParcelados();
  return estado.parcelados.reduce(function (s, p) {
    return s + (p.parcelaAtual < p.parcelaTotal ? (Number(p.valorMes) || 0) : 0);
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
  var ciclo = cicloAtual();
  var compras = comprasDoCiclo(cartao.id, ciclo);
  var reais = compras.filter(function (c) { return !ehHistorico(c); });
  var totalCompras = compras.reduce(function (soma, c) { return soma + (Number(c.valor) || 0); }, 0);
  document.getElementById('modal-cartao-titulo').textContent = cartao.nome;
  var resumo = document.getElementById('modal-cartao-resumo');
  var faturaDet = faturaEfetivaCartao(cartao, ciclo);
  resumo.innerHTML =
    '<div class="resumo-linha"><span>Fatura atual</span><strong></strong></div>' +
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
  var ciclo = cicloAtual();
  var pagosCartao = cartoesPagosDoCiclo(ciclo.chave);
  var tc = totaisCartoes(ciclo);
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
      if (Math.abs(totalCompras - (Number(cartao.fatura) || 0)) > 0.005) {
        btnCompras.querySelector('strong').textContent = fmtValor(totalCompras, cartao.moeda);
      }
      btnCompras.addEventListener('click', function () { irParaAba('compras'); });
      card.appendChild(btnCompras);
    }

    if (cartao.id === 'klarna') {
      var linhaP = document.createElement('div');
      linhaP.className = 'resumo-linha cartao-parcelados-linha';
      linhaP.innerHTML = '<span>Parcelados (mês)</span><strong></strong>';
      linhaP.querySelector('strong').textContent = fmtValor(totalParcelados(), 'SEK');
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
  aplicarPermissoes();
}

/* ---------- Apple Pay / sincronização ---------- */
function mapearCartao(nomeBruto) {
  var n = String(nomeBruto || '').toLowerCase();
  if (n.indexOf('amex') >= 0 || n.indexOf('american') >= 0 || n.indexOf('sas') >= 0) return 'amex';
  if (n.indexOf('klarna') >= 0) return /débito|debito|debit/.test(n) ? null : 'klarna';
  if (n.indexOf('nubank') >= 0) return 'nubank';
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
        valor: Number(c.valor) || 0, moeda: c.moeda || 'SEK',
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
  estado.fixas.push({ id: uid(), nome: nome.trim(), valor: 0, vencimento: null });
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

document.getElementById('btn-add-compra').addEventListener('click', function () {
  if (!podeEditar()) return;
  var loja = document.getElementById('compra-loja').value.trim();
  var valor = parseFloat(String(document.getElementById('compra-valor').value).replace(',', '.'));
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
  document.querySelectorAll('#abas button').forEach(function (b) {
    b.classList.toggle('ativa', b.dataset.aba === nome);
  });
  document.querySelectorAll('.aba').forEach(function (sec) { sec.classList.remove('ativa'); });
  var alvo = document.getElementById('aba-' + nome);
  if (alvo) alvo.classList.add('ativa');
  window.scrollTo(0, 0);
}
document.querySelectorAll('#abas button').forEach(function (btn) {
  btn.addEventListener('click', function () { irParaAba(btn.dataset.aba); });
});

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
  var ciclo = cicloAtual();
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
  var pagosCartao = cartoesPagosDoCiclo(cicloAtual().chave);
  if (pagosCartao['klarna']) delete pagosCartao['klarna']; else pagosCartao['klarna'] = true;
  salvar(); renderParcelados(); renderCartoes(); renderFixas();
});

function renderParcelados() {
  garantirParcelados();
  var ciclo = cicloAtual();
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
  document.getElementById('parcelados-total-mes').textContent = fmtValor(totalParcelados(), 'SEK');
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
    campos.appendChild(campoNumero('Valor/mês (kr)', p.valorMes, function (v) {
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
    card.className = 'card';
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
    campos.appendChild(campoNumero('Meta (kr)', p.meta, function (v) { p.meta = v; salvar(); renderPoupancas(); }));
    campos.appendChild(campoNumero('Guardado (kr)', p.guardado, function (v) { p.guardado = v; salvar(); renderPoupancas(); }));
    campos.appendChild(campoNumero('Aporte/mês (kr)', p.aporteMensal, function (v) { p.aporteMensal = v; salvar(); renderPoupancas(); }));
    var aportar = document.createElement('button');
    aportar.className = 'btn primario so-editor';
    aportar.textContent = 'Aportar neste ciclo' + (p.aporteMensal ? ' (' + fmtValor(p.aporteMensal, 'SEK') + ')' : '');
    aportar.addEventListener('click', function () {
      if (!podeEditar()) return;
      var v = p.aporteMensal > 0 ? p.aporteMensal : parseFloat(String(prompt('Valor do aporte (kr):') || '').replace(',', '.'));
      if (!v || isNaN(v)) return;
      p.guardado = (Number(p.guardado) || 0) + v;
      p.ultimoAporteCiclo = cicloAtual().chave; /* não duplicar com o automático */
      salvar(); renderPoupancas();
    });
    card.appendChild(aportar);
    var remover = document.createElement('button');
    remover.className = 'btn secundario so-editor';
    remover.textContent = 'Remover meta';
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

function renderTudo() {
  renderTopo();
  renderFixas(); renderCompras(); renderParcelados(); renderPoupancas();
  renderCartoes();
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
