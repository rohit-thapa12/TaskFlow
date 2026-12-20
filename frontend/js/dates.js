// Due dates are calendar days written as "YYYY-MM-DD". Never pass one to
// new Date(text): that reads it as UTC midnight and can show the day before.

export function toDateString(date = new Date()) {
  const pad = (number, length) => String(number).padStart(length, '0');
  return [
    pad(date.getFullYear(), 4),
    pad(date.getMonth() + 1, 2),
    pad(date.getDate(), 2),
  ].join('-');
}

export function addDays(dateString, days) {
  const [year, month, day] = dateString.split('-').map(Number);
  return toDateString(new Date(year, month - 1, day + days));
}

export function formatDueDate(dateString, today = toDateString()) {
  if (dateString === today) return 'Today';
  if (dateString === addDays(today, 1)) return 'Tomorrow';
  if (dateString === addDays(today, -1)) return 'Yesterday';

  const [year, month, day] = dateString.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: dateString.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  });
}
