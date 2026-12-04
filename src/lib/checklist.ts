/**
 * Checklist de conferência do dimensionamento, respondido a cada jornada.
 *
 * É versionado porque as respostas ficam gravadas em Trip.checklist e viram
 * prova em auditoria. Sem a versão, mudar o texto de uma pergunta tornaria
 * ilegível todo "sim" respondido antes da mudança: ninguém saberia a que o
 * motorista respondeu sim.
 */
export const CHECKLIST_VERSAO = "2026-12-1";

export type ItemChecklist = {
  id: string;
  pergunta: string;
  /** Item obrigatório: resposta negativa impede a validação da jornada. */
  obrigatorio: boolean;
  ajuda?: string;
};

export const CHECKLIST: ItemChecklist[] = [
  {
    id: "implemento_confere",
    pergunta: "O implemento acoplado é o mesmo da configuração salva?",
    obrigatorio: true,
    ajuda:
      "Trocar de carreta sem trocar a configuração é a falha mais comum — e a rota sai com a medida da carreta errada.",
  },
  {
    id: "altura_conferida",
    pergunta: "A altura do conjunto carregado foi conferida hoje?",
    obrigatorio: true,
    ajuda: "Suspensão, pneu e calçamento da carga mudam a altura entre uma jornada e outra.",
  },
  {
    id: "carga_sem_saliencia_oculta",
    pergunta: "A carga está dentro do gabarito declarado, sem saliência não informada?",
    obrigatorio: true,
    ajuda: "Qualquer parte da carga acima ou além do implemento tem que estar no campo de saliência.",
  },
  {
    id: "carga_amarrada",
    pergunta: "A carga está amarrada e não se desloca em frenagem?",
    obrigatorio: true,
  },
  {
    id: "sem_avaria_dimensional",
    pergunta: "Sem avaria que altere a dimensão (suspensão, pneu, estrutura)?",
    obrigatorio: true,
  },
  {
    id: "documentos",
    pergunta: "CNH e documentação do conjunto em dia?",
    obrigatorio: false,
    ajuda: "Não bloqueia o cálculo da rota, mas fica registrado na viagem.",
  },
];

export type RespostasChecklist = Record<string, boolean | string>;

/** Itens obrigatórios não marcados. Vazio = jornada pode ser validada. */
export function pendenciasChecklist(respostas: RespostasChecklist): string[] {
  return CHECKLIST.filter((i) => i.obrigatorio && respostas[i.id] !== true).map(
    (i) => i.pergunta
  );
}
