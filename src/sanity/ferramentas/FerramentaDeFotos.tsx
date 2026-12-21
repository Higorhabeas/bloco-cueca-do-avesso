import { Icon } from "@sanity/icons";
import { Card, Stack, Tab, TabList, TabPanel } from "@sanity/ui";
import { useState } from "react";

import { CorrigirLegendas } from "./CorrigirLegendas";
import { EnvioEmLote } from "./EnvioEmLote";
import { LimparOrfaos } from "./LimparOrfaos";

type Aba = "enviar" | "legendas" | "limpeza";

/**
 * O @sanity/icons v5 não exporta mais nomes como `ImagesIcon` — eles sobraram
 * só na tipagem, e o build quebra se alguém tentar. O símbolo é o caminho.
 */
export function IconeFotos() {
  return <Icon symbol="images" />;
}

export function FerramentaDeFotos() {
  const [aba, setAba] = useState<Aba>("enviar");

  return (
    <Card padding={4}>
      <Stack gap={4}>
        <TabList gap={2}>
          <Tab
            id="aba-enviar"
            aria-controls="painel-enviar"
            label="Enviar fotos"
            selected={aba === "enviar"}
            onClick={() => setAba("enviar")}
          />
          <Tab
            id="aba-legendas"
            aria-controls="painel-legendas"
            label="Trocar legenda de um lote"
            selected={aba === "legendas"}
            onClick={() => setAba("legendas")}
          />
          <Tab
            id="aba-limpeza"
            aria-controls="painel-limpeza"
            label="Arquivos sem uso"
            selected={aba === "limpeza"}
            onClick={() => setAba("limpeza")}
          />
        </TabList>

        <TabPanel
          id="painel-enviar"
          aria-labelledby="aba-enviar"
          hidden={aba !== "enviar"}
        >
          {aba === "enviar" && <EnvioEmLote />}
        </TabPanel>

        <TabPanel
          id="painel-legendas"
          aria-labelledby="aba-legendas"
          hidden={aba !== "legendas"}
        >
          {aba === "legendas" && <CorrigirLegendas />}
        </TabPanel>

        <TabPanel
          id="painel-limpeza"
          aria-labelledby="aba-limpeza"
          hidden={aba !== "limpeza"}
        >
          {aba === "limpeza" && <LimparOrfaos />}
        </TabPanel>
      </Stack>
    </Card>
  );
}
