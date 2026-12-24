# Game brief: A Warcraft-like RTS with AI agents commanding combat robots and voice control

*Real-time strategy game concept · version 0.1 · working title pending*

## 1. Concept

A real-time strategy game in a cartoon isometric style. The player gathers resources, develops a base, and uses voice instructions to direct GenAI agents that design and produce combat robots. Robots automatically engage in large head-to-head battles. The goal is to break through the enemy's defenses and take their base.

The core experience is devising an engineering solution, seeing it built into a new batch of robots, and testing it in battle. Victory depends on the economy, timely design changes, and understanding trade-offs.

[Game mockup](#mockup)

The GenAI agents are large language models. The game sends them current tactical information over the network and receives instructions for changing the game state to pursue victory.

The player directs the game through spoken or typed instructions that the LLM converts into game commands.

This document describes the concept. The resources, parts, and MVP scope below are proposals for testing it.

## 2. Player role and gameplay loop

The player sets production, engineering, and combat goals, allocates resources, and adjusts instructions to AI agents during real-time combat. Directly micromanaging individual units is outside the core gameplay loop.

Match loop: set up mining → produce an initial batch → watch the battle → identify a weakness → have the player or LLM specify a design or behavior change → produce another batch → push the front forward → take the enemy base.

Design changes apply to future batches. Existing units keep their equipment. Decisions therefore have a cost and take time to affect the battle.

## 3. Resource economy

Gathering happens on the map. Worker robots collect raw materials and bring them back to base. Expanding the economy requires territory and protection for workers. The proposed minimum is:

Metal comes from resource sites and wreckage. It pays for hulls, armor, and buildings.

Components are made from metal. They pay for engines, weapons, sensors, and specialized modules.

Electric power is the capacity of the base's generators. It limits how much mining, manufacturing, and repair can run at once. Base power and an individual robot's power supply are separate.

Decisions include building more workers or a larger army, opening a new factory or improving a model, and mining safely near base or competing for central deposits. Salvaging metal from wrecks makes battlefield control more valuable.

## 4. Robot design constraints

Resources pay for manufacturing. Physical constraints still apply. Maximizing armor, range, firepower, and speed at once must have significant consequences.

Mass. Armor, weapons, and modules add weight. With the same drivetrain, a heavier vehicle moves and accelerates more slowly.

Power. The engine, weapons, and equipment must fit within the power supply's capacity.

Volume. The hull has limited room for the engine, ammunition, battery, and cooling.

Heat. Sustained fire and heavy equipment use can cause overheating. Cooling takes space and adds mass.

Stability. Heavy weapons require a suitable chassis. Some mounts can fire only after stopping or deploying.

Production. A complex vehicle costs more and takes longer to build. One heavy unit should be weighed against several simpler units that can arrive earlier.

For example, reinforced armor and a heavy long-range gun improve survivability and firepower but reduce speed. A stronger engine takes resources, space, and power, so it comes with trade-offs.

## 5. GenAI agents and voice instructions

The production agent acts as a designer. It translates player requests into a valid robot configuration, checks constraints, explains the effects, and manages batch production.

The combat agent handles tactics, formation, engagement range, target selection, and retreat conditions.

The game engine executes these plans in a deterministic loop.

Example command: “Reinforce the front armor and fit a long-range gun. You can sacrifice speed, but keep the cost increase at or below 25%.”

Example reply: “I’ll reinforce the front armor and replace the weapon. The unit will be slower, and the cost will stay within your limit. The new configuration will go into the next batch.” This illustrates the interaction. The figures are not a balance calculation.

Before production starts, the player sees a short confirmation, the changes to stats, the cost, and the build time. For conflicting requirements, the agent proposes a specific compromise. Players can cancel or clarify a command and can type instead of speaking.

The LLM chooses from permitted parts and actions. The game calculates stats, validates the design, and runs combat. The model has no authority to assign arbitrary bonuses or control individual robots frame by frame.

Players can also issue combat orders such as “advance” or “attack from long range.” The LLM converts them into a deterministic configuration for robots in the field, which the game engine executes.

## 6. Combat, territory, and victory

Armies advance automatically and clash at the front. Designs should have visible strengths and weaknesses. Heavy units hold the line, fast units flank and threaten mining, and long-range units need cover.

Resource sites between bases tie combat to the economy. Advancing opens up new sources of materials, and the expanded territory needs protection.

The goal is to take the enemy base. A verifiable prototype condition is to destroy the main command center. Capturing it remains an open option.

## 7. Visual direction and interface

Use a cartoon isometric perspective with the readability of classic RTS games such as Warcraft. Use big silhouettes, exaggerated proportions, distinctive robots, and recognizable buildings. The concept art shows a flat arena without hills, rocks, elevation changes, or decorative terrain.

Factions are distinguished by color. Armor, chassis type, and weapons are visible on the model, so upgrades change its appearance. Agent lines and designs can be humorous while keeping commands clear.

The interface shows resources, base power, a minimap, mining, and factory queues. The design panel includes the agent's portrait, microphone, recognized command, model preview, and before-and-after stats.

## 8. Proposed first prototype

One flat map, two bases, and one player against a simple AI opponent. Include miners, metal, and electricity. Components can come after the core loop has been tested. Include one factory and one voice-controlled design agent.

Use a small set of parts: light and heavy chassis, several types of armor, close- and long-range weapons, and two drivetrains. Units advance automatically, are built in batches, and visibly change as their designs change.

The prototype should demonstrate that the player can gather and spend resources, a voice order yields a clear new design, and the change has a visible effect in battle that helps the player move toward victory.

Free-form geometry generation, arbitrary behavioral code from the model, a complex research tree, campaigns, and multiplayer PvP are outside this first prototype.

## 9. Evaluation criteria and open decisions

Observe whether the player understands why they lost and can describe a useful change in ordinary speech. Check whether the result matches the command, whether the engineering compromise is visible without a long report, and whether waiting for the agent disrupts the pace.

Check for a single dominant design, an advantage from spamming excessively cheap robots, and situations where losing mining makes recovery impossible.

Open decisions include destroying or capturing the base, the degree of tactical control, batch sizes, pre-production trials, limits on agent spending, match length, the engine platform, and how to connect the voice model.

## 10. Monetization and AI compute costs

Players top up a balance of in-game coins, which are spent on actual use of AI services. This payment balance is separate from the metal, components, and power collected in a match. The mechanic needs neither cryptocurrency nor a blockchain.

### What coins pay for

Combat-agent inference covers interpreting orders, choosing tactics, and revising decisions after significant events in battle.

Production-agent inference covers design changes, batch planning, allocating production resources, and updating queues within the player's authorization.

Automatic speech recognition (ASR) converts the player's speech to text.

Text-to-speech (TTS) produces spoken confirmations, proposals, and important messages.

The proposed calculation converts the cost of agent input and output text and of recognized and synthesized audio into coins using published rates. Set the exchange rate, markup, top-up packages, and minimum charge after measuring the cost of a typical match.

### Models and short context

Use fast, inexpensive models such as a suitable Qwen model. The brief leaves the exact model and its performance open. Selection criteria include latency, cost, multilingual instruction following, and reliable structured game actions. ASR and TTS can use separate specialized models.

Each agent receives only its role, current player instructions, available actions, a compact summary of the units or production it manages, and recent significant events. The game keeps long-term state. Outdated information is replaced, and prior events are summarized instead of passing the complete match history or frame-by-frame telemetry.

Call agents on new orders and significant events, subject to rate limits. The game AI carries out the current plan between calls. Movement, firing, and physics require no per-frame inference. Limit plan revisions, context size, and response length. Repeated standard responses may be cached.

### Spend visibility and prototype evaluation

The interface shows the coin balance, match spending, and a breakdown across the four services. Players set a per-match AI budget that includes autonomous calls. If the balance is too low, the game warns the player in advance that new AI calls will be unavailable and offers to continue the last valid plan using the ordinary game AI.

Apply the same limit on AI decision frequency to both sides. A higher coin balance should not automatically buy more frequent tactical decisions. Service errors and technical retries must not lead to double charging for the same result.

Record input and output tokens, ASR and TTS duration, call counts, and latency per service. Check the cost of a match, coin usage, voice-command latency, and behavior when the limit is reached. Use a test balance until actual payments can be added after validating the spending model.

Open decisions include coin value and packages, starting balance, charges for unsuccessful calls, whether AI opponents are included, the target match cost, and acceptable latency. Prices and model specifications are still open.

## 11. Second phase: levels, terrain, and buildings

Turn a single match into a campaign. Each win unlocks a more challenging level with a stronger opponent, a more complex map, and a new mechanic for the player. Add forests, rocks, swamps, fog of war, structures built by miners, and rare crystals.

Terrain revises the flat-arena decision in section 7. Keep a flat arena for the design test bench.

### Terrain

Forests block robots, workers, vision, and direct fire. Artillery can fire over a forest at a target spotted by an ally. Forests cannot be destroyed in this phase.

Rocks are impassable and allow vision and fire through them. An enemy behind rocks stays visible, and artillery can use rocks as protection against close combat.

Swamps slow units to ×0.5 speed, or ×0.4 for heavy chassis. They allow vision. Players choose between a short slow route and a longer fast one, and workers haul ore more slowly through swamps.

The map is a 100×60 grid with one game unit per cell. Each cell records its type and distance to the nearest obstacle. A heavy chassis cannot use passages intended for light units. Robots take a clear straight route when available. Otherwise, A* accounts for swamps, while precomputed flow fields guide units toward shared targets such as HQs, rally points, and deposits.

A seeded generator checks that HQs are connected to each other and to all deposits by passages at least six cells wide. It cuts corridors where necessary. Early maps are mirrored. Later maps are asymmetric in the enemy's favor.

### Fog of war and scouting

Each side sees through its own units and buildings. Vision radii are 24 for light chassis, 20 for medium, 18 for heavy, 18 for buildings, and 24 for HQs. A radar module multiplies vision by 1.3. Forests block line of sight. Rocks and swamps do not.

A new enemy model is recorded only when directly visible. Fire requires a visible target. Direct fire also requires line of sight from the firing unit.

Commander agents see observations and time of last contact instead of an exact enemy unit count. Rule-based AI uses the same information.

The player always sees terrain and buildings. Enemy vehicles appear only within vision, and unexplored areas are darkened. Spectators in AI-versus-AI mode see the entire map.

### Campaign and difficulty

A win unlocks the next level. A loss offers a retry. Unlocked levels can be selected on the start screen, and progress is saved in the browser.

Difficulty comes from enemy income (the metal its workers deliver), allowed chassis, HQ garrison and durability, map layout, and the general's doctrine, added as one line in the briefing. The garrison defends its base and stays out of attacks. Both sides have the same LLM decision frequency under section 10. Starting with an extra worker or a second factory would give the enemy too large an advantage, so the campaign starts without them.

Level 1, “Training Grounds.” Groves near the map edges. The enemy uses light chassis only, with ×0.7 income.

Level 2, “Woodland.” Forest divides the center into three corridors. The enemy gains medium chassis and ×0.85 income. The player gains the turret.

Level 3, “Marshes.” Swamp and forest in the center. Enemy income is ×0.95. The player gains the repair dock.

Level 4, “Thicket.” Dense forest and central crystals. The enemy gains all chassis and ×1.0 income. The player gains radar and crystals.

Level 5, “Gorge.” Rocky ridges and an enemy base behind a forest wall with one gate. Enemy income is ×1.1, with a two-unit garrison and a defensive doctrine. The player gains the forward drop-off.

Level 6, “Fortress.” A forest wall in front of the enemy base. Enemy income is ×1.05. An artillery turret guards the HQ, which has ×1.25 durability. Tier-two parts now require a lab. The player gains the lab.

Level 7, “Last Stand.” An asymmetric map favoring the enemy. Enemy income is ×1.15, with a three-unit garrison, ×1.25 HQ durability, and an aggressive doctrine.

Level 8 and beyond, endless mode. Each level has a fresh map. Enemy income rises by 5% per level and the garrison grows. The enemy gains a second factory from the fourth endless level.

Each level introduces one new mechanic. Values were tuned in headless matches with a rule-based commander playing for the player. The intended results are wins in most level 1 matches and about one in ten level 7 matches. AI-versus-AI mode can use any level's map without giving either side a handicap.

### Construction by workers

A worker builds each structure and stops mining for the duration. Resources are deducted on order and a foundation appears. The game assigns the nearest worker carrying the least cargo, which the worker unloads after building. Work progresses only while the worker is at the foundation. The worker returns to mining after completion.

Lost gathering is part of the effective cost. A worker brings in about 5 metal per second. A factory costs roughly 120–150 metal on top of its price in lost gathering, and forward buildings cost more because of travel time.

If fired upon, the worker retreats to HQ. Construction pauses and the foundation keeps its progress. If a worker is destroyed, the game assigns another one. Enemies can destroy an unfinished foundation. With no workers, construction waits. The HQ still issues a free worker if none remain.

Power does not affect construction speed, so a powerless base can build a generator. Limit construction to two concurrent projects. Two workers can build one structure at ×1.6 speed, at the cost of twice the lost gathering. Cancelling a foundation refunds 75% of the price.

Starting buildings and late-level enemy fortifications are already built. The worker construction rules also apply to new factories and generators.

### New buildings

Buildings go on plots, with about eight at the base and two to four forward plots near contested deposits and passages. The map generator places them. Players build from the production panel. The engineer agent receives an action with a building type and a location: base, forward, north, or south.

Turret. Automatic defense, range 15, about 35 damage per second. Costs 120 metal and 30 components. Uses 20 kW.

Repair dock. Repairs outside the HQ at 25 HP per second. Units retreating according to plan head to the nearest dock. Costs 140 metal and 20 components. Uses 60 kW while repairing.

Radar tower. Vision 40, also blocked by forests. Agent briefings show the exact enemy army size and the model its factory is assembling. Costs 160 metal, 40 components, and 20 crystals. Uses 40 kW.

Forward drop-off. Ore delivery closer to distant deposits. Trips are shorter, with greater exposure to attack. Costs 180 metal and uses 10 kW.

Lab. Unlocks tier-two parts during the match: plasma, railgun, and reactive armor. Costs 250 metal, 80 components, and 40 crystals. Uses 50 kW.

Artillery turret. Fires over forests at spotted targets within range 28. Costs 220 metal, 60 components, and 30 crystals. It uses 40 kW and initially appears only on the enemy side at level 6 and above.

The first group includes the turret, repair dock, radar, and drop-off. The second includes the lab and artillery turret.

### Crystals

Metal and components remain the main resources. Crystals appear at level 4 as a rare reward for map control. Two deposits sit in the center between contested metal sites. There are none in safe areas.

The same workers gather crystals at half speed and carry 25 per trip. If stocks drop below a target reserve, some workers switch to crystal mining automatically. The player or engineer agent sets the reserve.

Crystals are required for tier-two parts (10–25 units), heavy chassis (20), and the buildings listed above. Basic items still cost metal and components, so levels 1–3 play as before.

### Agents and interface

Russian and English agent prompts gain one line about the map, intelligence on what was seen and when, available buildings, crystal stocks, and the general's level doctrine. The parts catalog adds one field per part to fit an on-device model's 4,096-token context.

Rule-based AI builds turrets and docks according to the level and uses observed information only. The tactician protects builders as it does miners.

The interface adds a level selector, level number and crystals in the top bar, new building buttons and foundation status in the production panel, a “Next level” button on the victory screen, and terrain and fog on the minimap. All UI strings are translated into Russian, English, and Italian.

### Implementation order

1. Terrain and navigation: grid, forest and rocks, pathfinding, map generation, tree and rock rendering, and minimap.
2. Fog of war: vision, line-of-sight targeting, artillery at spotted targets, agent intelligence, and map shading.
3. Campaign: levels, progress, screens, enemy modifiers, swamps, and the general's doctrine.
4. Worker construction for all buildings, including factories and generators.
5. First group of buildings and building plots.
6. Crystals, lab, and artillery turret.
7. Balance: headless matches with rule-based AI at each level, followed by live matches using LLMs.

Deliver each step as a separate change that leaves the game playable.

### Risks

Units getting stuck and pathfinding overhead. Mitigations include distance-to-obstacle maps, flow fields, replanning when stuck, and passages at least six cells wide.

Growing agent context, particularly on iOS. Use a one-line map description and one extra field per part.

Existing balance tests assume a flat map. Keep that map for those tests and the design test bench.
