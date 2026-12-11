import type { CoachMealPlan, PlanMeal } from '@/data/coachMealPlans';
import type { CoachWorkout, CoachWorkoutItem } from '@/data/coachWorkouts';
import type { ClientSummary, SharedSnapshot } from '@/data/sharing';
import type { CoachTargets } from '@/data/types';
import { sendPush } from '@/notify';

import { PHOTO_BUCKET, supabase } from './supabase';

/** What the coach screens read. Row-level security limits every query to the coach's own clients. */

export type ClientRow = {
  user_id: string;
  name: string;
  share_photos: boolean;
  push_token: string | null;
  summary: ClientSummary | Record<string, never>;
  updated_at: string;
  joined_at: string;
};

export type ClientDetail = ClientRow & {
  snapshot: SharedSnapshot | Record<string, never>;
  coach_targets: (CoachTargets & { by?: 'ai' }) | null;
  ai_checkins: boolean;
  agent_paused: boolean;
};

export type SentNote = { id: string; body: string; created_at: string; read_at: string | null; from_client: boolean; from_agent?: boolean };

const sb = () => {
  if (!supabase) throw new Error('Coach features are not set up in this version.');
  return supabase;
};

/** True once the client's phone has uploaded at least one summary. */
export const hasSummary = (s: ClientRow['summary']): s is ClientSummary => (s as ClientSummary).v === 1;

export async function listClients(coachId: string): Promise<ClientRow[]> {
  const { data, error } = await sb()
    .from('clients')
    .select('user_id, name, share_photos, push_token, summary, updated_at, joined_at')
    .eq('coach_id', coachId);
  if (error) throw error;
  return (data ?? []) as ClientRow[];
}

export async function getClient(clientId: string): Promise<ClientDetail | null> {
  const { data, error } = await sb()
    .from('clients')
    .select('user_id, name, share_photos, push_token, summary, snapshot, coach_targets, ai_checkins, agent_paused, updated_at, joined_at')
    .eq('user_id', clientId)
    .maybeSingle();
  if (error) throw error;
  return data as ClientDetail | null;
}

export async function clientNotes(clientId: string): Promise<SentNote[]> {
  const { data, error } = await sb()
    .from('messages')
    .select('id, body, created_at, read_at, from_client, from_agent')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false })
    .limit(60);
  if (error) throw error;
  return (data ?? []) as SentNote[];
}

export async function sendNote(coachId: string, coachName: string, client: Pick<ClientRow, 'user_id' | 'push_token'>, body: string) {
  const text = body.trim();
  const { error } = await sb().from('messages').insert({ coach_id: coachId, client_id: client.user_id, body: text });
  if (error) throw error;
  if (client.push_token) await sendPush(client.push_token, coachName, text);
}

export async function removeClient(clientId: string) {
  const { error } = await sb().from('clients').delete().eq('user_id', clientId);
  if (error) throw error;
}

/** Temporary links to a client's shared photos, keyed by file name. */
export async function photoUrls(clientId: string, names: string[]): Promise<Record<string, string>> {
  if (names.length === 0) return {};
  const { data } = await sb()
    .storage.from(PHOTO_BUCKET)
    .createSignedUrls(names.map((n) => `${clientId}/${n}`), 3600);
  const out: Record<string, string> = {};
  data?.forEach((d, i) => {
    if (d.signedUrl) out[names[i]] = d.signedUrl;
  });
  return out;
}

/** Clients with replies the coach hasn't read yet. */
export async function unreadReplies(coachId: string): Promise<Set<string>> {
  const { data } = await sb()
    .from('messages')
    .select('client_id')
    .eq('coach_id', coachId)
    .eq('from_client', true)
    .is('read_at', null);
  return new Set((data ?? []).map((r: { client_id: string }) => r.client_id));
}

export async function markRepliesRead(clientId: string) {
  await sb().from('messages').update({ read_at: new Date().toISOString() }).eq('client_id', clientId).eq('from_client', true).is('read_at', null);
}

/** Sets the client's daily calories, protein and (optionally) workouts per week; their app applies it on next open. */
export async function setTargets(
  clientId: string,
  t: { calorieGoal: number; proteinGoal: number; carbGoal: number | null; fatGoal: number | null; daysPerWeek: 3 | 4 | 5 | null; note: string },
) {
  const { error } = await sb().rpc('set_client_targets', { p_client: clientId, p_targets: t });
  if (error) throw error;
}

/** Workouts the coach sent this client, newest first. */
export async function sentWorkouts(clientId: string): Promise<CoachWorkout[]> {
  const { data, error } = await sb()
    .from('coach_workouts')
    .select('id, name, note, items, created_at, done_at')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) throw error;
  return (data ?? []) as CoachWorkout[];
}

/** Sends a workout to each client and lets their phones know. Returns how many got it. */
export async function sendWorkout(
  coachName: string,
  clients: Pick<ClientRow, 'user_id' | 'push_token'>[],
  w: { name: string; note: string; items: CoachWorkoutItem[] },
) {
  const { data, error } = await sb().rpc('send_coach_workout', {
    p_clients: clients.map((c) => c.user_id),
    p_name: w.name.trim(),
    p_note: w.note.trim(),
    p_items: w.items,
  });
  if (error) throw error;
  await Promise.all(
    clients.filter((c) => c.push_token).map((c) => sendPush(c.push_token!, coachName, `New workout for you: ${w.name.trim()} 💪`).catch(() => {})),
  );
  return data as number;
}

export async function deleteWorkout(id: string) {
  const { error } = await sb().from('coach_workouts').delete().eq('id', id);
  if (error) throw error;
}

/** Pauses or resumes the AI check-ins for one client. */
export async function setClientAgent(clientId: string, paused: boolean) {
  const { error } = await sb().rpc('set_client_agent', { p_client: clientId, p_paused: paused });
  if (error) throw error;
}

/** The client's current meal plan from this coach (the newest one), or null. */
export async function latestMealPlan(clientId: string): Promise<CoachMealPlan | null> {
  const { data, error } = await sb()
    .from('coach_meal_plans')
    .select('id, name, note, meals, created_at')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return ((data ?? [])[0] as CoachMealPlan | undefined) ?? null;
}

/** Sends a meal plan to each client and lets their phones know. Returns how many got it. */
export async function sendMealPlan(
  coachName: string,
  clients: Pick<ClientRow, 'user_id' | 'push_token'>[],
  plan: { name: string; note: string; meals: PlanMeal[] },
) {
  const { data, error } = await sb().rpc('send_coach_meal_plan', {
    p_clients: clients.map((c) => c.user_id),
    p_name: plan.name.trim(),
    p_note: plan.note.trim(),
    p_meals: plan.meals,
  });
  if (error) throw error;
  await Promise.all(
    clients.filter((c) => c.push_token).map((c) => sendPush(c.push_token!, coachName, `New meal plan for you: ${plan.name.trim()} 🍽️`).catch(() => {})),
  );
  return data as number;
}

/** Removes the client's meal plans from this coach; their app goes back to the automatic meal plan. */
export async function removeMealPlans(clientId: string) {
  const { error } = await sb().from('coach_meal_plans').delete().eq('client_id', clientId);
  if (error) throw error;
}

/** A workout or meal plan the AI agent drafted for the coach to approve. */
export type AgentDraft =
  | { id: string; client_id: string; kind: 'workout'; payload: { name: string; note: string; items: CoachWorkoutItem[] }; reason: string; created_at: string }
  | { id: string; client_id: string; kind: 'mealplan'; payload: { name: string; note: string; meals: PlanMeal[] }; reason: string; created_at: string };

/** Drafts waiting for the coach, newest first (optionally for one client). */
export async function pendingDrafts(clientId?: string): Promise<AgentDraft[]> {
  let q = sb().from('agent_drafts').select('id, client_id, kind, payload, reason, created_at').eq('status', 'pending').order('created_at', { ascending: false }).limit(100);
  if (clientId) q = q.eq('client_id', clientId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as AgentDraft[];
}

export async function markDraft(id: string, status: 'sent' | 'dismissed') {
  const { error } = await sb().from('agent_drafts').update({ status }).eq('id', id);
  if (error) throw error;
}

/** Sends a draft to its client as it is, then marks it sent. */
export async function sendDraft(coachName: string, client: Pick<ClientRow, 'user_id' | 'push_token'>, d: AgentDraft) {
  if (d.kind === 'workout') await sendWorkout(coachName, [client], d.payload);
  else await sendMealPlan(coachName, [client], d.payload);
  await markDraft(d.id, 'sent');
}

/** Sends the same message to several clients at once (each sees it in their own chat), with a notification. */
export async function sendNoteToMany(coachId: string, coachName: string, clients: Pick<ClientRow, 'user_id' | 'push_token'>[], body: string) {
  const text = body.trim();
  const { error } = await sb()
    .from('messages')
    .insert(clients.map((c) => ({ coach_id: coachId, client_id: c.user_id, body: text })));
  if (error) throw error;
  await Promise.all(clients.filter((c) => c.push_token).map((c) => sendPush(c.push_token!, coachName, text).catch(() => {})));
  return clients.length;
}

// ── The app owner's view of every coach (admin_coaches / admin_set_coach; the server checks it's the owner) ──

export type AdminCoach = {
  user_id: string;
  name: string;
  code: string;
  status: 'trial' | 'active' | 'paused';
  trial_ends_at: string;
  created_at: string;
  client_count: number;
  /** Clients whose phone synced in the last 7 days. */
  active_7d: number;
  clients: { name: string; joined_at: string; updated_at: string }[];
};

export async function adminCoaches(): Promise<AdminCoach[]> {
  const { data, error } = await sb().rpc('admin_coaches');
  if (error) throw error;
  return (data ?? []) as AdminCoach[];
}

/** 'active' switches a coach on with no end date; 'paused' switches them off; 'trial' with days adds trial days. */
export async function adminSetCoach(coachId: string, status: AdminCoach['status'], trialDays?: number) {
  const { error } = await sb().rpc('admin_set_coach', { p_coach: coachId, p_status: status, p_trial_days: trialDays ?? null });
  if (error) throw error;
}
