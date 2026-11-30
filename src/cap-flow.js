/**
 * Max-flow constrained draw engine ("cap-flow-v1") and minimum-cut preflight diagnostics.
 *
 * Flow network model:
 *   source (0)
 *     -> item i (1..n): capacity = remaining qty
 *     -> person j (n+1..n+m): capacity = pairCap - used[i][j] (if eligible)
 *     -> sink (n+m+1): capacity = totalCap - tot[j]
 *
 * Tickets/weights influence candidate selection probabilities ONLY; they never appear
 * as flow capacities. Before drawing, Edmonds-Karp max-flow verifies that all slots
 * can be filled simultaneously. If infeasible, the minimum s-t cut in the residual
 * graph identifies the exact bottleneck items and limiting participant caps.
 *
 * During sequential drawing, reverse reachability in the residual graph guarantees
 * that only candidates whose assignment preserves a complete remaining allocation
 * are eligible. Participants are processed in canonical code-unit order so roster
 * input order never influences outcomes.
 *
 * Mathematical note: sequential feasible-candidate weighted sampling guarantees
 * deadlock-free complete allocations and deterministic replay, but it is NOT a
 * uniform sampler over the set of all complete feasible matchings.
 */

import { seededShuffle, sortedParticipants, weightedPick, weightFor } from "./canonical.js";

function setupGraph(normalized) {
  const o = normalized.options;
  const items = normalized.items;
  const people = sortedParticipants(normalized.participants);
  const totalCap = o.excludeAfterWin ? 1 : o.maxWins;
  const pairCap = Math.min(o.allowRepeatWin ? o.maxWinsPerItem : 1, totalCap);
  const selected = people.map((p) => new Set(p.itemIds.map(String)));
  const openAll = o.fallbackMode === "open_all";
  const applied = items.map((item) => people.map((_, j) => selected[j].has(String(item.id))));
  const ok = applied.map((row) => row.map((v) => v || openAll));
  const n = items.length;
  const m = people.length;

  return {
    n,
    m,
    items,
    people,
    ok,
    applied,
    pairCap,
    totalCap,
    openAll,
    rem: items.map((item) => item.qty),
    fi: new Array(n).fill(0),
    fp: new Array(m).fill(0),
    fe: items.map(() => new Array(m).fill(0)),
    used: items.map(() => new Array(m).fill(0)),
    tot: new Array(m).fill(0),
  };
}

function edgeResidual(g, i, j) {
  return g.ok[i][j] ? g.pairCap - g.used[i][j] - g.fe[i][j] : 0;
}

function personResidual(g, j) {
  return g.totalCap - g.tot[j] - g.fp[j];
}

function neighbors(g, u, visit) {
  const { n, m } = g;
  const T = n + m + 1;
  if (u === 0) {
    for (let i = 0; i < n; i++) if (g.rem[i] - g.fi[i] > 0) visit(1 + i);
  } else if (u <= n) {
    const i = u - 1;
    if (g.fi[i] > 0) visit(0);
    for (let j = 0; j < m; j++) if (edgeResidual(g, i, j) > 0) visit(n + 1 + j);
  } else if (u < T) {
    const j = u - n - 1;
    if (personResidual(g, j) > 0) visit(T);
    for (let i = 0; i < n; i++) if (g.fe[i][j] > 0) visit(1 + i);
  } else {
    for (let j = 0; j < m; j++) if (g.fp[j] > 0) visit(n + 1 + j);
  }
}

function pushUnit(g, u, v) {
  const { n, m } = g;
  const T = n + m + 1;
  if (u === 0) g.fi[v - 1]++;
  else if (v === 0) g.fi[u - 1]--;
  else if (u <= n) g.fe[u - 1][v - n - 1]++;
  else if (u < T && v <= n) g.fe[v - 1][u - n - 1]--;
  else if (v === T) g.fp[u - n - 1]++;
  else g.fp[v - n - 1]--;
}

function bfs(g, from, goal, forbidSource) {
  const prev = new Array(g.n + g.m + 2).fill(-1);
  prev[from] = from;
  const queue = [from];
  for (let head = 0; head < queue.length && (goal < 0 || prev[goal] < 0); head++) {
    neighbors(g, queue[head], (v) => {
      if (prev[v] < 0 && !(forbidSource && v === 0)) {
        prev[v] = queue[head];
        queue.push(v);
      }
    });
  }
  return prev;
}

function computeMaxFlow(g) {
  const T = g.n + g.m + 1;
  for (;;) {
    const prev = bfs(g, 0, T, false);
    if (prev[T] < 0) break;
    for (let v = T; v !== 0; v = prev[v]) pushUnit(g, prev[v], v);
  }
}

function summarizeNames(list, max = 6) {
  return list.slice(0, max).join(", ") + (list.length > max ? ` (+${list.length - max} more)` : "");
}

/**
 * Run max-flow preflight feasibility check with minimum-cut bottleneck diagnostics.
 * @param {object} normalized
 * @param {object} [preparedGraph]
 */
export function preflightCapFlow(normalized, preparedGraph) {
  const g = preparedGraph || setupGraph(normalized);
  computeMaxFlow(g);
  const neededSlots = g.rem.reduce((a, b) => a + b, 0);
  const maxAssignableSlots = g.fi.reduce((a, b) => a + b, 0);
  if (maxAssignableSlots === neededSlots) {
    return {
      feasible: true,
      neededSlots,
      maxAssignableSlots,
      message: null,
      cut: null,
    };
  }

  // Residual-graph s-t minimum cut: items reachable from source cannot have all slots filled.
  const prev = bfs(g, 0, -1, false);
  const bottleneckItems = [];
  const totalCapPeople = [];
  for (let i = 0; i < g.n; i++) if (prev[1 + i] >= 0) bottleneckItems.push(i);
  for (let j = 0; j < g.m; j++) if (prev[g.n + 1 + j] >= 0) totalCapPeople.push(j);

  const demand = bottleneckItems.reduce((sum, i) => sum + g.rem[i], 0);
  const totalCapCapacity = totalCapPeople.reduce((sum, j) => sum + (g.totalCap - g.tot[j]), 0);
  let pairCapCapacity = 0;
  const pairCapPeople = [];
  for (let j = 0; j < g.m; j++) {
    if (prev[g.n + 1 + j] >= 0) continue;
    const room = bottleneckItems.reduce((sum, i) => sum + (g.ok[i][j] ? g.pairCap - g.used[i][j] : 0), 0);
    if (room > 0) {
      pairCapCapacity += room;
      pairCapPeople.push(j);
    }
  }

  const itemNames = bottleneckItems.map((i) => g.items[i].name);
  const totalCapNames = totalCapPeople.map((j) => g.people[j].name);
  const pairCapNames = pairCapPeople.map((j) => g.people[j].name);

  let reason;
  if (!totalCapPeople.length && !pairCapPeople.length) {
    reason = g.openAll
      ? "no eligible participants exist"
      : "no applicants selected these items (enable fallbackMode: \"open_all\" to allow non-applicants)";
  } else {
    const parts = [];
    if (pairCapCapacity > 0) {
      parts.push(
        `per-item cap (${g.pairCap}) limits [${summarizeNames(pairCapNames)}] to ${pairCapCapacity} slot(s)`
      );
    }
    if (totalCapCapacity > 0) {
      parts.push(
        `total win cap (${g.totalCap}) limits [${summarizeNames(totalCapNames)}] to ${totalCapCapacity} slot(s)`
      );
    }
    reason = parts.join("; ");
  }

  const available = totalCapCapacity + pairCapCapacity;
  const message = `Cannot fill ${demand} slot(s) for [${summarizeNames(itemNames)}]: ${reason} (capacity ${available} < demand ${demand}).`;

  return {
    feasible: false,
    neededSlots,
    maxAssignableSlots,
    message,
    cut: {
      items: itemNames,
      itemIds: bottleneckItems.map((i) => g.items[i].id),
      totalCapLimited: totalCapNames,
      pairCapLimited: pairCapNames,
      demand,
      capacity: available,
      totalCapCapacity,
      pairCapCapacity,
    },
  };
}

function reverseReach(g, target) {
  const N = g.n + g.m + 2;
  const preds = Array.from({ length: N }, () => []);
  for (let u = 1; u < N; u++) neighbors(g, u, (v) => preds[v].push(u));
  const seen = new Array(N).fill(false);
  const stack = [target];
  seen[target] = true;
  while (stack.length) {
    const v = stack.pop();
    for (const u of preds[v]) {
      if (!seen[u]) {
        seen[u] = true;
        stack.push(u);
      }
    }
  }
  return seen;
}

function commitAssignment(g, si, j) {
  const personNode = g.n + 1 + j;
  const itemNode = 1 + si;
  if (g.fe[si][j] < 1) {
    const prev = bfs(g, personNode, itemNode, true);
    if (prev[itemNode] < 0) {
      throw new Error("Cap-flow invariant violated: no residual cycle to commit candidate.");
    }
    for (let v = itemNode; v !== personNode; v = prev[v]) pushUnit(g, prev[v], v);
    g.fe[si][j]++;
  }
  g.fe[si][j]--;
  g.fi[si]--;
  g.fp[j]--;
  g.rem[si]--;
  g.used[si][j]++;
  g.tot[j]++;
}

/**
 * Execute a deadlock-free `cap-flow-v1` draw using the provided deterministic RNG.
 * @param {object} normalized
 * @param {() => number} rng
 */
export function drawCapFlow(normalized, rng) {
  const g = setupGraph(normalized);
  const o = normalized.options;
  const pre = preflightCapFlow(normalized, g);
  if (!pre.feasible) {
    const err = new Error(pre.message);
    err.code = "INFEASIBLE_ALLOCATION";
    err.preflight = pre;
    throw err;
  }

  const order = o.itemOrderMode === "seeded_shuffle" ? seededShuffle(g.items, rng) : g.items.slice();
  const records = [];

  for (const item of order) {
    const si = g.items.indexOf(item);
    for (let slot = 1; slot <= item.qty; slot++) {
      const reach = reverseReach(g, 1 + si);
      const feasible = g.people.filter(
        (_, j) =>
          g.ok[si][j] &&
          g.pairCap - g.used[si][j] > 0 &&
          g.totalCap - g.tot[j] > 0 &&
          (g.fe[si][j] >= 1 || (edgeResidual(g, si, j) > 0 && reach[g.n + 1 + j]))
      );

      // Prefer eligible applicants who preserve complete feasibility; use non-applicants only under open_all fallback.
      let candidates = feasible.filter((p) => g.applied[si][g.people.indexOf(p)]);
      const fallbackUsed = candidates.length === 0;
      if (fallbackUsed) candidates = feasible;
      if (!candidates.length) {
        throw new Error("Cap-flow invariant violated: no feasible candidate remained.");
      }

      const pick = weightedPick(candidates, rng, o);
      const j = g.people.indexOf(pick.person);
      commitAssignment(g, si, j);

      records.push({
        status: "assigned",
        itemId: item.id,
        itemName: item.name,
        slot,
        winner: pick.person.name,
        weight: weightFor(pick.person, o),
        candidateCount: candidates.length,
        totalWeight: pick.totalWeight,
        random: pick.random,
        reason: fallbackUsed ? "fallback-open-all" : "applicant-feasible",
      });
    }
  }

  if (g.rem.some((r) => r !== 0)) {
    throw new Error("Cap-flow invariant violated: unfilled slots remain.");
  }

  const rank = new Map(normalized.items.map((item, idx) => [String(item.id), idx]));
  records.sort((a, b) => (rank.get(String(a.itemId)) ?? 0) - (rank.get(String(b.itemId)) ?? 0) || a.slot - b.slot);
  return records;
}

/**
 * Unconstrained-per-item max-flow feasibility check (total win cap only, unlimited same-item repeats).
 */
function repeatFeasiblePeople(items, people, remaining, room, eligible, targetItem) {
  const n = items.length;
  const m = people.length;
  const S = 0;
  const T = n + m + 1;
  const fItem = new Array(n).fill(0);
  const fPerson = new Array(m).fill(0);
  const fEdge = items.map(() => new Array(m).fill(0));
  const ok = items.map((item) => people.map((p) => eligible(item, p)));

  for (;;) {
    const prev = new Array(T + 1).fill(-1);
    prev[S] = S;
    const queue = [S];
    for (let head = 0; head < queue.length && prev[T] < 0; head++) {
      const u = queue[head];
      const visit = (v) => {
        if (prev[v] < 0) {
          prev[v] = u;
          queue.push(v);
        }
      };
      if (u === S) {
        for (let i = 0; i < n; i++) if (fItem[i] < remaining[i]) visit(1 + i);
      } else if (u <= n) {
        const i = u - 1;
        for (let j = 0; j < m; j++) if (ok[i][j]) visit(1 + n + j);
      } else {
        const j = u - 1 - n;
        if (fPerson[j] < room[j]) visit(T);
        for (let i = 0; i < n; i++) if (fEdge[i][j] > 0) visit(1 + i);
      }
    }
    if (prev[T] < 0) break;
    for (let v = T; v !== S; v = prev[v]) {
      const u = prev[v];
      if (u === S) fItem[v - 1]++;
      else if (v === T) fPerson[u - 1 - n]++;
      else if (u <= n) fEdge[u - 1][v - 1 - n]++;
      else fEdge[v - 1][u - 1 - n]--;
    }
  }

  const target = items.indexOf(targetItem);
  const reach = new Array(T + 1).fill(false);
  const stack = [1 + target];
  reach[1 + target] = true;
  const mark = (v) => {
    if (!reach[v]) {
      reach[v] = true;
      stack.push(v);
    }
  };
  while (stack.length) {
    const v = stack.pop();
    if (v === S) {
      for (let i = 0; i < n; i++) if (fItem[i] > 0) mark(1 + i);
    } else if (v === T) {
      for (let j = 0; j < m; j++) if (fPerson[j] < room[j]) mark(1 + n + j);
    } else if (v <= n) {
      const i = v - 1;
      if (fItem[i] < remaining[i]) mark(S);
      for (let j = 0; j < m; j++) if (fEdge[i][j] > 0) mark(1 + n + j);
    } else {
      const j = v - 1 - n;
      if (fPerson[j] > 0) mark(T);
      for (let i = 0; i < n; i++) if (ok[i][j]) mark(1 + i);
    }
  }
  return new Set(people.filter((_, j) => room[j] > 0 && ok[target][j] && reach[1 + n + j]));
}

/**
 * Execute a max-flow repeat draw (per-person total cap, no per-item repeat cap; best-effort if infeasible).
 * @param {object} normalized
 * @param {() => number} rng
 */
export function drawMaxFlowRepeat(normalized, rng) {
  const o = normalized.options;
  const records = [];
  const winCount = new Map();
  const totalCap = o.excludeAfterWin ? 1 : o.maxWins;
  const openAll = o.fallbackMode === "open_all";
  const order = o.itemOrderMode === "seeded_shuffle" ? seededShuffle(normalized.items, rng) : normalized.items.slice();
  const remaining = normalized.items.map((item) => item.qty);
  const eligible = (item, p) => openAll || p.itemIds.includes(item.id);

  for (const item of order) {
    const si = normalized.items.indexOf(item);
    for (let slot = 1; slot <= item.qty; slot++) {
      const room = normalized.participants.map((p) => totalCap - (winCount.get(p.name) || 0));
      const feasible = repeatFeasiblePeople(normalized.items, normalized.participants, remaining, room, eligible, item);
      remaining[si]--;
      let candidates = normalized.participants.filter((p) => p.itemIds.includes(item.id) && feasible.has(p));
      let reason = "applicant-feasible";
      if (!candidates.length && openAll) {
        candidates = normalized.participants.filter((p) => feasible.has(p));
        reason = "fallback-open-all";
      }
      if (!candidates.length) {
        records.push({
          status: "unassigned",
          itemId: item.id,
          itemName: item.name,
          slot,
          winner: null,
          weight: 0,
          candidateCount: 0,
          totalWeight: 0,
          random: null,
          reason: "no-candidate",
        });
        continue;
      }
      const pick = weightedPick(candidates, rng, o);
      winCount.set(pick.person.name, (winCount.get(pick.person.name) || 0) + 1);
      records.push({
        status: "assigned",
        itemId: item.id,
        itemName: item.name,
        slot,
        winner: pick.person.name,
        weight: weightFor(pick.person, o),
        candidateCount: candidates.length,
        totalWeight: pick.totalWeight,
        random: pick.random,
        reason,
      });
    }
  }

  const rank = new Map(normalized.items.map((item, idx) => [String(item.id), idx]));
  const statusRank = (s) => (s === "assigned" ? 0 : 1);
  records.sort(
    (a, b) =>
      (rank.get(String(a.itemId)) ?? 0) - (rank.get(String(b.itemId)) ?? 0) ||
      statusRank(a.status) - statusRank(b.status) ||
      a.slot - b.slot
  );
  return records;
}
