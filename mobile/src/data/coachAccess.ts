/** How a coach's access reads on screen: "Trial · 12 days left", "Trial ended", "Active", "Paused". */
export function coachAccessLabel(
  c: { access: 'trial' | 'active' | 'paused'; trialEndsAt: string | null },
  now: number,
): { text: string; tone: 'green' | 'amber' | 'red' | 'grey'; daysLeft: number | null } {
  if (c.access === 'active') return { text: 'Active', tone: 'green', daysLeft: null };
  if (c.access === 'paused') return { text: 'Paused', tone: 'red', daysLeft: null };
  const ms = c.trialEndsAt ? Date.parse(c.trialEndsAt) - now : -1;
  if (ms <= 0) return { text: 'Trial ended', tone: 'red', daysLeft: 0 };
  const days = Math.ceil(ms / 86400000);
  return { text: `Trial · ${days} day${days === 1 ? '' : 's'} left`, tone: days <= 5 ? 'amber' : 'grey', daysLeft: days };
}

/** False once a coach's trial has ended or the app owner paused them (the server enforces the same rule). */
export const coachUnlocked = (c: { access: 'trial' | 'active' | 'paused'; trialEndsAt: string | null }, now: number) =>
  c.access === 'active' || (c.access === 'trial' && !!c.trialEndsAt && Date.parse(c.trialEndsAt) > now);
