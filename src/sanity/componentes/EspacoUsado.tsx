import { Card, Flex, Spinner, Stack, Text } from "@sanity/ui";
import { useEffect, useState } from "react";
import { useClient } from "sanity";

import { apiVersion } from "../env";

const LIMITE_DO_PLANO_GB = 5;
const BYTES_POR_GB = 1024 ** 3;

const CONSULTA = `{
  "bytes": math::sum(*[_type in ["sanity.imageAsset", "sanity.fileAsset"]].size),
  "arquivos": count(*[_type in ["sanity.imageAsset", "sanity.fileAsset"]]),
  "bytesOrfaos": math::sum(*[_type in ["sanity.imageAsset", "sanity.fileAsset"] && !defined(*[references(^._id)][0])].size),
  "orfaos": count(*[_type in ["sanity.imageAsset", "sanity.fileAsset"] && !defined(*[references(^._id)][0])])
}`;

interface Medida {
  bytes: number | null;
  arquivos: number | null;
  bytesOrfaos: number | null;
  orfaos: number | null;
}

/** Em português o separador decimal é a vírgula, não o ponto. */
function formatar(bytes: number) {
  const [valor, unidade] =
    bytes >= BYTES_POR_GB
      ? [bytes / BYTES_POR_GB, "GB"]
      : [bytes / 1024 ** 2, "MB"];
  const casas = unidade === "GB" ? 2 : 1;
  return `${valor.toLocaleString("pt-BR", {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  })} ${unidade}`;
}

export function EspacoUsado() {
  const client = useClient({ apiVersion });
  const [medida, setMedida] = useState<Medida | null>(null);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    let ativo = true;

    client
      .fetch<Medida>(CONSULTA)
      .then((dados) => {
        if (ativo) setMedida(dados);
      })
      .catch(() => {
        if (ativo) setErro(true);
      });

    return () => {
      ativo = false;
    };
  }, [client]);

  if (erro) {
    return (
      <Card padding={3} radius={2} tone="caution" border>
        <Text size={1}>Não consegui medir o espaço usado agora.</Text>
      </Card>
    );
  }

  if (!medida) {
    return (
      <Flex align="center" gap={3}>
        <Spinner muted />
        <Text size={1} muted>
          Medindo o espaço…
        </Text>
      </Flex>
    );
  }

  const bytes = medida.bytes ?? 0;
  const proporcao = Math.min(1, bytes / (LIMITE_DO_PLANO_GB * BYTES_POR_GB));
  const apertado = proporcao >= 0.8;

  return (
    <Card padding={3} radius={2} tone={apertado ? "caution" : "positive"} border>
      <Stack gap={3}>
        <Text size={1} weight="semibold">
          {formatar(bytes)} de {LIMITE_DO_PLANO_GB} GB ·{" "}
          {medida.arquivos ?? 0} arquivos
        </Text>

        <Card padding={0} radius={2} tone="transparent" border>
          <div
            style={{
              height: 8,
              borderRadius: 4,
              width: `${Math.max(proporcao * 100, 1)}%`,
              background: apertado ? "#d97706" : "#43d675",
            }}
          />
        </Card>

        {(medida.orfaos ?? 0) > 0 && (
          <Text size={1} muted>
            {medida.orfaos} {medida.orfaos === 1 ? "arquivo" : "arquivos"} sem
            uso em nenhuma página, ocupando {formatar(medida.bytesOrfaos ?? 0)}.
            Costumam ser sobras de conteúdo apagado.
          </Text>
        )}

        <Text size={1} muted>
          Conta o tamanho dos originais, que é o que ocupa a cota. As versões
          menores que o site mostra são geradas na hora e não contam.
        </Text>
      </Stack>
    </Card>
  );
}
