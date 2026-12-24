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
    cartoes: [
      { id: 'amex', nome: 'SAS Amex Premium', tipo: 'credito', moeda: 'SEK', fatura: 0, vencimento: null },
      { id: 'klarna', nome: 'Klarna Crédito', tipo: 'credito', moeda: 'SEK', fatura: 0, vencimento: null },
      { id: 'nubank', nome: 'Nubank', tipo: 'credito', moeda: 'BRL', fatura: 0, vencimento: null },
      { id: 'swedbank', nome: 'Swedbank débito', tipo: 'debito', moeda: 'SEK', fatura: 0, vencimento: null }
    ],
    parcelados: [
      { id: uid(), nome: 'Notebook', valorMes: 0, parcelaAtual: 0, parcelaTotal: 12 }
    ],
    compras: [], /* {id, data, loja, valor, moeda, cartaoId, origem, setor, descricao} */
    poupancas: [
      { id: uid(), nome: 'Emergência', meta: 0, guardado: 0, aporteMensal: 0 },
      { id: uid(), nome: 'PC gamer', meta: 0, guardado: 0, aporteMensal: 0 }
    ],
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
  if (typeof estado.atualizadoEm !== 'number') estado.atualizadoEm = 0;
  if (!estado.config) estado.config = { url: '', senha: '' };
  if (!estado.compras) estado.compras = [];
  estado.compras.forEach(function (c) {
    if (c.setor === undefined) c.setor = null;
    if (c.descricao === undefined) c.descricao = '';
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
  if (!estado.config.url || !estado.config.senha) return;
  fetch(estado.config.url, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ segredo: estado.config.senha, acao: 'classificar',
      id: compra.id, descricao: compra.descricao || '', setor: compra.setor || '' })
  }).catch(function () { /* fire-and-forget */ });
}
function classificarCompra(compra, setor, descricao) {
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
  estado.atualizadoEm = Date.now();
  persistir();
  agendarEnvioNuvem();
}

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
    tick.disabled = !devido;
    tick.addEventListener('click', function () {
      if (!devido) return;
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
      if (!confirm('Remover "' + f.nome + '" das contas fixas?')) return;
      estado.fixas = estado.fixas.filter(function (x) { return x.id !== f.id; });
      delete pagos[f.id];
      salvar(); renderFixas();
    });

    li.appendChild(tick); li.appendChild(corpo); li.appendChild(remover);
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
  input.addEventListener('change', function () {
    var v = parseFloat(String(input.value).replace(',', '.'));
    aoMudar(isNaN(v) ? 0 : v);
  });
  label.appendChild(input);
  return label;
}

/* ---------- Aba Cartões ---------- */
function totalParcelados() {
  return estado.parcelados.reduce(function (s, p) { return s + (Number(p.valorMes) || 0); }, 0);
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
    tickC.setAttribute('aria-label', pagoCartao ? 'Desmarcar fatura ' + cartao.nome : 'Marcar fatura ' + cartao.nome + ' como paga');
    tickC.addEventListener('click', function () {
      if (pagosCartao[cartao.id]) delete pagosCartao[cartao.id]; else pagosCartao[cartao.id] = true;
      salvar(); renderCartoes(); renderFixas();
    });
    var h = document.createElement('h2'); h.textContent = cartao.nome;
    var moeda = document.createElement('span'); moeda.className = 'moeda';
    moeda.textContent = cartao.moeda + (pagoCartao ? ' · pago ✓' : ' · a pagar');
    cab.appendChild(tickC); cab.appendChild(h); cab.appendChild(moeda);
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

  /* Parcelados Klarna */
  var lista = document.getElementById('lista-parcelados');
  lista.innerHTML = '';
  estado.parcelados.forEach(function (p) {
    var li = document.createElement('li');
    var corpo = document.createElement('div');
    corpo.className = 'item-corpo';
    var nome = document.createElement('div');
    nome.className = 'nome'; nome.textContent = p.nome;
    var sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = 'Parcela ' + p.parcelaAtual + '/' + p.parcelaTotal + ' · ' + fmtValor(p.valorMes, 'SEK') + '/mês';
    corpo.appendChild(nome); corpo.appendChild(sub);

    var campos = document.createElement('div');
    campos.className = 'campos';
    campos.appendChild(campoNumero('Valor/mês (kr)', p.valorMes, function (v) { p.valorMes = v; salvar(); renderCartoes(); }));
    campos.appendChild(campoNumero('Parcela atual', p.parcelaAtual, function (v) { p.parcelaAtual = Math.max(0, Math.round(v)); salvar(); renderCartoes(); }, 0, 99));
    campos.appendChild(campoNumero('Total parcelas', p.parcelaTotal, function (v) { p.parcelaTotal = Math.max(1, Math.round(v)); salvar(); renderCartoes(); }, 1, 99));
    corpo.appendChild(campos);

    var remover = document.createElement('button');
    remover.className = 'remover'; remover.textContent = '×';
    remover.setAttribute('aria-label', 'Remover ' + p.nome);
    remover.addEventListener('click', function () {
      if (!confirm('Remover o parcelado "' + p.nome + '"?')) return;
      estado.parcelados = estado.parcelados.filter(function (x) { return x.id !== p.id; });
      salvar(); renderCartoes();
    });
    li.appendChild(corpo); li.appendChild(remover);
    lista.appendChild(li);
  });
  document.getElementById('parcelados-total').textContent = fmtValor(totalParcelados(), 'SEK');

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
  if (!configPreenchida()) return;
  clearTimeout(timerEnvioNuvem);
  timerEnvioNuvem = setTimeout(function () { enviarEstado(); }, 2000);
}

/* Envia o estado atual (sem config). Retorna Promise<boolean>. */
function enviarEstado() {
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
  }).catch(function (err) {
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
  if (!estado.valoresVariaveisPorCiclo) estado.valoresVariaveisPorCiclo = {};
  if (!estado.compras) estado.compras = [];
  ultimoEnviadoEm = estado.atualizadoEm;
  persistir(); /* sem salvar(): não carimba nem reenvia */
  renderTudo();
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
  if (!configPreenchida()) return Promise.resolve();
  return postScript({ segredo: estado.config.senha, acao: 'lerEstado' }).then(function (dados) {
    if (!dados || !dados.ok) throw new Error('resposta inesperada');
    var nuvemEm = dados.atualizadoEm || 0;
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
  var status = document.getElementById('sync-status');
  var url = estado.config.url.trim();
  if (!url) { status.textContent = 'Cole a URL do Apps Script e salve antes de sincronizar.'; return; }
  status.textContent = 'Sincronizando…';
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
        return;
      }
      var cartaoId = mapearCartao(c.cartao);
      if (!cartaoId) return; /* cartão desconhecido: ignora (ex.: Klarna débito) */
      var nova = {
        id: String(c.id), data: c.data, loja: c.loja || 'Compra',
        valor: Number(c.valor) || 0, moeda: c.moeda || 'SEK',
        cartaoId: cartaoId, origem: 'applepay',
        setor: c.setor || null, descricao: c.descricao || ''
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
  var nome = prompt('Nome da conta fixa:');
  if (!nome || !nome.trim()) return;
  estado.fixas.push({ id: uid(), nome: nome.trim(), valor: 0, vencimento: null });
  salvar(); renderFixas();
});

document.getElementById('btn-add-parcelado').addEventListener('click', function () {
  var nome = prompt('Nome do parcelado (ex.: TV, celular):');
  if (!nome || !nome.trim()) return;
  estado.parcelados.push({ id: uid(), nome: nome.trim(), valorMes: 0, parcelaAtual: 1, parcelaTotal: 12 });
  salvar(); renderCartoes();
});

document.getElementById('btn-add-compra').addEventListener('click', function () {
  var loja = document.getElementById('compra-loja').value.trim();
  var valor = parseFloat(String(document.getElementById('compra-valor').value).replace(',', '.'));
  var cartaoId = document.getElementById('compra-cartao').value;
  if (!loja || isNaN(valor) || valor <= 0) { alert('Preencha loja e um valor maior que zero.'); return; }
  var cartao = estado.cartoes.filter(function (c) { return c.id === cartaoId; })[0];
  estado.compras.push({
    id: 'manual-' + uid(), data: new Date().toISOString(), loja: loja,
    valor: valor, moeda: cartao ? cartao.moeda : 'SEK', cartaoId: cartaoId, origem: 'manual', setor: null, descricao: ''
  });
  document.getElementById('compra-loja').value = '';
  document.getElementById('compra-valor').value = '';
  salvar(); renderCartoes(); renderCompras();
});

document.getElementById('btn-salvar-cfg').addEventListener('click', function () {
  estado.config.url = document.getElementById('cfg-url').value.trim();
  estado.config.senha = document.getElementById('cfg-senha').value;
  persistir(); /* config não carimba atualizadoEm: quem decide é a reconciliação */
  document.getElementById('sync-status').textContent = 'Salvo neste aparelho.';
  reconciliarNuvem();
});

document.getElementById('btn-sync').addEventListener('click', function () {
  estado.config.url = document.getElementById('cfg-url').value.trim();
  estado.config.senha = document.getElementById('cfg-senha').value;
  persistir();
  reconciliarNuvem().then(sincronizar);
});

document.getElementById('btn-enviar-nuvem').addEventListener('click', function () {
  estado.config.url = document.getElementById('cfg-url').value.trim();
  estado.config.senha = document.getElementById('cfg-senha').value;
  persistir();
  if (!estado.atualizadoEm) { estado.atualizadoEm = Date.now(); persistir(); }
  ultimoEnviadoEm = 0; /* força o envio mesmo se achar que já subiu */
  enviarEstado();
});

document.getElementById('btn-baixar-nuvem').addEventListener('click', function () {
  estado.config.url = document.getElementById('cfg-url').value.trim();
  estado.config.senha = document.getElementById('cfg-senha').value;
  persistir();
  if (!confirm('Baixar os dados da nuvem e substituir os deste aparelho?')) return;
  baixarEstado();
});

document.getElementById('btn-exportar').addEventListener('click', function () {
  var blob = new Blob([JSON.stringify(estado, null, 2)], { type: 'application/json' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'financas-backup.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

document.getElementById('importar-arquivo').addEventListener('change', function (ev) {
  var arquivo = ev.target.files[0];
  if (!arquivo) return;
  var leitor = new FileReader();
  leitor.onload = function () {
    try {
      var dados = JSON.parse(leitor.result);
      if (!dados || dados.versao !== 1) throw new Error('formato');
      estado = dados;
      if (!estado.config) estado.config = { url: '', senha: '' };
      if (typeof estado.atualizadoEm !== 'number') estado.atualizadoEm = 0;
      if (!estado.cartoesPagosPorCiclo) estado.cartoesPagosPorCiclo = {};
      if (!estado.valoresVariaveisPorCiclo) estado.valoresVariaveisPorCiclo = {};
      (estado.compras || []).forEach(function (c) {
        if (c.setor === undefined) c.setor = null;
        if (c.descricao === undefined) c.descricao = '';
      });
      salvar(); renderTudo();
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
      li.querySelector('.sub').textContent = nomeDoCartao(c.cartaoId) + ' · ' +
        d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) +
        (c.origem === 'applepay' ? ' · Apple Pay' : '') +
        ' · ' + (c.setor || 'sem setor') + (c.descricao ? ' · “' + c.descricao + '”' : '');
      li.querySelector('strong').textContent = fmtValor(c.valor, c.moeda || 'SEK');
      ul.appendChild(li);
    });
  });
  renderFila(doCiclo);
  renderGraficoSetores(doCiclo);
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
    cab.querySelector('.nome').textContent = (c.loja || 'Compra') + ' · ' + nomeDoCartao(c.cartaoId);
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
    card.innerHTML = '<div class="resumo-linha"><strong class="nome"></strong><strong class="pct"></strong></div>' +
      '<div class="barra"><div></div></div><div class="muted info"></div><div class="campos"></div>';
    card.querySelector('.nome').textContent = p.nome;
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
    aportar.className = 'btn primario';
    aportar.textContent = 'Aportar neste ciclo' + (p.aporteMensal ? ' (' + fmtValor(p.aporteMensal, 'SEK') + ')' : '');
    aportar.addEventListener('click', function () {
      var v = p.aporteMensal > 0 ? p.aporteMensal : parseFloat(String(prompt('Valor do aporte (kr):') || '').replace(',', '.'));
      if (!v || isNaN(v)) return;
      p.guardado = (Number(p.guardado) || 0) + v;
      salvar(); renderPoupancas();
    });
    card.appendChild(aportar);
    var remover = document.createElement('button');
    remover.className = 'btn secundario';
    remover.textContent = 'Remover meta';
    remover.addEventListener('click', function () {
      if (!confirm('Remover a meta "' + p.nome + '"?')) return;
      estado.poupancas = estado.poupancas.filter(function (x) { return x.id !== p.id; });
      salvar(); renderPoupancas();
    });
    card.appendChild(remover);
    wrap.appendChild(card);
  });
  document.getElementById('poup-total').textContent = fmtValor(totGuardado, 'SEK');
  document.getElementById('poup-aporte').textContent = fmtValor(totAporte, 'SEK');
}

function renderTudo() {
  renderTopo();
  renderFixas(); renderCompras(); renderPoupancas();
  renderCartoes();
  document.getElementById('cfg-url').value = estado.config.url || '';
  document.getElementById('cfg-senha').value = estado.config.senha || '';
}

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
if (configPreenchida()) {
  setTimeout(function () { reconciliarNuvem().then(sincronizar); }, 800);
}
/* Voltou a internet: sobe o que ficou pendente (ou baixa, se a nuvem venceu). */
window.addEventListener('online', function () { reconciliarNuvem(); });


document.getElementById('btn-add-poupanca').addEventListener('click', function () {
  var nome = prompt('Nome da meta (ex.: Viagem, iPhone):');
  if (!nome || !nome.trim()) return;
  estado.poupancas.push({ id: uid(), nome: nome.trim(), meta: 0, guardado: 0, aporteMensal: 0 });
  salvar(); renderPoupancas();
});
