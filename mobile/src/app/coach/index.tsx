import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { hasSummary, listClients, unreadReplies, type ClientRow } from '@/cloud/coachApi';
import { useCloud } from '@/cloud/CloudProvider';
import { coachAccessLabel, coachUnlocked } from '@/data/coachAccess';
import { errorText } from '@/cloud/supabase';
import { attentionScore, flags, timeAgo as ago } from '@/data/sharing';
import { useStore } from '@/data/store';
import { C } from '@/theme';
import { Btn, Card, CardTitle, Empty, Label, Meta, Row, Screen, Tag } from '@/ui/kit';
import { DraftsSummaryCard } from '@/ui/AiDrafts';
import { SignInButton } from '@/ui/SignIn';

const INVITE_PAGE = 'https://nish2320-dev.github.io/wrokout-for-fat2flat/join/';

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n * 10) / 10)}`;

/** The coach's home: their invite code and every client, the ones needing a nudge first. */
export default function CoachHome() {
  const router = useRouter();
  const cloud = useCloud();
  const { state } = useStore();
  const [clients, setClients] = useState<ClientRow[] | null>(null);
  const [unread, setUnread] = useState<Set<string>>(new Set());
  const [name, setName] = useState(state.profile.name);
  const [busy, setBusy] = useState(false);
  const coachId = cloud.coach ? cloud.userId : null;

  const load = useCallback(async () => {
    if (!coachId) return;
    try {
      setClients(await listClients(coachId));
      setUnread(await unreadReplies(coachId).catch(() => new Set<string>()));
    } catch (e) {
      Alert.alert('Could not load clients', errorText(e));
      setClients((c) => c ?? []);
    }
  }, [coachId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  if (!cloud.enabled) {
    return (
      <Screen>
        <Card>
          <CardTitle>Coming soon</CardTitle>
          <Meta>Coaching isn’t switched on in this version of the app yet.</Meta>
        </Card>
      </Screen>
    );
  }

  if (!cloud.userId) {
    return (
      <Screen>
        <Card>
          <CardTitle>Coach your clients</CardTitle>
          <Meta style={{ marginBottom: 12 }}>
            Sign in to get your coach code. Clients enter it in their app to share their workouts, weight, meals and check-ins with you.
          </Meta>
          <SignInButton />
        </Card>
      </Screen>
    );
  }

  if (!cloud.coach) {
    const create = async () => {
      setBusy(true);
      try {
        await cloud.becomeCoach(name.trim());
      } catch (e) {
        Alert.alert('Could not set up coaching', errorText(e));
      } finally {
        setBusy(false);
      }
    };
    return (
      <Screen>
        <Card>
          <CardTitle>Set up coaching</CardTitle>
          <Meta>Your clients will see this name on notes you send them.</Meta>
          <TextInput value={name} onChangeText={setName} placeholder="e.g. Coach Nish" placeholderTextColor={C.faint} style={s.input} maxLength={60} />
          <Btn label={busy ? 'Setting up…' : 'Get my coach code'} icon="key-outline" onPress={create} disabled={!name.trim() || busy} />
        </Card>
      </Screen>
    );
  }

  const code = cloud.coach.code;
  const invite = () =>
    Share.share({
      message: `Join me on Fat2Flat Fitness! Tap this link to get the app and connect with me: ${INVITE_PAGE}?code=${code}\n\n(My coach code is ${code}.)`,
    });

  const now = Date.now();
  const sorted = [...(clients ?? [])].sort((a, b) => {
    const sa = hasSummary(a.summary) ? attentionScore(a.summary, now) : 1000;
    const sb = hasSummary(b.summary) ? attentionScore(b.summary, now) : 1000;
    return sb - sa || a.name.localeCompare(b.name);
  });
  const needing = sorted.filter((c) => !hasSummary(c.summary) || flags(c.summary, now)[0].tone !== 'green').length;

  const access = coachAccessLabel(cloud.coach, now);
  if (!coachUnlocked(cloud.coach, now)) {
    return (
      <Screen>
        <Card style={{ gap: 8 }}>
          <View style={s.lockIcon}>
            <Ionicons name="lock-closed" size={26} color={C.red} />
          </View>
          <CardTitle>{cloud.coach.access === 'paused' ? 'Your coaching access is paused' : 'Your free coaching trial has ended'}</CardTitle>
          <Meta>
            Your clients and their data are safe, and they can keep using the app on their own. Contact Fat2Flat to switch your coaching back on.
          </Meta>
          <Btn label="Check again" icon="refresh" ghost onPress={() => cloud.refresh()} style={{ marginTop: 6 }} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen>
      {access.daysLeft !== null ? (
        <Card style={{ gap: 2 }}>
          <Row style={{ justifyContent: 'flex-start', gap: 8 }}>
            <Ionicons name="time-outline" size={18} color={access.tone === 'amber' ? C.red : C.muted} />
            <CardTitle>Free coaching trial: {access.daysLeft} day{access.daysLeft === 1 ? '' : 's'} left</CardTitle>
          </Row>
          <Meta>To keep coaching after your trial, contact Fat2Flat.</Meta>
        </Card>
      ) : null}
      <Card style={s.codeCard}>
        <Label style={{ color: 'rgba(255,255,255,0.65)' }}>YOUR COACH CODE</Label>
        <Text style={s.code} selectable>
          {code}
        </Text>
        <Meta style={{ color: 'rgba(255,255,255,0.65)' }}>Clients enter this in Profile → Join my coach.</Meta>
        <Btn label="Invite a client" icon="share-outline" onPress={invite} style={{ marginTop: 12 }} />
      </Card>

      {clients && clients.length ? <DraftsSummaryCard clients={clients} /> : null}

      <Row style={{ paddingHorizontal: 2 }}>
        <Text style={s.h2}>
          {clients === null ? 'Clients' : `${clients.length} client${clients.length === 1 ? '' : 's'}`}
          {clients && clients.length > 0 ? <Text style={s.h2sub}> · {needing} need{needing === 1 ? 's' : ''} attention</Text> : null}
        </Text>
        <Pressable onPress={load} hitSlop={10} accessibilityLabel="Refresh">
          <Ionicons name="refresh" size={20} color={C.red} />
        </Pressable>
      </Row>

      {clients === null ? (
        <ActivityIndicator color={C.red} style={{ marginTop: 20 }} />
      ) : clients.length === 0 ? (
        <Card>
          <Empty icon="people-outline" title="No clients yet" body="Tap “Invite a client” to send your code. They’ll appear here as soon as they join." />
        </Card>
      ) : (
        <Card flush>
          {sorted.map((c, i) => (
            <Pressable
              key={c.user_id}
              onPress={() => router.push({ pathname: '/coach/[id]', params: { id: c.user_id } })}
              style={({ pressed }) => [s.row, i > 0 && s.rowLine, pressed && { opacity: 0.6 }]}>
              <View style={s.avatar}>
                <Text style={s.avatarText}>{c.name.trim().charAt(0).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Row style={{ justifyContent: 'flex-start', gap: 6 }}>
                  <Text style={s.name}>{c.name}</Text>
                  {unread.has(c.user_id) ? <Tag label="New message" /> : null}
                </Row>
                {hasSummary(c.summary) ? (
                  <>
                    <View style={s.tags}>
                      {flags(c.summary, now).slice(0, 2).map((f) => (
                        <Tag key={f.key} label={f.label} tone={f.tone} />
                      ))}
                    </View>
                    <Meta numberOfLines={1}>
                      {c.summary.plannedThisWeek !== null
                        ? `${c.summary.workoutsThisWeek}/${c.summary.plannedThisWeek} workouts`
                        : `${c.summary.workoutsThisWeek} workouts this week`}
                      {c.summary.weightStart !== null && c.summary.weightNow !== null
                        ? ` · ${signed(c.summary.weightNow - c.summary.weightStart)} ${c.summary.units} total`
                        : ''}
                      {` · updated ${ago(c.updated_at, now)}`}
                    </Meta>
                  </>
                ) : (
                  <Meta>Joined {ago(c.joined_at, now)} · waiting for their first sync</Meta>
                )}
              </View>
              <Ionicons name="chevron-forward" size={16} color={C.faint} />
            </Pressable>
          ))}
        </Card>
      )}

      {clients && clients.length > 0 ? (
        <Row style={{ gap: 9 }}>
          <Btn label="Send a workout" icon="barbell-outline" ghost onPress={() => router.push('/coach/workout')} style={{ flex: 1 }} />
          <Btn label="Send a meal plan" icon="restaurant-outline" ghost onPress={() => router.push('/coach/mealplan')} style={{ flex: 1 }} />
        </Row>
      ) : null}
      {clients && clients.length > 0 ? (
        <Btn label="Message all clients" icon="megaphone-outline" onPress={() => router.push('/coach/broadcast')} />
      ) : null}

      {cloud.coach ? <NotifyCard /> : null}

      {cloud.coach ? (
        <Card>
          <Row>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <CardTitle>AI check-ins</CardTitle>
              <Meta style={{ marginTop: 2 }}>
                Your AI assistant messages each client who allows it: a check-in around 7 pm their time about any goal they missed (workouts, meals, water, calories, protein, carbs or fat), a 2 pm reminder if they haven’t logged food or water, and a summary on Sunday evenings, adjusting their targets when their week calls for it. On Sundays it also drafts next week’s workouts and meal plan for you to review and send. You see every message in their chat.
              </Meta>
            </View>
            <Switch
              value={cloud.coach.agentOn}
              onValueChange={(on) => cloud.setAgentOn(on).catch((e) => Alert.alert('Could not change AI check-ins', errorText(e)))}
              trackColor={{ true: C.red, false: C.line }}
            />
          </Row>
        </Card>
      ) : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  lockIcon: { width: 56, height: 56, borderRadius: 16, backgroundColor: C.redWash, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  input: {
    height: 44,
    borderRadius: 12,
    backgroundColor: C.wash,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 12,
    fontSize: 15,
    fontWeight: '600',
    color: C.ink,
    marginVertical: 12,
  },
  codeCard: { backgroundColor: C.ink, borderColor: C.ink },
  code: { fontSize: 38, fontWeight: '800', letterSpacing: 8, color: '#fff', marginVertical: 4 },
  h2: { fontSize: 17, fontWeight: '800', color: C.ink, letterSpacing: -0.3 },
  h2sub: { fontSize: 13, fontWeight: '600', color: C.muted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 14, paddingVertical: 12 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.redWash, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '800', color: C.red },
  name: { fontSize: 15, fontWeight: '800', color: C.ink },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
});

const NOTIFY_ROWS: { key: 'workouts' | 'checkins' | 'weighins' | 'summary'; label: string; detail: string }[] = [
  { key: 'workouts', label: 'Workouts finished', detail: '“Priya finished Upper A (12 sets)”' },
  { key: 'checkins', label: 'Weekly check-ins', detail: '“Priya did their weekly check-in: 168.2 lb, waist −1 in”' },
  { key: 'weighins', label: 'Weigh-ins', detail: '“Priya weighed in: 168.2 lb (−0.6 this week)”' },
  { key: 'summary', label: 'Evening summary', detail: 'One message around 8 pm: who worked out, checked in, and who’s behind.' },
];

/** Which client activity pings the coach's phone. */
function NotifyCard() {
  const cloud = useCloud();
  const n = cloud.coach!.notify;
  return (
    <Card style={{ gap: 12 }}>
      <CardTitle>Notify me when clients…</CardTitle>
      {NOTIFY_ROWS.map((r) => (
        <Row key={r.key}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={{ fontSize: 14, fontWeight: '700', color: C.ink }}>{r.label}</Text>
            <Meta>{r.detail}</Meta>
          </View>
          <Switch
            value={n[r.key]}
            onValueChange={(on) => cloud.setNotify({ [r.key]: on }).catch((e) => Alert.alert('Could not change notifications', errorText(e)))}
            trackColor={{ true: C.red, false: C.line }}
          />
        </Row>
      ))}
      <Meta>Messages and finished workouts you sent always notify you.</Meta>
    </Card>
  );
}
