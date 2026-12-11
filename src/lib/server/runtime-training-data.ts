/**
 * Selects SQLite locally and the direct Postgres repository on hosted runtimes.
 *
 * Every call names the profile it acts for. The hosted repository scopes every
 * statement to that profile. Local SQLite holds a single profile, so `userId`
 * is accepted for a uniform call shape and not used.
 */
import * as local from "./training-data";
import * as productionData from "./production-data";

import { MISCONFIGURED_MESSAGE, runtimeMode } from "./runtime-mode";

const production = (): boolean => {
  const mode = runtimeMode();
  if (mode === "misconfigured") throw new Error(MISCONFIGURED_MESSAGE);
  return mode === "hosted";
};

export const getToday = (userId: string, date: string) => production() ? productionData.getToday(userId, date) : Promise.resolve(local.getToday(date));
export const getBlock = (userId: string, id: string) => production() ? productionData.getBlock(userId, id) : Promise.resolve(local.getBlock(id));
export const mutateBlock = (userId: string, id: string, input: Parameters<typeof local.mutateBlock>[1]) => production() ? productionData.mutateBlock(userId, id, input) : Promise.resolve(local.mutateBlock(id, input));
export const mutateDayWorkouts = (userId: string, date: string, input: Parameters<typeof local.mutateDayWorkouts>[1]) => production() ? productionData.mutateDayWorkouts(userId, date, input) : Promise.resolve(local.mutateDayWorkouts(date, input));
export const modifyPrescription = (userId: string, id: string, input: Parameters<typeof local.modifyPrescription>[1]) => production() ? productionData.modifyPrescription(userId, id, input) : Promise.resolve(local.modifyPrescription(id, input));
export const writeSet = (userId: string, input: Parameters<typeof local.writeSet>[0]) => production() ? productionData.writeSet(userId, input) : Promise.resolve(local.writeSet(input));
export const writeActivity = (userId: string, input: Parameters<typeof local.writeActivity>[0]) => production() ? productionData.writeActivity(userId, input) : Promise.resolve(local.writeActivity(input));
export const getHistory = (userId: string, input?: Parameters<typeof local.getHistory>[0]) => production() ? productionData.getHistory(userId, input) : Promise.resolve(local.getHistory(input));
export const getWeeklyReport = (userId: string, from: string, to: string) => production() ? productionData.getWeeklyReport(userId, from, to) : Promise.resolve(local.getWeeklyReport(from, to));
export const getProgram = (userId: string) => production() ? productionData.getProgram(userId) : Promise.resolve(local.getProgram());
export const publishProgram = (userId: string, input: unknown) => production() ? productionData.publishProgram(userId, input) : Promise.resolve(local.publishProgram(input));
export const getPlanTimeZone = (userId: string) => production() ? productionData.getPlanTimeZone(userId) : Promise.resolve(local.getPlanTimeZone());
export const getTodayDate = (userId: string) => production() ? productionData.getTodayDate(userId) : Promise.resolve(local.getTodayDate());
export const getExport = (userId: string) => production() ? productionData.getExport(userId) : Promise.resolve(local.getExport());
export const getWeekSchedule = (userId: string, weekStart: string) => production() ? productionData.getWeekSchedule(userId, weekStart) : Promise.resolve(local.getWeekSchedule(weekStart));
export const adjustWeek = (userId: string, input: Parameters<typeof local.adjustWeek>[0]) => production() ? productionData.adjustWeek(userId, input) : Promise.resolve(local.adjustWeek(input));

// Daily numbers (steps, food, targets) live in their own repositories; see src/lib/server/daily-numbers.
export { addFoodEntry, deleteFoodEntry, getDailyNumbers, getFoodEntries, resolveIngestToken, setSteps, setTargets, updateFoodEntry } from "./daily-numbers/runtime";
