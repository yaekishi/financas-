'use strict';
/* Finanças — PWA pessoal. Os dados ficam no localStorage deste aparelho e
   sincronizam com a aba "Estado" da planilha do Apps Script (nuvem).
   Nenhum valor real, URL ou senha vive neste código (repositório público). */

var STORAGE_KEY = 'financas-novo-v1';

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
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
function classificarCompra(compra, setor, descricao) {
  if (!podeEditar()) return;
  compra.setor = setor;
  if (descricao !== undefined) compra.descricao = descricao;
  salvar(); renderCompras(); enviarClassificacao(compra);
}
function cartoesPagosDoCiclo(chave) {
  if (!estado.cartoesPagosPorCiclo) estado.cartoesPagosPorCiclo = {};
  if (!estado.cartoesPagosPorCiclo[chave]) estado.cartoesPagosPorCiclo[chave] = {};
  return estado.cartoesPagosPorCiclo[chave];
}
function totaisCartoes(ciclo) {
  var pagos = cartoesPagosDoCiclo(ciclo.chave);
  var r = { sek: 0, sekPago: 0, brl: 0, brlPago: 0 };
  estado.cartoes.forEach(function (c) {
    var v = Number(c.fatura) || 0;
    if (c.moeda === 'BRL') { r.brl += v; if (pagos[c.id]) r.brlPago += v; }
    else { r.sek += v; if (pagos[c.id]) r.sekPago += v; }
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
      el.classList.contains('btn-info') || el.closest('#modal-info');
    if (leitor && !permitido) {
      el.disabled = true;
      el.dataset.bloqueadoLeitura = '1';
    } else if (el.dataset.bloqueadoLeitura) {
      el.disabled = false;
      delete el.dataset.bloqueadoLeitura;
    }
  });
}

function mostrarLogin() {
  modoAcesso = null;
  document.getElementById('login-senha').value = '';
  document.getElementById('login-erro').textContent = '';
  aplicarPermissoes();
  setTimeout(function () { document.getElementById('login-senha').focus(); }, 50);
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
  if (!senha) { erro.textContent = 'Digite a senha.'; return; }
  sha256Hex(senha).then(function (hash) {
    var modo = null;
    if (estado.acesso && hash === estado.acesso.editorHash) modo = 'editor';
    else if (estado.acesso && hash === estado.acesso.leitorHash) modo = 'leitor';
    if (!modo) {
      erro.textContent = 'Senha incorreta. Tente de novo.';
      document.getElementById('login-senha').value = '';
      return;
    }
    modoAcesso = modo;
    guardarModoSessao(modo);
    document.getElementById('login-senha').value = '';
    erro.textContent = '';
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
  'aluguel': 'data:image/webp;base64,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',
  'eletricidade': 'data:image/webp;base64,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',
  'leasing': 'data:image/webp;base64,UklGRhYHAABXRUJQVlA4IAoHAAAQIwCdASqQAJAAPpFCnEolo6MhpTTseLASCWMAzmzM1ZDL/D4DfpQ2+/PXejH/h78p0WfrP/5ZXL8iM+yefRM7WOjVPKrAUhFI9pmdoiZZlfIyNbD4FHY4pKKeCzzYaaGMm0/1f2mSzQpQn3MzFP8GaCqlSjb0EspbiD41OEY3nplIyW4EYX/PpxuUL74/rC241A7URssww/wS1ycFHq217a0raB4SEM4KIRBKKfSURwjyynqbVVEf241uJ3NmRfENyQQFE1azkbLRKzcFPAkdSTB0JctJtNvB1Q7zG0NHxzTozsj41RdISvlm7Iq1MYt+QkqWpadT7FIljEOXitSmZ8B2VkbW3eRrv/VHVBXkdnIBxEtXQDto9GO9WmYPqwcAAP76xD/Os0q2WfDsc8mgcIWKxwrkpzkq2j5M63/9DTLHaAI5R6MrxoXjh+8HEcJygtDvSKWhVC27t7kIfgQJiQL5qiwxjeWl/b5+rZ6v8sQ1o4PDj3L5kWLQzoDUj0yWmD2Bi3GXNMLQX8z6rQ3M2eLI33Awb4p0Lch6S1Q1ytN0KmJZSJGcQfDSQv1li3VJ9Zhocmk43YIEwTV/LFNvJsrReIBX0zQx++yPk2tGjL8FxivJUlifmDW0FMC1HZUobxUrxx6s0T6+98uG+sEWdns8Uj/HRWjTi8po7Ea2wblsrl40AGsqUtX1op21x3qeemIt9iduiNg6CEE/iOkSpw7ZE+Na72Bvu84fk3LeG2zRVIvuPdSAC2BJiXqYmlWlsi11gOdkCTZ+yqlueKX53UUHuwaidkyJH33yXhLV5Dh1FBpNRM9MjcbwHuthhXeBWtwYxANhHGEEBmz1v8/UEZjMN/oI5MCQhvtwEGwHFgfVSksWz1LY5KSDAlLdU5efLoQiXUYbhTIF0U8R/MYII3trQ8zQANOPtUcsHzVGZRjXoZsdT3e5C04MTPJOjPSI8in+gUggHqNaI9PuvRqAW4/SnfLA9yAhZCzDpK4Sfq9ogve9CiUuPo7PbAofENyTlIIa8RijInmTECYQ0C3fYowbh8K/MDqxCYCHk0H+n4I3mDNAKjR8/4xdl8xCYRyVVU+gzoee93ut1t7s/P3ImwNV+gQQAZzI94H3WKrYbvIkLV3Rfwsobn0K/twOcFReTu1vu77c3cXesth7MoTahGbcokMV1FLfBaJ7v0kOQW4iY1R0lKfL1kcWjPJbh3BZc69HZBl18oghrAi+Xtb7V0qBAKVSuVvvsMMTu1eSPT4tzAuSJbdwnebEeqgPc74vPcQaS+U9RtMWy1W0VnN0iMPxszrnVjGt9+y4UOBaPzCbm2ezhEFhTglHH+VK4S2OU/5uQIy4w8tj5eMLmco+I3sSOrPUyk/FD5AV0h7Jrazaxm4ks5bSRiFQVzrmSRpFJP1GxO2BxDoclhpedd1MnV06rs2x+j0iWmhyo4L07PeL4u7p3FLDW1iOI2bDuU9wonbbCFqThRQ/DMhX79QpZkT+wmcMIZ0IKx48p2voYHH+nWS5Q+//raYR9glBKChvIP56B7bg+zzdvAs+sEYF2uuzZXcoc23ioEid8WIfqFVQRIpYSPctTlBIDpW+lZ5fsnCuJn7oObSWsexjgpD6Y0L/GjNHxXsRJj3J+cSjJ6lc0QvG7EkeuntHr1PJTVfxp+Kg9F296cYXn824mb/G+T6PuHGVX8/1XrOOTviKd3ke/z/n0ZO2+67rltB2sDKPxLOVYkgQSW+0cVP8m+20o9dxJRzzTtPiS+gdPGWc/O4qGFW0wstRB/ZQqejZLU8GreWHqr1CPHX3A0z/5nxpUqP8JP5jjSgtd0TM2W0nIriQmDqTEUxuOTDQeW0joZRi2sJrbb5FRtbDwNTr1bORz31DQf/B5eFUSaQ2xHfgh5DJOogMHA93KaF4ufh+uPF7pF8JWJav8nJrWf1pr5kKSa2f0BtM+yKZpYw3IpBj+ZQtKIsZsDTpoEqaHI5URSc5y9zPYzioA1FhHnOPg4/RRkCu2jy0hHRAJfYS7xNgtbAZFcTwfhusD+H4hzn8RR0/7HvpJYdJBZM5dzdXf3W7oW5DVTL9BjLszzm70HZmUd+9M2z/hjV83v/rJ3uCKaEx8Yqa6Uw1cpporX51bZRObwmwAAFepSRUKtH9OKLsAo0glSDgstzvvi15RK8kKti1uqEpREiMt3Ly/wu9Jr3BXekHYe0iCbMwky97z3RkB4rD/2ruAvkHaslrn+Gs/QDgTzpAiAoR7BykvIwmZtfx3uwEhT2a17FPhsKxebeAxg/1bjyOvehl7AgM3a6umkKoB7m/UYBh2tmSx4MxwGsBJQVqfzmLJalDvdH2TnKSCt/CGS7vPddCiIkefQqe6hIMCXxzIu893xkUU4aMjWKIuuY1d8GJrYAAAA==',
  'celular': 'data:image/webp;base64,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',
  'internet': 'data:image/webp;base64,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',
  'seguro-imovel': 'data:image/webp;base64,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',
  'ravena': 'data:image/webp;base64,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',
  'academia': 'data:image/webp;base64,UklGRgYHAABXRUJQVlA4IPoGAACwIwCdASqQAJAAPpFAnEelpCMhKxW8OLASCWMDsB0x4clAMQ4gnd0Br0sbgjnlt2a9ZnowHnrA6RRqsfb8I3ayHyMI4X+iWFaP1SpZ5YGte7JUjrI4yK/kIEyDPtFu1M3swwAeegYkPDGlJyOqRVWzFk9fPjIYTMpQVZ3jsPEnJL1+79t2hx/CpxS4jY40X4wNpFv18maE1MuxbumiQ4Wp1YhCBirLO/hzaLt7L6z6hwxKbGS5OoERNl3MDcMxpQNv0YXTcMV03nZIl1sR5MWpDcA0TcADkKpgUK6vco1uJIZrUNVoVuJd9/GN24Meh81yQyb0vyoB7nEAk0yR6Vup6B74Z9dCYkpX284V7R4wudNUFkK7arJWd/HyENzdxzcmkG3+SgAA/v3ZYOGMW+uKQ76B+7K1KjHuC/I+E75l2riDCwj3QBRNHthCnuF2RLywYtgxXa0EhWofLFWLoiZ5dZeXCBG30Ya6JUUcChKuqEFY+RpI3P1MSdRTPzFRo+wXU4BAppOOFJ0DN7jwNpLCApH+H44piGuKXrqkOyeutdfAT9g9/MKVnCf4da075suwmzCg+aQhcPSS6o43ZMcnurEmrNDNw9hfvUQBZ8hEinvEWUnTVr/01uuMH8ZzpAvsIcC6GdmXLxOL8CCTwKSYbxcn0ISOC4Uk9tUyIAYN97/+gaGS3o45QghLKzdf//JitClzVMG3yjoT2IBTtvhr/IfDd+A4xWEqJGa3D8huhwxgAAAIJ3UmL2BGE0ShwVQEbaDj7xSeIKp0UEY5B3XjPpUAsR5BedinS5hHhCAwX06p/4DJFQM2t/7wK+GYxl47+k9n4z2vkhMgZiBo28hEaFXqWtUKPc+5N+s0LEorjgm71fkLDId/BrFGJcOI8BrwwRVIT3wniXPmlRrAXAjKoXk6y91AKbqL+kh/ilxnhQAF2keq0gvdzczXFejQEe2+PjLsmaxBbig6LGR5DFr13Mk6M07/zBdz2nxOi9vBR1bZBcP/2HD8E+cB4q6T1J9ForpoRAWpZHYsbA2Lyqy671LT+JHQe07w8azMwB1/JlSOwW4m2rP+h250nJ32/Rm5TvHaoNepkgfbsaWz9LVkz6GC4znUbU9WPZ47YDRSt3tA9aW2K8p4P15XhKs/l/wJrILw+kjziaNLAtqlvTjvDqcEhWcfsR6Y2dyPVB9KjKf15/NaP/F0Dqdib6hlxbVpii0YiLFSS/bskzk3WbeY/IxXKhUE7HPfGPj2SDtCfr//abyfQLnp71+sV3ELLztc1/Y/lYDK1eQ94hqiVuJaoG9IQM03yeoGE/j+haC5uGlhnlDnA5umjdR9poQCrGvTtyKu7Tg8FfybWCNc6bNUnpPvRZad/rYszZbAUGQEGZEVOxE6wdi+4ZLAH+xTjyaf23h9KRv6+3bHakJVPlpzdboCKjejtDhsfSaPQz8OrNNz2G0z/t8PThrwE/wuNJgfD2/3mLe1UBPYQLK5PzLmqPAYNxExVIAGdT3Ew6iFVnpOHltniXiv3THLzcd+nw77N6Emx0OY1lMUR+zOoMdy3RaaX3cMUOklpxl2SOgp2wqb/08+IB3c7VnYLgMT8/xijhvKWRXtUpVmX08MG9OwkWl2+Jreu2HZHk+qZWcT2MXrCScxhDDojsOVmPpZxOHVV0ZhKKJQ3kKAFtcRZyAxGkD4xflqSVvr+VkVzKBQjsXqGr6x2EvsOfGGnp78lPzVkMfBD6y80+1UAgdaiVQF5a2TNjmuAAuJmGoRMgDbBPkuKGT220uwbRXeBc8jLvbi0INUoO8HPevMbVfDWwiP1UsIXzA6eSSX4eI0WeGbgBXy6v9vUV3qAlUWIFXIgE4J57Qy4Xpzsf/vgFGire+XKaWUb7RDYPIha06GqZOUeUF9xwKfAl+pjzP73aOHyXDKbDTUQk5nxzSsHp/SLrl+CZp+sbxK2eS3+fAL4oSqffnqTM7KoDagpCHgyVu6kKEMm4v0blaNJXjBH65HqtGGI5T/ho++hfhjp/jyCmYUHbfEIpON9AAACHJhTVeh9V14RV1PiBaRoHuHXUv7tSpbGPe5SvTdlAt4nIYC0kG7pdmq1s//W6FDCUFGjiriNThuhfR2nrFBILhojO+jHpWiTA9lm3G9SFb+3WfSbP0w9YyJcTm6grIFPZag+7IValYSzhGwkaBjRjHaMdF1TgwHs+Tu/EgEljpxEOUKvFf9flMmbkFYusJHFeAmkOti+VffdP9fpMEm6J3evbZDScZLplRkMkhx5j9UU7LuH8H8QhRS/NOj0AprcdV0U4QAylQtfH8cbcglpevMjQpc8LPvdOjMMXtEGWOvpEOlJe+BTI7khIg88/IZzOx07UoinbjIZFmkqwAAAAAA',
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

/* Popup de valor da conta fixa: o campo não fica aberto no item;
   um botão discreto ✏️ abre este popup com Salvar/Cancelar. */
var fixaEditandoId = null;
var fixaEditandoVariavel = false;
function abrirPopupValorFixa(f, variavel, ciclo) {
  if (!podeEditar()) return;
  fixaEditandoId = f.id;
  fixaEditandoVariavel = !!variavel;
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
function salvarPopupValorFixa() {
  if (!podeEditar() || !fixaEditandoId) return;
  var f = estado.fixas.filter(function (x) { return x.id === fixaEditandoId; })[0];
  if (!f) { fecharModal('modal-valor'); return; }
  var input = document.getElementById('modal-valor-input');
  var v = parseFloat(String(input.value).replace(',', '.'));
  if (isNaN(v) || v < 0) v = 0;
  if (fixaEditandoVariavel) {
    var ciclo = cicloAtual();
    if (!estado.valoresVariaveisPorCiclo) estado.valoresVariaveisPorCiclo = {};
    if (!estado.valoresVariaveisPorCiclo[ciclo.chave]) estado.valoresVariaveisPorCiclo[ciclo.chave] = {};
    estado.valoresVariaveisPorCiclo[ciclo.chave][f.id] = v;
  }
  f.valor = v; /* no variável, vira a referência do próximo mês */
  fixaEditandoId = null;
  fecharModal('modal-valor');
  salvar(); renderFixas();
}
document.getElementById('btn-valor-salvar').addEventListener('click', salvarPopupValorFixa);
document.getElementById('btn-valor-cancelar').addEventListener('click', function () {
  fixaEditandoId = null;
  fecharModal('modal-valor');
});
document.getElementById('modal-valor-input').addEventListener('keydown', function (ev) {
  if (ev.key === 'Enter') salvarPopupValorFixa();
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
  document.getElementById('mes-cartoes').textContent = fmtValor(tc.sek, 'SEK');
  document.getElementById('mes-total').textContent = fmtValor(total + tc.sek, 'SEK');
  document.getElementById('mes-falta').textContent =
    fmtValor((total - totalPago) + (tc.sek - tc.sekPago), 'SEK');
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

function renderCartoes() {
  var ciclo = cicloAtual();
  var pagosCartao = cartoesPagosDoCiclo(ciclo.chave);
  var tc = totaisCartoes(ciclo);
  document.getElementById('cartoes-total').textContent = fmtValor(tc.sek, 'SEK');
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
    var iconeC = imgIcone(cartao.nome, 'icone-item');
    if (iconeC) cab.appendChild(iconeC);
    cab.appendChild(h); cab.appendChild(moeda);
    card.appendChild(cab);
    var acoesCartao = document.createElement('div');
    acoesCartao.className = 'acoes-item acoes-cartao';
    acoesCartao.appendChild(botaoPagamento(pagoCartao, 'fatura ' + cartao.nome, function () {
      if (pagosCartao[cartao.id]) delete pagosCartao[cartao.id]; else pagosCartao[cartao.id] = true;
      salvar(); renderCartoes(); renderFixas(); renderParcelados();
    }));
    card.appendChild(acoesCartao);

    var campos = document.createElement('div');
    campos.className = 'campos';
    campos.appendChild(campoNumero('Fatura atual', cartao.fatura, function (v) {
      cartao.fatura = v; salvar(); renderCartoes(); renderFixas();
    }));
    card.appendChild(campos);

    var compras = comprasDoCiclo(cartao.id, ciclo);
    var totalCompras = compras.reduce(function (s, c) { return s + (Number(c.valor) || 0); }, 0);
    var linha = document.createElement('div');
    linha.className = 'resumo-linha';
    linha.innerHTML = '<span>Compras neste ciclo</span><strong></strong>';
    linha.querySelector('strong').textContent = fmtValor(totalCompras, cartao.moeda);
    card.appendChild(linha);

    if (cartao.id === 'klarna') {
      var linhaP = document.createElement('div');
      linhaP.className = 'resumo-linha';
      linhaP.innerHTML = '<span>Parcelados (mês)</span><strong></strong>';
      linhaP.querySelector('strong').textContent = fmtValor(totalParcelados(), 'SEK');
      card.appendChild(linhaP);
      var btnParc = document.createElement('button');
      btnParc.type = 'button';
      btnParc.className = 'btn primario btn-parcelados';
      btnParc.textContent = 'Parcelados ›';
      btnParc.addEventListener('click', function () { irParaAba('parcelados'); });
      card.appendChild(btnParc);
    }

    if (compras.length === 0) {
      var vazio = document.createElement('div');
      vazio.className = 'vazio';
      vazio.textContent = 'Nenhuma compra neste ciclo.';
      card.appendChild(vazio);
    } else {
      var ul = document.createElement('ul');
      ul.className = 'compras';
      compras.forEach(function (c) {
        var li = document.createElement('li');
        var esq = document.createElement('span');
        esq.className = 'loja';
        esq.textContent = c.loja || 'Compra';
        var data = document.createElement('span');
        data.className = 'data';
        data.textContent = ' ' + fmtData(new Date(c.data));
        esq.appendChild(data);
        var dir = document.createElement('strong');
        dir.textContent = fmtValor(c.valor, c.moeda || cartao.moeda);
        li.appendChild(esq); li.appendChild(dir);
        ul.appendChild(li);
      });
      card.appendChild(ul);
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
  ultimoEnviadoEm = estado.atualizadoEm;
  persistir(); /* sem salvar(): não carimba nem reenvia */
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
        if (c.setor && c.setor !== local.setor) { local.setor = c.setor; atualizadas++; }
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
  estado.compras.push({
    id: 'manual-' + uid(), data: new Date().toISOString(), loja: loja,
    valor: valor, moeda: cartao ? cartao.moeda : 'SEK', cartaoId: cartaoId, origem: 'manual', setor: null, descricao: '', titular: ''
  });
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
      (meta > 0 && falta === 0 ? ' · meta atingida 🎉' : '');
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


/* Botão atualizar: busca versão nova e recarrega sem fechar o app. */
document.getElementById('btn-atualizar-app').addEventListener('click', function () {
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
});
