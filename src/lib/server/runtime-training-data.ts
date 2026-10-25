/** Selects SQLite locally and the direct Postgres repository on hosted runtimes. */
import * as local from "./training-data";
import * as productionData from "./production-data";

const production = () => Boolean(process.env.DATABASE_URL);

export const getToday = (date: string) => production() ? productionData.getToday(date) : Promise.resolve(local.getToday(date));
export const getBlock = (id: string) => production() ? productionData.getBlock(id) : Promise.resolve(local.getBlock(id));
export const mutateBlock = (id: string, input: Parameters<typeof local.mutateBlock>[1]) => production() ? productionData.mutateBlock(id, input) : Promise.resolve(local.mutateBlock(id, input));
export const mutateDayWorkouts = (date: string, input: Parameters<typeof local.mutateDayWorkouts>[1]) => production() ? productionData.mutateDayWorkouts(date, input) : Promise.resolve(local.mutateDayWorkouts(date, input));
export const modifyPrescription = (id: string, input: Parameters<typeof local.modifyPrescription>[1]) => production() ? productionData.modifyPrescription(id, input) : Promise.resolve(local.modifyPrescription(id, input));
export const writeSet = (input: Parameters<typeof local.writeSet>[0]) => production() ? productionData.writeSet(input) : Promise.resolve(local.writeSet(input));
export const writeActivity = (input: Parameters<typeof local.writeActivity>[0]) => production() ? productionData.writeActivity(input) : Promise.resolve(local.writeActivity(input));
export const getHistory = (input?: Parameters<typeof local.getHistory>[0]) => production() ? productionData.getHistory(input) : Promise.resolve(local.getHistory(input));
export const getWeeklyReport = (from: string, to: string) => production() ? productionData.getWeeklyReport(from, to) : Promise.resolve(local.getWeeklyReport(from, to));
export const getProgram = () => production() ? productionData.getProgram() : Promise.resolve(local.getProgram());
export const getExport = () => production() ? productionData.getExport() : Promise.resolve(local.getExport());
export const getWeekSchedule = (weekStart: string) => production() ? productionData.getWeekSchedule(weekStart) : Promise.resolve(local.getWeekSchedule(weekStart));
export const adjustWeek = (input: Parameters<typeof local.adjustWeek>[0]) => production() ? productionData.adjustWeek(input) : Promise.resolve(local.adjustWeek(input));
