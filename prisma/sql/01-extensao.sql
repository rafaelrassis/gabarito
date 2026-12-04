-- Passo 1 de 2: extensão PostGIS. Roda ANTES do `prisma migrate`.
--
-- A tabela "Restricao" tem coluna do tipo geometry, então a extensão precisa
-- existir antes de o migrate criar as tabelas. Os índices espaciais vão no
-- 02-indices.sql, que roda DEPOIS do migrate — índice sobre tabela que ainda
-- não existe quebra.
--
-- Fora de prisma/migrations de propósito: isto não é migration do Prisma e o
-- `prisma migrate` não deve tentar gerenciar.

-- No Supabase a extensão já vem instalada no schema `extensions`, então este
-- comando é no-op lá. Em banco local ou no Neon, instala no `public`.
CREATE EXTENSION IF NOT EXISTS postgis;

-- O schema muda conforme o provedor, e as queries raw chamam ST_Intersects sem
-- qualificar. Sem `extensions` no search_path, no Supabase elas falham com
-- "function st_intersects does not exist" — e o sintoma seria uma rota
-- aparentemente limpa, não um erro visível pro motorista.
--
-- Schema inexistente no search_path é ignorado pelo Postgres, então a linha é
-- inofensiva em banco local e no Neon. O nome do banco vem de
-- current_database() porque difere entre provedores (`postgres` no Supabase).
DO $$
BEGIN
  EXECUTE format(
    'ALTER DATABASE %I SET search_path TO public, extensions',
    current_database()
  );
EXCEPTION
  -- Em banco gerenciado sem permissão de ALTER DATABASE, segue adiante: o
  -- check abaixo é quem decide se dá pra operar.
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Sem permissão para ALTER DATABASE; confira o search_path manualmente';
END $$;

-- Falha alto se as funções do PostGIS não estiverem alcançáveis. Sem isso o
-- erro só apareceria na primeira viagem, como rota sem restrição nenhuma.
DO $$
BEGIN
  IF to_regprocedure('st_intersects(geometry,geometry)') IS NULL THEN
    RAISE EXCEPTION
      'PostGIS instalado mas fora do search_path desta sessão. '
      'Reconecte (o ALTER DATABASE vale para novas conexões) ou rode: '
      'ALTER DATABASE %I SET search_path TO public, extensions;', current_database();
  END IF;
END $$;
