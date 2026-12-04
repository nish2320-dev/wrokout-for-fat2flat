import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useCloud, type MealGuessItem } from '@/cloud/CloudProvider';
import { errorText } from '@/cloud/supabase';
import { useStore } from '@/data/store';
import { C, S } from '@/theme';
import { LogDayNote } from '@/ui/LogDayNote';
import { Btn, Card, CardTitle, Label, Meta, Metric, Row, Screen } from '@/ui/kit';
import { useLogDay } from '@/ui/logDay';
import { useLogMeal } from '@/ui/useLogMeal';

type Phase =
  | { step: 'pick' }
  | { step: 'reading'; uri: string; base64: string; again?: boolean }
  | { step: 'result'; uri: string; base64: string; confidence: string; note: string };

/** Photograph a meal, get an editable calorie and protein estimate, log it. */
export default function MealPhoto() {
  const router = useRouter();
  const cloud = useCloud();
  const { state } = useStore();
  const logMeal = useLogMeal();
  const logDay = useLogDay();
  const [phase, setPhase] = useState<Phase>({ step: 'pick' });
  const [items, setItems] = useState<MealGuessItem[]>([]);
  const [name, setName] = useState('');
  const [details, setDetails] = useState('');

  if (!cloud.enabled) {
    return (
      <Screen>
        <Card>
          <CardTitle>Coming soon</CardTitle>
          <Meta>Meal photos aren’t switched on in this version of the app yet.</Meta>
        </Card>
      </Screen>
    );
  }

  // the picker hands back a compressed JPEG as base64; Claude scales large photos down itself
  const analyse = async (uri: string, base64: string | null | undefined) => {
    if (!base64 || base64.length > 4_900_000) {
      Alert.alert('Couldn’t use that photo', base64 ? 'That photo is too large. Try a different one.' : 'Please try another one.');
      return;
    }
    setDetails('');
    setPhase({ step: 'reading', uri, base64 });
    try {
      const guess = await cloud.analyzeMeal(base64, state.profile.diet);
      setItems(guess.items);
      setName(guess.items.map((i) => i.name).slice(0, 3).join(', ').slice(0, 60));
      setPhase({ step: 'result', uri, base64, confidence: guess.confidence, note: guess.note });
    } catch (e) {
      setPhase({ step: 'pick' });
      Alert.alert('Couldn’t read that photo', errorText(e));
    }
  };

  // same photo again, with what the person told us ("the dahi was made with Greek yogurt")
  const recalculate = async () => {
    if (phase.step !== 'result' || !details.trim()) return;
    const before = phase;
    setPhase({ step: 'reading', uri: before.uri, base64: before.base64, again: true });
    try {
      const guess = await cloud.analyzeMeal(before.base64, state.profile.diet, details.trim(), items);
      setItems(guess.items);
      setPhase({ ...before, confidence: guess.confidence, note: guess.note });
    } catch (e) {
      setPhase(before);
      Alert.alert('Couldn’t recalculate', errorText(e));
    }
  };

  const takePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera access is off', 'Turn on camera access for Fat2Flat in Settings to photograph meals, or choose a photo instead.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings() },
      ]);
      return;
    }
    const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.3, base64: true });
    if (!res.canceled && res.assets[0]) analyse(res.assets[0].uri, res.assets[0].base64);
  };

  const choosePhoto = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.3, base64: true });
    if (!res.canceled && res.assets[0]) analyse(res.assets[0].uri, res.assets[0].base64);
  };

  const update = (i: number, patch: Partial<MealGuessItem>) => setItems((cur) => cur.map((it, k) => (k === i ? { ...it, ...patch } : it)));
  const hasCarbsFat = items.length > 0 && items.every((i) => typeof i.carbs === 'number' && typeof i.fat === 'number');
  const total = items.reduce(
    (a, i) => ({ calories: a.calories + (i.calories || 0), protein: a.protein + (i.protein || 0), carbs: a.carbs + (i.carbs || 0), fat: a.fat + (i.fat || 0) }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 },
  );

  const log = () => {
    logMeal({
      name: name.trim() || 'Meal (photo)',
      calories: Math.round(total.calories),
      protein: Math.round(total.protein),
      ...(hasCarbsFat ? { carbs: Math.round(total.carbs), fat: Math.round(total.fat) } : {}),
    });
    router.back();
  };

  const field = (i: number, key: 'calories' | 'protein' | 'carbs' | 'fat', label: string) => (
    <View style={{ flex: 1, gap: 3 }}>
      <Label>{label}</Label>
      <TextInput
        value={String(items[i][key] ?? 0)}
        onChangeText={(v) => update(i, { [key]: parseInt(v.replace(/[^0-9]/g, ''), 10) || 0 })}
        keyboardType="number-pad"
        style={s.field}
        accessibilityLabel={`${label} for ${items[i].name}`}
      />
    </View>
  );

  if (phase.step === 'pick') {
    return (
      <Screen>
        <LogDayNote />
        <Card>
          <View style={s.hero}>
            <Ionicons name="camera" size={34} color={C.red} />
          </View>
          <CardTitle>Snap your meal</CardTitle>
          <Meta>Take a photo from above with the whole plate in view. You’ll get an estimate of the calories, protein, carbs and fat that you can adjust before logging.</Meta>
          <Btn label="Take a photo" icon="camera" onPress={takePhoto} style={{ marginTop: 14 }} />
          <Btn label="Choose from library" icon="images-outline" ghost onPress={choosePhoto} style={{ marginTop: 9 }} />
        </Card>
        <Meta style={{ textAlign: 'center', paddingHorizontal: 12 }}>
          The photo is sent securely to our server and to Anthropic (the company behind Claude) to make the estimate. It isn’t stored or used for anything else.
        </Meta>
      </Screen>
    );
  }

  return (
    <Screen>
      <LogDayNote />
      <Image source={{ uri: phase.uri }} style={s.photo} contentFit="cover" />
      {phase.step === 'reading' ? (
        <Card>
          <Row style={{ justifyContent: 'flex-start', gap: 12 }}>
            <ActivityIndicator color={C.red} />
            <Text style={s.reading}>{phase.again ? 'Recalculating with your details…' : 'Looking at your meal…'}</Text>
          </Row>
        </Card>
      ) : (
        <>
          <Card>
            <Row>
              <View style={{ flex: 1 }}>
                <Label>Calories</Label>
                <Metric value={Math.round(total.calories).toLocaleString()} />
              </View>
              <View style={{ flex: 1 }}>
                <Label>Protein</Label>
                <Metric value={`${Math.round(total.protein)}`} unit="g" />
              </View>
              {hasCarbsFat ? (
                <>
                  <View style={{ flex: 1 }}>
                    <Label>Carbs</Label>
                    <Metric value={`${Math.round(total.carbs)}`} unit="g" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Label>Fat</Label>
                    <Metric value={`${Math.round(total.fat)}`} unit="g" />
                  </View>
                </>
              ) : null}
            </Row>
            <Meta style={{ marginTop: 6, color: phase.confidence === 'low' ? C.red : C.muted }}>
              {phase.confidence === 'low' ? 'Rough estimate: check the amounts. ' : 'AI estimate: adjust anything that looks off. '}
              {phase.note}
            </Meta>
          </Card>

          <Card flush>
            {items.length === 0 ? (
              <Meta style={{ paddingHorizontal: 14 }}>No food found in that photo. Try another one, or log it by search.</Meta>
            ) : (
              items.map((it, i) => (
                <View key={i} style={[s.item, i > 0 && s.itemLine]}>
                  <Row>
                    <View style={{ flex: 1 }}>
                      <Text style={s.itemName}>{it.name}</Text>
                      <Meta>{it.portion}</Meta>
                    </View>
                    <Pressable onPress={() => setItems((cur) => cur.filter((_, k) => k !== i))} hitSlop={10} accessibilityLabel={`Remove ${it.name}`}>
                      <Ionicons name="close-circle" size={20} color={C.faint} />
                    </Pressable>
                  </Row>
                  <Row style={{ gap: S.gap, marginTop: 8 }}>
                    {field(i, 'calories', 'Calories')}
                    {field(i, 'protein', 'Protein (g)')}
                  </Row>
                  {hasCarbsFat ? (
                    <Row style={{ gap: S.gap, marginTop: 8 }}>
                      {field(i, 'carbs', 'Carbs (g)')}
                      {field(i, 'fat', 'Fat (g)')}
                    </Row>
                  ) : null}
                </View>
              ))
            )}
          </Card>

          <Card style={{ gap: 8 }}>
            <CardTitle>Something not right?</CardTitle>
            <Meta>Tell us what’s in it or how it was made, and we’ll recalculate.</Meta>
            <TextInput
              value={details}
              onChangeText={setDetails}
              placeholder="e.g. The dahi was made with Greek yogurt, cooked in 1 tsp oil"
              placeholderTextColor={C.faint}
              style={[s.field, s.details]}
              multiline
              maxLength={300}
              accessibilityLabel="Details about this meal"
            />
            <Btn label="Recalculate" icon="refresh" ghost onPress={recalculate} disabled={!details.trim()} />
          </Card>

          <Card>
            <Label>Meal name</Label>
            <TextInput value={name} onChangeText={setName} placeholder="e.g. Chicken curry and rice" placeholderTextColor={C.faint} style={[s.field, { marginTop: 4 }]} maxLength={60} />
            <Btn label={logDay.isToday ? 'Add to today' : `Add to ${logDay.label === 'Yesterday' ? 'yesterday' : logDay.label}`} icon="add" onPress={log} disabled={items.length === 0} style={{ marginTop: 12 }} />
            <Btn label="Try another photo" icon="camera-outline" ghost onPress={() => setPhase({ step: 'pick' })} style={{ marginTop: 9 }} />
          </Card>
        </>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  hero: { width: 64, height: 64, borderRadius: 18, backgroundColor: C.redWash, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: S.radius, backgroundColor: C.line2 },
  reading: { fontSize: 15, fontWeight: '700', color: C.ink },
  item: { paddingHorizontal: 14, paddingVertical: 12 },
  itemLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  details: { height: undefined, minHeight: 64, paddingTop: 10, paddingBottom: 10, textAlignVertical: 'top' },
  itemName: { fontSize: 15, fontWeight: '800', color: C.ink },
  field: {
    height: 42,
    borderRadius: 11,
    backgroundColor: C.wash,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 12,
    fontSize: 15,
    fontWeight: '600',
    color: C.ink,
  },
});
