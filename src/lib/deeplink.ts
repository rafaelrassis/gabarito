export type Ponto = { lat: number; lng: number };

export type Deeplinks = {
  waze: string;
  googleMaps: string;
};

/**
 * Gabarito não navega — entrega a rota calculada ao app que o motorista já
 * usa. Nenhuma tela de mapa interativo para manter, zero curva de
 * aprendizado para o motorista.
 */
export function gerarDeeplinks(params: {
  origem: Ponto;
  destino: Ponto;
  waypoints?: Ponto[];
}): Deeplinks {
  const { origem, destino, waypoints = [] } = params;

  // Waze só aceita um destino — sem suporte a waypoints intermediários.
  const waze = `https://waze.com/ul?ll=${destino.lat},${destino.lng}&navigate=yes`;

  const googleMaps = new URL("https://www.google.com/maps/dir/");
  googleMaps.searchParams.set("api", "1");
  googleMaps.searchParams.set("origin", `${origem.lat},${origem.lng}`);
  googleMaps.searchParams.set("destination", `${destino.lat},${destino.lng}`);
  if (waypoints.length) {
    googleMaps.searchParams.set(
      "waypoints",
      waypoints.map((w) => `${w.lat},${w.lng}`).join("|")
    );
  }
  googleMaps.searchParams.set("travelmode", "driving");

  return { waze, googleMaps: googleMaps.toString() };
}
