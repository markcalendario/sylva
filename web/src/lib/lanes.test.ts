import { describe, expect, it } from "vitest";
import { layoutLanes } from "./lanes";

describe("layoutLanes", () => {
  it("keeps a straight history in one lane", () => {
    const rows = layoutLanes([
      { sha: "c", parents: ["b"] },
      { sha: "b", parents: ["a"] },
      { sha: "a", parents: [] },
    ]);
    expect(rows.map((r) => r.col)).toEqual([0, 0, 0]);
    expect(rows[0]?.top).toEqual([]);
    expect(rows[1]?.top).toEqual([{ from: 0, to: 0 }]);
    expect(rows[2]?.bottom).toEqual([]);
    expect(rows[2]?.through).toEqual([]);
  });

  it("opens a lane for a merge's second parent and closes it where the lines meet", () => {
    //  m        merge of x into b
    //  |\
    //  b x
    //  |/
    //  a
    const rows = layoutLanes([
      { sha: "m", parents: ["b", "x"] },
      { sha: "x", parents: ["a"] },
      { sha: "b", parents: ["a"] },
      { sha: "a", parents: [] },
    ]);
    expect(rows[0]).toMatchObject({
      col: 0,
      bottom: [
        { from: 0, to: 0 },
        { from: 0, to: 1 },
      ],
    });
    expect(rows[1]).toMatchObject({ col: 1, through: [0, 1] });
    // b's first parent is already awaited by x's lane, so b's line joins it.
    expect(rows[2]?.bottom).toEqual([
      { from: 1, to: 1 },
      { from: 0, to: 1 },
    ]);
    expect(rows[2]?.through).toEqual([1]);
    expect(rows[3]).toMatchObject({ col: 1, top: [{ from: 1, to: 1 }] });
  });

  it("gives an unrelated branch tip a free lane", () => {
    const rows = layoutLanes([
      { sha: "t1", parents: ["a"] },
      { sha: "t2", parents: ["a"] },
      { sha: "a", parents: [] },
    ]);
    expect(rows[1]?.col).toBe(1);
    // Its parent is already awaited in lane 0, so it bends straight across.
    expect(rows[1]?.bottom).toEqual([
      { from: 0, to: 0 },
      { from: 1, to: 0 },
    ]);
    expect(rows[2]?.top).toEqual([{ from: 0, to: 0 }]);
  });
});
