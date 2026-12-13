/** @mechanic tracking */
import type { StatusMark } from '@drums/protocol';

type Span = readonly [start: number, end: number];

/** The spans each agent spent in `status`, from its marks: each lasts until that agent's next mark, or `now`. */
export function spansIn(marks: readonly StatusMark[], status: StatusMark['status'], now: number): Span[] {
  const byAgent = new Map<string, StatusMark[]>();
  for (const mark of marks) byAgent.set(mark.agent, [...(byAgent.get(mark.agent) ?? []), mark]);
  const spans: Span[] = [];
  for (const list of byAgent.values()) {
    const sorted = [...list].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.seq - b.seq);
    sorted.forEach((mark, i) => {
      if (mark.status !== status) return;
      const start = Date.parse(mark.at);
      const end = i + 1 < sorted.length ? Date.parse(sorted[i + 1]!.at) : now;
      if (end > start) spans.push([start, end]);
    });
  }
  return spans;
}

/** The length of the union of the spans: time when at least one of them was open. */
export function unionLength(spans: readonly Span[]): number {
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let open: [number, number] | undefined;
  for (const [start, end] of sorted) {
    if (open && start <= open[1]) open[1] = Math.max(open[1], end);
    else {
      if (open) total += open[1] - open[0];
      open = [start, end];
    }
  }
  return open ? total + open[1] - open[0] : total;
}
