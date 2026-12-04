/**
 * Anexa geometria oficial do GeoSampa às restrições já cadastradas pelo seed.
 *
 * Uso:
 *   npm run db:geosampa -- data/zmrc.geojson ZMRC
 *   npm run db:geosampa -- data/minianel.geojson ZER
 *   npm run db:geosampa -- data/zmrc_utm.geojson ZMRC --srid=31983
 *
 * Como obter o arquivo:
 *   1. geosampa.prefeitura.sp.gov.br
 *   2. Camadas → Mobilidade e Transporte → "Restrição à circulação de veículos"
 *   3. Subcamadas: MIAN (rodízio), ZMRC (caminhões), ZMRF (fretamento)
 *   4. Download da camada → converta para GeoJSON em EPSG:4326:
 *      ogr2ogr -f GeoJSON -t_srs EPSG:4326 data/zmrc.geojson ZMRC.shp
 *
 * O GeoSampa publica em SIRGAS 2000 / UTM 23S (EPSG:31983). Sem reprojeção o
 * ST_Intersects não acha nada e a rota sai limpa — mentindo pro motorista.
 * Este script se recusa a gravar geometria que não passe nas conferências
 * abaixo, porque geometria errada é pior que geometria ausente: ausente
 * aparece como pendência no /api/health, errada passa por boa.
 */
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

type Geo = {
  type: string;
  features?: Array<{ type: string; geometry: unknown; properties?: Record<string, unknown> }>;
  geometry?: unknown;
};

/** Caixa do Brasil continental, com folga. Fora dela o dado não é daqui. */
const BRASIL = { oesteMin: -74, lesteMax: -34, sulMin: -34, norteMax: 6 };

/** Área esperada por tipo de zona, em km². Divergência = reprojeção errada. */
const AREA_ESPERADA: Record<string, { min: number; max: number; nominal: string }> = {
  ZMRC: { min: 20, max: 250, nominal: "~100 km²" },
  ZER: { min: 5, max: 120, nominal: "~25 km² (mini anel)" },
};

type Extremos = { xMin: number; xMax: number; yMin: number; yMax: number; n: number };

/** Varre as coordenadas aninhadas do GeoJSON sem assumir profundidade. */
function extremos(coords: unknown, acc: Extremos): Extremos {
  if (!Array.isArray(coords)) return acc;

  // Posição: [x, y] ou [x, y, z]
  if (typeof coords[0] === "number" && typeof coords[1] === "number") {
    const [x, y] = coords as [number, number];
    acc.xMin = Math.min(acc.xMin, x);
    acc.xMax = Math.max(acc.xMax, x);
    acc.yMin = Math.min(acc.yMin, y);
    acc.yMax = Math.max(acc.yMax, y);
    acc.n += 1;
    return acc;
  }

  for (const c of coords) extremos(c, acc);
  return acc;
}

function coordenadasDe(g: unknown, saida: unknown[] = []): unknown[] {
  if (!g || typeof g !== "object") return saida;
  const o = g as Record<string, unknown>;
  if (o.coordinates) saida.push(o.coordinates);
  // GeometryCollection aninhada
  if (Array.isArray(o.geometries)) for (const sub of o.geometries) coordenadasDe(sub, saida);
  return saida;
}

function morrer(msg: string): never {
  console.error(`\nERRO: ${msg}\n`);
  process.exit(1);
}

async function main() {
  const args = process.argv.slice(2);
  const sridFlag = args.find((a) => a.startsWith("--srid="));
  const posicionais = args.filter((a) => !a.startsWith("--"));
  const [arquivo, tipoArg] = posicionais;

  if (!arquivo) {
    console.error("uso: npm run db:geosampa -- <arquivo.geojson> [TIPO] [--srid=NNNNN]");
    process.exit(1);
  }

  const tipo = tipoArg ?? "ZMRC";
  // SRID declarado pelo operador, nunca adivinhado: o script transforma só
  // quando alguém afirma a origem do dado.
  const sridOrigem = sridFlag ? Number(sridFlag.split("=")[1]) : null;
  if (sridFlag && (!sridOrigem || !Number.isInteger(sridOrigem))) {
    morrer(`--srid inválido: ${sridFlag}`);
  }

  const geo: Geo = JSON.parse(readFileSync(arquivo, "utf8"));

  const geometrias =
    geo.type === "FeatureCollection"
      ? (geo.features ?? []).map((f) => f.geometry)
      : geo.type === "Feature"
        ? [geo.geometry]
        : [geo];

  if (!geometrias.length) morrer("nenhuma geometria encontrada no arquivo");

  // ---- Conferência 1: o arquivo está em grau ou em metro? ----
  const e: Extremos = geometrias
    .flatMap((g) => coordenadasDe(g))
    .reduce<Extremos>((acc, coords) => extremos(coords, acc), {
      xMin: Infinity, xMax: -Infinity, yMin: Infinity, yMax: -Infinity, n: 0,
    });

  if (!e.n) morrer("geometrias sem coordenadas legíveis");

  console.log(`${e.n} posições lidas`);
  console.log(`  x: ${e.xMin.toFixed(2)} .. ${e.xMax.toFixed(2)}`);
  console.log(`  y: ${e.yMin.toFixed(2)} .. ${e.yMax.toFixed(2)}`);

  const projetado =
    Math.abs(e.xMin) > 180 || Math.abs(e.xMax) > 180 ||
    Math.abs(e.yMin) > 90 || Math.abs(e.yMax) > 90;

  if (projetado && !sridOrigem) {
    morrer(
      `o arquivo está em coordenada projetada (metros), não em grau.\n` +
        `  ST_SetSRID apenas rotula; rotular metro como grau joga a zona fora do\n` +
        `  planeta e o ST_Intersects nunca casa — a rota sairia limpa.\n\n` +
        `  Reprojete antes:\n` +
        `    ogr2ogr -f GeoJSON -t_srs EPSG:4326 ${arquivo}.4326.json ${arquivo}\n\n` +
        `  Ou declare a origem (o GeoSampa publica em SIRGAS 2000 / UTM 23S):\n` +
        `    npm run db:geosampa -- ${arquivo} ${tipo} --srid=31983`
    );
  }

  if (!projetado && sridOrigem && sridOrigem !== 4326) {
    morrer(
      `--srid=${sridOrigem} foi declarado, mas as coordenadas já estão em grau.\n` +
        `  Transformar de novo moveria a geometria. Rode sem --srid.`
    );
  }

  // ---- Conferência 2: já em grau, o dado é do Brasil? ----
  if (!projetado) {
    const fora =
      e.xMin < BRASIL.oesteMin || e.xMax > BRASIL.lesteMax ||
      e.yMin < BRASIL.sulMin || e.yMax > BRASIL.norteMax;
    if (fora) {
      morrer(
        `coordenadas fora do Brasil (x ${e.xMin.toFixed(2)}..${e.xMax.toFixed(2)}, ` +
          `y ${e.yMin.toFixed(2)}..${e.yMax.toFixed(2)}).\n` +
          `  Causa mais comum: latitude e longitude trocadas. GeoJSON é [lng, lat].`
      );
    }
  }

  const collection = JSON.stringify({
    type: "GeometryCollection",
    geometries: geometrias,
  });

  const alvos = await prisma.restricao.findMany({
    where: { tipo: tipo as never, municipio: "São Paulo", ativa: true },
    select: { id: true, descricao: true },
  });

  if (!alvos.length) {
    morrer(`nenhuma restrição tipo ${tipo} em São Paulo — rode o seed antes`);
  }

  // ---- Conferência 3: a geometria resultante tem polígono e área plausível? ----
  // Roda ANTES do UPDATE. A versão anterior avisava depois de gravar, então o
  // dado ruim já estava no banco quando o aviso aparecia.
  const sql = sridOrigem && sridOrigem !== 4326
    ? prisma.$queryRaw<Array<{ vazio: boolean; area_km2: number; partes: number }>>`
        WITH g AS (
          SELECT ST_Multi(ST_CollectionExtract(ST_MakeValid(
                   ST_Transform(
                     ST_SetSRID(ST_GeomFromGeoJSON(${collection}::text), ${sridOrigem}),
                     4326
                   )
                 ), 3)) AS geom
        )
        SELECT ST_IsEmpty(geom) AS vazio,
               (ST_Area(geom::geography) / 1000000)::float AS area_km2,
               ST_NumGeometries(geom)::int AS partes
          FROM g
      `
    : prisma.$queryRaw<Array<{ vazio: boolean; area_km2: number; partes: number }>>`
        WITH g AS (
          SELECT ST_Multi(ST_CollectionExtract(ST_MakeValid(
                   ST_SetSRID(ST_GeomFromGeoJSON(${collection}::text), 4326)
                 ), 3)) AS geom
        )
        SELECT ST_IsEmpty(geom) AS vazio,
               (ST_Area(geom::geography) / 1000000)::float AS area_km2,
               ST_NumGeometries(geom)::int AS partes
          FROM g
      `;

  const previa = (await sql)[0];
  if (!previa) morrer("não foi possível avaliar a geometria");

  // Geometria vazia é a falha mais traiçoeira: `geom` deixa de ser NULL, então
  // o /api/health conta a restrição como "com geometria" e a camada fica
  // inerte sem nenhuma pendência à vista.
  if (previa.vazio) {
    morrer(
      `a extração de polígonos resultou em geometria VAZIA.\n` +
        `  ST_CollectionExtract(..., 3) pega só polígono. Se o arquivo é de ponto\n` +
        `  ou linha (gálibo, via proibida), este script não serve — ele gravaria\n` +
        `  geometria vazia, que passa por "com geometria" no /api/health e deixa\n` +
        `  a camada inerte em silêncio.`
    );
  }

  const esperada = AREA_ESPERADA[tipo];
  console.log(`\n${previa.partes} polígono(s), ${previa.area_km2.toFixed(1)} km²`);

  if (esperada && (previa.area_km2 < esperada.min || previa.area_km2 > esperada.max)) {
    morrer(
      `área de ${previa.area_km2.toFixed(1)} km² fora do esperado para ${tipo} ` +
        `(${esperada.nominal}, faixa aceita ${esperada.min}–${esperada.max} km²).\n` +
        `  Isso é sintoma de reprojeção errada. Nada foi gravado.\n` +
        `  Se a área está certa e a faixa é que está errada, ajuste AREA_ESPERADA.`
    );
  }

  // ---- Gravação ----
  for (const alvo of alvos) {
    const linhas = sridOrigem && sridOrigem !== 4326
      ? await prisma.$queryRaw<Array<{ srid: number; area_km2: number }>>`
          WITH g AS (
            SELECT ST_Multi(ST_CollectionExtract(ST_MakeValid(
                     ST_Transform(
                       ST_SetSRID(ST_GeomFromGeoJSON(${collection}::text), ${sridOrigem}),
                       4326
                     )
                   ), 3)) AS geom
          )
          UPDATE "Restricao" r
             SET geom = g.geom, "updatedAt" = now()
            FROM g
           WHERE r.id = ${alvo.id}
          RETURNING ST_SRID(r.geom) AS srid,
                    (ST_Area(r.geom::geography) / 1000000)::float AS area_km2
        `
      : await prisma.$queryRaw<Array<{ srid: number; area_km2: number }>>`
          WITH g AS (
            SELECT ST_Multi(ST_CollectionExtract(ST_MakeValid(
                     ST_SetSRID(ST_GeomFromGeoJSON(${collection}::text), 4326)
                   ), 3)) AS geom
          )
          UPDATE "Restricao" r
             SET geom = g.geom, "updatedAt" = now()
            FROM g
           WHERE r.id = ${alvo.id}
          RETURNING ST_SRID(r.geom) AS srid,
                    (ST_Area(r.geom::geography) / 1000000)::float AS area_km2
        `;

    const linha = linhas[0];
    if (!linha) {
      morrer(`UPDATE não afetou a restrição ${alvo.id} — estado inesperado, pare e confira`);
    }

    console.log(
      `  ${alvo.id}  SRID ${linha.srid}  ${linha.area_km2.toFixed(1)} km²  ${alvo.descricao.slice(0, 50)}`
    );
  }

  console.log("\nGeometria anexada. Confira em /api/health (camadaEfetiva).");
  console.log("Depois da conferência manual, suba a confiança e preencha verificadoEm/verificadoPor.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
