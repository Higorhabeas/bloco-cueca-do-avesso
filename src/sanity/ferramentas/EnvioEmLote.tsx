import { Icon } from "@sanity/icons";
import {
  Button,
  Card,
  Flex,
  Select,
  Spinner,
  Stack,
  Text,
  TextInput,
} from "@sanity/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { useClient } from "sanity";

import { apiVersion } from "../env";

interface EventoOpcao {
  _id: string;
  titulo: string;
}

interface Falha {
  nome: string;
  motivo: string;
}

type Etapa = "escolhendo" | "enviando" | "concluido";

/**
 * O @sanity/icons v5 não exporta mais nomes como `ImagesIcon` — só sobraram na
 * tipagem. O jeito que funciona de verdade é o símbolo.
 */
export function IconeEnvioEmLote() {
  return <Icon symbol="images" />;
}

/** Nome e tamanho bastam para reconhecer a mesma foto escolhida duas vezes. */
function identidade(arquivo: File) {
  return `${arquivo.name}:${arquivo.size}`;
}

/**
 * Lê uma pasta solta na área de arrastar. O navegador entrega uma árvore, não
 * uma lista de arquivos, então é preciso descer nela.
 */
async function arquivosDaArvore(item: FileSystemEntry): Promise<File[]> {
  if (item.isFile) {
    const arquivo = await new Promise<File | null>((resolver) =>
      (item as FileSystemFileEntry).file(resolver, () => resolver(null)),
    );
    return arquivo ? [arquivo] : [];
  }

  if (!item.isDirectory) return [];

  const leitor = (item as FileSystemDirectoryEntry).createReader();
  const filhos: FileSystemEntry[] = [];

  // readEntries devolve no máximo 100 por vez: precisa insistir até vir vazio.
  for (;;) {
    const lote = await new Promise<FileSystemEntry[]>((resolver) =>
      leitor.readEntries(resolver, () => resolver([])),
    );
    if (lote.length === 0) break;
    filhos.push(...lote);
  }

  const listas = await Promise.all(filhos.map(arquivosDaArvore));
  return listas.flat();
}

export function EnvioEmLote() {
  const client = useClient({ apiVersion });

  const [eventos, setEventos] = useState<EventoOpcao[] | null>(null);
  const [eventoId, setEventoId] = useState("");
  const [descricao, setDescricao] = useState("");
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [ignorados, setIgnorados] = useState(0);
  const [arrastando, setArrastando] = useState(false);

  const [etapa, setEtapa] = useState<Etapa>("escolhendo");
  const [feitos, setFeitos] = useState(0);
  const [falhas, setFalhas] = useState<Falha[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  const campoFotos = useRef<HTMLInputElement>(null);
  const campoPasta = useRef<HTMLInputElement>(null);

  // webkitdirectory não existe na tipagem do React; só dá para ligar no elemento.
  useEffect(() => {
    const campo = campoPasta.current;
    if (!campo) return;
    campo.setAttribute("webkitdirectory", "");
    campo.setAttribute("directory", "");
  }, []);

  useEffect(() => {
    client
      .fetch<EventoOpcao[]>(`*[_type == "evento"]|order(data desc){_id, titulo}`)
      .then(setEventos)
      .catch(() => setErro("Não consegui carregar a lista de eventos."));
  }, [client]);

  // Fechar a aba no meio do envio deixaria fotos pela metade.
  useEffect(() => {
    if (etapa !== "enviando") return;
    const segurar = (evento: BeforeUnloadEvent) => evento.preventDefault();
    window.addEventListener("beforeunload", segurar);
    return () => window.removeEventListener("beforeunload", segurar);
  }, [etapa]);

  const adicionar = useCallback((chegando: File[]) => {
    // Uma pasta vem com de tudo: .DS_Store, Thumbs.db, vídeo, PDF.
    const imagens = chegando.filter((a) => a.type.startsWith("image/"));
    setIgnorados((antes) => antes + (chegando.length - imagens.length));

    setArquivos((atual) => {
      const jaTem = new Set(atual.map(identidade));
      return [...atual, ...imagens.filter((a) => !jaTem.has(identidade(a)))];
    });
  }, []);

  async function aoSoltar(evento: React.DragEvent) {
    evento.preventDefault();
    setArrastando(false);

    const itens = Array.from(evento.dataTransfer.items)
      .map((i) => i.webkitGetAsEntry?.())
      .filter((i): i is FileSystemEntry => Boolean(i));

    if (itens.length > 0) {
      const listas = await Promise.all(itens.map(arquivosDaArvore));
      adicionar(listas.flat());
      return;
    }

    adicionar(Array.from(evento.dataTransfer.files));
  }

  async function enviar() {
    setEtapa("enviando");
    setFeitos(0);
    setErro(null);

    const texto = descricao.trim();
    const problemas: Falha[] = [];

    // Uma de cada vez: o progresso fica honesto e não afoga a conexão de quem
    // estiver enviando trinta fotos de celular.
    for (const arquivo of arquivos) {
      try {
        const asset = await client.assets.upload("image", arquivo, {
          filename: arquivo.name,
        });

        await client.create({
          _type: "foto",
          imagem: {
            _type: "image",
            asset: { _type: "reference", _ref: asset._id },
            ...(texto ? { alt: texto } : {}),
          },
          ...(texto ? { legenda: texto } : {}),
          evento: { _type: "reference", _ref: eventoId },
          // Sem isto, uma pasta com trinta fotos vira trinta e-mails para cada
          // administrador. O webhook olha esta marca e cala a boca na criação.
          enviadoEmLote: true,
        });
      } catch (falha) {
        problemas.push({
          nome: arquivo.name,
          motivo: falha instanceof Error ? falha.message : "erro desconhecido",
        });
      } finally {
        setFeitos((n) => n + 1);
      }
    }

    setFalhas(problemas);
    setEtapa("concluido");
  }

  function recomecar() {
    setArquivos([]);
    setIgnorados(0);
    setFeitos(0);
    setFalhas([]);
    setEtapa("escolhendo");
  }

  const prontoParaEnviar = arquivos.length > 0 && eventoId !== "";
  const enviadas = feitos - falhas.length;

  if (etapa === "concluido") {
    return (
      <Card padding={4}>
        <Stack gap={4}>
          <Text size={3} weight="bold">
            {falhas.length === 0
              ? `${arquivos.length} ${arquivos.length === 1 ? "foto enviada" : "fotos enviadas"}`
              : `${arquivos.length - falhas.length} de ${arquivos.length} fotos enviadas`}
          </Text>

          <Text size={1} muted>
            Elas já estão na lista de Fotos, cada uma no seu próprio registro.
            Para trocar a legenda de alguma, é só abrir e editar normalmente.
          </Text>

          {falhas.length > 0 && (
            <Card padding={3} radius={2} tone="critical" border>
              <Stack gap={3}>
                <Text size={1} weight="semibold">
                  Estas não subiram:
                </Text>
                {falhas.map((falha) => (
                  <Text key={falha.nome} size={1}>
                    {falha.nome} — {falha.motivo}
                  </Text>
                ))}
                <Text size={1} muted>
                  As outras foram salvas. Dá para tentar estas de novo sozinhas.
                </Text>
              </Stack>
            </Card>
          )}

          <Flex gap={2}>
            <Button text="Enviar outro lote" tone="primary" onClick={recomecar} />
          </Flex>
        </Stack>
      </Card>
    );
  }

  if (etapa === "enviando") {
    return (
      <Card padding={4}>
        <Stack gap={4}>
          <Flex align="center" gap={3}>
            <Spinner muted />
            <Text size={3} weight="bold">
              Enviando {feitos} de {arquivos.length}…
            </Text>
          </Flex>

          <Card padding={1} radius={2} tone="transparent" border>
            <div
              style={{
                height: 8,
                borderRadius: 4,
                background: "var(--card-focus-ring-color, #2276fc)",
                width: `${arquivos.length ? (feitos / arquivos.length) * 100 : 0}%`,
                transition: "width 200ms",
              }}
            />
          </Card>

          <Text size={1} muted>
            Não feche esta aba até terminar. {enviadas > 0 && `${enviadas} já salvas.`}
          </Text>
        </Stack>
      </Card>
    );
  }

  return (
    <Card padding={4}>
      <Stack gap={4}>
        <Stack gap={2}>
          <Text size={3} weight="bold">
            Enviar várias fotos de uma vez
          </Text>
          <Text size={1} muted>
            Escolha a pasta ou as fotos, diga a que evento pertencem e dê uma
            descrição que valha para todas. Cada foto vira um registro próprio,
            que você pode editar depois, uma por uma.
          </Text>
        </Stack>

        {erro && (
          <Card padding={3} radius={2} tone="critical" border>
            <Text size={1}>{erro}</Text>
          </Card>
        )}

        <Stack gap={3}>
          <Text size={1} weight="semibold">
            Evento
          </Text>
          <Select
            value={eventoId}
            onChange={(e) => setEventoId(e.currentTarget.value)}
            disabled={eventos === null}
          >
            <option value="">
              {eventos === null ? "Carregando…" : "Escolha o evento"}
            </option>
            {(eventos ?? []).map((evento) => (
              <option key={evento._id} value={evento._id}>
                {evento.titulo}
              </option>
            ))}
          </Select>
          {eventos?.length === 0 && (
            <Text size={1} muted>
              Nenhum evento cadastrado ainda. Crie o evento primeiro, em Eventos.
            </Text>
          )}
        </Stack>

        <Stack gap={3}>
          <Text size={1} weight="semibold">
            Descrição de todas as fotos
          </Text>
          <TextInput
            value={descricao}
            placeholder="Ex.: Evento em Citrolândia 2027"
            onChange={(e) => setDescricao(e.currentTarget.value)}
          />
          <Text size={1} muted>
            Vale como legenda e como descrição para leitores de tela. Depois dá
            para ajustar foto a foto.
          </Text>
        </Stack>

        <Card
          padding={4}
          radius={2}
          tone={arrastando ? "primary" : "transparent"}
          border
          style={{ borderStyle: "dashed" }}
          onDragOver={(e) => {
            e.preventDefault();
            setArrastando(true);
          }}
          onDragLeave={() => setArrastando(false)}
          onDrop={aoSoltar}
        >
          <Stack gap={3}>
            <Text size={1} align="center" muted>
              Arraste aqui uma pasta ou as fotos — ou use os botões abaixo.
            </Text>
            <Flex gap={2} justify="center" wrap="wrap">
              <Button
                text="Escolher uma pasta"
                mode="ghost"
                onClick={() => campoPasta.current?.click()}
              />
              <Button
                text="Escolher fotos soltas"
                mode="ghost"
                onClick={() => campoFotos.current?.click()}
              />
            </Flex>
          </Stack>
        </Card>

        <input
          ref={campoPasta}
          type="file"
          multiple
          accept="image/*"
          hidden
          onChange={(e) => {
            adicionar(Array.from(e.currentTarget.files ?? []));
            e.currentTarget.value = "";
          }}
        />
        <input
          ref={campoFotos}
          type="file"
          multiple
          accept="image/*"
          hidden
          onChange={(e) => {
            adicionar(Array.from(e.currentTarget.files ?? []));
            e.currentTarget.value = "";
          }}
        />

        {arquivos.length > 0 && (
          <Card padding={3} radius={2} tone="transparent" border>
            <Stack gap={3}>
              <Flex align="center" justify="space-between" gap={3}>
                <Text size={1} weight="semibold">
                  {arquivos.length}{" "}
                  {arquivos.length === 1 ? "foto escolhida" : "fotos escolhidas"}
                </Text>
                <Button
                  text="Limpar"
                  mode="bleed"
                  tone="critical"
                  onClick={() => {
                    setArquivos([]);
                    setIgnorados(0);
                  }}
                />
              </Flex>
              {ignorados > 0 && (
                <Text size={1} muted>
                  {ignorados} {ignorados === 1 ? "arquivo ignorado" : "arquivos ignorados"} por
                  não {ignorados === 1 ? "ser imagem" : "serem imagens"}.
                </Text>
              )}
            </Stack>
          </Card>
        )}

        <Flex gap={2}>
          <Button
            text={
              arquivos.length > 0
                ? `Enviar ${arquivos.length} ${arquivos.length === 1 ? "foto" : "fotos"}`
                : "Enviar"
            }
            tone="primary"
            disabled={!prontoParaEnviar}
            onClick={enviar}
          />
        </Flex>

        {arquivos.length > 0 && eventoId === "" && (
          <Text size={1} muted>
            Falta escolher o evento.
          </Text>
        )}
      </Stack>
    </Card>
  );
}
