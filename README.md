# Finanças (novo)

App pessoal de finanças em PWA, feito para a tela inicial do iPhone.
Independente da planilha e do app antigos — tudo novo.

## Privacidade (repositório público)

Este repositório é **público e contém só código**: nenhum valor financeiro
real, nenhuma URL e nenhuma senha. O app já vem com os **nomes** das contas
fixas e dos cartões, mas todos os valores começam em **0** — você preenche
uma vez no app e os dados ficam salvos **só no aparelho** (localStorage).
A senha e a URL do Apps Script também são digitadas no app (aba Config)
e nunca entram no código.

## O que tem na v1

- **Ciclo do salário**: recebe dia 22; se 22 for sábado, dia 21; se domingo,
  dia 23. O topo mostra o ciclo atual, o próximo salário e os dias restantes.
- **Aba Fixas**: contas de todo mês com valor e vencimento editáveis e um
  botão grande para tickar pago/não pago. O tick vale só para o ciclo atual
  e zera sozinho quando o próximo salário cai. Barra de progresso, total,
  já pago e falta pagar. Dá para adicionar e remover contas.
- **Aba Cartões**: SAS Amex Premium, Klarna Crédito, Nubank (BRL) e
  Swedbank débito — fatura atual e vencimento editáveis, compras do ciclo
  e total. Seção de **parcelados do Klarna** (valor/mês e parcela atual/total),
  cuja soma mensal entra no card do Klarna. Compra manual (loja, valor, cartão).
- **Apple Pay**: o atalho do iPhone envia cada compra para um Apps Script
  novo (`backend/Code.gs`), que grava numa planilha própria criada por ele.
  No app, aba Config → "Sincronizar compras" importa sem duplicar.
- Funciona offline depois de aberto uma vez (service worker).
- Backup: exportar/importar JSON na aba Config.

## Passo a passo para colocar no ar

1. **GitHub**: crie um repositório novo (público), ex.: `financas`.
   Suba todos os arquivos desta pasta (menos a pasta `backend/`, se quiser —
   ela pode ficar no repo, é só código com senha placeholder).
2. **GitHub Pages**: no repositório, Settings → Pages → Source:
   "Deploy from a branch", branch `main`, pasta `/ (root)`. Salve.
   Em ~1 minuto o app fica em `https://SEU-USUARIO.github.io/financas/`.
3. **iPhone**: abra esse endereço no Safari → botão Compartilhar →
   "Adicionar à Tela de Início". O ícone "Finanças" aparece como app.
4. **Preencha os valores**: abra o app e edite valor/vencimento de cada
   conta fixa e fatura de cada cartão (começam zerados de propósito).
5. **Backend Apple Pay** (opcional, para as compras entrarem sozinhas):
   siga as instruções no topo de `backend/Code.gs` — colar o arquivo
   inteiro num projeto novo em script.google.com, trocar a senha,
   implantar como App da Web (acesso: qualquer pessoa), trocar a URL
   no atalho do iPhone e colar URL + senha na aba Config do app.

## Roteiro de evolução (ideias)

- v1.1: aviso de vencimento próximo (contas/cartões a vencer em X dias).
- v1.2: histórico de ciclos anteriores (quanto foi pago em cada ciclo).
- v1.3: orçamento do ciclo (salário − fixas − faturas = sobra).
- v1.4: sincronização automática ao abrir o app.
- v1.5: categorias nas compras e gráfico simples por cartão.
- Depois: notificações (lembrete de tickar as fixas no dia do salário).

## Estrutura

- `index.html`, `style.css`, `app.js` — o app
- `manifest.webmanifest`, `sw.js`, `icon.png`, `icon-180.png` — PWA/offline
- `backend/Code.gs` — Apps Script do Apple Pay (colar inteiro, trocar a senha)
