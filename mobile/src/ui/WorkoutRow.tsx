import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { durationMin, fmtDate, fmtVolume, setCount, volume } from '@/data/stats';
import type { Workout } from '@/data/types';
import { C } from '@/theme';
import { Meta, Name, Tag } from '@/ui/kit';

/** One finished workout in a list; tap to see (and fix) what was done. */
export function WorkoutRow({ w, units }: { w: Workout; units: string }) {
  const router = useRouter();
  const vol = volume(w);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/workout/[id]', params: { id: w.id } })}
      style={({ pressed }) => [s.row, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel={`Open ${w.name}`}>
      <View style={s.thumb}>
        <Ionicons name="barbell" size={20} color={C.red} />
      </View>
      <View style={{ flex: 1 }}>
        <Name>{w.name}</Name>
        <Meta>
          {fmtDate(w.finishedAt!)} · {setCount(w)} set{setCount(w) === 1 ? "" : "s"}{vol > 0 ? ` · ${fmtVolume(vol)} ${units}` : ''}
        </Meta>
      </View>
      <Tag tone="grey" label={`${durationMin(w)} min`} />
      <Ionicons name="chevron-forward" size={16} color={C.faint} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: 1, borderTopColor: C.line2 },
  thumb: { width: 38, height: 38, borderRadius: 11, backgroundColor: C.redWash, alignItems: 'center', justifyContent: 'center' },
});
