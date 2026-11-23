/** What the usage page shows. Counts cover demos created in the chosen window. */
export interface InsightsReport {
  window: { days: number; productSlug: string | null; since: string };
  totals: {
    started: number;
    completed: number;
    abandoned: number;
    inProgress: number;
    /** completed / (completed + abandoned); null when nothing has finished yet. */
    completionRate: number | null;
    /** Average start-to-end time of completed demos, in seconds. */
    avgDurationSeconds: number | null;
  };
  byProduct: { productSlug: string; name: string; started: number; completed: number; avgDurationSeconds: number | null }[];
  skippedSteps: { stepId: string; title: string; productSlug: string; productName: string; skipped: number; demos: number }[];
  slowSteps: { stepId: string; title: string; productSlug: string; plannedMinutes: number; avgMinutes: number; demos: number }[];
  unanswered: { question: string; count: number; lastAskedAt: string; productSlugs: string[] }[];
  nextSteps: { nextStep: string; count: number }[];
  presenters: { userId: string; displayName: string; email: string; started: number; completed: number; lastDemoAt: string }[];
}
