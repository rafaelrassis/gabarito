/**
 * Motorista + veículo de teste, id fixo "teste" — combina com o texto já
 * digitado manualmente na tela /configurar durante a validação do setup.
 * Dimensões (4,40 x 2,60 x 19 m / 50 t) batem com o cenário citado no
 * próprio /api/health para testar a ZMRC depois que a geometria entrar.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const driver = await prisma.driver.upsert({
    where: { id: "teste" },
    update: {},
    create: {
      id: "teste",
      nome: "Motorista Teste",
      cpf: "00000000000",
      cnh: "00000000000",
      cnhCategoria: "E",
      cnhValidade: new Date("2030-01-01"),
    },
  });

  const vehicle = await prisma.vehicle.upsert({
    where: { placa: "TEST0001" },
    update: {},
    create: {
      placa: "TEST0001",
      tipo: "CARRETA",
      eixos: 5,
    },
  });

  await prisma.driverVehicle.upsert({
    where: { driverId_vehicleId: { driverId: driver.id, vehicleId: vehicle.id } },
    update: {},
    create: { driverId: driver.id, vehicleId: vehicle.id, principal: true },
  });

  await prisma.vehicleConfig.updateMany({
    where: { vehicleId: vehicle.id, ativa: true },
    data: { ativa: false, vigenciaFim: new Date() },
  });

  await prisma.vehicleConfig.create({
    data: {
      vehicleId: vehicle.id,
      apelido: "Conjunto de teste",
      altura: 4.4,
      largura: 2.6,
      comprimento: 19,
      pbt: 50000,
      eixosTotal: 5,
      origem: "MEDIDO_MOTORISTA",
      ativa: true,
    },
  });

  console.log("ok: motorista 'teste' com veículo TEST0001 configurado (4,40x2,60x19 m / 50 t)");
}

main().finally(() => prisma.$disconnect());
