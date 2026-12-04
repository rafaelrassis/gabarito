import path from "node:path";
import type { PrismaConfig } from "prisma";

// Substitui package.json#prisma, deprecado e removido no Prisma 7.
export default {
  schema: path.join("prisma", "schema.prisma"),
  migrations: {
    seed: "tsx prisma/seed.ts",
  },
} satisfies PrismaConfig;
