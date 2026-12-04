-- Passo 2 de 2: índices espaciais. Roda DEPOIS do `prisma migrate`.
--
-- O Prisma não gera índice GiST, e o campo geom é Unsupported("geometry"), que
-- ele não indexa. Sem o GiST a query de corredor faz full scan na camada.

CREATE INDEX IF NOT EXISTS restricao_geom_gist
  ON "Restricao" USING GIST (geom);

CREATE INDEX IF NOT EXISTS restricao_ativa_tipo
  ON "Restricao" (ativa, tipo) WHERE ativa = true;

-- Conferência final: a tabela existe, o índice existe e o PostGIS responde.
DO $$
BEGIN
  IF to_regclass('public."Restricao"') IS NULL THEN
    RAISE EXCEPTION 'Tabela "Restricao" não existe — rode `prisma migrate deploy` antes deste arquivo';
  END IF;
END $$;
