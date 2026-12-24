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

function persistir() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(estado)); } catch (e) { /* sem espaço */ }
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
  'aluguel': 'data:image/webp;base64,UklGRtAEAABXRUJQVlA4IMQEAAAQHgCdASqAAIAAPpVAnUilo6MhLBSryLASiWYA0UII/wHbBawRT1b+6bycbbrFzvehz/MeoB+snSU8w3nDf771Qf4b1AP9j6VPqd/1X1MPLg9oD/GZK8y/INtBexeVxwn0wkDmXxq/sSvFbIhDiIWwZKy2erVqewXAyWi57G9GgR75QEfLbIsSufp7PavEF33un2IywRTr/yHhvK9ByvSg4NRXQi+dn5I0hm19lAkdzqFHr95k1SRngl20Td+FPMFX8bMGSzfFxyBgX1t6KeT544sFWXvwbkwjP5fHOO5Fa8dGlCuJ+xFcIWoVaNvIbWnPsEIO8KgQPCAA/vm+ADkaLg2/jnrmNPbxyRLeMSZ9qUjbSFI8KBvj0lOSN5mPwx/0yQepo1J+wEK51ECdjpv3Yl1pQqXdME91pjC3a6yQaeaFDcPvYs55KdbN+w1njh1oMook0W/bW7PGLROwZB57PJm8zX/XnBD194Hk1wBySHL+HRnY4AfguSVxcpzuygt9pS1mLqUMuX9o1Nt/gK31+fVqnrZfqd+GucK/PAaGSlNcw/hzVFXNWGz26zjDZMZLfIc1Jwgc+2F6JHBYooktva5vz13kAAAAAtMg3/q97Ogh33hY631cdEd7PwtfU+PnWL2kEVnJK24yEDujwyCqYUoUYubvycJoNgmDQorbACGjnvhbgBnxbGW+GqRVCpejjvz18z+OiSWA0ETTQahbH7s3BPDU8f4jA0GcqmAZ2oIB0c3Meeq92FyBvL4NVm1bt9k2N3ZrydpC2Tycd8ybFx9QjCiKHR0mkiRNl+FP92y0s4c3EaDDFV+Ep9DjwT/+QBACZodjRLIuQN/7BnWrxRbbmcm1hn8dFRs+z5X14VMo4YBPIzXkZGtEs7bYbmKduwCekxzaVVFwgmYvvtkOx4Y1pwQvHbwFmmFI9V1NfbqUoqMyoPgjWo7zTAYIK5sLZQBK7/CfWFy8EGykoLK4anqAzF/uIInRelIMi4+LuvaJzs2E6czOUIC/jq29Wqb9bcCaSndLBdGPak3p1HIsUVHRk9gIb6IoTvcjy+e6s0/Pjm2tc7Jdn8D/+lP2NgBonMaiv99zZaR22f59LDK1+U7N07IkjW6RJsydE1LCeZrC5/RRdSj4FTkrCBZGNRRdao+Z7vBJCWFdmr8PykDT5hcAjypwcHpHJqgTEqLi729ldHYFSzofD9rPyOOphp75VV6x+L7BJ5QtQ/8d5V9ZpTEvwW+uF5/1nClB8WgXspO4hKkuFgm/VW3ghsr3eF1DIKEuQ5E+bdX6RePYM65HXcUY+Y851TaL0ZecImoKHHDnS2kbHEJgcjT7T4dS1s2T0Z3vmC2V2Sfeq8eE5LF+sdFWPEXiNudWTPSslFdyQhk++CFYSoUSia+xSnLlaQ994OS0J+uXxsN/oW+8wmGnvZ9qY+lpMugkDrSqt37ml+A2vf0mKnaJ2nvKS2a5vRtetNxQk8kg2N2xzOCsewKt/H47TUZgt978CyIfBglST1krxeQYjZ/i88krjBRr1kI4m/T4Nz2e0kCwxYSvT0yd4JvRw4lgnr4/VdU09dorPcbYqBQp5k2ORHnS3Bbi1C6ZGRiWIos7qwPvcLGrn+cKs8gAAA==',
  'eletricidade': 'data:image/webp;base64,UklGRhAFAABXRUJQVlA4IAQFAAAwHQCdASqAAIAAPpVAmkklo6IhMHRp0LASiWgAzM5SfAHcKcK9HyOfOHhXlkjqdl2hD0U+YBzl/MB+0H+O9qj0begB+wHWMegB+rvpnft78Nf7gelRqrzHseuNkuLlzER1WJV4UgpXvV59spKzkVyzGfOj5mVeXjoQrca8CeVcsFWs67uSEpcOLWE+uZuL3uGdETelXBra8uOikGwXBrEmOYdbPpKMbJItVbzr4zJM5CsJRs16CrIQ/m/mxIW/+11/ciU9hmMkis8kb/alO1T6wr9bugy+j5nxIxp69AFVfPiMkMUFGc0gzUsooQqnN2BAAAD+/wAIw92CfZy5edzW07QcXR4Dhym+651phdYxkR99g3007fpdtZ6RfZke/UNDPjafElVz4b+xvPzk16RSMviuw80tXBDOmRRUOBelknZeowN24cMpqK2FIXRK4pRPKmqWQTHh/3tH41pM52hPaaSVwJoEqIeRrsivNKFUd9nWKdk9AtfVHed6OQib/6DRUm3FfXR1G3MMYajiEbM3PTgerH0aiOY1l54pMGv3xttrm8regpPqV8aFwzF4aUcEZn91ngXbDb8v3ob8EkI65lOVnTyCf/INfnJoRYlozMo7jSy9mZjh9+k5/5bxCxlnH/hIKid1TG+hPImQx9Zo2jexorF9S65a+Ek0FuLMOfg9ePXjzBRyEwOtTPHha2nfosz9gZfkwfTkpljF+iJ6F1gBId8VhxFiwIw5TJYamdfHlGkhWKR5XK50oy14RfpKwQBucdMTQ5jdd9bY++lf3zbyizqNzy+ZbwZpwTZojaaJenAUWWACdklxS3bXSL4ZL/rFSuxMYKhoT5jrlcx1sr3HNhNgKCAYacBO0JoUT0xMpl+vwdMZYO0QmDATnC/QriTQJUCXWG0LW2iCNn66jps+yovIvuNSoUwH30J5gh33NQIdydzzENj8yBlqM6eCKPD4u8s1X6c0WDBpbY9uqCbRPH3ichbJZHKVE0iVBlewZjoOzzxm+inXj7XOfRco5BZP+64Fh/wcUIP1F+ZA2OovIFiNMMbz0lBsQ0A777CbCLUdyImbMkC3hcaqyQm1NbxDnG8AvGs9crIj/vHHa30/vmYoTqYka+Ybt6iiGuhxyRfv1bEFydziUjx2fhdSiYpz9o5qNI3fEJKiIxJuOAghzxfJ4Hb2ksATxCq+0eiqx0+fs0P9L2QLB7JmP3TsG/upLlk/k1YBGPVaN/mtLNDYNQJ0t6LJEo3jx0/3lBHJd57IyicjVioR0hN4FjX7L6bQAxVnEQ1ljxrqeHzWbcVCt7Z6paRuqT78zQX+3SnqjTVKoMgRlRMyz28H3z1o/8FxM1BKzWe2F5dL3J3nQMBMiyTQHco/lUoB3ILQ/nOmGD+krBULQW5vd8GI67/LlFTfg8sgDvjoWa6hAUWYPYq2BrRYYgoOw0+RfB+jc6NvnpQk3OWM+JR5rOn4DSWjlyrB0rEG2CuTeyNW8Czs2qkylwKmoAouXdjxQvAY5pAj1+veh0iNvwSd2yzC8nZiqCvzkdZV0ZjemC3jWrH7k4LoyrAHAMJ6WFQIDb/XLwCV7/Ggmr0iFLvQKozHHddCVscfH2EPqDmb09eABHq1Ja4AAe1WmiG1rlHPiySp21oCgFOFDtY0sE6unUrVRfNtkRVmOk8ruf9tczIQ/GX2o9BOb2ro62jVcxHi0dB4acQAAAA=',
  'leasing': 'data:image/webp;base64,UklGRs4FAABXRUJQVlA4IMIFAACwIACdASqAAIAAPpU+nEilo6MhLpNbaLASiWgAznJVX/6KfveY67HjQPOucPIn6p/tJ9UPpOeZz9eP2w96n00egB/YP8z1pfoH+W/+0vw1/uH6VWrAtExzbPDsRldw4n13qvqwvB2ciAWYMv2lCX1Z04Iu3Yipbn9shSnyIyDAMXU2maPZxSxuPQL88DVb1eyW06qoUE3F2xVp7fqt8Hay3vBHg4JawH6wIvwXY2vJVli6b27g2UsPAB1axqfEraE4EcHgqC7qoRN/xUuR39hstjMjxnWOs+n5eYBc+5Ws9d9C28TwFrE0SwOM+9pQcxq6LbWJciF2XaoYyl2zYzTPZjYraeMteb6lXzRkXPAA/v8ncH3L91k0LZVZGMcXVCef2S3iF3PMGah/p3/PmNTQGOv87cVO/tI8mspADTtzcc/van/pDP3tfSqxBWgamyMPRRWyFMPvRw6Vnksc+sJoWX9M0B3LZp68voZR7i9u+RwC6vLqRsdjJxZNJOVI2hd2mvFQh1VactEzFhhFft5ZnVYpHchfdpS/5nUkM5KF5VAzvqhdVumQlIwjfYjqoNu/srtm/095Iq5CN3/RxLhlOe5D47nsOQByxmIGOKf3Ui/cmebodQ2EDVsaD1Q32dnzKcGwiA9XWxp2aO1rszf7Z/qEv8WU6RAr650Spg1tUW6h5yHMKcIfts5SM3OirCCsqLOIM1PmJ/ZX81CYsRLb3dcI2QU9g+xMcL/9Vf55R1xh3al+zWn5g2zuM6UfnKE5OhpGOiMQcLDG3kLbjeQlGg+01XvKoHuGxZkoB8g6gU9cAUhnSGh+lldiADSjc4eYwoewfRA0eeAvHKOCvMqCN2Qc00WMrHAICAOduyOI60kXVQevFYu1FlXPrN26VSOCLHcFLF73Q4PZmg+8LPvqwlBmSsL/4JbO6WnAAf3iXYZCpbM7GSFEM+kDbjk2L8ME34x2bNryAIuPuSc/yZl+X9PPRcMGypfblMc5lq37lgXuHtedzYOryR0JXdd2n51gnNcZXyh3UsugRP1EZQfATDbMoJXsFM/AGjSVuYJqfCB3x86vwkQBP1WFfUwgY11Vg++oA2cayIO7y+Vtd3JOwBd4elKVO4eaJ/8u7XaPosKl5P+qPjkIBQyuXheUL/wj/0Qm7uGGuwu7BegocnP+KWZus+tY7otFuvRCvUDsBuivTM8AWFyPrmIb5EVZ7OFN8yZwf9LbKwWMpK1uOhnq6uBctfWLW2RV65UeRhfxwKgCZ/fg67hB9C+ysj85xqQhg33t7jTi3y8zqk7/+bSrMdOrV8wz8riOXHN8X2MQ6kW5JdkvNaWXmlx6k01xNmOuvZqwnfI6Z6gXzIzTVoxwA0pI4SDBWrXxsJoEdOkSfjpqUYX+K6z9Iu+CD9ObPlRVS+w2vreIrl+WePOB/CkYDN6lK6ZDfil2r/gfeK/T8yOP/BUP2UG0R8G3nqdWfTQ6QBSSDHRZC0aiPrSwYSLB2p23kWEWWvKhmhL2QYEP8y4wkp8Pp/dFg71Fh6J9SV+gOeOn1ofeBggjETCf72cfqKenWHT1tNf+ieeT8OoPhz96BlgHkT5FcY0MyCzmXCjhGfGR0nuSWhacQu2JsXKrnTB/V6I68BpUrX3OS/nQRTbuKP5PHYkKYmmRXV4z0SU9zgeD4ybXgFOFiOWNfue5Rn/l3Oz1slAfZAxk5f7PSjxTI0Mq+qq6htUPliNIpBHdc4bEdVEWjaA5BhChzs1orCb933Xs4azsksHD1N9BqJs1E4Ed5/JYsTe3Yb5DOxaIDT6W2OfEVfWNqVOdPczKr7oMRE25cKpM+xGZtRVFwjo7rB/1DQS/LfSHPSp/TkWwxnDdMye8yZ4/hmB7yGWfGXl3Lou23e5s5Aqa53gjLb/HNaJrX8AhQYa8spUB4Hf7Z66BoQ+zNNvMb7rAKBumVhs8QRZLkTYoE47+SQwytgAA',
  'celular': 'data:image/webp;base64,UklGRuoEAABXRUJQVlA4IN4EAACwHgCdASqAAIAAPpE8m0glo6KhMXbbkLASCWQAz54BfxXX7eR83yz3DkM55Nzv56fQX5gHOs8wHnPf7r1SeSr1rXoAedN60X+TyVfzVaL2hHZnLKYK1XqV7WXsNkK/2CmyerPzXCqyHCoM4RAtCn3YU9FptIEdhClCIK07GTqlNG/ZSiHvRRtYMa4SDR8pFSqOtpxG59qAW7D6AfVOXZ+5OyTJeFqK6TdP/HFETldYzYa1wNjUmdJyjhhokg6DoaSwh4bu9RCZl8+FtXPePwo+FPA/VDPusEqZ8yAYrhbsgOGh95tRuPGBcFZOkgtLXkdqQYm7SG2FKZhkwPv4AAD+++oLkBCFhx0bz8z/afVt5/byA26W1nEC1DHqs56nn3E+nNiRU2ph6Q+C8hJ8zlBRRmvN4l0yTaZxaVL57oFZ51+OkddIU86dujUQKUxBzoCrn5tlK1YBhQhfFoe5sTNR3k+EcaqzJ3Vm0y05HUmhbJW1Wez44iiLypKFXju8P0Kg9LXM21T4/r4Y0CA+b/Qtk9Tr4KwsSTagFzhjJUAfZsxzfWV8uobVxqecjH38oGqSLT+lBow187c7rS/6U5JoU8CaYSVpcEHE1BZWTwqcTkxAl0065mGyfPgCOMJm4Obpj7cVxVhL5hULTWGN26MlNVMw4gn8/r/xZ9PaM47vHs0XfE2aiHCjfubXqY0yDOmprp30skWX2B/KczVmhrVPJy9PXocH93FNjJ+9ULIoy7TK4UDM14nwF6c1P160+zDye22IFUaQfj9vtEdq0eZ9UJeJgvJ2C44d4Z7Y9bCg25Bnc2wHEyBN9VxroSiXk0QwAUmh6pAdrQ2e0UgxNw6iUuiFMlQ9RkUHlxCVYpSx6D5Yuo/R30JzvmUxaL8SjtnEzrUjRt3PedXx1l7ureY/Gmcep1Q6fNPxzZRWxVQcJdI8zpuZY8CvRyQbZKvL2zLeqkujxm0rw9SCSeuwAJWSVDgmDiZDUOxJKCP/q+DyDSGFWOqhL3kvmpStfsW/rt7f+LklgHDYiL7U+Rw2SDEdZzmqdXzNLaI6WU+CZDm5/skBdmDy+UJ1Sj/qGVSPYs5+Om8xHhZcXDS/2UVe1rugQG/gYllTtOgcUDeuG+e56HOUOrp08R0qhYz7sljAkhM80DcErg880UhFU060aYrK07WJP7fgl4R0PtLtIh03z5BCgbdTeClzCJ9Qq8YdRqY8qh5loKa9NuqGU2N3P8U4+nMZJrOpn5gfAtzENelRZeS59j/S6X0iDjh+VvrPn3narWLv0IPJJS9qngDf7lEJFm9zo3jWxPOi+YI6r+YOvRPrwntA/8M/BN2/ylfveO/buLPUnSa9BbfZ/KwplaO/drH2Zhmbx/BNt3HOd6nxz3NNWnWsNiAJhiCJhsDdQOUTey27afOWMpLIS4lCJQROuCVfRTvRtUNC0gsg8vPDxNQujcfPQugV02+JsVgrP9tkVEw97Tcd6hPbJeR82p+z5+2NynTA4gTc9pRyZk9HnTn51QUnnj/mGpbbGi+itA6LgkjsTsluRaSFTHA2/OdLuZtWEzryh2JAw3lgAIx/YjTPpnQ532plm32EJgbgDfemFgfaNWrDwOZlOCe306RgAwfa0cCYg8B4YOvZJ+/SvuOV2jH4swAy27H7wAAA',
  'internet': 'data:image/webp;base64,UklGRn4FAABXRUJQVlA4IHIFAADwHwCdASqAAIAAPpVAnEilpCMhKRcdCLASiWQA0FJQ3h6I0dXkPWKvufvH1Pwd90f6A3xvmA85D0Zf6j0meqM3pHIO+vHb55l2DDR62+6UzKf41iy31RJrcYYDjau09Q0H7wS1GdEhB2FRMe8Xy33iDojkyccSFUK5RF5BS7HN4flPIumrIN4q5eIiPxLG75i+tjo8R3Jye943bWpZY4EX4o0cd3pHgP4R3NfI+u0hSpJ8nlFOPrcWZegRpFC1uv8AX6Ef0saEp/cdZLW39ojH74sd31AlMi86LQnX9FfLEwMp+JMKhA4x4Ty+hx85Cjjhlg4PVceCjYyEyM4ZJqo3XTuHd6guEAAA/vfHo73YIxQ42oObrzOUnIqSs/83aA9psJMD0MuGabXmkYe+/LgbOUjcfzYxU7lRnA5VsRCxnr1dffsDI063XVY77nxzyhRK+/FPvOzX6RyCYrCqaUbVbHt6af24HSj74iWhMhDSti1XzuaDDdEL82UUb8sFC1UkpJ2gYQMozFmLbst7Zd+5zb24rOMNo4hSDlskcH8d28A9tLyd3joTM8CdSVGzE3W2AAAimVcKFAbn0ytAQKUo+u+sSvu1Mo373vUVOXNkGxDkJolSdARl8QNvn/Iavo+hl7vW0ZURKhRloXqW/QPnAmysR80vxp4HEcd0p/0Zq8GRgcCaSYNd/J+DfqaGht4Glp51lsO2xlmIRpQK29wFt6Tb11rh+sSU59oVdYsV5c5/YYR5K2ls67rbxJ+uB9szoAd3G0CKZlt6luamYlkTE5naTseXW7CofHIOM5eqa6sfGy4oa6K77G/TJ3xK6l8qkwuwiNOBxFHpm1dj4OmB3cAKBORl8s/VvIJUXdQshncWmqvYcEnR8Zk4kMlCv25tekv9NAUCWQfYzSQUZHqOBIobSYpO5rOo7jWfhbV/AE/Dy5KPDeDFqa/72hDfMQtlC0HMjYVoH8UDKP8oh9Y/qP59Wb/s+3sV3SoKP4GpJlBOZlWFbY7MZKXZjRHAV3BnLMWQ4qwUwkM9CTbcx/IRoXFEhVEQSLaHYBF6Amt7MbNy7N130vcKQTPxrBugeK6rbXTfYpTWDj2reeFThkR7uPxm5wfCOlW3DzZBwsa7EbxNIGmB6gv3z3Xhv7Jz4WQcEy/R4YcgVb58gbRpuXEyFop1B60HbjGXqe+qBbnWDcEiuZ9hYq6XLgY3bFZggd+K4L02FCWDbkiE7WtvlEpxogqYzQsImdz4/K4dW7NsgNwcOiZFJ+TZOTWJmrd3Y1KekGNwDEvl5ABJ35ZwEkiNZVgl9UbV0SpXKHQHqtbLYPNd8zN+ykVzwhHvNyDoPD7K4fdvlqmTOHdBhNZnpilsTaewScc894Ez7H2XCrH65EyYYnGGSKVWJ9TDz4Fgr1dwPRxoUSuOpR4WSVZv/h+SY7SLmkaAMo/a3YLsM2YVFpjOwBmpVCvxEkRGm0Uc8O88mCKDFHEJvwY/HxSoyoFZBzMrjCVqSScJBOyC7Ki2UPsKcWTGmesF+qz7OoDaebJKBp2YDQvjw51gH0LRyvNJZqN9MJuEvNuSy530rZanQ34aX9fETKnryaLMt813NWtwNtpczEdog602JaQwS0x10/G1QtAoo6d9E2w1HqHlnmnroH7coJI43G3/CDOjIj1+vSYQAAATSF1J1rTBTY8dd0I+3TZw7e8M+fTj3rB7GZhd/m42B2DO0JC8u/8vEUg2DabMVeRLr0Y9DLavp2eNRzJOenq5425HiIzI+s9dtixqwLZdZP2k63uH5l8eiyagVTmZ76hvI+fWvMbAAmPRYhyZP7b09+w61nn4dINtxpzPiNmvkttp3SgpgEb5eihAAA==',
  'seguro-imovel': 'data:image/webp;base64,UklGRu4GAABXRUJQVlA4IOIGAADQIQCdASqAAIAAPpVAm0mlo6KhKBIN+LASiWQAzFCmy/yfLF/rv6xwSJ5rb393/XD3WbZfzIecJ5wG+7+gB0zOA79n/kzYTHAOw2UiDR/V+qOsGnku/2+tPMgIkWu5UgKaGhEkJtw5hDxUpfdy/uquBXK7DS5OQZTrj3GkfkQws9usyz/cn/hR8UjU34uiY5jV13FdIXv1olbQA8TZRyRA3KKD8tUMvYB70qDzpmCvgE+UEF5aMVbzOlq+5XbElZVnFg8D4hL370H0nL9lPSx3dUB7L4huJ3BtSu/hF1fnf9151zEov47dUQoOBYKcJvtn8WXm2Zf3eLGrcwPrq7v89FnSX2Y2WYfGmFWyKQTGIKBf/0/WC0AA/vimU60bzbIs91BQcu9yNLRYFIg30DznCAJNwP9bpJme170S/Uz0gMkHnESNCjaK6ipotFk6cNxd93A4znBbhXfdwOM5wWmxxSCX7VXkN1pa+6ZzevLDYpnZ/mdNScgyJ08bwMK1Qrcb8cTC66TSNbBxSEWrgjB/TLa19/cosMknsErUVspWDHW2rZG3Oo8qNkzxSGA83dnYWHoNXAl3DO9urnu46a84VSU/oqzomFN7q6b/+PBlRUVA0BMSzRTOtP4W6KkNZ2fjvdXff2hEz3rT3V339uLEhkAABT9x1uPpb0PCkXpd1CgFGjuvpZ+aG5b9K5ni1TSN2RLnQU5pziD2N4fn4gcezdLH9NYBUm/8Aq8xhPjZhSv7vsAGuS3ZhoT7408YbnX1J2vHwweAWodGF76ZbM+qPxocUGfjQ4nqH1bm6FYxWc+6iGk4fpjUE/7E0ZOdaCue8J9mFMb5FWAawuxyGyEmrAtMBDlopmnSKATYky8ehlwmaMH+VBymVNiGIBZBPK8bDcyUYO1flRRWQZlgPPqTq8pJ6ZypyHZCB9Yn7UC8FP1AxiGutCIvK0a3/CpwKoQp4Hg2IVv1kzdW3uonztIXJidaLbbB4oZy0ijYj6n86s+bq9UWi4MGCW0Xf8P98+jXcOkKLPm9FmTRlQtZtFTynFBBfQZcgHfEvCV8gUDzGRxlJuIyoBrxYGBuwA2dxqgA7SesWfIiFLyRPIgJyiBiFPjgd6VAa1K0WVVFGt9RAMyG/sxUNSbXf7cXdGXBgGA+NkpNFQXzNZwoz5UG4uOlLLQ/2lSFOtKv6SACEAF6yUsYWMWu2VbQsXDNOxz+mrkZQsdB0QgL4R/rxXUxftF7CdLWVElMEoqoQVp1Zed06ioThcL5XnKcMbjSfVwmx+k8khco5Mq1OZD2eFAm0Ur/1LIFKXoIqOH0PoRwbxmLTh5O4vCW8VIhNSyzI92F6SZddm6gE/9pLSb+7lhO/ptp8LKcWOb2y/cFNx2/vQ8EpHbBnf8H5VqMig/6UMNExWPorDw25YcmQSgoUbRB7ilQh4jHLYEYu6kSAuWKBi1MrdCOIAQ6I2Fr36WUc7ew3L8pC3HunixrZQ6O1ALhlRNtPUDjISTiXNxgw3jEoGNMWgNDWS0jslEQEBqEDZsE56yMGrOPWsP0hof8JU6t5n6ypIw9gn2TGGdEWfNMla68zRuJ6nvj0Rjc5mQ4cttZ/pLL7ESCDabXS4raDlCTWoChczgzVU/smBC3cuopqqRfJalfKOUk6pH1catoFgwt0v9sqg5Hg0jVWLea/YkGtn1oOs96xxjeLLZSrvwkQe1N1jlWP2dOIwGeHQORGLm53UvxZuZk8+odEzckw4aK8v7FoVwa4VWtjOx0UPgijxaQ1yWcoSbWQfnFUD/17s+IW91Eqoeu7/SSFpSI2DmC10h0/Bs2jSdeB49uAxw0+BC0CK6L/GI9pXwmuEwoTbJlHIpEa6t3u7HLuYQvU3Re5S8n1+WhHAgBzy1J1xRqMQJnGUzo8WG1pQXFqUBJnA/CHLLdsdNFBC4IeiX/2gm7wJoZOxnIJG/GuB/hRcj9D+CAFlYNaAUzGlmF54SFED9cbtURE8twfA0WLzsq5Yd7K+MjHs6dRMSBhMNsscRqGo5SgUYAPM6B+eXSXN2a05C0xRzNfYeospqDqErbMzuY5RHV2ogsAFG0VgCCnnb0kstP5Dd0PPV8VgN8nf+tZUvuAtprM2/8wF96OWkPi6/BQgF3yZ5Ciiv4hG4L8Wh2Q/8YtVjFK4E7sIBu6QtyqR9hbNiAztvOZ7HV635DiUHW6l/9IwclRjxf98tXWWVVrqXNd1ru2518iEOwwkcwC3UDlly6agwPTSVomVY7Nyck1NO3vNvRxZ69cnXmpyqanqosGbOYbcA6y8ZNLH9l8ZY4+Enz2IEkP+oT5rzQDfyY8iLTz3z0VBD3b0ubEJ7LLPG+AAAA',
  'ravena': 'data:image/webp;base64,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',
  'academia': 'data:image/webp;base64,UklGRlwEAABXRUJQVlA4IFAEAACwHACdASqAAIAAPo1AlEglJCIhNPc4YKARiWQnSxTpPOtZ+e5iDjGX8+o5j55+2j8wH7PerB/mf2A9yHoAf3DqRPQ56Xf9vsp68tWZdoB2fyz2C+lEahDeASjUP1SrjFlEMJawMiPo5F3Iwz/zrs0s9iGteEUKTFTA9juaO6aOntIPBxzvA/FfvTt7xPY2P0yHW6Ek8ov2c4Sw9uttwD6s+dTyyXQa0MrAqTuRs6SDwBI2xgOUNyjfBz5OD689aIfw84bQePg1/SqF0MH1NQIHOki9+VDjSHYiixxT9hC6NprwWlrYqqKiys7vCUAAAP74so77Ze5D1jqPCpnbFe9eROiuJZE1r+Tr57dN+bbrqVk5ySE5aBgULi9NS8IB8va49nJ3Bs1uEAkKNGxGjKbgFCWPAKaIQpGzOSsKvTBNuElsI6p/sJHjt8BoZm9khkxe4DQio06DRtuxBbY9VFx3UxAZFFmZvF+geer0nIwc3C5YCtMTLx+7aBt/Ivw436mtMuANeMMV7A6WbcWVzemZmNMg7diumM8WO4auV4gDLtnwgAMJCnZGvBKTDqzWf0Xkb8FdWf5EBD6Hu7VVb7sArGfxQaas+oyVwiiga8HWQS/N6HN/posdr9cL9yHj+eus+eYMfnHH8YcEKsHl22skca7etEaobJvkb1XzefX55BRVzW68C/P8fsvHwL/fMrfCg7mbjLqLHf9C3QE0MJTVETV+YWLq9a3GWPPxd3D5hdc3H28u5/fNyPv67LRX4LuYgzdw/6jC6rbSPu/u/8P7UaRX8Frkptwaxpa3GfI/VJljeyhw/kNvfFx2Jy4xpg7NBaVrVmqoEAUKpYTVO9nBtiQvSKe+DSSoQwAWi2q1MNWocTAIHk5QtIqK/ZvQ0th77gEeirVxZ1IsIRrAhpPZwpSIatvdwqnA1AOEybfJiT4LWeL8gZfAQhN941oVUyc8/L5FmqwcLR2havw4445LGqtjMORQ7oy05TAohwvxlvCsVHxtPQcEoYmNt9s4pHknQSCddE+/tZdjA1KuFtUzrX/aBQGcN6IvQ8j0IL6+DrVGmIVBU7c44VoThS+8n5GDT7rn/NSF2093XnG1YWTWupqoF4UY5emPe3+XvjBpkgZ7yqyyYJlTUBWOVMHP3JkAm2/YVXpus7gRvsUTgsnLYY+MTLfpkX6WddnLqdJBhdBzm4VTydbVnDgwgpz09ds01prBw3YNSypCwciB/49KPAtxiMZQjkeUCwMbMyJN0XIEV5kB50zSD/tp+FO6Bl1tObgnFUF5tpBfoQdSFyV1P2rKxz6WsDk9NfvmRVouOTJeqx+J5hOaT/KCOLaBd/Nor4fhGHpvI5FO+ctykP2P6zAf7H9vQYmhqIEO4+LgXGhaKvFKSExuu4VN6GovBFUOEYUMdn8Xr6eDxRy3NZNrTbcQbrgnnKGk6q+RFlHdIQdXScu2sFzw8xHcfptQAAA=',
  'chatgpt': 'data:image/webp;base64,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',
  'amex': 'data:image/webp;base64,UklGRhADAABXRUJQVlA4IAQDAABwFwCdASqAAIAAPpVAm0klo6MhK5N8eLASiUTgApA9R0mN6Dbi+Y/oi/6HfgN6DyEe6tz0guK+vGF66xRMOoqcGLhJIghUV0/5Xny5BqTWayhGnO0cTd8UN/uEPJRCyxm68rlDVGH4iu5sLq+UuxXPy/nUDGS6ZwzhBqaGHlJp8K69nl45aUHmyxeZpOQ/OUX1GLZxtaMOqOkWEwpFuIVTspSU27VGkI3jirbGtNfypgqnGmqev+NnF95n86B5WehFOlsAAP75+wMq9XiwIR29+UFYLUAz9xlJHI+9TwOgJpYEHk0ZbyENZQk7SbMh9jwFQEv38uHbSsuTUq5FcNJVOlw/9g9vR6c4OoIlL31WBxldw0makEPRUhp/yVuupROa/xov8ESgNeFBd4DnycS7Ebrsz/ydQmokyGYRoXVbf0u62xa6fSbUi+M+y4R50sS3nILjbPtfG6kMPf9dgJHQG9N+eFXMLNUJGqvLWyfm908e5NxLMZvQHmardSd+ZNERNxIaT29nXMnv57MUZRAZzGnGje4PWweiKUXRCASE8Q9/KYubQGdg6dwejo9m6NwffgPJUh3Ql6qEuWk8n0/bpHRnFc8+sWeplz5//938Ks+765iXblb0TdR1OFMK+U44JV0uWZuv9xOT/HnihnJH6UsHmpl/MhOBgV2TP4kX6KuTXaQ3bBhgcLGgN1pij9KGISgMKvbllaXLyLAYVe3uFtyBpgTSf/Kbk9kNHZtRJEeZ5KtQzDX+ik/bUOF6aeLONoPJ9XF4PFMbt9Yu1Y5XEVWMXEsiJpdA1NJrtFV7Qio/KJ+GlvRdg37up0JTNtqeVQW8R3cuVZguKoqs2Ugs5TmmaBblfdRw2p749PBeA1bqxyrD+Huke+q0bBTQiz5w0TbmWlMMs9gE0qDOxgFcUcjRFYeEMzaWwD4jnY3/fFYvXqeqdscvGw6Y/JGUwR7sDexTE5Vemrxtg+V90F2WuPnSyc9iUqw8tetYe82hLQusb66D/8i+Cv2HgJOa/tg46gAA',
  'klarna': 'data:image/webp;base64,UklGRvICAABXRUJQVlA4IOYCAAAQFgCdASqAAIAAPpVAmEglpCIhMXLMaLASiUAZXSNxgMAA6im8x07x7TOVQeIiJgKvEAk8Nlecgmh0WV6DH6MdJd7cFhego2cfZkBiL8UcMH57Zct4G/+5HRWp1fDbsaem3hnp8xb8w0XcUV9UpwhJ4GnVlxmqKy/iqQjm2YB1VMHlX/vqLRDx/EyDLDqJZEyLaCFM5T/woM59C4k/ge9cpvmAn80Za2qfSSnkiC7nqhYO4q9ScDVIgAD++q4Puis5QOqo+Ft5DT4DcPZbKYM4jSj7H6SOdg5Grg91dqbtGICp6WMaB3YydtJUdqChBPFaC/FEZDRJ5vg7J9/CpZ2Wq+pC2JUY9Av8mMyDkNryikJ7ruAkINgcMpyqwlxmd7m7M55K372B2eYRsy++e3CK6vLqALN7PyWQ5KDiL9/cuOJ8KH6BrVUosAi9MtePQWcavhx8yisuC5/VHfzsJSqXDP75gHN4HF9u/t6aqPYmkBVKS9AmzTo88jCjkhgeA4QctvcGmIkp0tyAFNvp9CZ1+1WAMNBMzZ55eYJ4DYFbmq7ZZA4Z6jT1g66kMm0aDVDGeLR5Okq+KbzNCJ/k9UmN4IEalQ3yrEnT7cd/VPEE/6G7Aj46I6dBwaeJEfmzN1S2FXbPccdaknVCQEG1S7Gp/l8YeIVGWJ4UoVFtvZeLstcbgzdS+r58s1lbbvlHPcyEEFZKb7h0pTCtM2nqBuqiM6relOIMZz6IaBKcaxg4AfYtDJ1q6iojgE2NCdfL2rnkzTuNRc7NDH5/2FeLKsObLY/DwyY6awAe/ch+XP+lFhtxTex85S9X9NS8iGEmq1D1882n7p2gbt1E/zGj+HCpp3yTfIvF5JRtb76eZK72M97xtDOgYfdej/pxNb0rwhhKcf4k1vi2x+uZ8yBea/n9oazGFagYUBPDNz6neCVDNClCr6K9+1fUx5ekDuYSv46s16OSMFz4T9lBrOJQrtMAgIp8AAAA',
  'nubank': 'data:image/webp;base64,UklGRsgCAABXRUJQVlA4ILwCAADwFACdASqAAIAAPpVAmUglpCKhMBSLgLASiUAZh76ve/PLWTjkP0KXdNpRQuqzwSZk4R8u37yLg90YEaqSTAsmmCAx+RjlXMQZXoU3RKyTDrqGjUqR8KNSop9sAZqTU76eakq8wC61EH+l4mSleR5G+gbDz6MrEA1jPXHNLCTXf9DlZvoaXRcyYrp2k3lwFrCGa4MnkBm2QT2Gw6gm2TuoxRDtftEp7J8csii/1YoNMAD++sQ/K0V0uOdpmmgBtfiTQeHBCZAIaE6ml3dtO6KcpIO6nVqHoPKvx/bu7cHsxreNsMaKQ1qRJoZCQMAEKJjUI8AUNeNQmvk6bemEPr4R4PJHVYTF9SDJvM1hzj/T0s9f8TsoELI/RsOPfhfYT3O3ktKr7ohHcti+cRBp1FZLxybsKEPaUuc5g19VfRzjrClUT9y7lKsIxgI9hcBPRavwtEPpDmYgnNB/LjVS1m5fx82VLithOpHSl9euH75TmBFcr+BzEZ/cJV04iYorYPu/CURDgQoiZ9bA+L9oKflQDpCmObG7B+OmJ+nD0MvHgChUd11MDJMl/lnIIQ+D1od2mtjHR/Nug2luNLF0wsEVYtu/QNshn3jYLUHsgjkiDFvIUaVbDbvhLdb16zV/eyZeHPplIsEl92P01O50qL3irZEVLMPGlyn3IGGK2rH6zvCbNX3KKvILevIegEYfq1AWx1wC/LfZut4V/zRxMAy/Jk5Gq8a1mMaaIiI3S+kLWfjnJk4MucNP0VIeeYrbVa1IkIoFPFywbJY2e4KmgwCz2EvyLPGkZ2F2l5O48iAWZqlM47CSOmaFnRGV8RCohnOhovVq3+ztkSQB7KOE7Tj8OkRg9z4uH/XGTkywC32u8hkKoTNJpbC2USJyPDhAPQkNMZDA6DNGxk38IzGEfPTVC4jonnV9gtNi5EAA',
  'swedbank': 'data:image/webp;base64,UklGRnIDAABXRUJQVlA4IGYDAAAQGQCdASqAAIAAPpU+m0kloyMhL5CMmLASiWQYn9dPagYHu5oO/6P5AOUw3QPEi6c3mL/ZD1eeiA/mfWk+gB+t3preyD5GeqqQyy4rqowWs3dA0b/lKitgfHfRJuyndRetSxMpXa/JqJOG86i9WtwPkHhsJSiaN6vFq/zvV0CuDXS6V15DRCxkjm6rp4CLUG4YDvSGKc4Lp/m8233c4a85xxYtDoqH2z7XNtqH/WwzyQVhm00rnbqG1nllg3qT8YoH2FdHHLk02kR48pVDXU6bwAD+/j1YZEyhHJgRecrXru854RpgdFt+s9/5FdKDY/ZtuWHIqv8FaRMOpRH3ajstjehX9WyGFt9eu3o9c93t7Z/c8yTMyMt4esobK78ho//LmKE5WfTYtFA8lwzrRbc/xMZJ5dxsghdkCZzWYK3n7BZXGgojRxWYn2ZgsepTyPU6NLDKt884uWb/KBBiF/lLwDteJNFRihqsmZsL73L5s+vAQAksd8xDjcDv8M2gLR0aTU7FdqA0EfbC+JJgWHeRNx2PwbStNIn7hD2gGtOJ1iYaqTkQrnSB0bDiZ3ddQqYmEp8Q4Z/HWPxEbXr0M5/8XNx6St8Af6KoS7HAeyDnew/7i6ITmtSbfmx2T1ka5C5tUk2P9r65hYkI00/6KGTy+tqH3ieh3SBC0c94zU1MtLvp1wjium4N5OiF9LHmFrDj09+6GneuJ7Ud1fbsYQwSO7HbO3VcU3a7nl8XEJvrcYiBMM4m3PmmJH4CnRleJqZD+MGw/iUlHXf7Fu4ZvfA3OR1aATrb3s6HAlQwM7UtdfiBYi/A5BetmPJp+vOFRuwxPxvK/6vmPuc7IySywDv2GcrbXa22knyWckM3p7Tf9u/jnI3+IeId8/+R/aiSFCceCAO5fWkgByGzBNFRI+J/q+yaRE8ymVL+n6atsxplF2UinsOkkBBjE3YbOjEiRorPqxVGZbQ4h7mJUL172VKbgdb9RwcnTkUr7pufVwbm4kGAHZR0kFXB+ywm2um+2/eh02ML5s54JjDPgpaXWUItrlfltFIURpfcwb2mTb3ft1F9VxxcXYv8i5Yvs2dE4sKaf1BSgbLdR88JXOXtrA8ArcLvfez//RC4oS0WQpkIAX4UobduN9DayZYubT1/UugySyBoQAA='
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
    campos.appendChild(campoNumero('Vencimento (dia)', f.vencimento || '', function (v) {
      f.vencimento = (v >= 1 && v <= 31) ? Math.round(v) : null; salvar(); renderFixas();
    }, 1, 31));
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
      salvar(); renderCartoes(); renderFixas();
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
    campos.appendChild(campoNumero('Vencimento (dia)', cartao.vencimento || '', function (v) {
      cartao.vencimento = (v >= 1 && v <= 31) ? Math.round(v) : null; salvar(); renderCartoes();
    }, 1, 31));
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
document.querySelectorAll('#abas button').forEach(function (btn) {
  btn.addEventListener('click', function () {
    document.querySelectorAll('#abas button').forEach(function (b) { b.classList.remove('ativa'); });
    document.querySelectorAll('.aba').forEach(function (s) { s.classList.remove('ativa'); });
    btn.classList.add('ativa');
    document.getElementById('aba-' + btn.dataset.aba).classList.add('ativa');
    window.scrollTo(0, 0);
  });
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

function renderParcelados() {
  garantirParcelados();
  var ciclo = cicloAtual();
  var pagos = parceladosPagosDoCiclo(ciclo.chave);
  var wrap = document.getElementById('lista-parcelados');
  wrap.innerHTML = '';

  var ativos = 0, totalRestante = 0, tickados = 0, proximo = null;
  estado.parcelados.forEach(function (p) {
    var c = contasParcelado(p, ciclo);
    if (!c.ativo) return;
    ativos++;
    totalRestante += c.faltaValor;
    if (pagos[p.id]) tickados++;
    if (!proximo || c.faltam < proximo.contas.faltam)
      proximo = { nome: p.nome, contas: c };
  });
  document.getElementById('parcelados-total-mes').textContent = fmtValor(totalParcelados(), 'SEK');
  document.getElementById('parcelados-total-restante').textContent = fmtValor(totalRestante, 'SEK');
  document.getElementById('parcelados-ativos').textContent = String(ativos);
  document.getElementById('parcelados-proximo').textContent = proximo
    ? proximo.nome + ' · ' + proximo.contas.termino : '—';
  document.getElementById('parcelados-ciclo-status').textContent = ativos
    ? tickados + ' de ' + ativos + ' pagas ✓' : '—';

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
    var pagoCiclo = !!pagos[p.id];
    var card = document.createElement('div');
    card.className = 'card parcelado-card' + (c.ativo ? '' : ' quitado') + (pagoCiclo ? ' pago' : '');

    var cab = document.createElement('div');
    cab.className = 'cartao-cab';
    var tick = document.createElement('button');
    tick.className = 'tick' + (pagoCiclo ? ' marcado' : '');
    tick.textContent = pagoCiclo ? '✓' : '';
    tick.disabled = !c.ativo || !podeEditar();
    tick.setAttribute('aria-label', pagoCiclo
      ? 'Desmarcar parcela deste ciclo de ' + p.nome
      : 'Marcar parcela deste ciclo de ' + p.nome + ' como paga');
    tick.addEventListener('click', function () {
      if (!c.ativo || !podeEditar()) return;
      if (pagos[p.id]) delete pagos[p.id]; else pagos[p.id] = true;
      salvar(); renderParcelados();
    });
    cab.appendChild(tick);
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
      delete pagos[p.id];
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
/* Ao abrir: reconcilia o estado com a nuvem e depois sincroniza as compras. */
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
