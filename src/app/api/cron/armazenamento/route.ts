import { NextResponse, type NextRequest } from "next/server";

import { emailsPermitidos } from "@/lib/painel/acesso";
import {
  medirArmazenamento,
  montarAvisoDeArmazenamento,
} from "@/lib/painel/armazenamento";
import { enviarParaAdministradores } from "@/lib/painel/notificacao";

export const runtime = "nodejs";

/**
 * Conferência diária do espaço ocupado pelas fotos e vídeos. A Vercel chama
 * esta rota pelo agendamento do vercel.json, com GET e o CRON_SECRET no
 * cabeçalho. Só avisa quando o espaço passa do limite escolhido no Studio;
 * estando tudo bem, responde e fica quieta.
 */
export async function GET(request: NextRequest) {
  const segredo = process.env.CRON_SECRET;
  if (!segredo) {
    console.error("[cron] CRON_SECRET não configurado");
    return NextResponse.json(
      { mensagem: "Agendamento não configurado no servidor." },
      { status: 500 },
    );
  }

  if (request.headers.get("authorization") !== `Bearer ${segredo}`) {
    return NextResponse.json({ mensagem: "Não autorizado." }, { status: 401 });
  }

  try {
    const medida = await medirArmazenamento();

    if (!medida.passouDoLimite) {
      return NextResponse.json({
        avisou: false,
        motivo: "dentro do limite",
        usadoGB: Number(medida.usadoGB.toFixed(3)),
        limiteGB: medida.limiteGB,
      });
    }

    const { assunto, texto } = montarAvisoDeArmazenamento(
      medida,
      new URL(request.url).origin,
    );
    const resultado = await enviarParaAdministradores(
      assunto,
      texto,
      await emailsPermitidos(),
    );

    return NextResponse.json({
      ...resultado,
      usadoGB: Number(medida.usadoGB.toFixed(3)),
      limiteGB: medida.limiteGB,
      orfaos: medida.orfaos,
    });
  } catch (erro) {
    console.error("[cron] falha ao conferir o armazenamento", erro);
    return NextResponse.json(
      { mensagem: "Não foi possível conferir o armazenamento." },
      { status: 500 },
    );
  }
}
