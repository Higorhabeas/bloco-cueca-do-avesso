import { Button, Card, Flex, Select, Stack, Text, TextInput } from "@sanity/ui";
import { useEffect, useState } from "react";
import { useClient } from "sanity";

import { apiVersion } from "../env";

interface FotoDoGrupo {
  _id: string;
  legenda: string;
  alt: string | null;
  evento: string | null;
  eventoId: string | null;
}

interface Grupo {
  chave: string;
  legenda: string;
  evento: string;
  fotos: FotoDoGrupo[];
}

const CONSULTA = `*[_type == "foto" && defined(legenda) && legenda != ""]{
  _id,
  legenda,
  "alt": imagem.alt,
  "evento": evento->titulo,
  "eventoId": evento._ref
}`;

/** Um lote é o conjunto de fotos do mesmo evento que compartilham a legenda. */
function agrupar(fotos: FotoDoGrupo[]): Grupo[] {
  const mapa = new Map<string, Grupo>();

  for (const foto of fotos) {
    const chave = `${foto.eventoId ?? "sem-evento"}|${foto.legenda}`;
    const grupo = mapa.get(chave);
    if (grupo) {
      grupo.fotos.push(foto);
    } else {
      mapa.set(chave, {
        chave,
        legenda: foto.legenda,
        evento: foto.evento ?? "(sem evento)",
        fotos: [foto],
      });
    }
  }

  return [...mapa.values()]
    .filter((grupo) => grupo.fotos.length > 1)
    .sort((a, b) => b.fotos.length - a.fotos.length);
}

export function CorrigirLegendas() {
  const client = useClient({ apiVersion });

  const [grupos, setGrupos] = useState<Grupo[] | null>(null);
  const [chave, setChave] = useState("");
  const [nova, setNova] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [feito, setFeito] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    client
      .fetch<FotoDoGrupo[]>(CONSULTA)
      .then((fotos) => setGrupos(agrupar(fotos)))
      .catch(() => setErro("Não consegui carregar as fotos."));
  }, [client]);

  const grupo = grupos?.find((g) => g.chave === chave) ?? null;

  function escolher(novaChave: string) {
    setChave(novaChave);
    setFeito(null);
    setErro(null);
    const alvo = grupos?.find((g) => g.chave === novaChave);
    setNova(alvo?.legenda ?? "");
  }

  async function trocar() {
    if (!grupo) return;

    setSalvando(true);
    setErro(null);

    const texto = nova.trim();
    // Marca o momento: o aviso por e-mail ignora edições feitas aqui, mas só
    // por poucos minutos. Depois disso, mexer na foto volta a avisar.
    const agora = new Date().toISOString();

    try {
      const transacao = client.transaction();

      for (const foto of grupo.fotos) {
        const campos: Record<string, unknown> = {
          legenda: texto,
          loteEditadoEm: agora,
        };
        // Só mexe na descrição de acessibilidade se ela ainda for a do lote.
        // Quem já ajustou a sua à mão não perde o trabalho.
        if (foto.alt === grupo.legenda) {
          campos["imagem.alt"] = texto;
        }
        transacao.patch(foto._id, (patch) => patch.set(campos));
      }

      await transacao.commit();

      setFeito(grupo.fotos.length);
      setChave("");
      setNova("");

      // Relê a lista: os lotes mudaram de nome e podem ter se juntado a outro.
      setGrupos(null);
      setGrupos(agrupar(await client.fetch<FotoDoGrupo[]>(CONSULTA)));
    } catch (falha) {
      setErro(
        falha instanceof Error
          ? `Não deu para trocar: ${falha.message}`
          : "Não deu para trocar a legenda.",
      );
    } finally {
      setSalvando(false);
    }
  }

  const mudou = grupo !== null && nova.trim() !== "" && nova.trim() !== grupo.legenda;

  return (
    <Stack gap={4}>
      <Stack gap={2}>
        <Text size={3} weight="bold">
          Trocar a legenda de um lote inteiro
        </Text>
        <Text size={1} muted>
          Fotos do mesmo evento que hoje têm a mesma legenda contam como um
          lote. Serve para consertar um erro de digitação sem abrir uma por uma.
        </Text>
      </Stack>

      {erro && (
        <Card padding={3} radius={2} tone="critical" border>
          <Text size={1}>{erro}</Text>
        </Card>
      )}

      {feito !== null && (
        <Card padding={3} radius={2} tone="positive" border>
          <Text size={1}>
            Legenda trocada em {feito} {feito === 1 ? "foto" : "fotos"}.
          </Text>
        </Card>
      )}

      <Stack gap={3}>
        <Text size={1} weight="semibold">
          Lote
        </Text>
        <Select
          value={chave}
          disabled={grupos === null}
          onChange={(e) => escolher(e.currentTarget.value)}
        >
          <option value="">
            {grupos === null ? "Carregando…" : "Escolha o lote"}
          </option>
          {(grupos ?? []).map((g) => (
            <option key={g.chave} value={g.chave}>
              {g.fotos.length} fotos — “{g.legenda}” ({g.evento})
            </option>
          ))}
        </Select>
        {grupos?.length === 0 && (
          <Text size={1} muted>
            Não há nenhum grupo de fotos com a legenda repetida.
          </Text>
        )}
      </Stack>

      {grupo && (
        <Stack gap={3}>
          <Text size={1} weight="semibold">
            Nova legenda
          </Text>
          <TextInput
            value={nova}
            onChange={(e) => setNova(e.currentTarget.value)}
          />
          <Text size={1} muted>
            Vai valer para as {grupo.fotos.length} fotos do lote. A descrição
            para leitores de tela acompanha, menos nas fotos onde ela já foi
            ajustada à mão.
          </Text>
        </Stack>
      )}

      <Flex gap={2}>
        <Button
          text={
            grupo
              ? `Trocar nas ${grupo.fotos.length} fotos`
              : "Trocar a legenda"
          }
          tone="primary"
          disabled={!mudou || salvando}
          onClick={trocar}
        />
      </Flex>

      {grupo && !mudou && nova.trim() !== "" && (
        <Text size={1} muted>
          A legenda está igual à atual.
        </Text>
      )}
    </Stack>
  );
}
