export type SubtaskExecutionTiming = {
  elapsedMs: number;
  runningSince: number | null;
};

export function subtaskExecutionDuration(timing: SubtaskExecutionTiming | undefined, now: number): number | undefined {
  if (!timing || !Number.isFinite(timing.elapsedMs) || timing.elapsedMs < 0) return undefined;
  const live = timing.runningSince != null && Number.isFinite(timing.runningSince)
    ? Math.max(0, now - timing.runningSince) : 0;
  return timing.elapsedMs + live;
}
