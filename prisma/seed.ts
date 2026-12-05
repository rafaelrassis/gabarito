/**
 * Seed do calendário de feriados.
 *
 * As zonas de restrição não vêm mais do banco — ver src/data/zonas-sp.json
 * (corte de 2026-12-05, seção 2 do CLAUDE.md).
 */
import { PrismaClient } from "@prisma/client";
import { calendario } from "../src/lib/feriados";

const prisma = new PrismaClient();

async function main() {
  // Feriados: do ano passado ao +5, para cobrir planejamento futuro
  const anoAtual = new Date().getUTCFullYear();
  const feriados = calendario(anoAtual - 1, anoAtual + 5);

  for (const f of feriados) {
    await prisma.feriado.upsert({
      where: { chave: f.chave },
      update: { nome: f.nome, tipo: f.tipo, normaLegal: f.normaLegal },
      create: f,
    });
  }
  console.log(`${feriados.length} feriados carregados (${anoAtual - 1}-${anoAtual + 5})`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
