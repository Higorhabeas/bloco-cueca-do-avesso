import { isValidSignature } from "@sanity/webhook";
import { createClient } from "next-sanity";
import { NextResponse, type NextRequest } from "next/server";

import { emailsPermitidos } from "@/lib/painel/acesso";
import { emailDeQuemAlterou } from "@/lib/painel/autorDaMudanca";
import { convidarNovosAdministradores } from "@/lib/painel/convites";
import {
  type MudancaDeConteudo,
  type Operacao,
  avisarAdministradores,
} from "@/lib/painel/notificacao";
import { apiVersion, dataset, projectId } from "@/sanity/env";

export const runtime = "nodejs";

const CABECALHO_ASSINATURA = "sanity-webhook-signature";

// Sem cache: o documento acabou de nascer e o CDN pode não tê-lo ainda.
const clienteSemCache = createClient({
  projectId,
  dataset,
  apiVersion,
  useCdn: false,
});

/**
 * Fotos enviadas pela ferramenta de envio em lote não avisam ninguém ao nascer:
 * uma pasta com trinta fotos viraria trinta e-mails para cada administrador.
 *
 * A marca é lida do documento em vez de vir na projeção do webhook, para não
 * obrigar a reconfigurar o webhook no painel do Sanity. Só vale na criação —
 * editar a foto depois avisa normalmente.
 */
async function ehFotoDeLote(mudanca: MudancaDeConteudo, id: string) {
  if (mudanca.tipo !== "foto" || mudanca.operacao !== "criacao") return false;

  try {
    const marca = await clienteSemCache.fetch<boolean | null>(
      `*[_id == $id][0].enviadoEmLote`,
      { id },
    );
    return marca === true;
  } catch (erro) {
    // Na dúvida, avisa: perder um aviso é pior que mandar um a mais.
    console.error("[webhook] não consegui conferir se a foto veio de um lote", erro);
    return false;
  }
}

interface CorpoDoWebhook {
  operacao?: string;
  id?: string;
  tipo?: string;
  titulo?: string;
  slug?: string;
  /** ID de quem alterou, vindo de `identity()` na projeção do webhook. */
  autor?: string;
  // Campos do documento cru, caso o webhook seja criado sem projeção.
  _id?: string;
  _type?: string;
  nome?: string;
}

function normalizar(corpo: CorpoDoWebhook): MudancaDeConteudo | null {
  const id = corpo.id ?? corpo._id;
  const tipo = corpo.tipo ?? corpo._type;
  if (!id || !tipo) return null;

  // Rascunhos são salvos a cada tecla digitada: avisar sobre eles inundaria as caixas.
  if (id.startsWith("drafts.")) return null;

  const operacoes: Operacao[] = ["criacao", "edicao", "exclusao"];
  const operacao = operacoes.includes(corpo.operacao as Operacao)
    ? (corpo.operacao as Operacao)
    : "edicao";

  return {
    operacao,
    tipo,
    titulo: (corpo.titulo ?? corpo.nome)?.trim() || "(sem título)",
    slug: corpo.slug,
  };
}

export async function POST(request: NextRequest) {
  const segredo = process.env.SANITY_WEBHOOK_SECRET;
  if (!segredo) {
    console.error("[webhook] SANITY_WEBHOOK_SECRET não configurado");
    return NextResponse.json(
      { mensagem: "Webhook não configurado no servidor." },
      { status: 500 },
    );
  }

  // O corpo precisa ser verificado como texto cru: reserializar o JSON muda
  // a formatação e a assinatura deixa de bater.
  const corpoCru = await request.text();
  const assinatura = request.headers.get(CABECALHO_ASSINATURA);

  if (!assinatura || !(await isValidSignature(corpoCru, assinatura, segredo))) {
    return NextResponse.json({ mensagem: "Assinatura inválida." }, { status: 401 });
  }

  let corpo: CorpoDoWebhook;
  let mudanca: MudancaDeConteudo | null;
  try {
    corpo = JSON.parse(corpoCru) as CorpoDoWebhook;
    mudanca = normalizar(corpo);
  } catch {
    return NextResponse.json({ mensagem: "Corpo inválido." }, { status: 400 });
  }

  if (!mudanca) {
    // Rascunho ou payload sem identificação: nada a avisar, mas não é erro.
    return NextResponse.json({ ignorado: true });
  }

  if (await ehFotoDeLote(mudanca, corpo.id ?? corpo._id ?? "")) {
    return NextResponse.json({ ignorado: true, motivo: "foto enviada em lote" });
  }

  // Mexer na lista de administradores convida quem ainda não é membro do
  // projeto, para que tudo seja gerenciado pelo Studio.
  let convidados: string[] = [];
  if (mudanca.tipo === "configuracoesGerais") {
    try {
      convidados = (await convidarNovosAdministradores()).convidados;
    } catch (erro) {
      console.error("[webhook] falha ao convidar administradores", erro);
    }
  }

  try {
    // Quem fez a alteração não precisa ser avisado dela.
    const autor = await emailDeQuemAlterou(corpo.autor);
    const destinatarios = (await emailsPermitidos()).filter(
      (email) => email !== autor,
    );

    const resultado = await avisarAdministradores(
      mudanca,
      new URL(request.url).origin,
      destinatarios,
    );
    return NextResponse.json({
      ...resultado,
      autorExcluido: Boolean(autor),
      ...(convidados.length > 0 ? { convidados } : {}),
    });
  } catch (erro) {
    console.error("[webhook] falha ao avisar administradores", erro);
    return NextResponse.json(
      { mensagem: "Não foi possível enviar o aviso." },
      { status: 500 },
    );
  }
}
