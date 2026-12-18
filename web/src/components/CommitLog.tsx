import { useMemo, useState } from "react";
import type { CommitRef } from "sylva-shared";
import { layoutLanes, type LaneRow, type LaneSegment } from "../lib/lanes";
import { useCommitLog } from "../lib/queries";
import { useSylva, type DiffSelection } from "../state/store";
import { CommitCard, CommitFiles } from "./CommitGraph";
import { HoverCard } from "./HoverCard";

/** Row height and lane spacing, in px. The row's CSS height must match ROW. */
const ROW = 26;
const LANE = 12;
const MID = ROW / 2;
/** Past this many lanes the graph is clipped rather than eating the subjects. */
const MAX_LANES = 8;

const x = (lane: number) => LANE / 2 + 2 + lane * LANE;

/**
 * Plain history: every commit reachable from HEAD — or from every branch —
 * newest first, with the lanes drawn beside it. "This branch against its base"
 * answers one question; this answers the everyday one, "what happened here
 * lately", which the compare view could only answer for commits main didn't
 * have yet.
 */
export function CommitLog({
  worktreeId,
  all,
  selection,
  onSelect,
}: {
  worktreeId: string;
  all: boolean;
  selection: DiffSelection | null;
  onSelect: (selection: DiffSelection | null) => void;
}) {
  const head = useSylva((s) => s.statuses[worktreeId]?.head);
  const log = useCommitLog(worktreeId, all, head);
  const [openSha, setOpenSha] = useState<string | null>(null);

  const commits = useMemo(() => log.data?.pages.flatMap((p) => p.commits) ?? [], [log.data]);
  const rows = useMemo(() => layoutLanes(commits), [commits]);
  const lanes = Math.min(MAX_LANES, Math.max(1, ...rows.map((r) => r.width)));

  if (log.isLoading) return <div className="graph-note">Reading the history…</div>;
  if (log.isError) return <div className="graph-note">Couldn't read the history.</div>;
  if (commits.length === 0) return <div className="graph-note">No commits yet.</div>;

  const toggle = (sha: string) => {
    setOpenSha((current) => (current === sha ? null : sha));
    if (openSha === sha && selection?.commit === sha) onSelect(null);
  };

  return (
    <div className="log">
      <ul className="log-list" style={{ ["--log-graph" as string]: `${lanes * LANE + 4}px` }}>
        {commits.map((commit, i) => {
          const row = rows[i];
          if (!row) return null;
          const open = openSha === commit.sha;
          return (
            <li key={commit.sha} className={`log-item ${open ? "log-item-open" : ""}`}>
              <HoverCard
                className="graph-row-anchor"
                placement="beside"
                card={<CommitCard commit={commit} />}
              >
                <div
                  className="log-row"
                  tabIndex={0}
                  role="button"
                  aria-expanded={open}
                  onClick={() => toggle(commit.sha)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggle(commit.sha);
                    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      const item = e.currentTarget.closest(".log-item");
                      const next =
                        e.key === "ArrowDown"
                          ? item?.nextElementSibling
                          : item?.previousElementSibling;
                      next?.querySelector<HTMLElement>(".log-row")?.focus();
                    }
                  }}
                >
                  <LaneCell row={row} lanes={lanes} merge={(commit.parents?.length ?? 0) > 1} />
                  <span className="log-subject">
                    <Refs refs={commit.refs ?? []} />
                    <span className="log-subject-text">{commit.subject}</span>
                  </span>
                  <span className="log-author">{commit.author}</span>
                  <span className="log-when">{commit.relative}</span>
                </div>
              </HoverCard>

              {open && (
                <div className="log-files">
                  <ThroughCell lanes={row.through} width={lanes} />
                  <div className="log-files-list">
                    <CommitFiles
                      worktreeId={worktreeId}
                      sha={commit.sha}
                      selection={selection}
                      onSelect={onSelect}
                    />
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {log.hasNextPage && (
        <button
          className="log-more"
          disabled={log.isFetchingNextPage}
          onClick={() => void log.fetchNextPage()}
          data-tip="Load the next hundred commits"
        >
          {log.isFetchingNextPage ? "Reading…" : "Load older commits"}
        </button>
      )}
    </div>
  );
}

function curve(seg: LaneSegment, y0: number, y1: number): string {
  const a = x(seg.from);
  const b = x(seg.to);
  if (a === b) return `M${a} ${y0}V${y1}`;
  const bend = (y1 - y0) / 2;
  return `M${a} ${y0}C${a} ${y0 + bend} ${b} ${y1 - bend} ${b} ${y1}`;
}

function LaneCell({ row, lanes, merge }: { row: LaneRow; lanes: number; merge: boolean }) {
  return (
    <svg className="log-graph" width={lanes * LANE + 4} height={ROW} aria-hidden>
      {row.top.map((seg, i) => (
        <path key={`t${i}`} d={curve(seg, 0, MID)} className={`lane-${seg.from % 6}`} />
      ))}
      {row.bottom.map((seg, i) => (
        <path key={`b${i}`} d={curve(seg, MID, ROW)} className={`lane-${seg.to % 6}`} />
      ))}
      <circle
        cx={x(row.col)}
        cy={MID}
        r={merge ? 3 : 3.5}
        className={`lane-dot lane-${row.col % 6} ${merge ? "lane-dot-merge" : ""}`}
      />
    </svg>
  );
}

/** The lanes carried on past an opened commit, so its file list doesn't cut the graph. */
function ThroughCell({ lanes, width }: { lanes: number[]; width: number }) {
  const w = width * LANE + 4;
  return (
    <span className="log-graph log-graph-through" aria-hidden>
      <svg viewBox={`0 0 ${w} 10`} preserveAspectRatio="none">
        {lanes.map((lane) => (
          <path
            key={lane}
            d={`M${x(lane)} 0V10`}
            className={`lane-${lane % 6}`}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
    </span>
  );
}

const REF_TIP: Record<CommitRef["kind"], string> = {
  head: "You are here — HEAD",
  branch: "Branch",
  remote: "Remote branch",
  tag: "Tag",
};

/**
 * Branch and tag names, as small labels before the subject. Where HEAD is gets
 * the strong one; remote branches step back, since they mostly repeat a local
 * name that is already there.
 */
function Refs({ refs }: { refs: CommitRef[] }) {
  return (
    <>
      {refs.map((ref) => (
        <span
          key={`${ref.kind}:${ref.name}`}
          className={`log-ref log-ref-${ref.kind}`}
          data-tip={REF_TIP[ref.kind]}
        >
          {ref.name}
        </span>
      ))}
    </>
  );
}
