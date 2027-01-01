# Auditoria de segurança e correções: Flix de Pote

[English](REPORT.en.md) · [Español](INFORME.es.md) · **Português**

**Data:** 1º de janeiro de 2027 · **Commit auditado:** `e1652de` · **Commit com todas as correções:** `e3c83e3`

## Resumo

O Flix de Pote é um serviço de streaming feito para ser atacado: um laboratório local com quatro falhas de segurança que o usuário liga uma por vez. Daí vem a pergunta que esta auditoria buscou responder: **com todas as falhas desligadas, a aplicação é mesmo segura e as falhas ficam isoladas?**

- **25 achados:** 12 vulnerabilidades, 8 itens de hardening e 5 defeitos funcionais. Nenhum crítico ou alto.
- **Os 25 estão resolvidos:** 24 no código, por pull requests, e um pela atualização do Node na máquina da auditoria.
- **Os testes passaram de 11 para 63**, e a CI os executa em três versões do Node a cada pull request.
- **As quatro falhas intencionais continuam lá.** Elas são o propósito do laboratório, e as 16 combinações possíveis se comportaram como esperado.

![Catálogo do Flix de Pote](images/catalog.jpg)

## Autoria

- **O laboratório** foi criado por Douglas Lockshield e é publicado sob a [licença MIT](../LICENSE).
- **A auditoria, as correções, os novos testes e a CI** são de Fabiano Oliveira Silva, com o Claude Code, um agente de programação com IA. Fabiano definiu o escopo e as regras, autorizou cada etapa, aprovou as regras de negócio e fez o merge de cada pull request. Os agentes de IA executaram a análise e escreveram o código, os testes e este relatório.

## Escopo e regras

A auditoria cobriu os 18 endpoints da API, a interface web, o banco SQLite, os 68 pacotes travados e os scripts de inicialização. Ela foi feita em uma cópia local, em `127.0.0.1`, com dados fictícios.

Regras combinadas antes: sem alvos externos, sem testes destrutivos, sem força bruta contra serviços reais e sem mudanças no código até que os achados fossem apresentados e as correções, autorizadas.

## Método

1. **Primeiro, o plano.** Ele foi aprovado antes de qualquer teste.
2. **Dez revisões especializadas:** arquitetura, OWASP, API, frontend, backend, banco de dados, cadeia de suprimentos, infraestrutura, lógica de negócio e controle de qualidade.
3. **Validação independente.** A última revisão tentou derrubar as outras. Nenhum achado foi refutado por inteiro, mas cinco foram reduzidos por exagerar o risco.
4. **Ferramentas como apoio.** Semgrep, Gitleaks, npm audit, Trivy e OSV não apontaram problemas. Todos os achados vieram da leitura do código e de testes com a aplicação em execução.
5. **Corrigir e testar de novo.** Os ataques foram repetidos contra o código corrigido, no Chromium e por HTTP.

## Resultados

| Severidade | Localhost | Exposto em rede |
|---|---:|---:|
| CRITICAL | 0 | 0 |
| HIGH | 0 | 0 |
| MEDIUM | 0 | 3 |
| LOW | 7 | 14 |
| INFORMATIONAL | 13 | 3 |

Cada achado tem duas classificações porque o risco depende de onde a aplicação roda. A tabela não inclui os cinco defeitos funcionais. Quando a severidade é menor do que o CVSS sugere, o motivo é o contexto: dados fictícios e senha pública.

## Achados em detalhe

As imagens vêm de execuções reais: o mesmo script contra o código original e contra o código corrigido.

### POTE-007: trocar o plano da vítima a partir de outra porta

O cookie de sessão usava `SameSite=Strict`, que parece proteção suficiente contra requisições forjadas. Não é: os navegadores ignoram a porta ao decidir o que é o mesmo site. Qualquer página servida em outra porta da mesma máquina podia agir em nome do usuário logado.

**Teste:** João começa no plano pago Pote Família, e uma página em outra porta envia uma única requisição.

| Antes | Depois |
|---|---|
| ![Página de assinatura com a conta rebaixada para o plano Free](images/csrf-before.jpg) | ![Página de assinatura com a conta ainda no Pote Família](images/csrf-after.jpg) |

*Antes, João perde o plano pago. Depois, a requisição recebe 403 e o plano é mantido.*

**Correção ([#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1)):** o servidor recusa escritas de outra origem, com base em cabeçalhos que os scripts de uma página não conseguem forjar. Trecho de [src/app.js](../src/app.js):

```js
const site = req.headers['sec-fetch-site'];
if (site && site !== 'same-origin' && site !== 'none') return true;
```

Sem esse cabeçalho, o servidor compara `Origin` com `Host`.

### POTE-008: a aplicação responde por qualquer nome

O servidor aceitava qualquer cabeçalho `Host`. Isso é pré-requisito para DNS rebinding, em que um site malicioso aponta o próprio domínio para a máquina da vítima.

**Teste:** o navegador abre a aplicação como `http://evil.example` e tenta fazer login.

| Antes | Depois |
|---|---|
| ![A aplicação, com login feito, servida sob o nome evil.example](images/host-before.jpg) | ![Erro JSON informando que o Host não é permitido](images/host-after.jpg) |

*Antes, o login funciona sob o nome do atacante. Depois, o servidor responde 403, "Host não permitido".*

**Correção ([#2](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/2)):** uma lista de nomes permitidos em [src/network.js](../src/network.js). Só o pré-requisito foi demonstrado; o ataque completo, com troca real de DNS, não foi testado.

### POTE-009: a aplicação dentro da página de outra pessoa

Outro site podia exibir a aplicação logada em um iframe, que é a base do clickjacking.

| Antes | Depois |
|---|---|
| ![Outro site exibindo a aplicação logada dentro de um iframe](images/iframe-before.jpg) | ![Outro site exibindo um iframe vazio](images/iframe-after.jpg) |

*A barra amarela pertence à página do atacante simulado. Depois da correção, o navegador se recusa a carregar a aplicação no iframe.*

**Correção ([#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6)):** `frame-ancestors 'none'` e `X-Frame-Options: DENY`.

### POTE-011: um logout que não aconteceu

Se a requisição de logout falhasse, a interface mostrava a tela de login mesmo assim. Em um computador compartilhado, o usuário iria embora com a sessão aberta.

| Antes | Depois |
|---|---|
| ![Tela de login sem nenhum aviso](images/logout-before.jpg) | ![Catálogo com aviso de que a saída falhou e a conta continua conectada](images/logout-after.jpg) |

*A mesma falha de rede nos dois casos. Depois da correção, a mensagem avisa que não foi possível sair e que a conta continua conectada.*

**Correção ([#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3)):** a tela só muda quando o servidor confirma o logout.

### POTE-017: perder dias pagos sem aviso

Não é uma vulnerabilidade, e sim uma regra de negócio que prejudicava o cliente: trocar de plano descartava os dias restantes sem avisar.

| Antes | Depois |
|---|---|
| ![Checkout sem menção aos dias perdidos](images/plan-change-before.jpg) | ![Checkout avisando que 30 dias de Pote Família serão perdidos](images/plan-change-after.jpg) |

*Depois da correção, o checkout informa que a troca descarta 30 dias de Pote Família e pede confirmação.*

**Correção ([#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7)):** aviso e confirmação na interface. Uma chamada direta à API continua sem pedir.

### POTE-005: um login congela todo mundo

A verificação da senha era síncrona, então o servidor inteiro parava a cada login. Durante 10 logins, uma página estática levava **410 ms**. Com a correção, levou **11 ms**.

**Correção ([#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3)):** scrypt assíncrono, com no máximo duas verificações por vez e fila limitada, em [src/passwords.js](../src/passwords.js). O limite importa: sem ele, os logins ocupariam as threads que o Node também usa para ler arquivos.

### POTE-012: o servidor vulnerável que não encerrava

Fechar um exercício de forma abrupta podia deixar o servidor vulnerável rodando sem ninguém perceber. A primeira correção dependia de sinais e falhou quando o próprio `npm` era encerrado à força, porque o shell intermediário não os repassa. A versão final observa o processo pai e encerra quando ele desaparece ([src/parent.js](../src/parent.js), [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4)).

## Todos os achados

INFO equivale a INFORMATIONAL. Um traço indica que o CVSS ou o pull request não se aplica.

| ID | Achado | Tipo | OWASP 2021 | Localhost | Rede | CVSS 3.1 | Correção | PR |
|---|---|---|---|---|---|---|---|---|
| POTE-001 | Modo seguro herda falhas `LAB_*` sem avisar | Vulnerabilidade | A05 | LOW | MEDIUM | – | `npm start` ignora variáveis herdadas e o terminal informa o modo ativo | [#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1) |
| POTE-002 | Exposição em rede por `HOST`, sem barreira | Vulnerabilidade | A05 / A02 / A07 | INFO | MEDIUM | 6.3 | `HOST` externo exige `--allow-lan`; sempre recusado com uma falha ligada | [#2](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/2) |
| POTE-003 | Qualquer usuário zera os dados de todos | Vulnerabilidade | A01 | INFO | MEDIUM | 4.6 | A restauração só funciona com o servidor em localhost; fora disso, 403 | [#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7) |
| POTE-004 | Login sem limite de tentativas | Vulnerabilidade | A07 | INFO | LOW | 4.3 | Bloqueio de até 5 min após 10 erros por conta e IP, ou 30 por IP | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-005 | Login bloqueia o servidor inteiro | Vulnerabilidade | A04 | INFO | LOW | 4.3 | scrypt assíncrono com fila limitada | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-006 | Sessão nunca expira no servidor | Vulnerabilidade | A07 | INFO | LOW | 4.2 | Vencimento no servidor em 7 dias | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-007 | CSRF a partir de outra porta do mesmo host | Vulnerabilidade | A01 | LOW | LOW | 4.2 | Escritas vindas de outra origem recebem 403 | [#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1) |
| POTE-008 | `Host` arbitrário aceito (pré-requisito de DNS rebinding) | Vulnerabilidade | A05 | LOW | LOW | 5.0 | Só endereços IP, `localhost` e o nome configurado são aceitos | [#2](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/2) |
| POTE-009 | Sem proteção contra iframe | Hardening | A05 | INFO | LOW | 3.1 | `frame-ancestors 'none'` e `X-Frame-Options: DENY` | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-010 | Erros do cliente viram 500 e enchem o log | Vulnerabilidade | A05 | INFO | LOW | 0.0 | Entrada malformada devolve 4xx, sem pilha no log | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-011 | Logout que falha parece concluído | Vulnerabilidade | A07 | LOW | LOW | 2.9 | A interface avisa a falha e mantém a conta visível | [#3](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/3) |
| POTE-012 | Servidor vulnerável fica órfão | Vulnerabilidade | A05 | LOW | LOW | – | O servidor encerra junto com quem o iniciou, inclusive via `npm` | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-013 | Sessões legíveis no arquivo do banco | Hardening | A02 | INFO | LOW | 4.4 | Só o SHA-256 de cada token é gravado; arquivo com modo 0600 | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-014 | Eventos de segurança não são registrados | Hardening | A09 | INFO | LOW | – | Log JSON estruturado, sem senha, token ou e-mail | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-015 | Pedidos e sessões crescem sem limite | Vulnerabilidade | A04 | INFO | LOW | 3.5 | Pedido pendente reaproveitado; 50 pedidos listados; 20 sessões por conta | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-016 | Cupom reativa plano caro vencido | Defeito funcional | A04 | INFO | INFO | – | Com plano vencido, o cupom dá o plano pago básico | [#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7) |
| POTE-017 | Troca de plano descarta os dias restantes | Defeito funcional | A04 | INFO | LOW | – | A interface informa os dias perdidos e pede confirmação | [#7](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/7) |
| POTE-018 | `DB_PATH` pode danificar o banco de outro projeto | Hardening | A04 | LOW | LOW | – | Banco de outro projeto é recusado antes de qualquer escrita | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-019 | Seed e migrações não são atômicos | Hardening | A04 / A08 | LOW | LOW | – | Criação e migração em uma única transação | [#4](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/4) |
| POTE-020 | Aplicação não inicia no Node 22, apesar do README | Defeito funcional | A05 | MEDIUM | MEDIUM | – | Versões aceitas corrigidas: Node 24.12+, ou 25.1+ na linha 25 | [#1](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/1) |
| POTE-021 | Contas de teste com o mesmo salt e hash | Hardening | A02 | INFO | INFO | – | Um salt por conta | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-022 | Respostas privadas sem `no-store` | Hardening | A05 | INFO | INFO | – | A API responde com `Cache-Control: no-store` | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-023 | Dois processos no mesmo banco geram 500 | Defeito funcional | A04 | INFO | INFO | – | Um banco por exercício e espera de até 2 s por trava | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-024 | Assinatura de fim de mês transborda | Defeito funcional | A04 | INFO | INFO | – | Vencimento limitado ao último dia do mês | [#6](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/6) |
| POTE-025 | Node sem correções de segurança recentes | Hardening | A06 | INFO | INFO | – | Máquina da auditoria atualizada para o Node 26.15.1; sem mudança no código | – |

Os PRs #2, #3 e #4 chegaram à `main` pelo [#5](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/5).

## O que resistiu

Estes ataques falharam antes e depois das correções:

- acessar pedidos ou dados de outro usuário;
- SQL injection, XSS armazenado e path traversal;
- mudar o próprio plano pelo perfil, com o exercício desligado;
- resgatar um cupom ou pagar um pedido duas vezes: 30 requisições simultâneas, um único sucesso;
- abrir conteúdo Premium com uma conta Free.

## Testes e CI

| | Antes | Depois |
|---|---:|---:|
| Testes automatizados | 11 | 63 |
| Verificações de CI por pull request | 0 | 4 |

Os 63 testes passam no Node 24.12.0, 25.1.0, 26.13.1 e 26.15.1. O banco também foi testado fora da suíte: 38 encerramentos forçados durante a criação, e os 38 bancos se recuperaram.

O [workflow](../.github/workflows/testes.yml) executa a suíte em três versões do Node e confere se as dependências têm falhas conhecidas e assinaturas válidas. Ele só tem permissão de leitura, e suas actions são fixadas por commit.

![Execução do GitHub Actions com quatro jobs bem-sucedidos](images/github-actions.jpg)

![Lista de pull requests integrados](images/pull-requests.jpg)

## Lições aprendidas

- **Um teste precisa falhar antes da correção.** Um teste de migração passava até no código antigo. Ele foi reescrito até detectar o defeito.
- **Pull requests empilhados exigem cuidado.** Os PRs #2 a #4 foram integrados em branches intermediárias, e as correções ficaram fora da `main`. A conferência da `main` após o merge revelou isso, e o [#5](https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix/pull/5) resolveu. Todos os PRs seguintes foram direto para a `main`.
- **Ferramenta sem alerta não significa aplicação sem problema.** Os scanners não encontraram nada, e a auditoria encontrou 25 itens.

## Limites

**Ausência de achados não comprova segurança.** Não foram verificados:

- a aplicação exposta em uma rede real e o ataque completo de DNS rebinding;
- navegadores além do Chromium;
- carga sustentada;
- o código-fonte dos 68 pacotes;
- a correção do processo órfão no Windows.

Três efeitos colaterais dos exercícios continuam abertos. Eles só ocorrem com uma falha ligada: uma conta consegue resgatar o mesmo cupom várias vezes no modo de condição de corrida, um resgate em andamento sobrevive à restauração dos dados, e os tokens de stream expostos são previsíveis.

A aplicação continua sendo um laboratório de treinamento: a senha de teste é pública e não há TLS. Ela não deve ser exposta na rede.

## Como reproduzir

Requer Node.js 24.12 ou mais recente (25.1 ou mais recente na linha 25).

```bash
git clone https://github.com/Fabianooliveirasilva/TesteSeguran-aPoteFlix.git
cd TesteSeguran-aPoteFlix
npm ci
npm test
```

Para ver o código original, use `git checkout e1652de`.

## Competências demonstradas

- **Segurança de aplicações:** OWASP Top 10, CVSS 3.1, CSRF, DNS rebinding, clickjacking, sessões, limite de tentativas.
- **Backend:** Node.js, Express, SQLite, transações, concorrência.
- **Qualidade:** testes de regressão, validação em navegador real, GitHub Actions, auditoria de dependências.
- **Processo:** definição de escopo, priorização por risco, trabalho por pull requests e direção de agentes de IA com aprovação humana em cada etapa.
