// Chart symbols: distinct shapes first, then letters and digits.
// Drawn on canvas with the system font, so Unicode shapes are fine.
// \uFE0E asks iOS for the plain text glyph rather than a colour emoji.
export const SYMBOLS = [
  "●", "■", "▲", "◆", "★", "✚", "✖\uFE0E", "♥\uFE0E",
  "○", "□", "△", "◇", "☆", "♣\uFE0E", "♠\uFE0E", "♦\uFE0E",
  "/", "\\", "=", "#", "%", "@", "&", "?",
  "S", "H", "F", "Z", "U", "N", "T", "V",
  "K", "M", "W", "A", "E", "L", "P", "R",
  "2", "3", "4", "5", "7", "8", "9", "<",
  ">", "^", "~", "Y", "B", "D", "G", "J",
  "Q", "X", "C", "O",
];
