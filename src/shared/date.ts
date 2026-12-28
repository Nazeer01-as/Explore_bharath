/** Calendar date in India Standard Time (YYYY-MM-DD), optionally offset by whole days. */
export function todayIST(offsetDays = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    new Date(Date.now() + offsetDays * 86_400_000)
  );
}
