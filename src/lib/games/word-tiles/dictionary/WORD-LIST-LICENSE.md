# Word Tiles English word list: source, licence and attribution

The English dictionary of the Games hub's Word Tiles game (`en.generated.ts` in this folder) is built from **ENABLE**
(the Enhanced North American Benchmark LExicon), a word list released into the **public domain** by its authors.
Credit: the ENABLE word list, maintained by M. Cooper, with Alan Beale credited by the authors as its chief researcher.

## Release text

The ENABLE package's release, as reproduced in the SCOWL readme (https://wordlist.aspell.net/scowl_v1-readme/, checked
2026-12-02; the original ENABLE readme is mirrored by the National Puzzlers' League at
http://wiki.puzzlers.org/dokuwiki/doku.php?id=solving:wordlists:about:enable_readme):

> The ENABLE master word list, WORD.LST, is herewith formally released into the Public Domain. Anyone is free to use
> it or distribute it in any manner they see fit. No fee or registration is required for its use nor are
> "contributions" solicited (if you feel you absolutely must contribute something for your own peace of mind, the
> authors of the ENABLE list ask that you make a donation on their behalf to your favorite charity). [...] Game
> designers may feel free to incorporate the WORD.LST into their games. Please mention the source and credit us as
> originators of the list. Note that if you, as a game designer, use the WORD.LST in your product, you may still
> copyright and protect your product, but you may *not* legally copyright or in any way restrict redistribution of the
> WORD.LST portion of your product.

What that means for YuKon3t: use in a commercial app is allowed; we credit the source (this file, the FAQ entry
`play-word-tiles` and the privacy-policy games paragraph name ENABLE); and we claim no rights over, and place no
restriction on, the word list portion (the dictionary artefact may be copied freely). ENABLE is NOT one of the
proprietary tournament lists (it was compiled independently of them, as its readme states), and no proprietary list
was used anywhere in this game.

## The copy used

- File: `enable1.txt`, from https://raw.githubusercontent.com/dolph/dictionary/master/enable1.txt (a mirror of the
  ENABLE word list), downloaded 2026-12-02 into an empty scratch folder outside the repository and read only as text.
- 172,823 lines, MD5 `33f2b09e2d9dfb732fa16b5f05a5a8d1` (the hash other projects publish for this file),
  SHA-256 `3f16130220645692ed49c7134e24a18504c2ca55b3c012f7290e3e77c63b1a89` (recorded in
  `scripts/build-word-tiles-dictionary.ts`, which refuses another copy unless told to).
- Another common mirror (https://norvig.com/ngrams/enable1.txt) has 172,820 lines: it lacks KNICKKNACK, RAZZMATAZZ and
  RAZZMATAZZES. The dolph copy was chosen because it matches the published hash.

## What the game keeps

Words of 2 to 15 letters A-Z (the board is 15 squares wide): 168,551 words, stored as a DAWG text (`en.generated.ts`,
about 0.5 MB, roughly 0.25-0.3 MB compressed over the wire; loaded only on the Word Tiles screen). Nothing is added to
the list and nothing is removed from it beyond the length filter.

## Offensive words (decision)

The list is kept as the standard dictionary: a word that is in it is a valid play, including words some people find
offensive, exactly as in printed word-game dictionaries. Nothing is filtered or flagged. This is a deliberate, documented
decision (recorded in CLAUDE.md): validity is a dictionary question, not a moderation one, and the words a player places
are only seen by the other player of that game. The built-in computer never needs such words: its moves are ranked by
points and rack balance, and it plays whatever the dictionary allows like any word-game program; there is no
profanity-seeking behaviour and no word list of its own.
