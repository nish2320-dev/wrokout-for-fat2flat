import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';

import { byId, EQUIPMENT, MUSCLES, type Equipment, type ExerciseKind, type Muscle } from '@/data/exercises';
import { useActiveWorkout, useStore } from '@/data/store';
import { C } from '@/theme';
import { Btn, Card, Eyebrow, Meta, Pill, Screen } from '@/ui/kit';

const KINDS: { key: ExerciseKind; label: string; detail: string }[] = [
  { key: 'reps', label: 'Reps & weight', detail: 'Like a crunch or a curl: sets of reps, with a weight if you use one.' },
  { key: 'hold', label: 'Seconds', detail: 'Held for time, like a side plank or a stretch.' },
  { key: 'cardio', label: 'Minutes', detail: 'Cardio, logged in minutes (and distance if you like).' },
];

/** Add (or edit, with ?edit=id) an exercise that isn't in the library. With ?pick=1 it's added to the open workout too. */
export default function CustomExercise() {
  const { edit, pick } = useLocalSearchParams<{ edit?: string; pick?: string }>();
  const router = useRouter();
  const { state, saveCustomExercise, deleteCustomExercise, addExercise } = useStore();
  const active = useActiveWorkout();
  const editing = edit ? state.customExercises?.find((e) => e.id === edit) : undefined;
  const [name, setName] = useState(editing?.name ?? '');
  const [muscle, setMuscle] = useState<Muscle>(editing?.muscle ?? 'core');
  const [equipment, setEquipment] = useState<Equipment>(editing?.equipment ?? 'bodyweight');
  const [kind, setKind] = useState<ExerciseKind>(editing?.kind ?? 'reps');
  const [notes, setNotes] = useState(editing?.cues.join('\n') ?? '');

  const save = () => {
    const n = name.trim();
    if (!n) return Alert.alert('Name the exercise', 'For example “Side ab crunch” or “Cable kickback (ankle cuff)”.');
    const taken = [...(state.customExercises ?? [])].some((e) => e.id !== editing?.id && e.name.toLowerCase() === n.toLowerCase());
    if (taken) return Alert.alert('You already have that one', `“${n}” is already in your exercises.`);
    const cues = notes.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 6);
    const id = saveCustomExercise({ id: editing?.id, name: n.slice(0, 60), muscle, equipment, kind: kind === 'reps' ? undefined : kind, cues });
    if (pick === '1' && active && !editing) addExercise(id);
    router.back();
  };

  const remove = () =>
    editing &&
    Alert.alert(`Delete “${editing.name}”?`, 'Workouts you already logged with it keep it in your history.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteCustomExercise(editing.id);
          router.back();
        },
      },
    ]);

  return (
    <Screen>
      <Card style={{ gap: 10 }}>
        <Eyebrow>Exercise name</Eyebrow>
        <TextInput value={name} onChangeText={setName} placeholder="e.g. Side ab crunch" placeholderTextColor={C.faint} style={s.input} maxLength={60} autoFocus={!editing} />

        <Eyebrow>Type</Eyebrow>
        <View style={s.chips}>
          {MUSCLES.map((m) => (
            <Pill key={m.key} label={m.label} on={muscle === m.key} onPress={() => setMuscle(m.key)} />
          ))}
        </View>

        <Eyebrow>Equipment</Eyebrow>
        <View style={s.chips}>
          {EQUIPMENT.map((e) => (
            <Pill key={e.key} label={e.label} on={equipment === e.key} onPress={() => setEquipment(e.key)} />
          ))}
        </View>
        <Meta>Using cable cuffs, bands or a kettlebell? Pick the closest one and say so in the name.</Meta>

        <Eyebrow>How you log it</Eyebrow>
        <View style={s.chips}>
          {KINDS.map((k) => (
            <Pill key={k.key} label={k.label} on={kind === k.key} onPress={() => setKind(k.key)} />
          ))}
        </View>
        <Meta>{KINDS.find((k) => k.key === kind)?.detail}</Meta>

        <Eyebrow>Tips (optional, one per line)</Eyebrow>
        <TextInput
          value={notes}
          onChangeText={setNotes}
          multiline
          placeholder={'e.g. Lie on your side, knees bent\nCrunch your ribs toward your hip'}
          placeholderTextColor={C.faint}
          style={[s.input, { minHeight: 80 }]}
        />
      </Card>

      <Btn label={editing ? 'Save changes' : pick === '1' && active ? `Save and add to ${active.name}` : 'Save exercise'} icon="checkmark" onPress={save} disabled={!name.trim()} />
      {editing ? <Btn label="Delete exercise" icon="trash-outline" ghost onPress={remove} /> : null}
      {editing && byId(editing.id) ? <Text style={s.hint}>Changes apply to new workouts; past workouts keep the name they were logged with.</Text> : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  input: {
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: C.wash,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: C.ink,
    textAlignVertical: 'top',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  hint: { fontSize: 12, color: C.muted, textAlign: 'center' },
});
