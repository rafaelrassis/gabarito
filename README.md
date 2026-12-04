# Gabarito

**O caminhão certo na rua certa.**

Roteirização de cargas pesadas pela dimensão **real** do conjunto — não a do manual.

Não constrói motor de rotas. Usa **HERE Routing API v8** (`transportMode=truck`, que
cobre o Brasil em rodovias e vias principais) e injeta a camada proprietária de
restrições urbanas brasileiras via `avoid[areas]`.

> Google Large Vehicle Routing não serve: está limitado aos 48 estados contíguos dos
> EUA e ao Japão (experimental).

## O que é nosso — o ativo

| Entidade | Por que existe |
|---|---|
| `VehicleConfig` | A dimensão real do conjunto montado, com vigência. `Vehicle.manual*` guarda a de fábrica apenas como referência e nunca entra na rota. |
| `Implemento` | Baú, carreta ou prancha troca sem recriar o veículo. |
| `Restricao` | ZMRC, rodízio, gálibo e via proibida em PostGIS, com vigência horária, norma legal e nível de confiança. |
| `Trip` | Validação diária obrigatória + snapshot imutável das medidas usadas e hash da rota. Prova em auditoria de multa ou sinistro. |

## Modelo

```
Driver n──n Vehicle 1──n VehicleConfig 1──n Trip 1──n TripEvento
                   1──n Implemento ─┘

Restricao (PostGIS) ──> avoid[areas] na HERE Routing v8
```

## Stack

Next.js 15 · Prisma 6 · PostgreSQL + PostGIS · HERE Routing API v8

## Setup

```bash
npm install
cp .env.example .env     # DATABASE_URL + HERE_API_KEY
npx prisma migrate dev --name init
npm run db:postgis       # extensão PostGIS + índice GiST
npm run dev
```

O índice GiST vai numa migration SQL separada porque o Prisma não gera índice
espacial para colunas `Unsupported("geometry")`.

## API

```http
GET  /api/veiculos?driverId=...   # veículos do motorista com a config ativa
POST /api/veiculos                # nova configuração do conjunto
PUT  /api/rotas                   # registra a validação diária
POST /api/rotas                   # calcula e grava a rota
```

`POST /api/rotas` devolve **409** se o dimensionamento não foi validado na jornada.

## Deploy na Vercel

Variáveis de ambiente obrigatórias:

- `DATABASE_URL` — Postgres com PostGIS habilitado (Neon e Supabase suportam)
- `HERE_API_KEY`

O `build` roda `prisma generate` antes do `next build`.

## Limitações conhecidas

- `avoid[areas]` da HERE aceita no máximo 20 bounding boxes, e bbox é retângulo:
  em ZMRC de formato irregular isso exclui ruas legítimas. Caminho melhor adiante é
  `avoid[segments]` com link IDs da HERE.
- A cobertura urbana da HERE no Brasil é fraca. A camada `Restricao` carrega o peso —
  sem curadoria contínua, o app mente.
