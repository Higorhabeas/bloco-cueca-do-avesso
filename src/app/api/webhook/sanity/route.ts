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
 * Quanto tempo depois de uma troca de legenda em lote as edições ainda contam
 * como parte dela. Curto de propósito: a marca fica gravada na foto, e sem
 * prazo de validade ela silenciaria para sempre as edições feitas à mão.
 */
const JANELA_DO_LOTE_MS = 2 * 60 * 1000;

/**
 * Mexer em fotos em lote não avisa ninguém. Uma pasta com trinta fotos viraria
 * trinta e-mails para cada administrador, e quem fez a operação já sabe.
 *
 * As marcas são lidas do documento em vez de virem na projeção do webhook, para
 * não obrigar a reconfigurar o webhook no painel do Sanity.
 *
 * Mexer na foto à mão continua avisando: a marca de criação só vale na criação,
 * e a de edição expira em poucos minutos.
 */
async function ehMexidaEmLote(mudanca: MudancaDeConteudo, id: string) {
  if (mudanca.tipo !== "foto") return false;
  if (mudanca.operacao !== "criacao" && mudanca.operacao !== "edicao") {
    return false;
  }

  try {
    const marcas = await clienteSemCache.fetch<{
      enviadoEmLote?: boolean;
      loteEditadoEm?: string;
    } | null>(`*[_id == $id][0]{enviadoEmLote, loteEditadoEm}`, { id });

    if (mudanca.operacao === "criacao") {
      return marcas?.enviadoEmLote === true;
    }

    if (!marcas?.loteEditadoEm) return false;
    const idade = Date.now() - new Date(marcas.loteEditadoEm).getTime();
    return idade >= 0 && idade < JANELA_DO_LOTE_MS;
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

  // Os tipos do próprio Sanity — sanity.imageAsset e companhia — são o
  // encanamento por trás das imagens, não conteúdo. Limpar sete arquivos sem
  // uso viraria sete e-mails anunciando "sanity.imageAsset excluído".
  if (tipo.startsWith("sanity.")) return null;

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

  if (await ehMexidaEmLote(mudanca, corpo.id ?? corpo._id ?? "")) {
    return NextResponse.json({ ignorado: true, motivo: "foto mexida em lote" });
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
