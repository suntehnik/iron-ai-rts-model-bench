# Agent protocol (LLM -> structured actions)

The LLM never touches the world directly. Each agent receives a compact state string and must answer with **one JSON object**:

```json
{ "say": "short reply to the player, in the player's language", "actions": [ <action>, ... ] }
```

`actions` is validated by the engine (`src/sim/actions.ts`): unknown types, unknown part ids, out-of-range numbers, locked parts and invalid designs are rejected or clamped and reported back to the player. The model cannot grant bonuses or move individual robots.

## Request shape (`LlmRequest`)

* `agent`: `"engineer"` (production + constructor) or `"commander"` (tactics)
* `lang`: `"ru" | "en" | "it"`
* `system`: role, rules, allowed action schema, part catalogue (one field per part)
* `user`: compact state JSON followed by **one last line**: `INSTRUCTION: <player text>` (player instruction) or `EVENT: <code>` (autonomous call on a significant event)
* `requestId`: idempotency key. Retries with the same id must not be charged twice.

## Engineer actions

| type | fields |
|---|---|
| `design.set` | `template?` (`t1`,`t2`,`t3`), `parts`: partial map slot -> part id. Slots: `chassis drive power armorFront armorBody weapon module1 module2` |
| `design.cost_limit` | `maxIncreasePct` (number or null): the new design may not cost more than +N% vs. the current one |
| `template.select` | `template` |
| `template.mix` | `weights`: `{ "t1": 2, "t2": 1 }` production mix |
| `batch.queue` | `template?`, `count` 1..10 |
| `production.auto` | `enabled`, `batchSize?` |
| `build` | `building` (`power factory fabricator turret dock radar depot lab`), `site?` (`base forward north south`) |
| `economy.crystal_reserve` | `amount` |
| `economy.harvesters` | `target` |
| `queue.cancel` | |

Part ids: `chassis_light|medium|heavy`, `drive_electric|turbo`, `power_battery|reactor`, `armor_none|light|composite|heavy|reactive`, `weapon_flamer|autocannon|cannon|longcannon|mortar|plasma|railgun`, `module_none|cooler|radar|repair`.

## Commander actions

`{ "type": "plan.set", "group": "all|light|medium|heavy|ranged|melee|artillery", "stance": "advance|hold|defend|retreat|raid", "range": "default|close|max", "target": "nearest|weakest|ranged|heavy|harvesters|buildings", "retreatHp": 0..0.6, "formation": "line|column|spread" }` (omitted fields keep their previous value) and `{ "type": "plan.clear" }`.

## Example

Instruction: "Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть"

```json
{"say":"Усилю лобовую броню и заменю оружие. Машина станет медленнее, стоимость вырастет в пределах лимита. Новая конфигурация пойдёт в следующую партию.",
 "actions":[{"type":"design.set","parts":{"armorFront":"armor_heavy","weapon":"weapon_longcannon"}},{"type":"design.cost_limit","maxIncreasePct":25}]}
```
