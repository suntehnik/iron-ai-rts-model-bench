import { runCampaignScenario } from './campaign-scenario.mjs';

const rows = [];
for (let level = 1; level <= 8; level++) {
  const counts = { victory: 0, defeat: 0, timeout: 0 };
  for (let trial = 0; trial < 20; trial++) {
    counts[runCampaignScenario(level, 123 + trial * 17)]++;
  }
  rows.push({ level, ...counts });
}
console.table(rows);
