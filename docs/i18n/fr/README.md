<div align="center">

# Stellar Tags

**Des tags de paiement lisibles pour le réseau Stellar.**
Envoyez à `alice*stellartags` plutôt qu’à une adresse `G...` de 56 caractères.

[![CI](https://github.com/Abdulazeem-code/stellar-tags/actions/workflows/ci.yml/badge.svg)](https://github.com/Abdulazeem-code/stellar-tags/actions/workflows/ci.yml)
[![Licence : GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](../../../LICENSE)
![Soroban](https://img.shields.io/badge/Soroban-smart%20contracts-7B3FE4)
![Node](https://img.shields.io/badge/Node-22-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-Vite-61DAFB?logo=react&logoColor=black)

[Démarrage rapide](#demarrage-rapide) · [Architecture](#architecture) · [Documentation](#documentation) · [Contribuer](#contribuer)

</div>

---

## Qu’est-ce que Stellar Tags ?

Les adresses Stellar sont longues et faciles à saisir incorrectement. Stellar Tags permet à chacun de réserver un
nom d’utilisateur court, un **tag**, et d’être payé à cette adresse. En coulisses, il s’agit d’une pile de
paiement complète :

- un **contrat intelligent Soroban** qui route les paiements, prélève les frais de plateforme, échange
  des jetons via des DEX et rembourse les paiements qui ne peuvent pas être livrés ;
- une **API Node.js** qui exécute un serveur de fédération [SEP-0002](https://developers.stellar.org/docs/learn/encyclopedia/network-configuration/federation),
  des webhooks marchand, des analyses et des contrôles de fraude ;
- un **tableau de bord React** où les utilisateurs connectent un portefeuille, revendiquent un tag et envoient ou
  reçoivent des paiements.

## Fonctionnalités

| | |
| --- | --- |
| 🏷️ **Tags de nom d’utilisateur** | Réservez `name*domain`, conservez jusqu’à 5 alias par adresse et résolvez dans les deux sens via la fédération SEP-0002. |
| ⚡ **Routage on-chain** | `route_payment`, paiements groupés, paiements fractionnés et échanges multi-sauts dans un contrat Soroban. |
| 🔁 **Échanges de jetons** | Payez dans un actif, livrez un autre, avec limites de slippage et adaptateurs DEX. |
| ↩️ **Remboursements sécurisés** | Les paiements non livrables vont dans un solde de remboursement que l’expéditeur peut réclamer plus tard, au lieu d’annuler la transaction. |
| 🔐 **Administration renforcée** | Contrôle d’accès basé sur les rôles, actions à délai, mises à niveau multisignature M-de-N, gel d’urgence, interrupteur de mort certaine. |
| 🗳️ **Gouvernance des frais** | Propositions et votes pondérés par les jetons pour modifier les frais. |
| 🔔 **Webhooks marchands** | Livraisons signées HMAC, nouvelles tentatives avec backoff et file d’attente DLQ avec rejouabilité. |
| 📡 **Statut en direct** | Flux Server-Sent Events pour les mises à jour de statut des paiements. |
| 📊 **Observabilité** | Métriques Prometheus, tableau de bord Grafana, journaux structurés, journaux d’audit, analyses CQRS sur TimescaleDB. |
| 🕶️ **Recherche** | Paiements privés à connaissance nulle (Groth16 / BLS12-381), flash loans, séquestre de rendement, oracle TWAP. |

## Architecture

```mermaid
flowchart TD
    U([User / Wallet]) --> D[payment-dashboard<br/>React + Vite]
    D -- REST / SSE --> A[stellar-payment-platform<br/>Node.js + Express]
    D -- Soroban RPC --> C[payment_router<br/>Soroban contract]
    A <--> P[(PostgreSQL<br/>Prisma)]
    A <--> R[(Redis<br/>rate limits, queues, streams)]
    R --> W[Workers<br/>webhooks · fraud · analytics]
    W --> T[(TimescaleDB<br/>analytics read model)]
    A -- Horizon / RPC --> S{{Stellar network}}
    C --- S
    W -- signed webhooks --> M([Merchants])
```

1. L’utilisateur ouvre le tableau de bord et connecte un portefeuille Stellar.
2. Le tableau de bord demande à l’API d’enregistrer un tag ou de le résoudre en adresse.
3. L’API conserve les tags dans PostgreSQL et les sert via la fédération.
4. Les paiements sont signés dans le portefeuille puis routés via le contrat `payment_router`.
5. L’écouteur Horizon récupère le résultat, envoie les mises à jour en direct au tableau de bord
   et place les webhooks signés dans une file.

## Organisation du dépôt

| Chemin | Contenu |
| --- | --- |
| [`payment-dashboard/`](../../../payment-dashboard) | Frontend React + Vite : accueil, enregistrement, envoi/réception, historique, analyses |
| [`stellar-payment-platform/`](../../../stellar-payment-platform) | API Node.js, schéma Prisma, travailleurs en arrière-plan (webhooks, fraude, analyses, outbox) |
| [`payment_router/`](../../../payment_router) | Contrat Soroban principal : routage, frais, échanges, remboursements, gouvernance, mises à niveau |
| [`payment_proxy/`](../../../payment_proxy) | Contrat proxy évolutif |
| [`timelock_escrow/`](../../../timelock_escrow) · [`yield_escrow/`](../../../yield_escrow) | Contrats de séquestre |
| [`flash_loan/`](../../../flash_loan) · [`twap_oracle/`](../../../twap_oracle) · [`pausable_token/`](../../../pausable_token) | Contrats DeFi de soutien |
| [`zk_payment/`](../../../zk_payment) | Contrat et circuit de paiement privé à connaissance nulle (recherche, testnet uniquement) |
| [`packages/types/`](../../../packages/types) | Liaisons TypeScript générées à partir de l’ABI `payment_router` |
| [`contracts/`](../../../contracts) | Pont Solidity pour les paiements inter-chaînes Axelar |
| [`scripts/`](../../../scripts) | CLI de compilation, déploiement et mise à niveau des contrats, génération des liaisons |
| [`tests/integration/`](../../../tests/integration) | Tests d’intégration des contrats sur un nœud Stellar local |
| [`docs/`](../../../docs) | Guides et référence |

## Démarrage rapide

**Prérequis :** Node 22, Docker et (pour les contrats) Rust stable avec la cible
`wasm32v1-none` et la [`stellar` CLI](https://developers.stellar.org/docs/tools/cli).

```bash
git clone https://github.com/Abdulazeem-code/stellar-tags.git
cd stellar-tags
```

**1. Démarrer Postgres, Redis et l’API**

```bash
docker compose --profile dev up -d
```

Ou exécuter l’API hors de Docker :

```bash
cd stellar-payment-platform
npm install
cp .env.example .env        # définir DATABASE_URL
npm run prisma:migrate
npm run db:seed             # 50 utilisateurs, webhooks, intentions de paiement, clés API
npm run dev                 # http://localhost:5000
```

**2. Démarrer le tableau de bord**

```bash
cd payment-dashboard
npm install
echo "VITE_API_BASE=http://localhost:5000" > .env
npm run dev                 # http://localhost:3000
```

**3. Compiler et tester les contrats**

```bash
cargo test --workspace
```

**4. L’essayer**

```bash
curl http://localhost:5000/health
curl "http://localhost:5000/users?limit=5"                          # choisir un nom d’utilisateur chargé
curl "http://localhost:5000/federation?q=<username>*localhost&type=name"
```

Voir le [guide de développement](../../../docs/development.md) pour tous les profils Compose,
les options de base de données, les données d’amorçage et le déploiement sur Render.

## Exécution des tests

| Domaine | Commande |
| --- | --- |
| Tableau de bord | `npm --prefix payment-dashboard run lint` et `run build` (pas encore de tests unitaires) |
| API | `npm --prefix stellar-payment-platform test` |
| Contrats | `cargo test --workspace` |
| Intégration des contrats | `npm run test:integration` (nécessite `docker compose --profile integration up`) |
| Test de charge | `npm run load:test` |
| Lint | `npm run lint` |

La CI exécute le lint, la compilation du frontend, les tests unitaires et d’intégration de l’API avec des seuils de couverture,
`rustfmt` / `clippy`, les tests des contrats et une vérification que les liaisons TypeScript générées correspondent encore au contrat.

## Documentation

**Guides**

- [Guide de développement](../../../docs/development.md) : profils Compose, base de données, données d’amorçage, tests, déploiement Render
- [Configuration](../../../docs/configuration.md) : variables d’environnement, journalisation, mTLS interne
- [Contrats intelligents](../../../docs/smart-contracts.md) : remboursements, échanges, gouvernance, déploiement, mises à niveau multisignature
- [Référence API](../../../docs/api-reference.md) : points de terminaison, codes d’erreur, validation, SSE, DLQ, métriques

**Approfondissements**

- [Analyses (CQRS)](../../../docs/analytics-cqrs.md) · [Observabilité et fraude](../../../docs/observability-and-fraud.md) · [Tableau de bord Grafana](../../../docs/grafana-dashboard.md)
- [Vérification des signatures des webhooks](../../../docs/webhook-signature-verification.md) · [mTLS](../../../docs/mtls.md)
- [Échanges de jetons DEX](../../../docs/dex-token-swaps.md) · [Flash loans](../../../docs/flash-loans.md) · [Archivage des données](../../../docs/data-archival.md)
- [Paiements privés ZK](../../../docs/zk-private-payments.md) · [Recherche sur le routage ZK](../../../docs/research-zk-anonymous-routing.md)
- [Configuration inter-chaînes](../../../CROSS_CHAIN_SETUP.md) · [Intégration Axelar](../../../AXELAR_INTEGRATION.md)
- [Collection Postman](../../../docs/api-collections/Stellar-Tags-API.postman_collection.json)

## Déploiement

- **API + base de données :** le blueprint [`render.yaml`](../../../render.yaml) déploie l’API avec une base
  PostgreSQL gérée. Les migrations s’exécutent au démarrage.
- **Tableau de bord :** tout hébergeur statique (par exemple Vercel) avec `VITE_API_BASE` pointant vers l’API.
- **Contrats :** `./scripts/deploy_contract.sh deploy --network testnet` compile, optimise,
  déploie et écrit le nouvel identifiant de contrat dans les deux fichiers `.env`. Les mises à niveau nécessitent un groupe de
  signataires M-de-N ; voir [Contrats intelligents](../../../docs/smart-contracts.md#multisig-contract-upgrades).

> ⚠️ Stellar Tags n’a pas été audité. La configuration ZK dans `zk_payment/` est destinée aux tests
> uniquement. Ne l’utilisez pas avec de vrais fonds.

## Contribuer

Les contributions sont les bienvenues. Veuillez lire [CONTRIBUTING.md](../../../CONTRIBUTING.md) avant de commencer.
Les hooks pre-commit exécutent ESLint et `prisma validate`, et la CI doit réussir avant la fusion d’une PR.

1. Forkez le dépôt et créez une branche : `git checkout -b feat/my-feature`
2. Effectuez votre modification, avec des tests
3. Exécutez `npm run lint` et les suites de tests pertinentes
4. Ouvrez une pull request contre `main`

## Licence

[GPL-3.0](../../../LICENSE)
