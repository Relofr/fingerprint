// Small helpers shared by the clue pipeline scripts.
import fs from "node:fs/promises";

export async function readJSON<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

/** Writes through a temp file so an interrupted run never leaves a half-written file. */
export async function saveJSON(file: string, data: unknown, indent = 2): Promise<void> {
  const temp = `${file}.tmp`;
  await fs.writeFile(temp, JSON.stringify(data, null, indent));
  await fs.rename(temp, file);
}

export const normalize = (text: string) => text.toLowerCase().trim().replace(/\s+/g, " ");
export const round = (value: number, places = 4) => Number(value.toFixed(places));
export const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function loadWordList(file: string): Promise<Set<string>> {
  const text = await fs.readFile(file, "utf8");
  return new Set(text.split("\n").map(normalize).filter(Boolean));
}

/**
 * Returns a function mapping a value to its percentile (0-1) within `values`.
 * Used to put differently scaled signals on one scale before combining them.
 */
export function percentileOf(values: readonly number[]): (value: number) => number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return () => 0.5;
  return (value) => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((sorted[mid] ?? 0) <= value) low = mid + 1;
      else high = mid;
    }
    return sorted.length === 1 ? 0.5 : (low - 1) / (sorted.length - 1);
  };
}

/** 5th/25th/50th/75th/95th percentiles, for calibration reports. */
export function quantiles(values: readonly number[]): Record<string, number> {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0);
  return { p05: at(0.05), p25: at(0.25), p50: at(0.5), p75: at(0.75), p95: at(0.95) };
}

/** Writes a single updating progress line. */
export function progress(label: string, done: number, total: number): void {
  process.stdout.write(`\r  ${label} ${done}/${total}`);
  if (done >= total) process.stdout.write("\n");
}
