/**
 * Sincroniza o calendário de feriados pela linha de comando.
 *
 *   npm run db:brasilapi            # ano atual até +5
 *   npm run db:brasilapi -- 2027 2030
 *
 * Usa a mesma lógica da rota de cron (src/lib/sync-feriados.ts).
 */
import { sincronizarFeriados } from "../src/lib/sync-feriados";
import { prisma } from "../src/lib/prisma";

async function main() {
  const [a, b] = process.argv.slice(2).map(Number);
  const inicio = a || new Date().getUTCFullYear();
  const fim = b || inicio + 5;

  const r = await sincronizarFeriados(inicio, fim);

  console.log(`anos:              ${r.anos[0]}-${r.anos.at(-1)}`);
  console.log(`nacionais (API):   ${r.nacionaisApi}`);
  console.log(`locais (cálculo):  ${r.locais}`);
  console.log(`fonte nacionais:   ${r.fonteNacionais}`);
  for (const a of r.avisos) console.warn(`AVISO: ${a}`);
}

main()
  .catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
