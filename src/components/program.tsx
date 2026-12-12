"use client";

import type { BlockOnePlan, PlanBlock } from "@/data/block-1";
import { useResource } from "@/lib/client/api";
import { target, todayIn } from "@/lib/client/format";
import { Loading, PageShell, ResourceError } from "@/components/ui";
import styles from "./program.module.css";

/** Shown only on hosted deployments; local mode has no sign-in. POST so another site cannot trigger it with a link. */
function SignOut() {
  return <form method="post" action="/auth/sign-out"><button type="submit" className="text-button">Sign out</button></form>;
}

interface ProgramRotation { day: string; variants: PlanBlock[] }

function rotationNotice(rotation: ProgramRotation): string {
  const names = rotation.variants.map((variant) => variant.name);
  const listed = names.length === 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${listed} take turns. The plan moves to the next one only after a completed session; a missed session does not advance it.`;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** How a queue plan picks the day's workout, in the owner's words. */
export const QUEUE_RULE = "The workout you have not done for longest comes up next. Days you do not train are not counted as missed.";

/** What an extra is, in the owner's words. */
const EXTRAS_RULE = "Never planned on a day. On a day you do one, choose it with Add workout on Today.";

function Workout({ block }: { block: PlanBlock }) {
  return <section className={styles.block}><h3>{block.name}{!block.required ? " (optional)" : ""}</h3><p className="muted small">{block.summary}</p>{block.setupNotes && <p className="small" style={{ marginTop: 8 }}>{block.setupNotes}</p>}<ol className={styles.prescriptions}>{block.activities.map((activity) => <li key={activity.key}><strong>{activity.name}</strong>{target(activity)}{activity.loadReference && <p className="muted small">Starting reference: {activity.loadReference.label ?? (activity.loadReference.mode === "bodyweight" ? "Bodyweight" : activity.loadReference.mode === "no_load" ? "No load" : `${activity.loadReference.mode === "added_weight" ? "+" : ""}${activity.loadReference.value}${activity.loadReference.valueMax ? `–${activity.loadReference.valueMax}` : ""} ${activity.loadReference.unit ?? ""}`)}</p>}</li>)}</ol>{block.kind === "flexibility" && <><p className="small">Two full rounds of eight holds. Hold for 30 seconds, then 15 seconds to rest and prepare; the next hold starts automatically.</p><ol className={styles.prescriptions}>{(block.activities[0].details?.holds as { name: string; side: string | null }[]).map((hold, i) => <li key={i}>{hold.name}{hold.side ? `, ${hold.side}` : ""}</li>)}</ol></>}</section>;
}

/** Today is this device's date in the plan's `timeZone`, which the server supplies. */
export function Program({ canSignOut = false, timeZone }: { canSignOut?: boolean; timeZone?: string }) {
  const { data, error, errorCode, reload } = useResource<{ program: BlockOnePlan; lowerVariants?: PlanBlock[]; rotations?: ProgramRotation[] }>("/api/program");
  const plan = data?.program;
  const date = todayIn(timeZone);
  const currentDay = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" }).format(new Date(`${date}T12:00:00Z`)).toLowerCase();
  const week = plan ? Math.floor((Date.parse(date) - Date.parse(plan.startsOn)) / 604800000) + 1 : 1;
  const rotations = data?.rotations ?? [];
  const queue = plan?.queue ?? [];
  const extras = plan?.extras ?? [];
  const rotationFor = (day: string) => rotations.find((rotation) => rotation.day === day);
  // A rotation day lists every variant, then the day's other workouts.
  const dayWorkouts = (day: string): PlanBlock[] => {
    const scheduled = plan?.schedule[day] ?? [];
    const rotation = rotationFor(day);
    if (!rotation) return scheduled;
    const keys = new Set(rotation.variants.map((variant) => variant.key));
    return [...rotation.variants, ...scheduled.filter((block) => !keys.has(block.key))];
  };
  const weekdays = queue.length ? WEEKDAYS.filter((day) => (plan?.schedule[day] ?? []).length) : WEEKDAYS;
  return <PageShell title="Program" action={canSignOut ? <SignOut /> : undefined} subtitle={plan ? `${plan.name} · Week ${week} of ${plan.totalWeeks}` : "Your approved training plan"}>
    {error ? <ResourceError message={error} code={errorCode} retry={reload} /> : !plan ? <Loading label="Loading your program…" /> : <>
      <div className={styles.intro}><p className={`muted ${styles.version}`}>Version {plan.version}</p><p>Weeks 1–2 collect load, reps, RIR and rest. Starting loads are references; actual entries begin blank.</p><p className="muted small">This plan is read-only. Changes come from your weekly Fitness project review.</p></div>
      {queue.length > 0 && <section className={styles.section} aria-labelledby="queue-title">
        <h2 id="queue-title" className={styles.sectionTitle}>Workout queue</h2>
        <p className={styles.notice}>{QUEUE_RULE}</p>
        <ol className={styles.queue}>{queue.map((block, index) => <li key={block.key}><details className={styles.day} open={index === 0}><summary><strong>{index + 1}. {block.name}</strong><span>{block.estimatedMinutes > 0 ? `${block.estimatedMinutes} min` : block.summary}</span></summary><div className={styles.dayContents}><Workout block={block} /></div></details></li>)}</ol>
      </section>}
      {weekdays.length > 0 && <section className={styles.section} aria-labelledby={queue.length ? "fixed-title" : undefined}>
        {queue.length > 0 && <h2 id="fixed-title" className={styles.sectionTitle}>Fixed to a weekday</h2>}
        {weekdays.map((day) => <details className={styles.day} key={day} open={!queue.length && day === currentDay}><summary><strong>{day[0].toUpperCase() + day.slice(1)}</strong><span>{(plan.schedule[day] ?? []).filter((block) => block.category === "main").map((block) => block.name).join(", ")}</span></summary><div className={styles.dayContents}>{rotationFor(day) && <p className={styles.notice}>{rotationNotice(rotationFor(day)!)}</p>}{dayWorkouts(day).map((block) => <Workout key={block.key} block={block} />)}</div></details>)}
      </section>}
      {extras.length > 0 && <section className={styles.section} aria-labelledby="extras-title">
        <h2 id="extras-title" className={styles.sectionTitle}>Add when you want</h2>
        <p className={styles.notice}>{EXTRAS_RULE}</p>
        {extras.map((block) => <details className={styles.day} key={block.key}><summary><strong>{block.name}</strong><span>{block.estimatedMinutes > 0 ? `${block.estimatedMinutes} min` : block.summary}</span></summary><div className={styles.dayContents}><Workout block={block} /></div></details>)}
      </section>}
    </>}
  </PageShell>;
}
