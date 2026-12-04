"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import { decodificarSecoes, envolvente, type Ponto } from "@/lib/flexpolyline";

/** Caixa que o /api/rotas devolve por restrição contornada. */
export type Caixa = {
  id: string;
  tipo: string;
  descricao: string;
  bbox?: { west: number; south: number; east: number; north: number };
};

export default function MapaRota({
  polyline,
  contornadas = [],
  descartadas = [],
}: {
  polyline: string;
  contornadas?: Caixa[];
  descartadas?: Caixa[];
}) {
  const div = useRef<HTMLDivElement>(null);
  const mapa = useRef<unknown>(null);

  useEffect(() => {
    if (!div.current || mapa.current) return;

    let cancelado = false;

    // Import dinâmico: o Leaflet toca em `window` no topo do módulo e quebra
    // no render do servidor.
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelado || !div.current) return;

      let pontos: Ponto[] = [];
      try {
        pontos = decodificarSecoes(polyline);
      } catch (e) {
        // Polyline ilegível não deve derrubar a tela da viagem: o motorista
        // ainda precisa ver distância, manobras e avisos.
        console.error("falha ao decodificar polyline", e);
        return;
      }
      if (!pontos.length) return;

      const m = L.map(div.current, { scrollWheelZoom: false, attributionControl: true });
      mapa.current = m;

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 18,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(m);

      // Zonas por baixo do traçado, senão o retângulo cobre a rota.
      for (const c of contornadas) {
        if (!c.bbox) continue;
        L.rectangle(
          [[c.bbox.south, c.bbox.west], [c.bbox.north, c.bbox.east]],
          { color: "#ffb020", weight: 1, fillOpacity: 0.1, interactive: true }
        )
          .bindPopup(`<b>${c.tipo}</b><br>contornada<br>${c.descricao}`)
          .addTo(m);
      }

      // Descartada pelo limite de 20 áreas: a rota NÃO desvia dela. Vermelho
      // e hachura mais forte porque é o único risco que sobrou pro motorista.
      for (const d of descartadas) {
        if (!d.bbox) continue;
        L.rectangle(
          [[d.bbox.south, d.bbox.west], [d.bbox.north, d.bbox.east]],
          { color: "#ff6b4a", weight: 2, fillOpacity: 0.25, dashArray: "5,4" }
        )
          .bindPopup(`<b>${d.tipo}</b><br><b>NÃO contornada</b><br>${d.descricao}`)
          .addTo(m);
      }

      const traco = L.polyline(
        pontos.map((p) => [p.lat, p.lng] as [number, number]),
        { color: "#e8ecf2", weight: 5, opacity: 0.95 }
      ).addTo(m);

      L.circleMarker([pontos[0].lat, pontos[0].lng], {
        radius: 7, color: "#3ecf8e", fillColor: "#3ecf8e", fillOpacity: 1, weight: 2,
      })
        .bindPopup("Origem")
        .addTo(m);

      const fim = pontos[pontos.length - 1];
      L.circleMarker([fim.lat, fim.lng], {
        radius: 7, color: "#ffb020", fillColor: "#ffb020", fillOpacity: 1, weight: 2,
      })
        .bindPopup("Destino")
        .addTo(m);

      const env = envolvente(pontos);
      if (env) {
        m.fitBounds(
          [[env.sul, env.oeste], [env.norte, env.leste]],
          { padding: [28, 28] }
        );
      } else {
        m.fitBounds(traco.getBounds(), { padding: [28, 28] });
      }
    })();

    return () => {
      cancelado = true;
      const m = mapa.current as { remove?: () => void } | null;
      m?.remove?.();
      mapa.current = null;
    };
  }, [polyline, contornadas, descartadas]);

  return <div ref={div} className="mapa" />;
}
