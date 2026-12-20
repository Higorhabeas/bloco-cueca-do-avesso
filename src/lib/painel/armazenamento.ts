import { createClient } from "next-sanity";

import { apiVersion, dataset, projectId } from "@/sanity/env";

/** Teto do plano gratuito do Sanity, em GB. Só serve para mostrar a proporção. */
export const LIMITE_DO_PLANO_GRATUITO_GB = 5;

/** Usado quando ninguém escolheu um limite nas Configurações Gerais. */
export const AVISO_PADRAO_GB = 4;

const BYTES_POR_GB = 1024 ** 3;

const clienteSemCache = createClient({
  projectId,
  dataset,
  apiVersion,
  useCdn: false,
});

/**
 * Soma o tamanho dos arquivos originais guardados no dataset. Não existe
 * endpoint oficial de consumo no Sanity — foi procurado e devolve 404 —, mas é
 * justamente isso que ocupa espaço: as versões redimensionadas são geradas na
 * hora e vivem no CDN, não na cota.
 */
const CONSULTA = `{
  "bytes": math::sum(*[_type in ["sanity.imageAsset", "sanity.fileAsset"]].size),
  "arquivos": count(*[_type in ["sanity.imageAsset", "sanity.fileAsset"]]),
  "bytesOrfaos": math::sum(*[_type in ["sanity.imageAsset", "sanity.fileAsset"] && !defined(*[references(^._id)][0])].size),
  "orfaos": count(*[_type in ["sanity.imageAsset", "sanity.fileAsset"] && !defined(*[references(^._id)][0])]),
  "limiteGB": *[_id == "configuracoesGerais"][0].limiteAvisoArmazenamentoGB
}`;

export interface Armazenamento {
  bytes: number;
  arquivos: number;
  bytesOrfaos: number;
  orfaos: number;
  /** A partir de quantos GB o aviso dispara. */
  limiteGB: number;
  usadoGB: number;
  passouDoLimite: boolean;
  /** Quanto do plano gratuito já foi usado, de 0 a 100. */
  porcentagemDoPlano: number;
}

/** Em português o separador decimal é a vírgula, não o ponto. */
function numero(valor: number, casas: number): string {
  return valor.toLocaleString("pt-BR", {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  });
}

export function formatarTamanho(bytes: number): string {
  if (bytes >= BYTES_POR_GB) return `${numero(bytes / BYTES_POR_GB, 2)} GB`;
  return `${numero(bytes / 1024 ** 2, 1)} MB`;
}

/** O limite é escolhido à mão, então pode ser inteiro ou quebrado. */
function formatarLimite(gb: number): string {
  return Number.isInteger(gb) ? String(gb) : numero(gb, 1);
}

export async function medirArmazenamento(): Promise<Armazenamento> {
  const bruto = await clienteSemCache.fetch<{
    bytes: number | null;
    arquivos: number | null;
    bytesOrfaos: number | null;
    orfaos: number | null;
    limiteGB: number | null;
  }>(CONSULTA);

  const bytes = bruto.bytes ?? 0;
  const limiteGB = bruto.limiteGB ?? AVISO_PADRAO_GB;
  const usadoGB = bytes / BYTES_POR_GB;

  return {
    bytes,
    arquivos: bruto.arquivos ?? 0,
    bytesOrfaos: bruto.bytesOrfaos ?? 0,
    orfaos: bruto.orfaos ?? 0,
    limiteGB,
    usadoGB,
    passouDoLimite: usadoGB >= limiteGB,
    porcentagemDoPlano: Math.min(
      100,
      (usadoGB / LIMITE_DO_PLANO_GRATUITO_GB) * 100,
    ),
  };
}

export function montarAvisoDeArmazenamento(medida: Armazenamento, site: string) {
  const usado = formatarTamanho(medida.bytes);

  const linhas = [
    `As fotos e vídeos do site já ocupam ${usado}.`,
    "",
    `Isso passou do limite de ${formatarLimite(medida.limiteGB)} GB que vocês escolheram para ser avisados.`,
    `O plano gratuito do Sanity vai até ${LIMITE_DO_PLANO_GRATUITO_GB} GB, então resta ` +
      `${formatarTamanho(LIMITE_DO_PLANO_GRATUITO_GB * BYTES_POR_GB - medida.bytes)}.`,
    "",
    `São ${medida.arquivos} arquivos guardados no total.`,
  ];

  if (medida.orfaos > 0) {
    linhas.push(
      "",
      `Destes, ${medida.orfaos} não estão sendo usados por nenhuma página ` +
        `e ocupam ${formatarTamanho(medida.bytesOrfaos)}. Normalmente são ` +
        "sobras de conteúdo que já foi apagado — é o espaço mais fácil de recuperar.",
    );
  }

  linhas.push(
    "",
    "O que dá para fazer:",
    "- Apagar fotos e vídeos antigos que não fazem mais falta",
    "- Trocar vídeos pesados por links do YouTube",
    "- Se o espaço for mesmo necessário, avaliar um plano pago do Sanity",
    "",
    `Para mudar a partir de quanto este aviso chega, é em Configurações Gerais: ${site}/studio`,
    "",
    "Este aviso se repete uma vez por dia enquanto o espaço continuar acima do limite.",
  );

  return {
    assunto: `Atenção: o site já usa ${usado} de armazenamento`,
    texto: linhas.join("\n"),
  };
}
