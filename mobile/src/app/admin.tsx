import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { adminCoaches, adminSetCoach, type AdminCoach } from '@/cloud/coachApi';
import { useCloud } from '@/cloud/CloudProvider';
import { errorText } from '@/cloud/supabase';
import { coachAccessLabel } from '@/data/coachAccess';
import { fmtDate } from '@/data/stats';
import { C } from '@/theme';
import { Btn, Card, CardTitle, Empty, Meta, Row, Screen, Tag } from '@/ui/kit';

/** The app owner's page: every coach, how many clients they have, and switching their access on or off. */
export default function Admin() {
  const cloud = useCloud();
  const [coaches, setCoaches] = useState<AdminCoach[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setCoaches(await adminCoaches());
    } catch (e) {
      Alert.alert('Could not load coaches', errorText(e));
      setCoaches((c) => c ?? []);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (cloud.isAdmin) load();
    }, [cloud.isAdmin, load]),
  );

  if (!cloud.isAdmin) {
    return (
      <Screen>
        <Empty icon="lock-closed-outline" title="Owner only" body="This page is for the Fat2Flat owner." />
      </Screen>
    );
  }

  const change = (c: AdminCoach, status: AdminCoach['status'], days?: number) => {
    const go = async () => {
      setBusy(c.user_id);
      try {
        await adminSetCoach(c.user_id, status, days);
        await load();
      } catch (e) {
        Alert.alert('Could not update', errorText(e));
      } finally {
        setBusy(null);
      }
    };
    if (status === 'paused') {
      Alert.alert(`Pause ${c.name}?`, 'They won’t see their clients or be able to send anything until you switch them back on. Their clients keep their own data.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Pause', style: 'destructive', onPress: go },
      ]);
    } else go();
  };

  const now = Date.now();
  const totalClients = (coaches ?? []).reduce((n, c) => n + c.client_count, 0);

  return (
    <Screen>
      <Row style={{ paddingHorizontal: 2 }}>
        <Text style={s.h2}>
          {coaches === null ? 'Coaches' : `${coaches.length} coach${coaches.length === 1 ? '' : 'es'} · ${totalClients} client${totalClients === 1 ? '' : 's'}`}
        </Text>
        <Pressable onPress={load} hitSlop={10} accessibilityLabel="Refresh">
          <Ionicons name="refresh" size={20} color={C.red} />
        </Pressable>
      </Row>
      <Meta>“Active” clients synced their app in the last 7 days: a fair number to charge by.</Meta>

      {coaches === null ? (
        <ActivityIndicator color={C.red} style={{ marginTop: 20 }} />
      ) : coaches.length === 0 ? (
        <Empty icon="people-outline" title="No coaches yet" body="Coaches appear here when they tap “I’m a coach” in their app." />
      ) : (
        coaches.map((c) => {
          const label = coachAccessLabel({ access: c.status, trialEndsAt: c.trial_ends_at }, now);
          const expanded = open === c.user_id;
          return (
            <Card key={c.user_id} style={{ gap: 8 }}>
              <Pressable onPress={() => setOpen(expanded ? null : c.user_id)} accessibilityRole="button" accessibilityLabel={`${c.name}, ${label.text}`}>
                <Row>
                  <View style={{ flex: 1, gap: 3 }}>
                    <CardTitle>{c.name}</CardTitle>
                    <Meta>
                      Code {c.code} · joined {fmtDate(Date.parse(c.created_at))}
                    </Meta>
                  </View>
                  <Tag label={label.text} tone={label.tone} />
                </Row>
                <Row style={{ marginTop: 8 }}>
                  <Text style={s.stat}>
                    {c.client_count} client{c.client_count === 1 ? '' : 's'}
                    <Text style={s.statSub}> · {c.active_7d} active</Text>
                  </Text>
                  <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={C.faint} />
                </Row>
              </Pressable>

              {expanded ? (
                c.clients.length === 0 ? (
                  <Meta>No clients yet.</Meta>
                ) : (
                  <View style={s.list}>
                    {c.clients.map((cl, i) => (
                      <Row key={`${cl.name}-${i}`} style={s.client}>
                        <Text style={s.clientName}>{cl.name}</Text>
                        <Meta>last active {fmtDate(Date.parse(cl.updated_at))}</Meta>
                      </Row>
                    ))}
                  </View>
                )
              ) : null}

              {busy === c.user_id ? (
                <ActivityIndicator color={C.red} />
              ) : (
                <Row style={{ gap: 8 }}>
                  {c.status !== 'active' ? (
                    <Btn label="Activate" icon="checkmark-circle-outline" onPress={() => change(c, 'active')} style={{ flex: 1 }} />
                  ) : (
                    <Btn label="Pause" icon="pause-circle-outline" ghost onPress={() => change(c, 'paused')} style={{ flex: 1 }} />
                  )}
                  <Btn label="+30 days trial" icon="time-outline" ghost onPress={() => change(c, 'trial', 30)} style={{ flex: 1 }} />
                </Row>
              )}
              {c.status === 'trial' && label.tone !== 'red' ? (
                <Pressable onPress={() => change(c, 'paused')} hitSlop={6}>
                  <Text style={s.pauseLink}>Pause now</Text>
                </Pressable>
              ) : null}
            </Card>
          );
        })
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  h2: { fontSize: 17, fontWeight: '800', color: C.ink, letterSpacing: -0.3 },
  stat: { fontSize: 15, fontWeight: '800', color: C.ink },
  statSub: { fontWeight: '600', color: C.muted },
  list: { borderTopWidth: 1, borderTopColor: C.line2 },
  client: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line2 },
  clientName: { fontSize: 14, fontWeight: '700', color: C.ink, flex: 1 },
  pauseLink: { fontSize: 13, fontWeight: '700', color: C.muted, textAlign: 'center' },
});
