/**
 * Anexa geometria oficial do GeoSampa às restrições já cadastradas pelo seed.
 *
 * Uso:
 *   npm run db:geosampa -- data/zmrc.geojson ZMRC
 *   npm run db:geosampa -- data/minianel.geojson ZER
 *
 * Como obter o arquivo:
 *   1. geosampa.prefeitura.sp.gov.br
 *   2. Camadas → Mobilidade e Transporte → "Restrição à circulação de veículos"
 *   3. Subcamadas: MIAN (rodízio), ZMRC (caminhões), ZMRF (fretamento)
 *   4. Download da camada → converta para GeoJSON em EPSG:4326:
 *      ogr2ogr -f GeoJSON -t_srs EPSG:4326 data/zmrc.geojson ZMRC.shp
 *
 * O GeoSampa publica em SIRGAS 2000 / UTM 23S (EPSG:31983). A reprojeção para
 * 4326 é obrigatória — sem ela o ST_Intersects não acha nada e a rota sai limpa.
 */
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

type Geo = {
  type: string;
  features?: Array<{ type: string; geometry: unknown; properties?: Record<string, unknown> }>;
  geometry?: unknown;
};

async function main() {
  const [arquivo, tipoArg] = process.argv.slice(2);
  if (!arquivo) {
    console.error("uso: npm run db:geosampa -- <arquivo.geojson> [TIPO]");
    process.exit(1);
  }

  const tipo = tipoArg ?? "ZMRC";
  const geo: Geo = JSON.parse(readFileSync(arquivo, "utf8"));

  const geometrias =
    geo.type === "FeatureCollection"
      ? (geo.features ?? []).map((f) => f.geometry)
      : geo.type === "Feature"
        ? [geo.geometry]
        : [geo];

  if (!geometrias.length) {
    console.error("nenhuma geometria encontrada no arquivo");
    process.exit(1);
  }

  // Une tudo num MultiPolygon: a ZMRC é uma área só, mesmo que o shapefile
  // venha fatiado por subprefeitura.
  const collection = JSON.stringify({
    type: "GeometryCollection",
    geometries: geometrias,
  });

  const alvos = await prisma.restricao.findMany({
    where: { tipo: tipo as never, municipio: "São Paulo", ativa: true },
    select: { id: true, descricao: true },
  });

  if (!alvos.length) {
    console.error(`nenhuma restrição tipo ${tipo} em São Paulo — rode o seed antes`);
    process.exit(1);
  }

  for (const alvo of alvos) {
    const [{ srid, area_km2 }] = await prisma.$queryRaw<Array<{ srid: number; area_km2: number }>>`
      WITH g AS (
        SELECT ST_Multi(
                 ST_CollectionExtract(
                   ST_MakeValid(ST_GeomFromGeoJSON(${collection}::text)), 3
                 )
               ) AS geom
      )
      UPDATE "Restricao" r
         SET geom = ST_SetSRID(g.geom, 4326),
             "updatedAt" = now()
        FROM g
       WHERE r.id = ${alvo.id}
      RETURNING ST_SRID(r.geom) AS srid,
                (ST_Area(r.geom::geography) / 1000000)::float AS area_km2
    `;

    console.log(`${alvo.id}  SRID ${srid}  ${area_km2.toFixed(1)} km²  ${alvo.descricao.slice(0, 50)}`);

    // A ZMRC tem cerca de 100 km². Divergência grande = reprojeção errada.
    if (tipo === "ZMRC" && (area_km2 < 20 || area_km2 > 250)) {
      console.warn(
        `  AVISO: área fora do esperado para a ZMRC (~100 km²). Confira se o GeoJSON está em EPSG:4326.`
      );
    }
  }

  console.log("\nGeometria anexada. Confira em /api/health.");
  console.log("Depois da conferência manual, suba a confiança e preencha verificadoEm/verificadoPor.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
