import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import ModoDirecao from "./ModoDirecao";

export const dynamic = "force-dynamic";

export default async function Direcao({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const trip = await prisma.trip.findUnique({ where: { id } });
  if (!trip) notFound();

  return (
    <ModoDirecao
      trip={{
        id: trip.id,
        driverId: trip.driverId,
        status: trip.status,
        origemLabel: trip.origemLabel,
        destinoLabel: trip.destinoLabel,
        destinoLat: trip.destinoLat,
        destinoLng: trip.destinoLng,
        routePolyline: trip.routePolyline,
        manobras: (trip.manobras as unknown as Array<{
          acao: string;
          instrucao: string;
          distanciaM: number;
          duracaoS: number;
        }>) ?? [],
        distanciaM: trip.distanciaM,
        duracaoS: trip.duracaoS,
      }}
    />
  );
}
