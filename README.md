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
| `Feriado` | ZMRC e VER são livres em feriado. Sem o calendário a rota bloqueia 25/12 — cerca de 12 dias errados por ano, por cidade. |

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
git clone https://github.com/rafaelrassis/gabarito && cd gabarito
npm install
cp .env.example .env     # DATABASE_URL + DIRECT_URL + HERE_API_KEY
npm run db:setup         # ordem obrigatória, ver abaixo
npm run dev
```

### Sem checkout local

O workflow **Preparar banco** (`.github/workflows/db-setup.yml`) roda o mesmo
setup no runner do GitHub. Precisa dos secrets `DIRECT_URL` e `DATABASE_URL` e
de disparo manual com confirmação — nunca em push, porque escreve no banco de
produção.

### A ordem do setup não é arbitrária

```
db:postgis       extensão PostGIS   ← antes das tabelas
db:push          cria as tabelas    ← coluna geom exige a extensão
db:indices       GiST + parcial     ← índice exige a tabela
db:seed          regras + feriados
```

Usa `prisma db push`, não `migrate deploy`: o projeto ainda não tem histórico
de migrations. Antes do primeiro cliente real, gere o `init` com
`prisma migrate dev --name init` e passe a usar `migrate deploy` — sem
histórico não há como reverter uma mudança de schema.

É circular se feita na ordem errada: a tabela `Restricao` tem coluna
`geometry`, então a extensão vem primeiro; o índice GiST é sobre a tabela,
então vem depois dela. `npm run db:setup` encadeia os quatro na ordem certa.

Os dois arquivos SQL ficam em `prisma/sql/`, **fora** de `prisma/migrations/`:
não são migrations do Prisma e ele não deve tentar gerenciá-los.

### Duas URLs, e isso não é redundância

`DATABASE_URL` aponta para o **pooler** (Supabase: porta 6543) porque o runtime
serverless abre e fecha conexão a cada invocação. `DIRECT_URL` aponta para a
**conexão direta** (porta 5432) porque o pooler em modo transação recusa os
comandos de DDL do `prisma migrate`. `db:postgis` e `db:seed` também usam a
direta.

### Geometria das restrições

O seed cadastra apenas as **regras** — horário, norma legal, limites. Nenhuma
coordenada é inventada. A geometria vem do GeoSampa:

```bash
# baixe a camada "Restrição à circulação de veículos" em geosampa.prefeitura.sp.gov.br
ogr2ogr -f GeoJSON -t_srs EPSG:4326 data/zmrc.geojson ZMRC.shp
npm run db:geosampa -- data/zmrc.geojson ZMRC
```

O GeoSampa publica em SIRGAS 2000 / UTM 23S (EPSG:31983). **Reprojetar para 4326 é
obrigatório** — sem isso o `ST_Intersects` não acha nada e a rota sai limpa, mentindo
para o motorista. O importador confere a área resultante (~100 km² para a ZMRC) e
avisa se estiver fora da faixa.

Restrição sem geometria não entra na rota e aparece como pendência em `/api/health`.

O índice GiST vai numa migration SQL separada porque o Prisma não gera índice
espacial para colunas `Unsupported("geometry")`.

## API

```http
GET  /api/veiculos?driverId=...   # veículos do motorista com a config ativa
POST /api/veiculos                # nova configuração do conjunto
GET  /api/viagens?driverId=...    # viagens da jornada, com estado da validação
POST /api/viagens                 # abre a viagem usando a config ativa
GET  /api/geocode?q=...           # endereço -> lat/lng, restrito ao Brasil
PUT  /api/rotas                   # registra a validação diária
POST /api/rotas                   # calcula e grava a rota
GET  /api/health                  # banco, PostGIS, índice GiST, camada
GET  /api/health?deep=1           # inclui chamada real à HERE (1 request)
GET  /api/cron/feriados           # cron mensal; exige Bearer CRON_SECRET
```

`POST /api/rotas` devolve **409** se o dimensionamento não foi validado na jornada.
A jornada é o dia civil em `America/Sao_Paulo` (`src/lib/jornada.ts`), não o dia UTC:
validação de ontem não autoriza rota hoje, e a virada não acontece às 21h local.

`PUT /api/rotas` devolve **403** se o `driverId` não é o dono da viagem — a
assinatura só vale como prova se a autoria for conferida.

Quando a camada de restrições encontra mais de 20 áreas violadas no corredor, o
excedente **não entra na rota** (limite da HERE). Ele é registrado em
`Trip.restricoesEvitadas.descartadas` e devolvido como aviso `critical`
`GABARITO_AVOID_TRUNCADO`. A ordenação é por severidade — gálibo e peso antes de
ZMRC —, nunca por confiança.

## Telas

```
/                        # posicionamento e estado da camada
/configurar              # conjunto do dia: veículo + implemento + medida real
/viagem                  # abrir viagem, checklist, rota, mapa e manobras
/viagem/[id]/folha       # folha de viagem imprimível — artefato de auditoria
```

### Folha de viagem

Lê só o snapshot do `Trip`, nunca recalcula: recalcular meses depois pode
devolver outra rota e a folha deixaria de provar o que aconteceu.

As restrições que **não** foram contornadas aparecem na folha, em tarja. Omitir
seria fabricar prova melhor que a realidade — e numa auditoria a omissão
descoberta vale contra a transportadora mais do que a restrição em si.

Respostas de versões antigas do checklist são exibidas pelo id quando a
pergunta já não existe, para folha antiga não perder informação.

### Mapa e navegação

A `/viagem` desenha o traçado da rota, as zonas contornadas (amarelo) e as
zonas violadas que **não** entraram no cálculo (vermelho tracejado), mais a
lista de manobras que a HERE já devolve.

Não há navegação turn-by-turn e **não deve haver botão "abrir no Waze"**: o
Waze recalcula pelas regras de carro e ignora ZMRC, gálibo e peso. O motorista
sairia com a rota certa, o Waze refaria pelo caminho curto, e o snapshot no
banco registraria uma rota que ele não seguiu — prova documentada contra a
transportadora, não a favor.

Tiles vêm do OpenStreetMap. A política de uso deles não cobre volume de
produção: antes de pôr motorista de verdade, troque por provedor pago.

O polyline da HERE é **Flexible Polyline**, não o encoded polyline do Google.
`src/lib/flexpolyline.ts` decodifica; decodificador do Google devolve
coordenada plausível e errada.

A tela de configuração nasce com os campos de medida **vazios** de propósito.
Somar a dimensão de fábrica do cavalo com a do implemento daria um número
plausível e errado, e número errado aqui vira rota por baixo de viaduto.

## Checklist da jornada

As perguntas ficam em `src/lib/checklist.ts` e são **versionadas**
(`CHECKLIST_VERSAO`). As respostas vão para `Trip.checklist` junto com a versão
e o dia da jornada — sem a versão, mudar o texto de uma pergunta tornaria
ilegível todo "sim" respondido antes da mudança.

Item obrigatório em branco impede a validação (`PUT /api/rotas` → 409). A versão
é estampada pelo servidor, nunca aceita do cliente.

## Deploy na Vercel

Variáveis de ambiente obrigatórias:

- `DATABASE_URL` — pooler do Postgres com PostGIS (Supabase 6543, ou Neon)
- `DIRECT_URL` — conexão direta ao mesmo banco (porta 5432)
- `HERE_API_KEY`
- `CRON_SECRET` — string aleatória de 16+ caracteres, para o cron de feriados

O `build` roda `prisma generate` antes do `next build`.

`NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` ficam
configuradas mas **não são usadas**: o app fala com o banco via Prisma. Elas só
entram em uso quando Supabase Auth ou Storage chegarem ao cliente.

### Pausa por inatividade

Projeto grátis do Supabase pausa após 7 dias de baixa atividade e volta só por
restauração manual. `.github/workflows/keepalive.yml` consulta `/api/health`
uma vez por dia para evitar isso — precisa do secret `APP_URL`.

### PostGIS no Supabase fica em outro schema

No Supabase a extensão é instalada no schema `extensions`, não no `public`. Se
uma query raw falhar com `function st_intersects does not exist`, é o
`search_path`: qualifique as funções ou ajuste o path do role.

## Qualidade do dado

`Restricao.confianca` (0-100) e `verificadoEm` existem porque a fonte pública é
ambígua. Exemplo real: o limite de comprimento do VUC aparece como 6,30 m no decreto
de 2008 e como 7,20 m e 7,50 m em fontes recentes. O seed deixa esses campos **nulos**
em vez de escolher um número — preencher só após conferir o texto vigente na CET.

Confiança acima de 60 exige conferência manual com `verificadoEm` e `verificadoPor`
preenchidos.

## Feriados

`Restricao.vigeEmFeriado` decide o comportamento: `false` na ZMRC, VER e rodízio
(livres em feriado), `true` na ZERC (vale 24h, inclusive feriado).

Os móveis saem da Páscoa pelo algoritmo de Meeus/Jones/Butcher em
`src/lib/feriados.ts`, conferido contra 2024-2030 e contra o calendário publicado
pela Prefeitura de São Paulo para 2026 (Paixão de Cristo em 03/04, Corpus Christi
em 04/06).

**Carnaval e quarta-feira de cinzas entram como `FACULTATIVO`, não como feriado.**
São ponto facultativo federal, e a CET publica suspensão da ZMRC caso a caso — tratar
facultativo como feriado liberaria a zona indevidamente. Só `tipo = 'FERIADO'` libera
restrição na query de rota.

Hoje o calendário cobre feriados nacionais, do estado de São Paulo e da capital. Para
outras cidades, acrescente em `feriadosSaoPaulo`-equivalentes por município.

Os nacionais também vêm da BrasilAPI, o que dispensa manter a lista à mão:

```bash
npm run db:brasilapi              # ano atual até +5
npm run db:brasilapi -- 2027 2030
```

A sincronização confere a Paixão de Cristo da API contra o cálculo local da Páscoa e,
se divergir ou a API cair, **usa o cálculo local** em vez de deixar o calendário
vencer. É idempotente: upsert por chave.

### Manutenção automática

`.github/workflows/feriados.yml` chama `/api/cron/feriados` no dia 1 de cada mês,
mantendo sempre 5 anos à frente. **Não usa cron da Vercel** — roda no GitHub Actions.

Secrets no repositório (Settings → Secrets and variables → Actions):

| Secret | Valor |
|---|---|
| `APP_URL` | `https://seu-projeto.vercel.app` |
| `CRON_SECRET` | mesmo valor da variável de ambiente na Vercel |

Dá para rodar na mão pelo botão *Run workflow* (`workflow_dispatch`) ou localmente
com `npm run db:brasilapi`.

Mensal e não anual de propósito: um job anual que falhe deixaria o calendário vencido
por um ano inteiro.

## Typecheck

```bash
npm run typecheck    # app + scripts
```

`tsconfig.json` cobre `src/app` e exclui `prisma/` e `scripts/`, para que um script
de seed não derrube o deploy. `tsconfig.scripts.json` cobre os scripts.

Os tipos do client Prisma só existem depois de `prisma generate`. Sem isso o `tsc`
passa com `any` e erros reais aparecem só no build — foi assim que
`where: { geom: null }` chegou à Vercel. Campo `Unsupported("geometry")` não aceita
filtro do Prisma: use `$queryRaw`.

## Nota sobre PostGIS no schema

`extensions = [postgis]` **não** é declarado no `datasource`: isso exige o preview
feature `postgresqlExtensions` e quebra o `prisma generate` com P1012. A extensão é
criada pela migration SQL própria (`npm run db:postgis`).

## Limitações conhecidas

- `avoid[areas]` da HERE aceita no máximo 20 bounding boxes, e bbox é retângulo:
  em ZMRC de formato irregular isso exclui ruas legítimas. Caminho melhor adiante é
  `avoid[segments]` com link IDs da HERE.
- A cobertura urbana da HERE no Brasil é fraca. A camada `Restricao` carrega o peso —
  sem curadoria contínua, o app mente.
- O calendário de feriados é municipal por natureza. Fora da capital paulista, feriado
  local (aniversário da cidade, padroeiro) não está coberto e a rota vai bloquear
  indevidamente.
