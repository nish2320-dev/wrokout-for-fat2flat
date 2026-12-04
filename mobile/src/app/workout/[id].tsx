import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { itemsFromWorkout } from '@/data/coachWorkouts';
import { exerciseName, kindOf } from '@/data/exercises';
import { durationMin, fmtDate, fmtVolume, setCount, volume } from '@/data/stats';
import { useActiveWorkout, useStore } from '@/data/store';
import { C } from '@/theme';
import { Btn, Card, CardTitle, Empty, Meta, Row, Screen } from '@/ui/kit';
import { NumField } from '@/ui/NumField';

const fmt = (n: number) => String(Math.round(n * 10) / 10);

/** A finished workout: every set, editable (for when a weight was logged wrong), plus "do it again". */
export default function PastWorkout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const { state, editPastSet, deleteWorkout, startWorkout, saveMyWorkout } = useStore();
  const active = useActiveWorkout();
  const w = state.workouts.find((x) => x.id === id);
  const units = state.profile.units;
  const distUnit = units === 'lb' ? 'mi' : 'km';

  useEffect(() => {
    if (w) navigation.setOptions({ title: w.name });
  }, [navigation, w?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!w || w.finishedAt === undefined) {
    return (
      <Screen>
        <Empty icon="barbell-outline" title="Workout not found" body="It may have been deleted." />
      </Screen>
    );
  }

  const again = () => {
    const go = () => {
      // the same exercises and the sets as they were last time (weights per set), ready to tick off
      const exercises = w.exercises
        .map((e) => ({ ...e, sets: e.sets.filter((x) => x.done).map((x) => ({ ...x, done: false })) }))
        .filter((e) => e.sets.length > 0);
      startWorkout(w.name, exercises);
      router.replace('/workout/active');
    };
    if (active) {
      Alert.alert('You have a workout open', 'Finish or discard it first.', [
        { text: 'Open it', onPress: () => router.push('/workout/active') },
        { text: 'OK', style: 'cancel' },
      ]);
      return;
    }
    go();
  };

  const save = () => {
    saveMyWorkout({ name: w.name, items: itemsFromWorkout(w) });
    Alert.alert('Saved to My workouts', 'Find it under Workouts → My workouts.');
  };

  const confirmDelete = () =>
    Alert.alert('Delete this workout?', 'It’s removed from your history and stats. This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteWorkout(w.id);
          router.back();
        },
      },
    ]);

  const vol = volume(w);

  return (
    <Screen>
      <Card style={{ gap: 4 }}>
        <Text style={s.h1}>{w.name}</Text>
        <Meta>
          {fmtDate(w.finishedAt)} · {durationMin(w)} min · {setCount(w)} sets{vol > 0 ? ` · ${fmtVolume(vol)} ${units}` : ''}
        </Meta>
        <Meta>Logged something wrong? Change any number below; it saves as you type.</Meta>
      </Card>

      {w.exercises.map((e, ei) => {
        const kind = kindOf(e.exerciseId, e.kind);
        const name = exerciseName(e.exerciseId, e.name);
        const done = e.sets.map((x, si) => ({ x, si })).filter(({ x }) => x.done);
        if (done.length === 0) return null;
        return (
          <Card key={`${e.exerciseId}-${ei}`} flush>
            <Row style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
              <CardTitle>{name}</CardTitle>
              <Pressable
                onPress={() => router.push({ pathname: '/exercise/[id]', params: { id: e.exerciseId } })}
                hitSlop={10}
                accessibilityLabel={`How to do ${name}`}>
                <Ionicons name="information-circle-outline" size={19} color={C.muted} />
              </Pressable>
            </Row>
            <View style={s.head}>
              <Text style={[s.headCell, { width: 34 }]}>Set</Text>
              <Text style={[s.headCell, { flex: 1 }]}>{kind === 'cardio' ? 'Minutes' : kind === 'hold' ? 'Seconds' : 'Reps'}</Text>
              {kind === 'reps' ? <Text style={[s.headCell, { flex: 1 }]}>Weight ({units})</Text> : null}
              {kind === 'cardio' ? <Text style={[s.headCell, { flex: 1 }]}>Distance ({distUnit})</Text> : null}
            </View>
            {done.map(({ x, si }, n) => (
              <View key={si} style={s.set}>
                <Text style={s.num}>{n + 1}</Text>
                <NumField
                  value={x.reps}
                  onChange={(v) => editPastSet(w.id, ei, si, { reps: Math.max(0, Math.min(600, Math.round(v))) })}
                  accessibilityLabel={`${name} set ${n + 1} ${kind === 'cardio' ? 'minutes' : kind === 'hold' ? 'seconds' : 'reps'}`}
                />
                {kind === 'reps' ? (
                  <NumField
                    value={x.weight}
                    format={fmt}
                    onChange={(v) => editPastSet(w.id, ei, si, { weight: Math.max(0, Math.min(2000, v)) })}
                    accessibilityLabel={`${name} set ${n + 1} weight`}
                  />
                ) : null}
                {kind === 'cardio' ? (
                  <NumField
                    value={x.dist ?? 0}
                    format={fmt}
                    onChange={(v) => editPastSet(w.id, ei, si, { dist: Math.max(0, Math.min(500, v)) })}
                    accessibilityLabel={`${name} set ${n + 1} distance`}
                  />
                ) : null}
              </View>
            ))}
          </Card>
        );
      })}

      <Btn label="Do this workout again" icon="refresh" onPress={again} />
      <Btn label="Save to My workouts" icon="bookmark-outline" ghost onPress={save} />
      <Btn label="Delete workout" icon="trash-outline" ghost onPress={confirmDelete} />
    </Screen>
  );
}

const s = StyleSheet.create({
  h1: { fontSize: 20, fontWeight: '800', letterSpacing: -0.5, color: C.ink },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: C.line },
  headCell: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: C.faint, textTransform: 'uppercase' },
  set: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: C.line2 },
  num: { width: 34, fontSize: 14, fontWeight: '700', color: C.muted },
});
