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
  if (leitor || estaBloqueado()) { fecharModal('modal-conexao'); fecharModal('modal-acesso'); }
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
  fecharModal('modal-conexao'); fecharModal('modal-acesso');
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
['modal-conexao', 'modal-acesso'].forEach(function (id) {
  document.getElementById(id).addEventListener('click', function (ev) {
    if (ev.target === this) fecharModal(id); /* toque no fundo fecha */
  });
});
document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape') { fecharModal('modal-conexao'); fecharModal('modal-acesso'); }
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
  'eletricidade': 'data:image/webp;base64,UklGRrIJAABXRUJQVlA4IKYJAABwLgCdASqQAJAAPpFEnEolpCKhqLLq2LASCWYDsB0g62e+9F5wNnfxXHwVV51vkfGy/QXsAc8zzE+b16V/QA/2fUs+hL0t37p2MpXn3FRBa9MOJWITWPKk2HZ3F50pjP8f0bjervsSRLZo5oJJ2tTereKkdDZeWHsOiMOOUP//4tT+/vOD0sEvJ9Ud5r+HJv4DxBVivT/ouJ26jBfo05hOlmx2HH9xAhi+o2dyMLIgvD7TM4WwGX8Vv0oHDQ0XNlnf1c/hoCQ3MJ3+x+hzlAECqhzsULYrDmzWjWui1JLsXu20aHzahCHStIvGhte/MJLp15d7slYYR9hM6xYoJBiMrVdXytMCkQb1GjvPpVtKrxFBlFzniQgzNZIQkvZKUVtRYSmHa/KBLkU/3GWsJE4/GY8TNzJaZ5/ItSup0H5bSWxJ/WvDUlIsBYb6EGgdo5ueSWXxzUuJ6OHvD7nv4eqFc61zX9ji1HHCkcd2eMyGUvRxdunblSlhBASDIAD+/Kpvbw20/+S72Fm/1gZZqlpzxem7AHtmAFL/b+zeuXbgZJNIzfqszQS/3h2Cd9zOMxtvyMBOykDguW/v/AHUEkvowsqRrhnuOfEnCaKWuWcoxurmmF+N8t+QplI9JyS+RSl0BEcbLs2HCZp4no9xkBRNyO/mnk0jPNgx4uZp24M/TZOtvgYZ+FPXqFqIjeOTTzwpAABIYXoz447ZN/gjgpP6gMsofDZfI6FM4uU8A5A0PTIDmff6b/qx13E3M1foLKJSGGazk4RQ7GOabzk1DdbiN2u9moBbUAWetWxeh3a+bQq9qvVSQ/gppPbHRRGGYOh1FLEf4zR3qNtffoWpz5eE/pPib4hvsjdyWF8jxZ1Hu/tFGOJ5njl8Eif0Bnie9Yr9qhtoUA0BlgF9Y46qVAbr5AM6EvRayha07O1Zig4AFR+cUi2nTQ/IQvkEcu5B0NBmA9yOjv1mSedGt9Mm4runiI44sXOSAbs3T1LQLwZSsfsJiU3DKNzoh0a9Kp1uSPMwpSctv6WOWiweJ4dodjRZQwahLpDyosPetOVG/5dZgrDSpfzNi/LJFB4//mdPkZsqGnc53P7R6vZFKkrYiFQ7yhyD2WkZDeqYQILAene2jV3eP7TlIlA4ZFJKu1ppBi50p/k6z5fOhDW/geLNuu698ScrWvtDB49x6h077q/Xkr0O71MH8lsmXJonSCN3rsCgZe39vcBLPY2UofGLZ/jbW11qPilyNjPoJYGS1kKL+yzieq7Kvvyw9pNkO0QKo5Ayts1Ao79gCF9b6EW712JyE63HLmXUNuMFTi/rheeyt45Oti8wc1u0cOaRG7F+fuyy1Kb3Jt0lZROg/WNwmRkPyIwH0D7nW9oWZUmP+aop1GMj2hyMyGGrcxg0DPnnIP3vhOhn2BmKt775jpWoacDM0xIWXIID/KUz57RZ03J72WUqmdWxApymXElz/9n1+dPf84LhdRhcM8EHi5f7uBBAC6GYV4Wn8NaUvk1Hz087TkSc92uFoGzFCjCSdqDGx1YkkreE7lh721xzu4EDNgKovyOHbfk3grA5aNVZZhoJircfXs256B20Zz7fFp8vbXgcEgm+J3GkDUZbmqIeGJQEsSOrqx5t9qe/jhLvpDoLSYSXxJZhmi6ccVCvkXHRE7z4X0nKTnZ8aKT+4YOyZz0LGN8smDMeZ9Vl9DCAbLBS+KBtkMKZpnhHmgw6B/QM2thqeUFdQbD+F5Bir0lfdtdReqHM/I+TT+QYQpkSSuXUNb7xEWWs1Pa33wAIBX7b2Q22nVYiuNjctJ3K3M9lpYu85UFmjsCmzgKgG29gpOX2ZdTjiMbeAeN+xjyejQVMowtZvtKydz3Y8IUDG3PvHZ3lw5Ph/SRjPqV4iSSlzd2RFs8ATco8e9/+E3POFGbdjDYcqlTlr6i+fLhDrLXonhxc05ccvebFqbKozNFIYfyDtSMJ0bAp+DEfFvZJDKYoa4BviiIeWcSLsI1IavzCbl5MLZKf/CD2CLsVgj1j7f+l1A1B02KcZBrP6RAMHNfg7dUmtMF41y19R59R7Y1Cz2cd7bRC6/n3PXrYptptmi6b7LvDx170p0vqiuSZjT6qeUqbGF3rZ0aaejuNpleJ8m7S6QXvVBcH84o2cr+2+UCzK+9vEpFZEvEPJ5YSM6KldccvnqdARS4sPZZ/kkReqyS7rRRC4EnZzMXb2CFwHhhZgoQwkx23yBAdLMmazfgZH9t8zzY8UH94Ct2jFnoqCETHhiM0wBCEDf/ysp5qyDs3/IgjC0T+Q94s5n55a9kpX53w0R3KArJZ+xUmp56uYMfQaYWLjSEMTcK0qEyORahosqII9Y0zqYjEJJ9JdtK/YDeSx01rw4vp4sFaman3ZtTsF8+Htc/88w0+Y4ihZ7x16+gEFdU90WLrPfuUju+tqTTsrJRFfBR+Vuhh9WGVREJv9HbhN/X7puVYiF+4VoXtkfFqJxCjQ7Be/SE19rvnpaIL03N2mC9NVdcGL/85HAMNBxaHNxTaREd1P1jyFNYV2HFiB5j6p1xEVq/7xG1IP3JhsnhYKHUe6QAZDMNwBC0ODoBfocT67KikyoBk2w//m8MuqTyJOrgtwdHy/4Z7ePIAb5zkHU4tCOSQj/kQYJBgPvV4SGjWT9BDwenZanZ1oR/yZUvauSAl/IbqHT/Jy341MDxAShKv2MMHp8ItO/LKZlpAcHfkvKmdAJVSAl+VuJi4e9Yfa+l75A3WrkdtYXWgng8eg5Y5u5u6Jn1U6uK8Ug3oKwiWjBl2+lgXW4Hjb2unY3hYH6g+lgGgoHFECOqO8Yu/Et81NjzGmXhsH4NGKhGe5Z2sXmdoH94uTWCx2748bL5RBPx/h+5yjnl1Wt7RpjURI9FxQKaB9mfOr3xjSRqe9gokvhCf7+229vqY/2psiWyWz+y5oEs9Q4sA73yN7ytZKxVM2PoA7b/QU84AuUJWlJVdtDmDtC3xuZbk/IZdLntV6eVX/meyd1WwZwD/GdGepN7sl8j/64KxLJToH+pmyTT/4xdvbG3j3zC+4Mz5c7A9h8iZsBesz6USalUqAsIj9N04Mh89L/XUnsKnop2+S8IwcnlWC9O0w2kRD5IpIpFHv/FFNM9Re4FVQ4mOSfvlLMG59w0NRVExh6vklmAd0uYqLZGqt6aSjtHRAVPTuwg5FE7LnBN1ZG4/cHfa3nq6rojWJdOxqeKQHauC6ikojjAWPGqnsu/SHLjLEyoW/h8UmNbxXvPStea3WIHbaKQit0vOKVcQF56iTCf1Zx+UAAAA',
  'leasing': 'data:image/webp;base64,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',
  'celular': 'data:image/webp;base64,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',
  'internet': 'data:image/webp;base64,UklGRmgGAABXRUJQVlA4IFwGAABwJQCdASqQAJAAPpFEnUklpCMiKfXKILASCWNt4p1cxJoD+RzZY9lTevmSMN9P9PM+CZuSDkfuIzh3n/6SzErOSCLmlu1n+ZM8+veRaITx/QC3prEY7tYh+vKX7ZNr37SYRHDxbYZyvp/1xA30UCK/6M9vP9H8b8HCh+zhpd6+X2jMpLXLcPPH1oqTWO+UQx+zKpcVFnzPbRWO7NrvN/+BbLqNNQ5g2zO6jF9jz33tNma99pxx/RtFFphwf9beckud3WNJHjPz3XgA3Y3ySo4s4zPsg9xCr7bHT7OukZtvRdlKU/aImwZGgwmc23A9SN+RY993kDch/pC/KoHbsw76yOST1stIbDeZER6NPD1goelja16U/ciRgNJc5DrI3AuriSIASZfxjJMwjNWkTo91AoZ/AAD+/VGGZRpmt8I2uI580yRtpb7jD77BuzOmxeiUMO6pPDy8eieMvwCgsvnaDZOXNvpYGmUZXPDhGmVr5IvSxC+gt1k7hnOy+RxuIc8VYMo3pxTvqjoW9IHCnKzhBQ0TofCZuWHFGu45+r5J1jKZIZNtH3Tk7LPu0ApCYui3gn9HyoqfR3IBABDo3fziRvh2D9li5bPojJnnGeAkWPxr8cVo1S2qSWMOOj5eC261+7hx/F0DkopSm6CeEkOVzFWu8z0U0KWY9gZG+zQ3BhPnR6/kMuL2/eeJo+lAE/r0wlHx+WTxqEFZcFUBAf9mUCE6bg+rPtiEHMW2Jq/sSKqBJiyhc2GIyVGeog8RQMWMeF5bK6d8uXH9yCsboPU8IDUkOG0VeQy6M6mDxGhPb/t03dzGbM4J9a7tBP9vTEoqFYaA6OBzmfqItKQZg6l/woBMkV/Xv8xhqboG13JxyY3tpz/u7/kZgG+ND2VjbxLKd0s4O6dMMhTcNjpjmyVVc5UAWDQ6mih+upphFPpBVJawAqDbkARqkZX+HjZ2lfvXoJRWl0Mrknn3TN1MtnZR0Lfs93nNhYaP/p8BzR2R9lYNJneKcqtOXK5hnadQFaEWqHlw6suEoM6u0QpMq6N6YA2RzjyUFDA2t+KIMWpM6V+1LleAUFSR5WQZ2/vdJhV6lafRDF95E+iNSL6za2QdjbcZgyVI01RNiMl2qhnLdVV6YWQeploc8fvtrBatOM+3yzusHBSpYwxCpqooeHjU/53r24absfkJSfr47PYBdrIGJsaandUjfLI7QU0X2p7JAeHHtm6LWy17nCeM8sVuwABJoASoA1O51/ApsjauEk4zBgcDdEbCQpLLLodBuYN2eJKfDJdvGfo2PU/yiRZYLFdmayaoO3ReKCelpmNYDDPSaWjFH+Yu4ArRWR8b9sypl+/Fe6NFJ5Tg+Xc/bzEeKmr++L+L6bXa6JXRhxTBwXvA/Jbp/kvs0H3FiGvzKtR933BV8UJk5Y+Ia1yTJqenSsdWuQjPv1NhRReVqV+3GHUMwsaxI87nqeM/pKiJUe3vQg0zzwp3I/mQaxAMUn3xBHIqmTl/Er7gfh3ly5L55+4zVSGtFAEpQDFTHMqnGdfALOHikwla7ROk6X2ahIdmz+CFpwruXHMxVolz+M/471NDf/LsvnUAEbmgToVPRouF7zdZqgAyuaQgpbi67ijl55YauBqmdLmJmJNvtDy6xqe7yCMi5DTO3ZG+TT6gqXXJ6p4Pkm+IqTxfVImN6Bd+R0UyNzyxlVK11Jv2nxiqilALOXEWZTD5Dh7ML2gY0QECy/GjElHfPF/Hz3hU6Gi1LK2PXIJGLE0Q/JC7VKVJuKlqOMz4ttYHu8vfqIdQDHGB4SPD6ZL/64ewLslNxEkVXjg3HdfY79+0BAbalNDRwjJLPjPw148W88lHMQwUw1Kp1U/GmSjgAVAoEyYUFc1XKw5JcEkMtuxsbsRmZn1YVYrh9daeWW2xSGlCcb9c8Fb1Su3OE3qZWYURYHRlj9ghIjzi6CJIm42vBo0jaI4iNZ+tPIpXCCU+TVhVvxKGRBS/hMcA0u7YtE00WiFAfo9BLqssq0CeFXf+aQZGeso3rG1Em80xvnCd3XqJsk2vR1eaI940a0hNqn81ccgrPFXNAiUf9K7IMZfyYh9hV4J+u/EmO+pINyCmN/6c4ZqHuoYA3++85V41w/SOVxtZloxqsQmENMHLOHKgAoiJyA2KAbJcAuDw3XCLmvgAAA==',
  'seguro-imovel': 'data:image/webp;base64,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',
  'ravena': 'data:image/webp;base64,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',
  'academia': 'data:image/webp;base64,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',
  'chatgpt': 'data:image/webp;base64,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',
  'amex': 'data:image/webp;base64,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',
  'klarna': 'data:image/webp;base64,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',
  'nubank': 'data:image/webp;base64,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',
  'notebook': 'data:image/webp;base64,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',
  'swedbank': 'data:image/webp;base64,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'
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

    var tick = document.createElement('button');
    tick.className = 'tick' + (pago ? ' marcado' : '');
    tick.textContent = pago ? '✓' : '';
    tick.setAttribute('aria-label', pago ? 'Desmarcar ' + f.nome : 'Marcar ' + f.nome + ' como pago');
    tick.disabled = !devido || !podeEditar();
    tick.addEventListener('click', function () {
      if (!devido || !podeEditar()) return;
      if (pagos[f.id]) delete pagos[f.id]; else pagos[f.id] = true;
      salvar(); renderFixas();
    });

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
    if (devido && precisaInformarValor(f, ciclo, pagos)) {
      var aviso = document.createElement('div');
      aviso.className = 'aviso-valor';
      aviso.textContent = '⚠️ Informe o valor deste mês (perto do vencimento):';
      corpo.appendChild(aviso);
      corpo.appendChild(campoNumero('Valor deste mês (kr)', '', function (v) {
        if (!estado.valoresVariaveisPorCiclo[ciclo.chave]) estado.valoresVariaveisPorCiclo[ciclo.chave] = {};
        estado.valoresVariaveisPorCiclo[ciclo.chave][f.id] = v;
        f.valor = v; /* vira a referência do próximo mês */
        salvar(); renderFixas();
      }));
    }

    var campos = document.createElement('div');
    campos.className = 'campos';
    campos.appendChild(campoNumero('Valor (kr)', f.valor, function (v) { f.valor = v; salvar(); renderFixas(); }));
    corpo.appendChild(campos);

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

    li.appendChild(tick);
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
    var tickC = document.createElement('button');
    tickC.className = 'tick' + (pagoCartao ? ' marcado' : '');
    tickC.textContent = pagoCartao ? '✓' : '';
    tickC.disabled = !podeEditar();
    tickC.setAttribute('aria-label', pagoCartao ? 'Desmarcar fatura ' + cartao.nome : 'Marcar fatura ' + cartao.nome + ' como paga');
    tickC.addEventListener('click', function () {
      if (!podeEditar()) return;
      if (pagosCartao[cartao.id]) delete pagosCartao[cartao.id]; else pagosCartao[cartao.id] = true;
      salvar(); renderCartoes(); renderFixas(); renderParcelados();
    });
    var h = document.createElement('h2'); h.textContent = cartao.nome;
    var moeda = document.createElement('span'); moeda.className = 'moeda';
    moeda.textContent = cartao.moeda + (pagoCartao ? ' · pago ✓' : ' · a pagar');
    cab.appendChild(tickC);
    var iconeC = imgIcone(cartao.nome, 'icone-item');
    if (iconeC) cab.appendChild(iconeC);
    cab.appendChild(h); cab.appendChild(moeda);
    card.appendChild(cab);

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

document.getElementById('tick-klarna-parcelados').addEventListener('click', function () {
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

  var ativos = 0, totalRestante = 0, tickados = 0, proximo = null;
  estado.parcelados.forEach(function (p) {
    var c = contasParcelado(p, ciclo);
    if (!c.ativo) return;
    ativos++;
    totalRestante += c.faltaValor;
    if (klarnaPago) tickados++;
    if (!proximo || c.faltam < proximo.contas.faltam)
      proximo = { nome: p.nome, contas: c };
  });
  document.getElementById('parcelados-total-mes').textContent = fmtValor(totalParcelados(), 'SEK');
  document.getElementById('parcelados-total-restante').textContent = fmtValor(totalRestante, 'SEK');
  document.getElementById('parcelados-ativos').textContent = String(ativos);
  document.getElementById('parcelados-proximo').textContent = proximo
    ? proximo.nome + ' · ' + proximo.contas.termino : '—';
  document.getElementById('parcelados-ciclo-status').textContent = ativos
    ? (klarnaPago ? tickados + ' de ' + ativos + ' pagas ✓ (Klarna pago)' : 'a pagar (fatura Klarna em aberto)') : '—';
  var tickKlarna = document.getElementById('tick-klarna-parcelados');
  if (tickKlarna) {
    tickKlarna.className = 'tick tick-grande' + (klarnaPago ? ' marcado' : '');
    tickKlarna.textContent = klarnaPago ? '✓' : '';
    tickKlarna.disabled = !podeEditar();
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
