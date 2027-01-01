<p align="center">
  <img src="docs/banner.png" alt="Flix de Pote, laboratório local de segurança" width="100%">
</p>

Streaming fictício para treinar segurança de aplicações web na sua própria máquina. O catálogo, as contas, os cupons e o checkout são inventados. Não há serviço real, gateway de pagamento nem cobrança.

## O que é

O Flix de Pote imita uma plataforma de filmes para que seja possível observar, com calma, falhas comuns de autorização e de lógica. Tudo roda em Node.js, com SQLite embutido e uma interface própria. Os filmes, os pôsteres e os nomes são originais.

O `npm start` sobe o modo seguro: as quatro falhas de laboratório ficam desligadas e o servidor escuta apenas em `127.0.0.1`. Cada exercício liga com o próprio comando, um por vez, e o terminal informa qual falha está ativa. Variáveis `LAB_*` já exportadas são ignoradas.

## Aviso

Este projeto contém vulnerabilidades **intencionais**, e só quando o exercício correspondente está ligado. Use somente em localhost, com os dados descartáveis do laboratório. Não exponha a porta para a rede (o servidor recusa `HOST` externo sem `--allow-lan`, e sempre recusa com um exercício ligado), não use contas reais e não trate o checkout como pagamento. O botão **Restaurar dados** devolve o banco ao início, apaga os dados de todas as contas e encerra todas as sessões. Ele fica desativado com o servidor aberto na rede.

## Desafios

Nenhum modo abaixo vem ativo no `npm start`. A ideia é investigar o comportamento com o exercício ligado e comparar com o modo seguro.

| Exercício | Como ligar | O que observar |
| --- | --- | --- |
| Mass Assignment | `npm run start:mass-assignment` | O que a atualização de perfil aceita, além do nome. |
| Match & Replace | `npm run start:match-replace` | Como a interface decide o que parece liberado. |
| Excessive Data Exposure | `npm run start:excessive-data` | O que a resposta do catálogo carrega e a tela não mostra. |
| Race Condition | `npm run start:race-condition` | O cupom de um único resgate diante de pedidos simultâneos. |

Há também uma flag bônus, no formato `FLAG{...}`, escondida no laboratório. Ela não depende dos quatro exercícios. Quem encontrar pode enviá-la no Perfil, no campo **Código da sessão**. **Restaurar dados** sorteia outra flag.

## Requisitos

- Node.js 24.12 ou mais recente (na linha 25, a partir da 25.1). O SQLite já vem no Node.
- Navegador moderno.
- Nada de banco externo, chave de API ou conta na nuvem.

## Instalação

```bash
npm install
npm start
```

Abra http://127.0.0.1:3000.

Os dados ficam em `data/flix.db`, e cada exercício usa o próprio arquivo (`data/flix-<exercício>.db`). Nenhum deles entra no Git. O terminal registra logins, falhas, logouts e restaurações. Para os testes automáticos:

```bash
npm test
```

## Contas de teste

| Conta | E-mail | Senha | Plano inicial |
| --- | --- | --- | --- |
| Maria Costa | maria.costa@pote.local | pipoca | Free |
| João Lima | joao.lima@pote.local | pipoca | Pote Família |

Dez senhas erradas seguidas bloqueiam a conta por até 5 minutos naquela máquina. A sessão vale 7 dias.

| Plano | Preço fictício |
| --- | --- |
| Free | R$ 0,00/mês |
| Pote Solo | R$ 18,90/mês |
| Pote Família | R$ 29,90/mês |
| Pote Ostentação | R$ 44,90/mês |

Os planos pagos liberam a coleção Premium. A troca acontece pelo checkout de teste, com o cartão fictício mostrado na própria página. O número não é armazenado e nada é cobrado.

Trocar de plano descarta os dias restantes do plano atual, e a tela pede confirmação antes.

Cupons de exemplo: `POTEBEMVINDO` e `NOITEDECINEMA`. O cupom estende o plano ativo; sem assinatura ativa, dá o Pote Solo.

## Auditoria de segurança

Este repositório passou por uma auditoria de segurança com 25 achados, todos resolvidos. O relatório, com imagens de antes e depois, está em [English](AUDITORIA/REPORT.en.md), [Español](AUDITORIA/INFORME.es.md) e [Português](AUDITORIA/RELATORIO.pt-BR.md).

## Vídeo

O passo a passo em vídeo sai no canal **Douglas Lockshield**.

**https://youtu.be/iH16u6cqvp4**

## Licença

[MIT](LICENSE). O código, a interface, os textos e as imagens deste repositório são originais. A dependência de execução é o Express, também sob MIT.
# TesteSeguran-aPoteFlix
