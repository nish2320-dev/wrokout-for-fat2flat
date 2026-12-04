import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useCloud } from '@/cloud/CloudProvider';
import { itemsFromWorkout } from '@/data/coachWorkouts';
import { shouldAskForReview } from '@/data/extras';
import { askForReview } from '@/review';

import { amountLabel, byId, exerciseName, kindOf } from '@/data/exercises';
import { finished, fmtDate, lastSession, previousBest } from '@/data/stats';
import { useActiveWorkout, useStore } from '@/data/store';
import { fmtWeight } from '@/data/units';
import { cancelRestEnd, scheduleRestEnd } from '@/notify';
import { C } from '@/theme';
import { Btn, Card, CardTitle, Empty, Meta, Row, Screen, Tag } from '@/ui/kit';

const REST_SECONDS = 90;

export default function ActiveWorkoutScreen() {
  const router = useRouter();
  const workout = useActiveWorkout();
  const cloud = useCloud();
  const { state, addSet, updateSet, toggleSetDone, finishWorkout, discardWorkout, removeExercise, updateProfile, saveMyWorkout } = useStore();

  const [now, setNow] = useState(Date.now());
  // The rest timer is an end time, not a counter, so it stays right while the
  // phone is locked or the app is in the background and the ticker is paused.
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null);
  const [restTotal, setRestTotal] = useState(REST_SECONDS);
  // the same timer counts down a yoga pose or timed move when it's a hold
  const [timerLabel, setTimerLabel] = useState<'Rest' | 'Hold'>('Rest');

  // one ticker drives both the elapsed clock and the rest countdown
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (restEndsAt === null || now < restEndsAt) return;
    setRestEndsAt(null);
    // buzz only when we catch the end live, not on returning long after it
    if (now - restEndsAt < 2000) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
  }, [now, restEndsAt]);

  // Mirror the timer into a scheduled notification for when the app isn't on
  // screen. Every change of end time (start, +30s, skip, finish, leaving the
  // screen) cancels the previous one first.
  useEffect(() => {
    if (restEndsAt === null) return;
    let id: string | null = null;
    let stale = false;
    scheduleRestEnd(restEndsAt).then((scheduled) => {
      if (scheduled === null) return;
      if (stale) cancelRestEnd(scheduled);
      else id = scheduled;
    });
    return () => {
      stale = true;
      if (id !== null) cancelRestEnd(id);
    };
  }, [restEndsAt]);

  const rest = restEndsAt === null ? null : Math.max(0, Math.ceil((restEndsAt - now) / 1000));

  const startRest = (seconds = REST_SECONDS, label: 'Rest' | 'Hold' = 'Rest') => {
    if (seconds <= 0) return;
    setTimerLabel(label);
    const t = Date.now();
    setNow(t);
    setRestTotal(seconds);
    setRestEndsAt(t + seconds * 1000);
  };

  const extendRest = () => {
    setRestTotal((n) => n + 30);
    setRestEndsAt((e) => (e ?? Date.now()) + 30000);
  };

  if (!workout) {
    return (
      <Screen>
        <Empty
          icon="barbell-outline"
          title="No workout in progress"
          body="Start one from the Workouts tab and it'll open here."
        />
        <Btn label="Go to Workouts" onPress={() => router.replace('/workouts')} />
      </Screen>
    );
  }

  const doneSets = workout.exercises.reduce((n, e) => n + e.sets.filter((x) => x.done).length, 0);
  const allSets = workout.exercises.reduce((n, e) => n + e.sets.length, 0);
  const movedVolume = workout.exercises.reduce(
    (sum, e) => sum + e.sets.reduce((x, set) => x + (set.done ? set.reps * set.weight : 0), 0),
    0,
  );
  const elapsed = Math.floor((now - workout.startedAt) / 1000);
  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;

  const onToggle = (ei: number, si: number, wasDone: boolean) => {
    toggleSetDone(ei, si);
    if (wasDone) setRestEndsAt(null);
    else if (kindOf(workout.exercises[ei].exerciseId, workout.exercises[ei].kind) === 'hold') startRest(workout.exercises[ei].sets[si]?.reps ?? 30, 'Hold');
    else if (kindOf(workout.exercises[ei].exerciseId, workout.exercises[ei].kind) !== 'cardio') startRest(workout.exercises[ei]?.restSec ?? REST_SECONDS);
  };

  const confirmFinish = () => {
    if (doneSets === 0) {
      Alert.alert('Nothing logged yet', 'Mark at least one set as done before finishing.');
      return;
    }
    const done = () => {
      const fromCoach = workout.coachWorkoutId;
      finishWorkout();
      if (fromCoach && cloud.membership) cloud.completeCoachWorkout(fromCoach).catch(() => {});
      router.replace('/');
      // a good moment to ask for a rating: right after a finished workout
      const now = Date.now();
      if (shouldAskForReview(finished(state).length + 1, state.profile.reviewAskedAt, now)) {
        updateProfile({ reviewAskedAt: now });
        setTimeout(askForReview, 1500);
      }
    };
    // a workout made up on the spot can be kept for next time
    const canSave = !workout.sessionKey && !workout.coachWorkoutId && !(state.myWorkouts ?? []).some((m) => m.name === workout.name);
    Alert.alert('Finish workout?', `${doneSets} sets logged.`, [
      { text: 'Keep going', style: 'cancel' },
      ...(canSave
        ? [
            {
              text: 'Finish & save to My workouts',
              onPress: () => {
                saveMyWorkout({ name: workout.name, items: itemsFromWorkout(workout) });
                done();
              },
            },
          ]
        : []),
      { text: 'Finish', onPress: done },
    ]);
  };

  const confirmDiscard = () => {
    Alert.alert('Discard workout?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          discardWorkout();
          router.replace('/workouts');
        },
      },
    ]);
  };

  return (
    <Screen>
      <Row style={{ paddingHorizontal: 2 }}>
        <View>
          <Text style={s.h1}>{workout.name}</Text>
          <Meta>
            {doneSets} of {allSets} sets · {Math.round(movedVolume).toLocaleString()} {state.profile.units} moved
          </Meta>
        </View>
        <View style={s.clock}>
          <Text style={s.clockText}>{clock}</Text>
        </View>
      </Row>

      {rest !== null ? (
        <View style={s.rest}>
          <View>
            <Text style={s.restLabel}>{timerLabel}</Text>
            <Text style={s.restVal}>
              {Math.floor(rest / 60)}:{String(rest % 60).padStart(2, '0')}
            </Text>
          </View>
          <View style={s.restTrack}>
            <View style={[s.restFill, { width: `${Math.min(100, (rest / restTotal) * 100)}%` }]} />
          </View>
          <Pressable onPress={extendRest} style={s.restBtn}>
            <Text style={s.restBtnText}>+30s</Text>
          </Pressable>
          <Pressable onPress={() => setRestEndsAt(null)} style={s.restBtn}>
            <Ionicons name="close" size={14} color="#fff" />
          </Pressable>
        </View>
      ) : null}

      {workout.exercises.length === 0 ? (
        <Card>
          <Empty
            icon="add-circle-outline"
            title="No exercises yet"
            body="Add your first exercise to start logging sets."
          />
        </Card>
      ) : (
        workout.exercises.map((ex, ei) => {
          const meta = byId(ex.exerciseId);
          const kind = meta?.kind ?? ex.kind ?? 'reps';
          const best = previousBest(state, ex.exerciseId, workout.startedAt);
          const last = lastSession(state, ex.exerciseId, workout.startedAt);
          const heaviest = Math.max(0, ...ex.sets.filter((x) => x.done).map((x) => x.weight));
          const isPR = best !== null && heaviest > best.weight;

          return (
            <Card key={`${ex.exerciseId}-${ei}`} flush>
              <Row style={{ paddingHorizontal: 14, paddingBottom: 12 }}>
                <View style={{ flex: 1 }}>
                  <CardTitle>{exerciseName(ex.exerciseId, ex.name)}</CardTitle>
                  <Meta>
                    {kind === 'hold'
                      ? 'Seconds per set · Log starts the hold timer'
                      : kind === 'cardio'
                        ? `Minutes${state.profile.units === 'lb' ? ', miles' : ', km'} optional`
                        : last
                      ? `Last time (${fmtDate(last.at)}): ${last.sets.map((x) => (x.weight > 0 ? `${x.reps}×${fmtWeight(x.weight)}` : `${x.reps}`)).join(', ')}${last.sets.some((x) => x.weight > 0) ? ` ${state.profile.units}` : ''}${best && best.weight > Math.max(...last.sets.map((x) => x.weight)) ? ` · best ${best.reps}×${fmtWeight(best.weight)}` : ''}`
                        : best
                      ? `Best: ${best.reps} × ${fmtWeight(best.weight)} ${state.profile.units}`
                      : meta
                        ? `${meta.compound ? 'Compound' : 'Isolation'} · first time`
                        : ''}
                  </Meta>
                  {ex.note ? <Text style={s.coachNote}>Coach: {ex.note}</Text> : null}
                </View>
                {isPR ? <Tag label="New PR" /> : null}
                <Pressable
                  onPress={() => router.push({ pathname: '/workout/library', params: { swap: String(ei) } })}
                  hitSlop={10}
                  style={{ marginLeft: 8 }}
                  accessibilityLabel={`Swap ${exerciseName(ex.exerciseId, ex.name)} for another version`}>
                  <Ionicons name="swap-horizontal" size={19} color={C.muted} />
                </Pressable>
                <Pressable
                  onPress={() => router.push({ pathname: '/exercise/[id]', params: { id: ex.exerciseId } })}
                  hitSlop={10}
                  style={{ marginLeft: 8 }}
                  accessibilityLabel={`How to do ${exerciseName(ex.exerciseId, ex.name)}`}>
                  <Ionicons name={cloud.videos[ex.exerciseId] ? 'play-circle-outline' : 'information-circle-outline'} size={19} color={C.muted} />
                </Pressable>
                <Pressable
                  onPress={() => removeExercise(ei)}
                  hitSlop={10}
                  style={{ marginLeft: 8 }}
                  accessibilityLabel={`Remove ${exerciseName(ex.exerciseId, ex.name)}`}>
                  <Ionicons name="close" size={17} color={C.faint} />
                </Pressable>
              </Row>

              <View style={s.headRow}>
                <Text style={[s.headCell, { width: 26 }]}>Set</Text>
                <Text style={[s.headCell, { flex: 1 }]}>{amountLabel(kind)}</Text>
                {kind === 'hold' ? null : (
                  <Text style={[s.headCell, { flex: 1 }]}>{kind === 'cardio' ? (state.profile.units === 'lb' ? 'Miles' : 'Km') : 'Weight'}</Text>
                )}
                <View style={{ width: 76 }} />
              </View>

              {ex.sets.map((set, si) => (
                <View key={si} style={s.setRow}>
                  <Text style={s.setNum}>{si + 1}</Text>
                  <NumField
                    value={set.reps}
                    onChange={(reps) => updateSet(ei, si, { reps })}
                    accessibilityLabel={`${amountLabel(kind)} for set ${si + 1}`}
                  />
                  {kind === 'hold' ? null : kind === 'cardio' ? (
                    <NumField
                      value={set.dist ?? 0}
                      format={fmtWeight}
                      onChange={(dist) => updateSet(ei, si, { dist })}
                      accessibilityLabel={`Distance for set ${si + 1}`}
                    />
                  ) : (
                    <NumField
                      value={set.weight}
                      format={fmtWeight}
                      onChange={(weight) => updateSet(ei, si, { weight })}
                      accessibilityLabel={`Weight for set ${si + 1}`}
                    />
                  )}
                  <Pressable
                    onPress={() => onToggle(ei, si, set.done)}
                    style={[s.doneBtn, !set.done && s.doneBtnIdle]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: set.done }}>
                    {set.done ? <Ionicons name="checkmark" size={12} color="#fff" /> : null}
                    <Text style={[s.doneText, !set.done && s.doneTextIdle]}>
                      {set.done ? 'Logged' : 'Log'}
                    </Text>
                  </Pressable>
                </View>
              ))}

              <Pressable onPress={() => addSet(ei)} style={s.addSet}>
                <Ionicons name="add" size={15} color={C.red} />
                <Text style={s.addSetText}>Add set</Text>
              </Pressable>
            </Card>
          );
        })
      )}

      <Btn
        label="Add exercise"
        icon="add"
        ghost
        onPress={() => router.push({ pathname: '/workout/library', params: { pick: '1' } })}
      />
      <Btn label="Finish workout" onPress={confirmFinish} />
      <Pressable onPress={confirmDiscard} style={s.discard}>
        <Text style={s.discardText}>Discard workout</Text>
      </Pressable>
    </Screen>
  );
}

/** Numeric cell that tolerates an empty string while the user is retyping. */
function NumField({
  value,
  onChange,
  accessibilityLabel,
  format = String,
}: {
  value: number;
  onChange: (n: number) => void;
  accessibilityLabel: string;
  format?: (n: number) => string;
}) {
  const [text, setText] = useState(format(value));

  // only resync when the value changed from outside (e.g. a unit switch), so
  // reformatting never rewrites what the user is in the middle of typing
  useEffect(() => {
    setText((t) => (parseFloat(t) === value ? t : format(value)));
  }, [value, format]);

  return (
    <TextInput
      value={text}
      onChangeText={(next) => {
        const cleaned = next.replace(/[^0-9.]/g, '');
        setText(cleaned);
        const n = parseFloat(cleaned);
        if (!Number.isNaN(n)) onChange(n);
      }}
      onBlur={() => {
        if (text === '' || Number.isNaN(parseFloat(text))) {
          setText(format(value));
        }
      }}
      keyboardType="decimal-pad"
      selectTextOnFocus
      accessibilityLabel={accessibilityLabel}
      style={s.input}
    />
  );
}

const s = StyleSheet.create({
  coachNote: { fontSize: 13, fontWeight: '600', color: C.red, marginTop: 4, lineHeight: 18 },
  h1: { fontSize: 22, fontWeight: '800', letterSpacing: -0.75, color: C.ink },
  clock: { height: 30, paddingHorizontal: 13, borderRadius: 15, backgroundColor: C.ink, justifyContent: 'center' },
  clockText: { color: '#fff', fontSize: 13, fontWeight: '800', fontVariant: ['tabular-nums'] },

  rest: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 11,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: C.ink,
  },
  restLabel: { fontSize: 12, fontWeight: '600', color: 'rgba(255,255,255,0.55)' },
  restVal: { fontSize: 20, fontWeight: '800', color: '#fff', fontVariant: ['tabular-nums'], letterSpacing: -0.6 },
  restTrack: { flex: 1, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' },
  restFill: { height: '100%', borderRadius: 3, backgroundColor: C.redLight },
  restBtn: {
    height: 28,
    minWidth: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  restBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },

  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 7,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
  },
  headCell: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: C.faint, textTransform: 'uppercase' },

  setRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: C.line2,
  },
  setNum: { width: 26, fontSize: 14, fontWeight: '700', color: C.muted },
  input: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    backgroundColor: C.wash,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 10,
    fontSize: 15,
    fontWeight: '700',
    color: C.ink,
  },
  doneBtn: {
    width: 76,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.red,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  doneBtnIdle: { backgroundColor: '#F0F2F5' },
  doneText: { fontSize: 11, fontWeight: '800', color: '#fff' },
  doneTextIdle: { color: C.muted },

  addSet: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingTop: 11 },
  addSetText: { fontSize: 13, fontWeight: '700', color: C.red },

  discard: { alignItems: 'center', paddingVertical: 6 },
  discardText: { fontSize: 13, fontWeight: '600', color: C.muted },
});
