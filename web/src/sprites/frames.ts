// The dryads of Sylva — 24x24 sprouts, one per worktree.
//
// Frames are composed rather than hand-drawn per state: one rounded body holds
// placeholders for the eyes (E/F) and mouth (M), and each expression fills them
// in. That keeps the silhouette identical across states, so a worktree's
// character reads as the same creature whether it's resting or panicking.

/**
 * Five, because "waiting for you" and "it broke" are not the same news.
 *
 * They used to share the error state, and so shared its red — which said
 * something had gone wrong every time an agent politely asked whether it could
 * run a command. The forest map has always known the difference: that dryad
 * stands at the notice board, and the board is where you go to *ask*.
 */
export type SpriteState = "idle" | "working" | "success" | "blocked" | "error";

/**
 * Which creature is being drawn.
 *
 * A worktree gets a dryad, as it always has. An assistant — a second agent in
 * a worktree that already has one — gets a wisp: the same face, drawn on a
 * smaller, cooler, footless thing that hovers. That difference is the whole
 * point of it being a second drawing rather than a second colour: on a sidebar
 * row at 16px you can tell a silhouette with legs from one with a tail long
 * before you can tell green from blue.
 */
export type SpriteKind = "dryad" | "assistant";

export const GRID = 24;

export const PALETTE: Record<string, string> = {
  ".": "transparent",
  O: "#22402a", // outline
  l: "#a9e6a4", // body highlight (upper left)
  g: "#7cc47f", // body
  d: "#5da367", // body shadow (lower)
  k: "#1b2a1c", // eyes, mouth
  w: "#f4fff0", // eye shine
  p: "#ff9db0", // blush
  s: "#a8813f", // stem
  e: "#9bd645", // leaf
  a: "#ffb454", // firefly
  y: "#fff0b8", // sparkle
  r: "#ff6b5b", // fluster
  // The wisp: cool where the dryad is green, so the two never read as the same
  // creature in two moods.
  N: "#1b2b3d", // wisp outline
  i: "#cfe9ff", // wisp highlight (upper left)
  b: "#8fc4ea", // wisp body
  n: "#6795bd", // wisp shadow
};

/**
 * The dryad's body. `E`/`F` mark the 3x4 eye wells, `M` the mouth.
 * Every row is exactly GRID characters wide.
 */
const DRYAD_BODY = [
  "........................", // 0
  "........................", // 1
  ".........ee..ee.........", // 2
  "..........esse..........", // 3
  "...........ss...........", // 4
  "...........ss...........", // 5
  ".........OllllO.........", // 6
  ".......OllllllllO.......", // 7
  "......OllllllllllO......", // 8
  ".....OllllllggggggO.....", // 9
  "....OlllllgggggggggO....", // 10
  "....OllEEEggggFFFggO....", // 11
  "...OlllEEEggggFFFgggO...", // 12
  "...OlggEEEggggFFFgggO...", // 13
  "...OppgEEEggggFFFgppO...", // 14
  "...OppggggggggggggppO...", // 15
  "....OggggggMMgggggO.....", // 16
  "....OggggggggggggO......", // 17
  ".....OddddddddddddO.....", // 18
  "......OddddddddddO......", // 19
  ".......OOOOOOOOOO.......", // 20
  "........OO....OO........", // 21
  "........................", // 22
  "........................", // 23
];

/**
 * The wisp's body: a hovering lantern with a spark over it and a tail where
 * the dryad has feet. The eye wells and the mouth sit on the same rows and the
 * same columns as the dryad's, so both creatures are built by the same code and
 * every expression works on either without being drawn twice.
 */
const ASSISTANT_BODY = [
  "........................", // 0
  "...........y............", // 1
  "..........yay...........", // 2
  "...........a............", // 3
  "........................", // 4
  ".......NNNNNNNNNN.......", // 5
  ".....NiiiiiiiiiiiiN.....", // 6
  "....NiiiiiiiiiiiiiiN....", // 7
  "...NiiiiiiiiiiiiiiiiN...", // 8
  "...NiiiiiiiibbbbbbbbN...", // 9
  "..NiiiiiibbbbbbbbbbbbN..", // 10
  "..NiiiEEEbbbbFFFbbbbbN..", // 11
  "..NiibEEEbbbbFFFbbbbbN..", // 12
  "..NibbEEEbbbbFFFbbbbbN..", // 13
  "..NbbbEEEbbbbFFFbbbbbN..", // 14
  "..NbbbbbbbbbbbbbbbbbbN..", // 15
  "..NbbbbbbbbMMbbbbbbbbN..", // 16
  "..NnnnnnnnnnnnnnnnnnnN..", // 17
  "....NnnnnnnnnnnnnnnN....", // 18
  ".......NnnnnnnnnN.......", // 19
  ".........NnnnnN.........", // 20
  "..........NnnN..........", // 21
  "...........NN...........", // 22
  "........................", // 23
];

const EYE_ROWS = [11, 12, 13, 14];
const MOUTH_ROW = 16;

/** 3 wide x 4 tall, top row first. */
type EyePattern = [string, string, string, string];

const EYES: Record<string, EyePattern> = {
  // Big and round, shine in the upper left.
  open: ["wkk", "kkk", "kkk", "gkg"],
  // Mid-blink.
  blink: ["ggg", "ggg", "kkk", "ggg"],
  // Narrowed in concentration.
  focused: ["ggg", "wkk", "kkk", "gkg"],
  // Happy arcs.
  happy: ["ggg", "gkg", "kgk", "ggg"],
  // Startled: wide with a small pupil.
  wide: ["kkk", "kwk", "kkk", "kkk"],
};

const MOUTHS: Record<string, string> = {
  smile: "kk",
  small: "gk",
  open: "kk",
  flat: "kk",
};

interface FrameSpec {
  eyes: keyof typeof EYES;
  mouth: keyof typeof MOUTHS;
  /** Extra pixels painted on top: [row, col, paletteKey]. */
  extras?: Array<[number, number, string]>;
  /** Shift the whole creature down by a row for a breathing/bobbing beat. */
  bob?: boolean;
}

function replaceAt(row: string, index: number, text: string): string {
  return row.slice(0, index) + text + row.slice(index + text.length);
}

/**
 * One creature: the art, and the palette key its body is painted in.
 *
 * The expressions are written with `g` — the dryad's green — standing for
 * "whatever this creature is made of", because an eye is a hole in a face and
 * the corners of that hole have to be the face's own colour. Drawing a second
 * creature is then a body and one letter, not a second set of five faces.
 */
interface Creature {
  body: string[];
  fill: string;
}

const CREATURES: Record<SpriteKind, Creature> = {
  dryad: { body: DRYAD_BODY, fill: "g" },
  assistant: { body: ASSISTANT_BODY, fill: "b" },
};

function buildFrame(creature: Creature, spec: FrameSpec): string[] {
  const rows = [...creature.body];
  const paint = (art: string) => art.replaceAll("g", creature.fill);
  const eye = EYES[spec.eyes];
  const mouth = MOUTHS[spec.mouth];

  EYE_ROWS.forEach((rowIndex, i) => {
    let row = rows[rowIndex] as string;
    const pattern = paint((eye?.[i] ?? "kkk") as string);
    row = row.replace("EEE", pattern);
    row = row.replace("FFF", pattern);
    rows[rowIndex] = row;
  });

  const mouthRow = rows[MOUTH_ROW] as string;
  rows[MOUTH_ROW] = mouthRow.replace("MM", paint(mouth ?? "kk"));

  for (const [r, c, key] of spec.extras ?? []) {
    const row = rows[r];
    if (row === undefined || c < 0 || c >= GRID) continue;
    rows[r] = replaceAt(row, c, key);
  }

  if (spec.bob) {
    rows.pop();
    rows.unshift(".".repeat(GRID));
  }
  return rows;
}

/**
 * Every state's frames, for one creature. The expressions are the same for
 * both: a wisp that celebrated differently from a dryad would be a second
 * vocabulary to learn for no gain.
 */
function buildSet(kind: SpriteKind): Record<SpriteState, string[][]> {
  const creature = CREATURES[kind];
  const frame = (spec: FrameSpec) => buildFrame(creature, spec);

  return {
    // Resting: a slow breath, then a blink.
    idle: [
      frame({ eyes: "open", mouth: "smile" }),
      frame({ eyes: "open", mouth: "smile", bob: true }),
      frame({ eyes: "blink", mouth: "smile", bob: true }),
    ],
    // Working: heads-down, with a firefly circling.
    working: [
      frame({ eyes: "focused", mouth: "small", extras: [[5, 19, "a"]] }),
      frame({ eyes: "focused", mouth: "flat", bob: true, extras: [[8, 21, "a"]] }),
      frame({ eyes: "focused", mouth: "small", extras: [[12, 22, "a"]] }),
      frame({ eyes: "focused", mouth: "flat", bob: true, extras: [[8, 2, "a"]] }),
    ],
    // Finished: eyes closed happily, sparkles.
    success: [
      frame({
        eyes: "happy",
        mouth: "open",
        extras: [
          [3, 3, "y"],
          [6, 20, "y"],
          [10, 1, "y"],
        ],
      }),
      frame({
        eyes: "happy",
        mouth: "open",
        bob: true,
        extras: [
          [2, 19, "y"],
          [7, 2, "y"],
          [11, 22, "y"],
        ],
      }),
    ],
    // Waiting on you: attentive rather than flustered, and the mark is the
    // firefly's amber — the colour this app uses for "something wants you".
    blocked: [
      frame({ eyes: "open", mouth: "small", extras: [[6, 20, "a"]] }),
      frame({ eyes: "open", mouth: "small", bob: true, extras: [[5, 21, "a"]] }),
    ],
    // Trouble: wide eyes and a fluster mark.
    error: [
      frame({ eyes: "wide", mouth: "open", extras: [[6, 20, "r"]] }),
      frame({ eyes: "wide", mouth: "open", bob: true, extras: [[5, 21, "r"]] }),
    ],
  };
}

export const FRAMES: Record<SpriteKind, Record<SpriteState, string[][]>> = {
  dryad: buildSet("dryad"),
  assistant: buildSet("assistant"),
};

/** The dryad's frames, which is what everything meant before there were two. */
export const SPRITE_FRAMES = FRAMES.dryad;

/** Frame duration per state, ms. Working types fast; idling breathes slow. */
export const SPRITE_SPEED: Record<SpriteState, number> = {
  idle: 700,
  working: 180,
  success: 260,
  // Slower than a fluster: it is waiting, not panicking.
  blocked: 420,
  error: 220,
};
