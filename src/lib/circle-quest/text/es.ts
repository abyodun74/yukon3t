import type { LedgerText } from "@/lib/circle-quest/lighthouse-ledger";

// Latin American Spanish, informal "tú" (as src/lib/i18n/es). SERVER-ONLY, see en.ts.
export const ledgerEs: LedgerText = {
  title: "El libro del faro",
  levels: [
    {
      title: "Las letras rojas",
      story:
        "El viejo farero dejó un libro de registro lleno de secretos. Su primera página esconde una palabra, escrita en cinco letras rojas con la cifra del propio farero. Junta los fragmentos de tu Circle, descifra la palabra y escríbela.",
    },
    {
      title: "Las cuatro linternas",
      story:
        "La segunda página dibuja la sala de la linterna. Tiene cuatro ventanas, orientadas al norte, al este, al sur y al oeste; en el sentido de las agujas del reloj van en ese orden, y después del oeste vuelve el norte. En cada ventana hay una linterna, numeradas del 1 al 4, y cada linterna quema un aceite distinto: rojo, verde, azul o blanco. La respuesta son los números de las linternas de las ventanas norte, este, sur y oeste, en ese orden (cuatro cifras).",
    },
    {
      title: "El suelo de baldosas",
      story:
        "La tercera página dibuja el suelo de la sala de la lámpara: nueve baldosas cuadradas en tres filas y tres columnas, cada una con un número distinto. Las filas se cuentan desde arriba y las columnas desde la izquierda.",
    },
    {
      title: "El paseo del farero",
      story:
        "La cuarta página es un mapa de la isla, una cuadrícula con la torre cerca de una esquina. Las notas del farero trazan un paseo que dio desde la torre una noche de tormenta. En algún punto del camino enterró un cofre.",
    },
    {
      title: "La última página",
      story:
        "La última página pone una cuadrícula de letras sobre el mapa de la isla y esconde una última palabra. Necesitarás todas las respuestas que tu Circle ha encontrado hasta ahora.",
    },
  ],
  lines: {
    l1Cipher: "En la primera página del libro hay cinco letras escritas en rojo: {letters}.",
    l1Key: "Grabada en el latón de la lámpara está la palabra clave del farero: {key}.",
    l1Method:
      "El método del farero: escribe la palabra clave debajo de la palabra secreta, repitiéndola tantas veces como haga falta. Avanza cada letra de la palabra secreta por el alfabeto de la A a la Z tantos puestos como el lugar de su letra clave (A = 1, B = 2 … Z = 26), volviendo de la Z a la A. Lo que obtienes es lo que él escribió en rojo.",
    l1Example: "Por ejemplo, con la letra clave {key} debajo, la letra {plain} se convierte en {cipher}.",
    l2ClockwiseAfter:
      "En el sentido de las agujas del reloj, la ventana que sigue a la de la linterna {a} tiene la linterna {b}.",
    l2LanternColour: "La linterna {n} quema aceite {colour}.",
    l2ColourHigher: "La linterna que quema aceite {colour1} tiene un número mayor que la que quema aceite {colour2}.",
    l2Opposite: "Las linternas {a} y {b} miran en direcciones opuestas.",
    l2NotWindow: "La linterna {n} no está en la ventana {window}.",
    l2ColourOpposite: "Las linternas que queman aceite {colour1} y aceite {colour2} miran en direcciones opuestas.",
    l2SumWindows: "Los números de las linternas de las ventanas {window1} y {window2} suman {total}.",
    l2ColourWindow: "La linterna que quema aceite {colour} cuelga en la ventana {window}.",
    l3Tile: "La baldosa de la fila {row}, columna {column} muestra el {number}.",
    l3Rule:
      "El farero colocó las baldosas de modo que cada fila, cada columna y las dos diagonales de esquina a esquina suman el mismo total.",
    l3Question: "La respuesta es el número de la baldosa de la fila {row}, columna {column}.",
    l3Hint:
      "Una nota al margen: en un suelo así, la baldosa central siempre vale un tercio del total que suma cada fila.",
    l4Start: "El farero salió de la torre en la casilla {cell}, mirando al rumbo {bearing}°.",
    l4Straight: "Caminó {steps} casillas en línea recta.",
    l4TurnRight: "Giró {degrees}° a su derecha y luego caminó {steps} casillas.",
    l4TurnLeft: "Giró {degrees}° a su izquierda y luego caminó {steps} casillas.",
    l4Continued: "La segunda mitad del paseo, siguiendo desde donde terminó la primera:",
    l4Grid: "Las columnas del mapa van de la A a la H de oeste a este, y sus filas del 1 al 8 de sur a norte.",
    l4Bearings:
      "Los rumbos se miden en el sentido de las agujas del reloj desde el norte: 0° es el norte, 90° el este, 180° el sur y 270° el oeste. Mirando a 45°, 135°, 225° o 315°, cada paso avanza una casilla en diagonal (una columna y una fila a la vez). Cada giro se hace en el sitio antes de caminar.",
    l4Question:
      "Enterró el cofre en la única casilla que su paseo pisó dos veces (la casilla de la torre cuenta). La respuesta es esa casilla, primero la letra de la columna y luego el número de la fila, escrita como {example}.",
    l5TopHalf: "La mitad de arriba de la última página (columnas de la A a la H, de izquierda a derecha):",
    l5BottomHalf: "La mitad de abajo de la última página (columnas de la A a la H, de izquierda a derecha):",
    l5Row: "Fila {row}: {letters}",
    l5Start:
      "Empieza en la casilla donde se enterró el cofre (la respuesta del nivel 4). La cuadrícula de letras usa las mismas casillas que el mapa de la isla.",
    l5Moves:
      "Usa la respuesta del nivel 2 como cuatro movimientos, una cifra cada uno: avanza ese número de casillas al norte, luego al este, luego al sur y luego al oeste. Después avanza al norte tantas casillas como la respuesta del nivel 3. Si un movimiento se sale del borde del mapa, sigue desde el borde opuesto.",
    l5Read: "Anota la letra de la casilla donde termina cada uno de los cinco movimientos, en orden.",
    l5Decode:
      "Deshaz la cifra del farero del nivel 1, con la respuesta del nivel 1 como palabra clave: retrocede cada letra por el alfabeto de la A a la Z tantos puestos como el lugar de su letra clave (A = 1, B = 2 … Z = 26), volviendo de la A a la Z. Las cinco letras que obtengas son la respuesta final.",
  },
  vocab: {
    north: "norte",
    east: "este",
    south: "sur",
    west: "oeste",
    red: "rojo",
    green: "verde",
    blue: "azul",
    white: "blanco",
  },
};
