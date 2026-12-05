# Gabarito

App de roteirização de cargas pesadas pela dimensão **REAL** do conjunto, não a do manual.

Repo: `rafaelrassis/gabarito` (main) · Deploy: Vercel (plano free) · Dono: Rafael

---

## 1. Posicionamento

> "O caminhão certo na rua certa."

Não construímos motor de rotas — isso é commodity (CargoMaps, HERE WeGo Pro,
Samsara, TruckMap). O ativo é a camada brasileira:

**dimensão real + restrição urbana + validação diária + prova em auditoria.**

Por que isso é defensável: todo concorrente roteiriza com a dimensão que o
motorista digita — e ele digita a do manual, não a do conjunto carregado de
hoje. Gabarito força a medida real, registra quem mediu e quando, e guarda a
prova. Um gálibo de 4,20 m não perdoa 15 cm de carga saliente.

### Gabarito NÃO é app de navegação

Gabarito é **camada de decisão + prova**:

1. Responde "esse conjunto passa por aqui?"
2. Grava o snapshot auditável da decisão
3. Entrega a rota por deeplink ao app que o motorista já usa (Waze / Google Maps)

Consequências: nenhuma tela de mapa interativo para manter, nenhum custo de
tiles, zero curva de aprendizado para o motorista.

---

## 2. Decisões fechadas (não revisitar sem motivo novo)

### Motor de rotas

- **HERE Routing API v8**, `transportMode=truck`.
- As especificações do veículo são **parâmetros da API**, não cálculo nosso:
  `height`, `width`, `length`, `grossWeight`, `axleCount`, `trailerCount`,
  `hazardousGoods`.
- Google Large Vehicle Routing **descartado**: cobre só os 48 estados contíguos
  dos EUA e Japão (experimental). Não serve ao Brasil.
- Brasil na HERE tem "full motorway coverage" — a restrição dela vale em
  rodovias e vias principais. **Urbano é nosso problema.**

### Camada de restrição urbana — SIMPLIFICADA (corte de 2026-12-05)

- Zonas vêm de **`src/data/zonas-sp.json`**: 5 a 8 bboxes fixos
  (ZMRC, ZERC, centro expandido), consumidos direto em `avoid[areas]`.
- Limite da HERE: **máximo 20 bboxes** por requisição.
- Zona legal não muda de mês em mês. Versionar em git é suficiente e dá
  histórico melhor que um banco sem auditoria.
- **Fora do escopo** (volta no backlog com tração): PostGIS, tabela
  `Restricao`, campos `confianca`/`verificadoEm`, import do GeoSampa,
  reprojeção EPSG:31983 → 4326.
- Ganho colateral: **qualquer Postgres serve**, sem extensão espacial.

### Dimensão

- `Vehicle.manual*` (dimensão de fábrica) é referência e **NUNCA** entra no cálculo.
- Só `VehicleConfig` (dimensão real, com vigência) vai para a rota.
- A dimensão efetiva soma a saliência da carga sobre a config vigente.

### Validação

- Validação diária do dimensionamento é **BLOQUEIO, não aviso**.
- Sem `validadoEm` do dia, a rota **não calcula**: HTTP **409**.
- Isso é o produto. Não transformar em warning por conveniência de UX.

### Prova

- `Trip` grava snapshot **imutável** das medidas + `routeHash`.
- `routeHash` inclui o hash do `zonas-sp.json` vigente — a prova diz não só
  "o conjunto media X", mas "as zonas vigentes eram essas". Como o JSON está
  em git, o estado exato do dia é reconstruível.
- Serve em multa e sinistro. Nunca sobrescrever um snapshot.

### Calendário

- Carnaval e quarta de cinzas são `FACULTATIVO`, **não feriado**. A CET suspende
  a ZMRC caso a caso; tratar como feriado liberaria a zona indevidamente.
- Cron da Vercel **não** é usado (plano free). Manutenção roda em GitHub Actions.

### Versões

- **Prisma 6.** Prisma 8 é release candidate — não subir.

---

## 3. Stack

Next.js 15 (App Router) · Prisma 6 · PostgreSQL · HERE Routing v8 · npm

Código e comentários em **português**.

---

## 4. Modelo

```
Driver  n──n  Vehicle  1──n  VehicleConfig  1──n  Trip  1──n  TripEvento
                 1──n  Implemento ─┘

Feriado (nacional | estadual | municipal · FERIADO | FACULTATIVO)
```

Zonas de restrição **não são tabela** — são `src/data/zonas-sp.json`.

---

## 5. Estrutura

```
src/lib/dimensions.ts     dimensão efetiva (config + saliência da carga) e sanidade
src/lib/here.ts           client HERE com injeção de avoid areas
src/lib/trip.ts           orquestra: valida → calcula → grava snapshot
src/lib/deeplink.ts       waypoints HERE → URL Waze / Google Maps
src/lib/feriados.ts       Páscoa (Meeus/Jones/Butcher) + nacionais/SP
src/lib/sync-feriados.ts  BrasilAPI com fallback no cálculo local
src/data/zonas-sp.json    zonas de restrição (substitui a tabela Restricao)
prisma/seed.ts            calendário de feriados
```

Removidos no corte: `src/lib/restrictions.ts`, `scripts/import-geosampa.ts`.

---

## 6. API

```
GET  /api/veiculos?driverId=       lista conjuntos do motorista
POST /api/veiculos                 cria veículo / config
PUT  /api/rotas                    validação diária do dimensionamento
POST /api/rotas                    calcula rota (409 sem validadoEm do dia)
GET  /api/health[?deep=1]          saúde + pendências
GET  /api/cron/feriados            Bearer CRON_SECRET
```

---

## 7. Env

```
DATABASE_URL    Postgres (qualquer um — PostGIS não é mais necessário)
HERE_API_KEY
CRON_SECRET
```

---

## 8. Qualidade do dado (regra dura)

**Nunca inventar coordenada nem limite legal.**

A fonte pública é ambígua: o comprimento do VUC aparece como 6,30 m, 7,20 m e
7,5 m em fontes diferentes. Nesse caso o campo fica **NULO** — não se escolhe
o valor do meio.

Um bbox só entra no `zonas-sp.json` com a fonte citada no próprio registro:

```json
{
  "id": "zmrc-centro",
  "nome": "ZMRC — Centro Expandido",
  "bbox": [-46.7420, -23.5890, -46.6100, -23.5100],
  "fonte": "CET-SP, Portaria 000/0000",
  "verificadoEm": "2026-12-05",
  "observacao": "bbox grosseiro; exclui ruas legítimas na borda"
}
```

Bbox sem `fonte` não entra. `/api/health` reporta zonas sem fonte como pendência.

---

## 9. Armadilhas já pagas

| Armadilha | Regra |
|---|---|
| `extensions = [postgis]` no datasource quebra `prisma generate` (P1012) | Não usar. PostGIS saiu do escopo. |
| Campo `Unsupported("geometry")` não aceita filtro do Prisma | Não existe mais no schema. |
| Sem `prisma generate` os tipos do client ficam `any` e o `tsc` passa em erro real | **Sempre gerar antes de typechecar.** |
| `tsconfig.json` exclui `prisma/` e `scripts/` — seed não deve derrubar deploy | `npm run typecheck` cobre os dois escopos. |
| GeoSampa publica em EPSG:31983; sem reprojetar, `ST_Intersects` não acha nada e a rota sai limpa mentindo pro motorista | Risco eliminado com o corte. Se PostGIS voltar, reprojetar para 4326 é obrigatório. |
| bbox é grosseiro e exclui rua legítima | Aceito no MVP (erra pro lado seguro). Documentar no `observacao` da zona. |

---

## 10. Plano de execução do corte

Em ordem. Commitar cada bloco separado na `main`.

**1. Schema**
- Remover modelo `Restricao` do `prisma/schema.prisma`
- Remover `extensions`/`previewFeatures` ligados a PostGIS do datasource
- `npx prisma migrate dev --name remove_restricao`
- `npx prisma generate`

**2. Código morto**
- `rm src/lib/restrictions.ts scripts/import-geosampa.ts`
- Remover script `db:postgis` do `package.json` e a migration SQL do PostGIS
- `grep -rn "restrictions\|Restricao\|postgis" src prisma scripts` até sair vazio

**3. Zonas estáticas**
- Criar `src/data/zonas-sp.json` com as zonas de SP (schema da seção 8)
- Criar `src/lib/zonas.ts`: carrega o JSON, filtra as zonas que o conjunto
  **viola** (não todas), devolve no máximo 20 bboxes, expõe `hashZonas()`

**4. Integração**
- `src/lib/trip.ts`: trocar a chamada a `restrictions.ts` por `zonas.ts`
- Incluir `hashZonas()` na composição do `routeHash`

**5. Deeplink**
- Criar `src/lib/deeplink.ts`: waypoints da HERE → URL Waze e Google Maps
- `POST /api/rotas` passa a devolver `{ rota, snapshot, deeplinks }`

**6. Health**
- `/api/health`: trocar "restrição sem geometria" por "zona sem fonte"
- Manter a checagem de calendário de feriados à frente

**7. Fechamento**
- `npm run typecheck` (os dois escopos)
- `npm run build`
- Commit direto na `main`

---

## 11. Backlog (ordem de valor)

1. **Tela de configuração do conjunto** — motorista escolhe veículo + implemento + carga. Sem ela nada funciona de ponta a ponta.
2. **`avoid[segments]` com link IDs da HERE** no lugar de bbox. Primeira reclamação que vai chegar de motorista.
3. **Medição assistida por foto** — IA estima altura com referência conhecida. Diferencial que nenhum concorrente tem; aposta de médio prazo.
4. **Restrição colaborativa** — motorista reporta gálibo, entra com confiança baixa. Traz `Restricao` e PostGIS de volta.
5. **Feriado municipal fora da capital paulista.**
6. **`/api/health` retornar 503** com menos de 2 anos de calendário à frente.

---

## 12. Convenções

- Commit direto na `main`
- Código e comentários em português; comentário explica **POR QUE**, não o que
- Respostas curtas, código primeiro, sem preâmbulo
- Trazer sempre opinião, risco e ideia nova; pode discordar
