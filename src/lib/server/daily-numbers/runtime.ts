/**
 * Selects the SQLite or PostgreSQL daily-numbers repository, as
 * runtime-training-data does for training data (which re-exports these).
 * Local SQLite holds a single profile, so `userId` is accepted for a uniform
 * call shape and not used there.
 */
import type { DailyNumbersResponse, DailyTargets, DeletedFoodEntry, FoodEntry, StepsRecord } from "@/lib/daily-numbers";

import { MISCONFIGURED_MESSAGE, runtimeMode } from "../runtime-mode";
import * as hosted from "./postgres";
import * as local from "./sqlite";

const production = (): boolean => {
  const mode = runtimeMode();
  if (mode === "misconfigured") throw new Error(MISCONFIGURED_MESSAGE);
  return mode === "hosted";
};

export const getDailyNumbers = (userId: string, range: unknown): Promise<DailyNumbersResponse> => production() ? hosted.getDailyNumbers(userId, range) : Promise.resolve(local.getDailyNumbers(range));
export const getFoodEntries = (userId: string, date: unknown): Promise<FoodEntry[]> => production() ? hosted.getFoodEntries(userId, date) : Promise.resolve(local.getFoodEntries(date));
export const setTargets = (userId: string, input: unknown): Promise<DailyTargets> => production() ? hosted.setTargets(userId, input) : Promise.resolve(local.setTargets(input));
export const setSteps = (userId: string, input: unknown): Promise<StepsRecord> => production() ? hosted.setSteps(userId, input) : Promise.resolve(local.setSteps(input));
export const addFoodEntry = (userId: string, input: unknown): Promise<FoodEntry> => production() ? hosted.addFoodEntry(userId, input) : Promise.resolve(local.addFoodEntry(input));
export const updateFoodEntry = (userId: string, id: unknown, input: unknown): Promise<FoodEntry> => production() ? hosted.updateFoodEntry(userId, id, input) : Promise.resolve(local.updateFoodEntry(id, input));
export const deleteFoodEntry = (userId: string, id: unknown): Promise<DeletedFoodEntry> => production() ? hosted.deleteFoodEntry(userId, id) : Promise.resolve(local.deleteFoodEntry(id));
/** The profile an ingest token belongs to. Only the hosted ingest route calls this; local mode has no ingest endpoint. */
export const resolveIngestToken = (token: string): Promise<string | null> => production() ? hosted.resolveIngestToken(token) : Promise.resolve(local.resolveIngestToken(token));
