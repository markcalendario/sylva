import { useMemo } from "react";
import type { DiffHunk, DiffLine, FileDiff } from "sylva-shared";
import { chunkClass, highlightLines, languageFor } from "../lib/highlight";

export type DiffLayout = "split" | "inline";

/** One row of a side-by-side table: the old line, the new one, or both. */
interface SplitRow {
  left: { line: DiffLine; index: number } | null;
  right: { line: DiffLine; index: number } | null;
}

/**
 * A hunk laid out as two columns. Context sits on both sides; a run of
 * deletions and the additions after it are paired line for line, so an edited
 * line reads across, and whichever side runs out first is left blank.
 */
function splitRows(hunk: DiffHunk): SplitRow[] {
  const rows: SplitRow[] = [];
  let dels: { line: DiffLine; index: number }[] = [];
  let adds: { line: DiffLine; index: number }[] = [];

  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) {
      rows.push({ left: dels[i] ?? null, right: adds[i] ?? null });
    }
    dels = [];
    adds = [];
  };

  hunk.lines.forEach((line, index) => {
    if (line.type === "context") {
      flush();
      rows.push({ left: { line, index }, right: { line, index } });
    } else if (line.type === "del") {
      // A deletion after additions starts a new change rather than joining it.
      if (adds.length > 0) flush();
      dels.push({ line, index });
    } else {
      adds.push({ line, index });
    }
  });
  flush();
  return rows;
}

export function DiffView({ diff, layout = "inline" }: { diff: FileDiff; layout?: DiffLayout }) {
  const language = languageFor(diff.path);

  /**
   * Each hunk coloured as one piece of text rather than line by line.
   *
   * A hunk is a fragment, and a fragment can open a block comment or a template
   * literal on one line and close it three lines later — tokenising per line
   * would forget that between them and colour the middle as code. Joining the
   * hunk back together first keeps those spans intact, and since the join is
   * one line per row the result still lines up one-to-one with the table.
   *
   * Added and deleted lines sit in that text together, which is an
   * approximation: they are alternatives, not neighbours. It reads correctly
   * for ordinary edits and can only mis-tint a hunk that opens a multi-line
   * token on one side and closes it on the other.
   */
  const coloured = useMemo(
    () =>
      diff.hunks.map((hunk) =>
        highlightLines(hunk.lines.map((line) => line.content).join("\n"), language),
      ),
    [diff.hunks, language],
  );

  if (diff.binary) {
    return <div className="diff-binary">Binary file — no text diff.</div>;
  }
  if (diff.hunks.length === 0) {
    return <div className="diff-binary">No changes to show.</div>;
  }
  return (
    <div className="diff">
      {diff.hunks.map((hunk, hi) => (
        <div key={hi} className="hunk">
          <div className="hunk-header" data-tip="Line range this block of changes covers">
            {hunk.header}
          </div>
          {layout === "split" ? (
            <SplitHunk hunk={hunk} chunks={coloured[hi]} />
          ) : (
            <table className="hunk-table">
              <tbody>
                {hunk.lines.map((line, li) => {
                  const chunks = coloured[hi]?.[li];
                  return (
                    <tr key={li} className={`dl dl-${line.type}`}>
                      <td className="dl-num">{line.oldLine ?? ""}</td>
                      <td className="dl-num">{line.newLine ?? ""}</td>
                      <td className="dl-sign">
                        {line.type === "add" ? "+" : line.type === "del" ? "−" : ""}
                      </td>
                      <td className="dl-text">
                        {/* Falling back to the raw line rather than nothing: a
                          grammar we don't have must not cost you the diff. */}
                        {chunks
                          ? chunks.map((chunk, c) => (
                              <span key={c} className={chunkClass(chunk.type)}>
                                {chunk.text}
                              </span>
                            ))
                          : line.content}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </div>
  );
}

type Chunks = ReturnType<typeof highlightLines>;

function Text({ line, chunks }: { line: DiffLine; chunks: Chunks[number] | undefined }) {
  return (
    <>
      {chunks
        ? chunks.map((chunk, c) => (
            <span key={c} className={chunkClass(chunk.type)}>
              {chunk.text}
            </span>
          ))
        : line.content}
    </>
  );
}

function SplitHunk({ hunk, chunks }: { hunk: DiffHunk; chunks: Chunks | undefined }) {
  const rows = useMemo(() => splitRows(hunk), [hunk]);
  return (
    <table className="hunk-table hunk-split">
      <colgroup>
        <col className="dl-col-num" />
        <col />
        <col className="dl-col-num" />
        <col />
      </colgroup>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className="dl">
            {[row.left, row.right].map((side, s) =>
              side ? (
                <Side key={s} line={side.line} chunks={chunks?.[side.index]} old={s === 0} />
              ) : (
                <Blank key={s} />
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Side({
  line,
  chunks,
  old,
}: {
  line: DiffLine;
  chunks: Chunks[number] | undefined;
  old: boolean;
}) {
  return (
    <>
      <td className={`dl-num dl-${line.type}`}>{(old ? line.oldLine : line.newLine) ?? ""}</td>
      <td className={`dl-text dl-${line.type}`}>
        <Text line={line} chunks={chunks} />
      </td>
    </>
  );
}

function Blank() {
  return (
    <>
      <td className="dl-num dl-blank" />
      <td className="dl-text dl-blank" />
    </>
  );
}
