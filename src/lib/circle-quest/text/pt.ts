import type { LedgerText } from "@/lib/circle-quest/lighthouse-ledger";

// Brazilian Portuguese, "você" (as src/lib/i18n/pt). SERVER-ONLY, see en.ts.
export const ledgerPt: LedgerText = {
  title: "O livro do farol",
  levels: [
    {
      title: "As letras vermelhas",
      story:
        "O velho faroleiro deixou um livro de registros cheio de segredos. A primeira página esconde uma palavra, escrita em cinco letras vermelhas com a cifra do próprio faroleiro. Junte os fragmentos do seu Circle, decifre a palavra e digite-a.",
    },
    {
      title: "As quatro lanternas",
      story:
        "A segunda página desenha a sala da lanterna. Ela tem quatro janelas, voltadas para o norte, o leste, o sul e o oeste; no sentido horário elas vêm nessa ordem, e depois do oeste vem o norte de novo. Cada janela tem uma lanterna, numeradas de 1 a 4, e cada lanterna queima um óleo diferente: vermelho, verde, azul ou branco. A resposta são os números das lanternas das janelas norte, leste, sul e oeste, nessa ordem (quatro algarismos).",
    },
    {
      title: "O piso de ladrilhos",
      story:
        "A terceira página desenha o piso da sala da lâmpada: nove ladrilhos quadrados em três linhas e três colunas, cada um com um número diferente. As linhas são contadas de cima para baixo e as colunas da esquerda para a direita.",
    },
    {
      title: "A caminhada do faroleiro",
      story:
        "A quarta página é um mapa da ilha, uma grade de casas com a torre perto de um canto. As anotações do faroleiro traçam uma caminhada que ele fez a partir da torre numa noite de tempestade. Em algum ponto do caminho, ele enterrou um baú.",
    },
    {
      title: "A última página",
      story:
        "A última página coloca uma grade de letras sobre o mapa da ilha e esconde uma última palavra. Você vai precisar de todas as respostas que o seu Circle encontrou até agora.",
    },
  ],
  lines: {
    l1Cipher: "Na primeira página do livro, cinco letras estão escritas em tinta vermelha: {letters}.",
    l1Key: "Gravada no latão da lâmpada está a palavra-chave do faroleiro: {key}.",
    l1Method:
      "O método do faroleiro: escreva a palavra-chave embaixo da palavra secreta, repetindo-a quantas vezes for preciso. Avance cada letra da palavra secreta no alfabeto de A a Z tantas posições quanto o lugar da sua letra-chave (A = 1, B = 2 … Z = 26), voltando do Z para o A. O resultado é o que ele escreveu em vermelho.",
    l1Example: "Por exemplo, com a letra-chave {key} embaixo, a letra {plain} vira {cipher}.",
    l2ClockwiseAfter: "No sentido horário, a janela logo depois da janela da lanterna {a} tem a lanterna {b}.",
    l2LanternColour: "A lanterna {n} queima óleo {colour}.",
    l2ColourHigher: "A lanterna que queima óleo {colour1} tem um número maior que a que queima óleo {colour2}.",
    l2Opposite: "As lanternas {a} e {b} estão voltadas para direções opostas.",
    l2NotWindow: "A lanterna {n} não está na janela {window}.",
    l2ColourOpposite: "As lanternas que queimam óleo {colour1} e óleo {colour2} estão voltadas para direções opostas.",
    l2SumWindows: "Os números das lanternas das janelas {window1} e {window2} somam {total}.",
    l2ColourWindow: "A lanterna que queima óleo {colour} está pendurada na janela {window}.",
    l3Tile: "O ladrilho da linha {row}, coluna {column} mostra o número {number}.",
    l3Rule:
      "O faroleiro assentou os ladrilhos de modo que cada linha, cada coluna e as duas diagonais de canto a canto somem o mesmo total.",
    l3Question: "A resposta é o número do ladrilho da linha {row}, coluna {column}.",
    l3Hint:
      "Uma nota na margem: num piso assim, o ladrilho do centro sempre vale um terço do total que cada linha soma.",
    l4Start: "O faroleiro saiu da torre na casa {cell}, voltado para o rumo {bearing}°.",
    l4Straight: "Ele andou {steps} casas em frente.",
    l4TurnRight: "Ele virou {degrees}° para a direita e depois andou {steps} casas.",
    l4TurnLeft: "Ele virou {degrees}° para a esquerda e depois andou {steps} casas.",
    l4Continued: "A segunda metade da caminhada, continuando de onde a primeira terminou:",
    l4Grid:
      "As colunas do mapa vão de A a H, de oeste para leste, e as linhas são numeradas de 1 a 8, de sul para norte.",
    l4Bearings:
      "Os rumos são medidos no sentido horário a partir do norte: 0° é o norte, 90° o leste, 180° o sul e 270° o oeste. Voltado para 45°, 135°, 225° ou 315°, cada passo avança uma casa na diagonal (uma coluna e uma linha ao mesmo tempo). Cada giro é feito no lugar, antes de andar.",
    l4Question:
      "Ele enterrou o baú na única casa em que a caminhada pisou duas vezes (a casa da torre conta). A resposta é essa casa, a letra da coluna e depois o número da linha, escrita como {example}.",
    l5TopHalf: "A metade de cima da última página (colunas de A a H, da esquerda para a direita):",
    l5BottomHalf: "A metade de baixo da última página (colunas de A a H, da esquerda para a direita):",
    l5Row: "Linha {row}: {letters}",
    l5Start:
      "Comece na casa onde o baú foi enterrado (a resposta do nível 4). A grade de letras usa as mesmas casas do mapa da ilha.",
    l5Moves:
      "Use a resposta do nível 2 como quatro movimentos, um algarismo cada: ande esse número de casas para o norte, depois para o leste, depois para o sul e depois para o oeste. Em seguida, ande para o norte tantas casas quanto a resposta do nível 3. Quando um movimento passar da borda do mapa, continue a partir da borda oposta.",
    l5Read: "Anote a letra da casa onde termina cada um dos cinco movimentos, em ordem.",
    l5Decode:
      "Desfaça a cifra do faroleiro do nível 1, com a resposta do nível 1 como palavra-chave: volte cada letra no alfabeto de A a Z tantas posições quanto o lugar da sua letra-chave (A = 1, B = 2 … Z = 26), voltando do A para o Z. As cinco letras que você obtiver são a resposta final.",
  },
  vocab: {
    north: "norte",
    east: "leste",
    south: "sul",
    west: "oeste",
    red: "vermelho",
    green: "verde",
    blue: "azul",
    white: "branco",
  },
};
