/**
 * Feriados brasileiros, incluindo os móveis derivados da Páscoa.
 *
 * FERIADO libera restrição marcada com vigeEmFeriado = false.
 * FACULTATIVO (Carnaval, quarta de cinzas) não libera nada por si: a CET
 * publica suspensão caso a caso, e tratar facultativo como feriado liberaria
 * a ZMRC indevidamente.
 */

export type AbrangenciaFeriado = "NACIONAL" | "ESTADUAL" | "MUNICIPAL";
export type TipoFeriado = "FERIADO" | "FACULTATIVO";

export type FeriadoCalculado = {
  chave: string;
  data: Date;
  nome: string;
  abrangencia: AbrangenciaFeriado;
  tipo: TipoFeriado;
  uf: string | null;
  municipio: string | null;
  normaLegal: string | null;
  movel: boolean;
};

/** Domingo de Páscoa pelo algoritmo de Meeus/Jones/Butcher (calendário gregoriano). */
export function pascoa(ano: number): Date {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31); // 3=março, 4=abril
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return utc(ano, mes, dia);
}

const utc = (ano: number, mes: number, dia: number) => new Date(Date.UTC(ano, mes - 1, dia));
const somaDias = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
const iso = (d: Date) => d.toISOString().slice(0, 10);

const chaveDe = (d: Date, abr: AbrangenciaFeriado, uf: string | null, mun: string | null) =>
  [iso(d), abr, uf ?? "-", mun ?? "-"].join("|");

/** Feriados nacionais fixos e móveis. */
export function feriadosNacionais(ano: number): FeriadoCalculado[] {
  const p = pascoa(ano);

  const fixos: Array<[number, number, string, string]> = [
    [1, 1, "Confraternização Universal", "Lei Federal nº 662/1949"],
    [4, 21, "Tiradentes", "Lei Federal nº 662/1949"],
    [5, 1, "Dia do Trabalho", "Lei Federal nº 662/1949"],
    [9, 7, "Independência do Brasil", "Lei Federal nº 662/1949"],
    [10, 12, "Nossa Senhora Aparecida", "Lei Federal nº 6.802/1980"],
    [11, 2, "Finados", "Lei Federal nº 662/1949"],
    [11, 15, "Proclamação da República", "Lei Federal nº 662/1949"],
    [11, 20, "Dia Nacional de Zumbi e da Consciência Negra", "Lei Federal nº 14.759/2023"],
    [12, 25, "Natal", "Lei Federal nº 662/1949"],
  ];

  const lista: FeriadoCalculado[] = fixos.map(([mes, dia, nome, norma]) => ({
    chave: chaveDe(utc(ano, mes, dia), "NACIONAL", null, null),
    data: utc(ano, mes, dia),
    nome,
    abrangencia: "NACIONAL",
    tipo: "FERIADO",
    uf: null,
    municipio: null,
    normaLegal: norma,
    movel: false,
  }));

  // Paixão de Cristo: feriado nacional (Lei 9.093/1995, art. 2º)
  lista.push(movelNacional(somaDias(p, -2), "Paixão de Cristo", "Lei Federal nº 9.093/1995", "FERIADO"));

  // Carnaval e quarta de cinzas: ponto facultativo federal, não feriado
  lista.push(movelNacional(somaDias(p, -48), "Carnaval (segunda)", null, "FACULTATIVO"));
  lista.push(movelNacional(somaDias(p, -47), "Carnaval (terça)", null, "FACULTATIVO"));
  lista.push(movelNacional(somaDias(p, -46), "Quarta-feira de Cinzas", null, "FACULTATIVO"));

  return lista;
}

const movelNacional = (
  data: Date,
  nome: string,
  normaLegal: string | null,
  tipo: TipoFeriado
): FeriadoCalculado => ({
  chave: chaveDe(data, "NACIONAL", null, null),
  data,
  nome,
  abrangencia: "NACIONAL",
  tipo,
  uf: null,
  municipio: null,
  normaLegal,
  movel: true,
});

/** Feriados do estado e da cidade de São Paulo. */
export function feriadosSaoPaulo(ano: number): FeriadoCalculado[] {
  const p = pascoa(ano);
  const corpusChristi = somaDias(p, 60);

  return [
    {
      chave: chaveDe(utc(ano, 7, 9), "ESTADUAL", "SP", null),
      data: utc(ano, 7, 9),
      nome: "Revolução Constitucionalista — Data Magna do Estado de São Paulo",
      abrangencia: "ESTADUAL",
      tipo: "FERIADO",
      uf: "SP",
      municipio: null,
      normaLegal: "Lei Estadual nº 9.497/1997",
      movel: false,
    },
    {
      chave: chaveDe(utc(ano, 1, 25), "MUNICIPAL", "SP", "São Paulo"),
      data: utc(ano, 1, 25),
      nome: "Aniversário da Cidade de São Paulo",
      abrangencia: "MUNICIPAL",
      tipo: "FERIADO",
      uf: "SP",
      municipio: "São Paulo",
      normaLegal: "Lei Municipal nº 14.485/2007, art. 10",
      movel: false,
    },
    {
      chave: chaveDe(corpusChristi, "MUNICIPAL", "SP", "São Paulo"),
      data: corpusChristi,
      nome: "Corpus Christi",
      abrangencia: "MUNICIPAL",
      tipo: "FERIADO",
      uf: "SP",
      municipio: "São Paulo",
      normaLegal: "Lei Municipal nº 14.485/2007",
      movel: true,
    },
  ];
}

/** Calendário completo para um intervalo de anos. */
export function calendario(anoInicio: number, anoFim: number): FeriadoCalculado[] {
  const out: FeriadoCalculado[] = [];
  for (let ano = anoInicio; ano <= anoFim; ano++) {
    out.push(...feriadosNacionais(ano), ...feriadosSaoPaulo(ano));
  }
  return out;
}
