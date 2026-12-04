-- PostGIS + índice espacial (Prisma não gera índice GiST)
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE INDEX IF NOT EXISTS restricao_geom_gist
  ON "Restricao" USING GIST (geom);

CREATE INDEX IF NOT EXISTS restricao_ativa_tipo
  ON "Restricao" (ativa, tipo) WHERE ativa = true;
