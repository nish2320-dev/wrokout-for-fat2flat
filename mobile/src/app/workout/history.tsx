import { finished } from '@/data/stats';
import { useStore } from '@/data/store';
import { Card, Empty, Meta, Screen } from '@/ui/kit';
import { WorkoutRow } from '@/ui/WorkoutRow';

/** Every finished workout, newest first. Tap one to see or fix it. */
export default function WorkoutHistory() {
  const { state } = useStore();
  const done = finished(state);
  return (
    <Screen>
      {done.length === 0 ? (
        <Empty icon="barbell-outline" title="No workouts yet" body="Finished workouts show up here." />
      ) : (
        <>
          <Meta>Tap a workout to see every set, fix a weight, or do it again.</Meta>
          <Card flush style={{ paddingTop: 0, paddingBottom: 0 }}>
            {done.map((w) => (
              <WorkoutRow key={w.id} w={w} units={state.profile.units} />
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}
