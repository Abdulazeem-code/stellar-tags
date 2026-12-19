<div align="center">

# Stellar Tags

**Etiquetas de pago fáciles de leer para la red Stellar.**
Envía a `alice*stellartags` en lugar de una dirección `G...` de 56 caracteres.

[![CI](https://github.com/Abdulazeem-code/stellar-tags/actions/workflows/ci.yml/badge.svg)](https://github.com/Abdulazeem-code/stellar-tags/actions/workflows/ci.yml)
[![Licencia: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](../../../LICENSE)
![Soroban](https://img.shields.io/badge/Soroban-smart%20contracts-7B3FE4)
![Node](https://img.shields.io/badge/Node-22-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-Vite-61DAFB?logo=react&logoColor=black)

[Inicio rápido](#inicio-rapido) · [Arquitectura](#arquitectura) · [Documentación](#documentacion) · [Contribuir](#contribuir)

</div>

---

## ¿Qué es Stellar Tags?

Las direcciones Stellar son largas y fáciles de introducir incorrectamente. Stellar Tags permite que cualquiera reclame
un nombre de usuario corto, una **etiqueta**, y reciba pagos en ella. Internamente, es una pila de pagos completa:

- un **contrato inteligente Soroban** que enruta pagos, cobra tarifas de plataforma, intercambia
  tokens mediante DEX y reembolsa pagos que no pueden entregarse;
- una **API Node.js** que ejecuta un servidor de federación [SEP-0002](https://developers.stellar.org/docs/learn/encyclopedia/network-configuration/federation),
  webhooks para comerciantes, analítica y controles antifraude;
- un **panel React** donde los usuarios conectan una cartera, reclaman una etiqueta y envían o
  reciben pagos.

## Funciones

| | |
| --- | --- |
| 🏷️ **Etiquetas de usuario** | Reclama `name*domain`, conserva hasta 5 alias por dirección y resuelve en ambos sentidos mediante la federación SEP-0002. |
| ⚡ **Enrutamiento on-chain** | `route_payment`, pagos por lotes, pagos divididos e intercambios de varios saltos en un contrato Soroban. |
| 🔁 **Intercambio de tokens** | Paga con un activo y entrega otro, con límites de deslizamiento y adaptadores DEX. |
| ↩️ **Reembolsos seguros** | Los pagos no entregables pasan a un saldo de reembolso que el remitente puede reclamar más tarde, en lugar de cancelar la transacción. |
| 🔐 **Administración reforzada** | Control de acceso basado en roles, acciones con bloqueo temporal, actualizaciones multifirma M-de-N, congelación de emergencia y un interruptor automático. |
| 🗳️ **Gobernanza de tarifas** | Propuestas y votos ponderados por tokens para cambiar las tarifas. |
| 🔔 **Webhooks de comerciantes** | Entregas firmadas con HMAC, reintentos con retroceso y una cola de mensajes fallidos con repetición. |
| 📡 **Estado en vivo** | Flujo Server-Sent Events para actualizaciones del estado de pagos. |
| 📊 **Observabilidad** | Métricas Prometheus, panel Grafana, registros estructurados, auditoría y analítica CQRS sobre TimescaleDB. |
| 🕶️ **Investigación** | Pagos privados con conocimiento cero (Groth16 / BLS12-381), préstamos flash, depósito de rendimiento y oráculo TWAP. |

## Arquitectura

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

1. El usuario abre el panel y conecta una cartera Stellar.
2. El panel solicita a la API registrar una etiqueta o resolverla a una dirección.
3. La API guarda las etiquetas en PostgreSQL y las sirve mediante la federación.
4. Los pagos se firman en la cartera y se enrutan mediante el contrato `payment_router`.
5. El escucha Horizon recoge el resultado, envía actualizaciones en vivo al panel
   y pone los webhooks firmados en una cola.

## Organización del repositorio

| Ruta | Contenido |
| --- | --- |
| [`payment-dashboard/`](../../../payment-dashboard) | Frontend React + Vite: inicio, registro, envío/recepción, historial y analítica |
| [`stellar-payment-platform/`](../../../stellar-payment-platform) | API Node.js, esquema Prisma y procesos en segundo plano (webhooks, fraude, analítica, outbox) |
| [`payment_router/`](../../../payment_router) | Contrato Soroban principal: enrutamiento, tarifas, intercambios, reembolsos, gobernanza y actualizaciones |
| [`payment_proxy/`](../../../payment_proxy) | Contrato proxy actualizable |
| [`timelock_escrow/`](../../../timelock_escrow) · [`yield_escrow/`](../../../yield_escrow) | Contratos de depósito |
| [`flash_loan/`](../../../flash_loan) · [`twap_oracle/`](../../../twap_oracle) · [`pausable_token/`](../../../pausable_token) | Contratos DeFi de apoyo |
| [`zk_payment/`](../../../zk_payment) | Contrato y circuito de pago privado con conocimiento cero (investigación, solo testnet) |
| [`packages/types/`](../../../packages/types) | Enlaces TypeScript generados desde el ABI `payment_router` |
| [`contracts/`](../../../contracts) | Puente Solidity para pagos entre cadenas con Axelar |
| [`scripts/`](../../../scripts) | CLI de compilación, despliegue y actualización de contratos y generación de enlaces |
| [`tests/integration/`](../../../tests/integration) | Pruebas de integración de contratos contra un nodo Stellar local |
| [`docs/`](../../../docs) | Guías y referencia |

## Inicio rápido

**Necesitas:** Node 22, Docker y (para contratos) Rust estable con el objetivo
`wasm32v1-none` y la [`stellar` CLI](https://developers.stellar.org/docs/tools/cli).

```bash
git clone https://github.com/Abdulazeem-code/stellar-tags.git
cd stellar-tags
```

**1. Iniciar Postgres, Redis y la API**

```bash
docker compose --profile dev up -d
```

O ejecuta la API fuera de Docker:

```bash
cd stellar-payment-platform
npm install
cp .env.example .env        # configurar DATABASE_URL
npm run prisma:migrate
npm run db:seed             # 50 usuarios, webhooks, intenciones de pago, claves API
npm run dev                 # http://localhost:5000
```

**2. Iniciar el panel**

```bash
cd payment-dashboard
npm install
echo "VITE_API_BASE=http://localhost:5000" > .env
npm run dev                 # http://localhost:3000
```

**3. Compilar y probar los contratos**

```bash
cargo test --workspace
```

**4. Probarlo**

```bash
curl http://localhost:5000/health
curl "http://localhost:5000/users?limit=5"                          # elegir un nombre de usuario sembrado
curl "http://localhost:5000/federation?q=<username>*localhost&type=name"
```

Consulta la [guía de desarrollo](../../../docs/development.md) para todos los perfiles Compose,
las opciones de base de datos, los datos iniciales y el despliegue en Render.

## Ejecución de pruebas

| Área | Comando |
| --- | --- |
| Panel | `npm --prefix payment-dashboard run lint` y `run build` (aún sin pruebas unitarias) |
| API | `npm --prefix stellar-payment-platform test` |
| Contratos | `cargo test --workspace` |
| Integración de contratos | `npm run test:integration` (necesita `docker compose --profile integration up`) |
| Prueba de carga | `npm run load:test` |
| Lint | `npm run lint` |

La CI ejecuta lint, la compilación del frontend, pruebas unitarias y de integración de la API con umbrales de cobertura,
`rustfmt` / `clippy`, pruebas de contratos y una comprobación de que los enlaces TypeScript generados siguen coincidiendo con el contrato.

## Documentación

**Guías**

- [Guía de desarrollo](../../../docs/development.md): perfiles Compose, base de datos, datos iniciales, pruebas y despliegue en Render
- [Configuración](../../../docs/configuration.md): variables de entorno, registros, mTLS interno
- [Contratos inteligentes](../../../docs/smart-contracts.md): reembolsos, intercambios, gobernanza, despliegue y actualizaciones multifirma
- [Referencia de la API](../../../docs/api-reference.md): endpoints, códigos de error, validación, SSE, DLQ y métricas

**Análisis detallados**

- [Analítica (CQRS)](../../../docs/analytics-cqrs.md) · [Observabilidad y fraude](../../../docs/observability-and-fraud.md) · [Panel Grafana](../../../docs/grafana-dashboard.md)
- [Verificación de firmas de webhooks](../../../docs/webhook-signature-verification.md) · [mTLS](../../../docs/mtls.md)
- [Intercambios de tokens DEX](../../../docs/dex-token-swaps.md) · [Préstamos flash](../../../docs/flash-loans.md) · [Archivo de datos](../../../docs/data-archival.md)
- [Pagos privados ZK](../../../docs/zk-private-payments.md) · [Investigación de enrutamiento ZK](../../../docs/research-zk-anonymous-routing.md)
- [Configuración entre cadenas](../../../CROSS_CHAIN_SETUP.md) · [Integración Axelar](../../../AXELAR_INTEGRATION.md)
- [Colección de Postman](../../../docs/api-collections/Stellar-Tags-API.postman_collection.json)

## Despliegue

- **API + base de datos:** el blueprint [`render.yaml`](../../../render.yaml) despliega la API con una base de datos
  PostgreSQL gestionada. Las migraciones se ejecutan al arrancar.
- **Panel:** cualquier alojamiento estático (por ejemplo Vercel) con `VITE_API_BASE` apuntando a la API.
- **Contratos:** `./scripts/deploy_contract.sh deploy --network testnet` compila, optimiza,
  despliega y escribe el nuevo ID del contrato en ambos archivos `.env`. Las actualizaciones necesitan un grupo de
  firmantes M-de-N; consulta [Contratos inteligentes](../../../docs/smart-contracts.md#multisig-contract-upgrades).

> ⚠️ Stellar Tags no ha sido auditado. La configuración ZK en `zk_payment/` es solo para pruebas.
> No la uses con fondos reales.

## Contribuir

Las contribuciones son bienvenidas. Lee [CONTRIBUTING.md](../../../CONTRIBUTING.md) primero.
Los hooks pre-commit ejecutan ESLint y `prisma validate`, y la CI debe pasar antes de fusionar una PR.

1. Haz un fork del repositorio y crea una rama: `git checkout -b feat/my-feature`
2. Realiza el cambio, con pruebas
3. Ejecuta `npm run lint` y las suites de pruebas pertinentes
4. Abre una pull request contra `main`

## Licencia

[GPL-3.0](../../../LICENSE)
