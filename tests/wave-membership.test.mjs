import test from "node:test";
import assert from "node:assert/strict";
import suiatsu from "../dist/suiatsu.js";
import { events } from "../dist/data.js";
import { validateCustomEvent } from "../dist/backup.js";
test("canonical group membership is explicit and consistent across prizes and venues", () => {
  for (const e of [suiatsu, ...events]) {
    const individual = new Set(
      e.pools.filter((p) => !p.isGroup).flatMap((p) => p.memberIds),
    );
    for (const p of e.pools) {
      assert.ok(Array.isArray(p.memberIds) && p.memberIds.length);
      assert.equal(new Set(p.memberIds).size, p.memberIds.length);
      for (const m of p.memberIds) assert.ok(individual.has(m));
      if (p.isGroup) assert.ok(p.groupId && p.memberIds.length > 1);
      else assert.deepEqual(p.memberIds, [p.member]);
    }
  }
  const units = suiatsu.pools.filter((p) => p.groupId === "unit-a");
  assert.equal(units.length, 2);
  for (const p of units)
    assert.deepEqual(p.memberIds, ["Bang Chan", "Lee Know"]);
});
test("manual activity extension preserves valid associations and refuses malformed metadata", () => {
  const sample = structuredClone(suiatsu);
  sample.id = "new-event";
  sample.pools = sample.pools.map((p) => ({ ...p, id: "new-" + p.id }));
  assert.deepEqual(validateCustomEvent(sample, [suiatsu]).pools[0].memberIds, [
    "Bang Chan",
  ]);
  sample.pools[0].memberIds = { name: "Bang Chan" };
  assert.throws(() => validateCustomEvent(sample, [suiatsu]), /成员关联/);
});
