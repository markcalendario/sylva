/**
 * Where to draw each commit of a log, and the lines between them.
 *
 * Commits arrive newest first in topological order, each naming its parents.
 * Walking down the list, every open lane is "waiting for" one sha: the parent
 * some commit above still needs to reach. A commit takes the lane that was
 * waiting for it — or a free one, if nothing was (a branch tip) — and hands
 * that lane on to its first parent. Further parents are a merge: each gets a
 * lane of its own, or joins the lane already waiting for it.
 *
 * Lanes keep their column for as long as they live, so a line only ever bends
 * where something actually forks or joins. Each row is split at its middle,
 * where the dot is: `top` is what arrives from the row above, `bottom` is what
 * leaves for the row below.
 */

/** A line within one half of a row, from one lane's column to another's. */
export interface LaneSegment {
  from: number;
  to: number;
}

export interface LaneRow {
  /** The commit's own column. */
  col: number;
  /** From the top edge down to the middle. */
  top: LaneSegment[];
  /** From the middle down to the bottom edge. */
  bottom: LaneSegment[];
  /** Lanes still open below this row — what an expanded row must carry on drawing. */
  through: number[];
  /** Columns this row touches. */
  width: number;
}

export function layoutLanes(commits: { sha: string; parents?: string[] }[]): LaneRow[] {
  let lanes: (string | null)[] = [];
  const rows: LaneRow[] = [];

  for (const commit of commits) {
    const before = lanes;
    let col = before.indexOf(commit.sha);
    if (col === -1) {
      col = before.indexOf(null);
      if (col === -1) col = before.length;
    }

    const top: LaneSegment[] = [];
    before.forEach((sha, i) => {
      if (sha === null) return;
      // Every lane waiting for this commit ends here, at its dot.
      top.push({ from: i, to: sha === commit.sha ? col : i });
    });

    const after: (string | null)[] = before.map((sha) => (sha === commit.sha ? null : sha));
    const bottom: LaneSegment[] = [];
    after.forEach((sha, i) => {
      if (sha !== null) bottom.push({ from: i, to: i });
    });

    const [first, ...rest] = commit.parents ?? [];
    if (first) {
      const waiting = after.indexOf(first);
      if (waiting === -1) {
        while (after.length < col) after.push(null);
        after[col] = first;
        bottom.push({ from: col, to: col });
      } else {
        // Another lane already leads to this parent: join it rather than
        // running two lines side by side to the same place.
        bottom.push({ from: col, to: waiting });
      }
    }
    for (const parent of rest) {
      let lane = after.indexOf(parent);
      if (lane === -1) {
        lane = after.indexOf(null);
        if (lane === -1) lane = after.length;
        after[lane] = parent;
      }
      bottom.push({ from: col, to: lane });
    }

    while (after.length > 0 && after[after.length - 1] === null) after.pop();

    rows.push({
      col,
      top,
      bottom,
      through: after.flatMap((sha, i) => (sha === null ? [] : [i])),
      width: Math.max(before.length, after.length, col + 1),
    });
    lanes = after;
  }

  return rows;
}
