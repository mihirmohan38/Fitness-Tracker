export const weekDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export function addTrainingDays(date: string, amount: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}
export function trainingWeek(date: string, startsOn: string) {
  const index = Math.max(0, Math.floor((Date.parse(date) - Date.parse(startsOn)) / 604800000));
  const start = addTrainingDays(startsOn, index * 7);
  return { index, dates: weekDays.map((_, day) => addTrainingDays(start, day)) };
}
export function adjacentTrainingWeek(date: string, startsOn: string, direction: -1 | 1) {
  const next = addTrainingDays(date < startsOn ? startsOn : date, direction * 7);
  return next < startsOn ? startsOn : next;
}
export function trainingFocus(name: string, short = false): string {
  if (/upper/i.test(name)) return "Upper";
  if (/lower/i.test(name)) return "Lower";
  if (/speed/i.test(name)) return "Speed";
  if (/run/i.test(name)) return short ? "Run" : "Run / Sport";
  if (/recovery/i.test(name)) return short ? "Rest" : "Recovery";
  if (/boxing/i.test(name)) return short ? "Box" : "Boxing";
  return name;
}
