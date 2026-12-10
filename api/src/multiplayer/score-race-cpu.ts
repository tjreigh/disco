import { GameEngine } from '#game-engine';
import { SCORE_RACE_RULES } from '#game-modes';

export type CpuDifficulty = 'easy' | 'medium' | 'hard';

const settings: Record<CpuDifficulty, { intervalMs: number; candidates: number }> = {
  easy: { intervalMs: 3_500, candidates: 4 },
  medium: { intervalMs: 2_400, candidates: 2 },
  hard: { intervalMs: 1_600, candidates: 1 },
};

/** A bounded, one-turn search using the same seeded rules as a human player. */
export class ScoreRaceCpu {
  readonly engine: GameEngine;
  readonly intervalMs: number;
  private readonly candidates: number;
  private readonly random: () => number;

  constructor(seed: number, difficulty: CpuDifficulty, random: () => number = Math.random) {
    this.engine = new GameEngine({ rules: SCORE_RACE_RULES, seed });
    this.intervalMs = settings[difficulty].intervalMs;
    this.candidates = settings[difficulty].candidates;
    this.random = random;
  }

  playTurn(): boolean {
    const save = this.engine.exportSave();
    const choices: { lane: number; value: number }[] = [];
    for (let lane = 0; lane < SCORE_RACE_RULES.board.cols; lane++) {
      if (this.engine.state.board[0]?.[lane] != null) continue;
      const trial = new GameEngine({ rules: SCORE_RACE_RULES, seed: save.generation.seed });
      trial.loadSave(save, SCORE_RACE_RULES);
      const result = trial.drop(lane);
      if (!result.accepted) continue;
      const heights = Array.from({ length: SCORE_RACE_RULES.board.cols }, (_, col) =>
        trial.state.board.reduce((total, row) => total + (row[col] ? 1 : 0), 0));
      const pressure = heights.reduce((total, height) => total + height * height, 0);
      choices.push({ lane, value: result.scoreAwarded - pressure * 50 - (result.gameOver ? 1e9 : 0) });
    }
    choices.sort((a, b) => b.value - a.value || a.lane - b.lane);
    if (choices.length === 0) return false;
    const index = Math.min(choices.length, this.candidates) * this.random();
    return this.engine.drop(choices[Math.floor(index)]!.lane).accepted;
  }
}
