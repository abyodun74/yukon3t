import type { LedgerText } from "@/lib/circle-quest/lighthouse-ledger";

// SERVER-ONLY (like ../lighthouse-ledger.ts): every shard's wording. The codes, numbers and squares in `{…}` come from
// the puzzle data and are the same in every language; only the words around them are translated.
export const ledgerEn: LedgerText = {
  title: "The Lighthouse Ledger",
  levels: [
    {
      title: "The red letters",
      story:
        "The old lighthouse keeper left a ledger full of secrets. Its first page hides one word, written in five red letters with the keeper's own cipher. Put your shards together, decode the word and enter it.",
    },
    {
      title: "The four lanterns",
      story:
        "The second page sketches the lantern room. It has four windows, facing north, east, south and west; going clockwise they come in that order, and after west comes north again. Each window holds one lantern, numbered 1 to 4, and each lantern burns a different oil: red, green, blue or white. The answer is the four lantern numbers in the north, east, south and west windows, in that order (four digits).",
    },
    {
      title: "The tiled floor",
      story:
        "The third page draws the lamp room's floor: nine square tiles in three rows and three columns, each carrying a different number. Rows are counted from the top and columns from the left.",
    },
    {
      title: "The keeper's walk",
      story:
        "The fourth page is a map of the island, a grid of squares with the tower near one corner. The keeper's notes trace a walk he took from the tower one stormy night. Somewhere along it, he buried a chest.",
    },
    {
      title: "The last page",
      story:
        "The last page lays a grid of letters over the island map and hides one final word. You will need every answer your Circle has found so far.",
    },
  ],
  lines: {
    l1Cipher: "On the ledger's first page, five letters are inked in red: {letters}.",
    l1Key: "Scratched into the lamp's brass is the keeper's key word: {key}.",
    l1Method:
      "The keeper's method: write the key word under the secret word, repeating it as often as needed. Move each letter of the secret word forward along the alphabet A to Z by its key letter's place (A = 1, B = 2 … Z = 26), going from Z back round to A. What you get is what he wrote in red.",
    l1Example: "For example, with the key letter {key} under it, the letter {plain} becomes {cipher}.",
    l2ClockwiseAfter: "Going clockwise, the window right after lantern {a}'s window holds lantern {b}.",
    l2LanternColour: "Lantern {n} burns {colour} oil.",
    l2ColourHigher: "The lantern burning {colour1} oil has a higher number than the one burning {colour2} oil.",
    l2Opposite: "Lanterns {a} and {b} face opposite directions.",
    l2NotWindow: "Lantern {n} is not in the {window} window.",
    l2ColourOpposite: "The lanterns burning {colour1} oil and {colour2} oil face opposite directions.",
    l2SumWindows: "The numbers of the lanterns in the {window1} and {window2} windows add up to {total}.",
    l2ColourWindow: "The lantern burning {colour} oil hangs in the {window} window.",
    l3Tile: "The tile in row {row}, column {column} shows {number}.",
    l3Rule:
      "The keeper laid the tiles so that every row, every column and both corner-to-corner diagonals add up to the same total.",
    l3Question: "The answer is the number on the tile in row {row}, column {column}.",
    l3Hint: "A note in the margin: on such a floor, the centre tile always holds a third of the total each row adds up to.",
    l4Start: "The keeper left the tower on square {cell}, facing bearing {bearing}°.",
    l4Straight: "He walked {steps} squares straight ahead.",
    l4TurnRight: "He turned {degrees}° to his right, then walked {steps} squares.",
    l4TurnLeft: "He turned {degrees}° to his left, then walked {steps} squares.",
    l4Continued: "The second half of the walk, carrying on from where the first half ended:",
    l4Grid: "The map's columns are lettered A to H from west to east, and its rows numbered 1 to 8 from south to north.",
    l4Bearings:
      "Bearings are measured clockwise from north: 0° is north, 90° east, 180° south and 270° west. Facing 45°, 135°, 225° or 315°, each step moves one square diagonally (one column and one row at once). Each turn is made on the spot before walking.",
    l4Question:
      "He buried the chest on the only square his walk stood on twice (the tower's square counts). The answer is that square, column letter then row number, written like {example}.",
    l5TopHalf: "The top half of the last page (columns A to H, from left to right):",
    l5BottomHalf: "The bottom half of the last page (columns A to H, from left to right):",
    l5Row: "Row {row}: {letters}",
    l5Start: "Start on the square where the chest was buried (the answer to level 4). The letter grid uses the same squares as the island map.",
    l5Moves:
      "Use the answer to level 2 as four moves, one digit each: move that many squares north, then east, then south, then west. Then move north as many squares as the answer to level 3. Whenever a move runs off the edge of the map, carry on from the opposite edge.",
    l5Read: "Write down the letter on the square where each of the five moves ends, in order.",
    l5Decode:
      "Undo the keeper's cipher from level 1, with the answer to level 1 as the key word: move each letter back along the alphabet A to Z by its key letter's place (A = 1, B = 2 … Z = 26), going from A back round to Z. The five letters you get are the final answer.",
  },
  vocab: {
    north: "north",
    east: "east",
    south: "south",
    west: "west",
    red: "red",
    green: "green",
    blue: "blue",
    white: "white",
  },
};
