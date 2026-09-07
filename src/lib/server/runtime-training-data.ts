/** Selects durable Postgres on hosted runtimes and preserves SQLite locally. */
import { withProductionDatabase } from "./production-adapter";
import * as local from "./training-data";

const production = () => Boolean(process.env.DATABASE_URL);
const run = <T>(fn: (db?: Parameters<typeof local.getToday>[1]) => T): Promise<T> => production() ? withProductionDatabase((db) => fn(db)) : Promise.resolve(fn());

export const getToday = (date: string) => run((db) => local.getToday(date, db));
export const getBlock = (id: string) => run((db) => local.getBlock(id, db));
export const mutateBlock = (id: string, input: Parameters<typeof local.mutateBlock>[1]) => run((db) => local.mutateBlock(id, input, db));
export const writeSet = (input: Parameters<typeof local.writeSet>[0]) => run((db) => local.writeSet(input, db));
export const writeActivity = (input: Parameters<typeof local.writeActivity>[0]) => run((db) => local.writeActivity(input, db));
export const getHistory = (input?: Parameters<typeof local.getHistory>[0]) => run((db) => local.getHistory(input, db));
export const getWeeklyReport = (from: string, to: string) => run((db) => local.getWeeklyReport(from, to, db));
export const getProgram = () => run((db) => local.getProgram(db));
export const getExport = () => run((db) => local.getExport(db));
