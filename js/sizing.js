// Finished size <-> stitch counts on Aida.

export const CM_PER_INCH = 2.54;
export const AIDA_COUNTS = [12, 14, 16];
export const FABRIC_MARGIN_IN = 3; // extra fabric on each side for framing
export const MAX_STITCHES_PER_SIDE = 500;

/** Floss strands for full cross stitch on each Aida count. */
export const STRANDS = { 12: 3, 14: 2, 16: 2 };

export function toInches(value, unit) {
  return unit === "cm" ? value / CM_PER_INCH : value;
}

export function fromInches(inches, unit) {
  return unit === "cm" ? inches * CM_PER_INCH : inches;
}

/**
 * Work out the finished width and height (inches) from one entered side.
 * @param {{value:number, unit:'cm'|'in', side:'width'|'height', aspect:number}} p
 *   aspect = cropped picture width / height
 */
export function finishedSize({ value, unit, side, aspect }) {
  if (!(value > 0) || !(aspect > 0)) return null;
  const known = toInches(value, unit);
  return side === "width"
    ? { widthIn: known, heightIn: known / aspect }
    : { widthIn: known * aspect, heightIn: known };
}

/** Whole stitches across and down for a finished size on a given count. */
export function stitchCounts({ widthIn, heightIn }, count) {
  return {
    w: Math.max(1, Math.round(widthIn * count)),
    h: Math.max(1, Math.round(heightIn * count)),
  };
}

/** Everything shown in a chart's details panel. */
export function chartDetails(size, count) {
  const { w, h } = stitchCounts(size, count);
  const actualWIn = w / count;
  const actualHIn = h / count;
  return {
    count,
    stitchesW: w,
    stitchesH: h,
    totalStitches: w * h,
    actualWIn,
    actualHIn,
    actualWCm: actualWIn * CM_PER_INCH,
    actualHCm: actualHIn * CM_PER_INCH,
    fabricWIn: actualWIn + 2 * FABRIC_MARGIN_IN,
    fabricHIn: actualHIn + 2 * FABRIC_MARGIN_IN,
    fabricWCm: (actualWIn + 2 * FABRIC_MARGIN_IN) * CM_PER_INCH,
    fabricHCm: (actualHIn + 2 * FABRIC_MARGIN_IN) * CM_PER_INCH,
    strands: STRANDS[count] ?? 2,
    tooLarge: w > MAX_STITCHES_PER_SIDE || h > MAX_STITCHES_PER_SIDE,
  };
}

// --- Thread quantities -------------------------------------------------------

const SKEIN_LENGTH_IN = 8 * 100 / CM_PER_INCH; // 8 m skein
const SKEIN_STRANDS = 6;
const WASTE_FACTOR = 1.4; // starting/finishing tails, travel between areas

/**
 * Approximate skeins of stranded cotton needed.
 * One cross = two diagonals (2·√2 cells) plus about 2 cells of travel at the back.
 */
export function skeinsNeeded(stitches, count, strands) {
  if (stitches <= 0) return 0;
  const perStitchIn = ((2 * Math.SQRT2 + 2) / count) * strands * WASTE_FACTOR;
  const skeinStrandIn = SKEIN_LENGTH_IN * SKEIN_STRANDS;
  return Math.max(1, Math.ceil((stitches * perStitchIn) / skeinStrandIn));
}
