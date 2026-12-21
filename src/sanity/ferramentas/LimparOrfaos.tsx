import { Button, Card, Checkbox, Flex, Spinner, Stack, Text } from "@sanity/ui";
import { useCallback, useEffect, useState } from "react";
import { useClient } from "sanity";

import { apiVersion } from "../env";

interface Orfao {
  _id: string;
  nome: string | null;
  size: number;
  _createdAt: string;
  url: string;
}

interface Falha {
  nome: string;
  motivo: string;
}

const CONSULTA = `*[_type in ["sanity.imageAsset", "sanity.fileAsset"]
  && !defined(*[references(^._id)][0])]|order(size desc){
  _id,
  "nome": originalFilename,
  size,
  _createdAt,
  url
}`;

function formatarTamanho(bytes: number) {
  const emMega = bytes / 1024 ** 2;
  if (emMega >= 1024) {
    return `${(emMega / 1024).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} GB`;
  }
  return `${emMega.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MB`;
}

function formatarData(iso: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(iso));
}

export function LimparOrfaos() {
  const client = useClient({ apiVersion });

  const [orfaos, setOrfaos] = useState<Orfao[] | null>(null);
  const [escolhidos, setEscolhidos] = useState<Set<string>>(new Set());
  const [confirmando, setConfirmando] = useState(false);
  const [apagando, setApagando] = useState(false);
  const [apagados, setApagados] = useState<number | null>(null);
  const [falhas, setFalhas] = useState<Falha[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    client
      .fetch<Orfao[]>(CONSULTA)
      .then(setOrfaos)
      .catch(() => setErro("Não consegui carregar a lista de arquivos."));
  }, [client]);

  const alternar = useCallback((id: string) => {
    setEscolhidos((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
    setConfirmando(false);
  }, []);

  const selecionados = (orfaos ?? []).filter((o) => escolhidos.has(o._id));
  const bytesEscolhidos = selecionados.reduce((soma, o) => soma + o.size, 0);

  async function apagar() {
    setApagando(true);
    setErro(null);

    const problemas: Falha[] = [];
    let contados = 0;

    for (const orfao of selecionados) {
      try {
        // Confere de novo, agora: alguém pode ter usado este arquivo entre a
        // abertura da tela e o clique. Apagar o que está em uso quebraria a página.
        const usos = await client.fetch<number>(
          `count(*[references($id)])`,
          { id: orfao._id },
        );

        if (usos > 0) {
          problemas.push({
            nome: orfao.nome ?? orfao._id,
            motivo: "passou a ser usado no site; não foi apagado",
          });
          continue;
        }

        await client.delete(orfao._id);
        contados += 1;
      } catch (falha) {
        problemas.push({
          nome: orfao.nome ?? orfao._id,
          motivo: falha instanceof Error ? falha.message : "erro desconhecido",
        });
      }
    }

    setFalhas(problemas);
    setApagados(contados);
    setEscolhidos(new Set());
    setConfirmando(false);
    setApagando(false);

    try {
      setOrfaos(await client.fetch<Orfao[]>(CONSULTA));
    } catch {
      setErro("Apaguei, mas não consegui recarregar a lista.");
    }
  }

  if (erro && !orfaos) {
    return (
      <Card padding={3} radius={2} tone="critical" border>
        <Text size={1}>{erro}</Text>
      </Card>
    );
  }

  if (!orfaos) {
    return (
      <Flex align="center" gap={3}>
        <Spinner muted />
        <Text size={1} muted>
          Procurando arquivos sem uso…
        </Text>
      </Flex>
    );
  }

  const totalBytes = orfaos.reduce((soma, o) => soma + o.size, 0);

  return (
    <Stack gap={4}>
      <Stack gap={2}>
        <Text size={3} weight="bold">
          Arquivos sem uso
        </Text>
        <Text size={1} muted>
          Imagens que continuam guardadas mas não aparecem em nenhuma página.
          Costumam sobrar quando um recado ou uma foto é apagado: o conteúdo
          vai embora e o arquivo fica. Ocupam espaço à toa.
        </Text>
      </Stack>

      {erro && (
        <Card padding={3} radius={2} tone="critical" border>
          <Text size={1}>{erro}</Text>
        </Card>
      )}

      {apagados !== null && (
        <Card padding={3} radius={2} tone="positive" border>
          <Text size={1}>
            {apagados} {apagados === 1 ? "arquivo apagado" : "arquivos apagados"}.
          </Text>
        </Card>
      )}

      {falhas.length > 0 && (
        <Card padding={3} radius={2} tone="caution" border>
          <Stack gap={3}>
            <Text size={1} weight="semibold">
              Estes ficaram:
            </Text>
            {falhas.map((falha) => (
              <Text key={falha.nome} size={1}>
                {falha.nome} — {falha.motivo}
              </Text>
            ))}
          </Stack>
        </Card>
      )}

      {orfaos.length === 0 ? (
        <Card padding={4} radius={2} tone="positive" border>
          <Text size={1} align="center">
            Nenhum arquivo sobrando. Está tudo limpo.
          </Text>
        </Card>
      ) : (
        <>
          <Flex align="center" justify="space-between" gap={3} wrap="wrap">
            <Text size={1} weight="semibold">
              {orfaos.length} {orfaos.length === 1 ? "arquivo" : "arquivos"} ·{" "}
              {formatarTamanho(totalBytes)}
            </Text>
            <Flex gap={2}>
              <Button
                text="Marcar todos"
                mode="bleed"
                disabled={apagando}
                onClick={() => {
                  setEscolhidos(new Set(orfaos.map((o) => o._id)));
                  setConfirmando(false);
                }}
              />
              <Button
                text="Desmarcar"
                mode="bleed"
                disabled={apagando || escolhidos.size === 0}
                onClick={() => {
                  setEscolhidos(new Set());
                  setConfirmando(false);
                }}
              />
            </Flex>
          </Flex>

          <Stack gap={2}>
            {orfaos.map((orfao) => (
              <Card key={orfao._id} padding={3} radius={2} border>
                <Flex align="center" gap={3}>
                  <Checkbox
                    checked={escolhidos.has(orfao._id)}
                    disabled={apagando}
                    onChange={() => alternar(orfao._id)}
                  />

                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`${orfao.url}?w=96&h=96&fit=crop&auto=format`}
                    alt=""
                    width={48}
                    height={48}
                    style={{
                      width: 48,
                      height: 48,
                      objectFit: "cover",
                      borderRadius: 4,
                      flexShrink: 0,
                      background: "#eee",
                    }}
                  />

                  <Stack gap={2} flex={1}>
                    <Text size={1} weight="semibold" textOverflow="ellipsis">
                      {orfao.nome ?? "(sem nome)"}
                    </Text>
                    <Text size={1} muted>
                      {formatarTamanho(orfao.size)} · enviado em{" "}
                      {formatarData(orfao._createdAt)}
                    </Text>
                  </Stack>

                  <a
                    href={orfao.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ flexShrink: 0 }}
                  >
                    <Text size={1}>Ver</Text>
                  </a>
                </Flex>
              </Card>
            ))}
          </Stack>

          {confirmando ? (
            <Card padding={3} radius={2} tone="critical" border>
              <Stack gap={3}>
                <Text size={1} weight="semibold">
                  Apagar {selecionados.length}{" "}
                  {selecionados.length === 1 ? "arquivo" : "arquivos"} (
                  {formatarTamanho(bytesEscolhidos)})?
                </Text>
                <Text size={1}>
                  Não tem como desfazer. Se algum desses endereços já foi
                  compartilhado por fora do site, o link para de funcionar.
                </Text>
                <Flex gap={2}>
                  <Button
                    text={apagando ? "Apagando…" : "Sim, apagar"}
                    tone="critical"
                    disabled={apagando}
                    onClick={apagar}
                  />
                  <Button
                    text="Cancelar"
                    mode="bleed"
                    disabled={apagando}
                    onClick={() => setConfirmando(false)}
                  />
                </Flex>
              </Stack>
            </Card>
          ) : (
            <Flex gap={2}>
              <Button
                text={
                  escolhidos.size > 0
                    ? `Apagar ${escolhidos.size} ${escolhidos.size === 1 ? "arquivo" : "arquivos"}`
                    : "Apagar escolhidos"
                }
                tone="critical"
                disabled={escolhidos.size === 0 || apagando}
                onClick={() => {
                  setApagados(null);
                  setFalhas([]);
                  setConfirmando(true);
                }}
              />
            </Flex>
          )}
        </>
      )}
    </Stack>
  );
}
