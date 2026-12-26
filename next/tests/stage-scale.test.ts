/** M2k: young/subadult/pup visual scale approximation (old stageScale young .78 / subadult .90). */
import { describe, expect, it } from 'vitest';
import { stageScaleForAge, STAGE_MATURE_AGE } from '../src/game/animation';

describe('M2k · stage visual scale', () => {
  it('v0.49.16 mature ages: rabbit 125 / fox 250 / wolf 600 / lynx 600 → scales around new cuts', () => {
    expect(STAGE_MATURE_AGE).toEqual({ rabbit: 125, fox: 250, wolf: 600, lynx: 600 });
    expect(stageScaleForAge('rabbit', 0)).toBe(0.55);
    expect(stageScaleForAge('rabbit', 31.24)).toBe(0.55);
    expect(stageScaleForAge('rabbit', 31.25)).toBe(0.78);
    expect(stageScaleForAge('rabbit', 62.49)).toBe(0.78);
    expect(stageScaleForAge('rabbit', 62.5)).toBe(0.9);
    expect(stageScaleForAge('rabbit', 124.9)).toBe(0.9);
    expect(stageScaleForAge('rabbit', 125)).toBe(1);
    expect(stageScaleForAge('fox', 62.49)).toBe(0.55);
    expect(stageScaleForAge('fox', 62.5)).toBe(0.78);
    expect(stageScaleForAge('fox', 125)).toBe(0.9);
    expect(stageScaleForAge('fox', 249.9)).toBe(0.9);
    expect(stageScaleForAge('fox', 250)).toBe(1);
    expect(stageScaleForAge('wolf', 149.9)).toBe(0.55);
    expect(stageScaleForAge('wolf', 150)).toBe(0.78);
    expect(stageScaleForAge('wolf', 300)).toBe(0.9);
    expect(stageScaleForAge('wolf', 599.9)).toBe(0.9);
    expect(stageScaleForAge('wolf', 600)).toBe(1);
    expect(stageScaleForAge('lynx', 599.9)).toBe(0.9);
    expect(stageScaleForAge('lynx', 600)).toBe(1);
  });
});
