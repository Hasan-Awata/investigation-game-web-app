import { useCallback, useState, useSyncExternalStore } from 'react';
import type { Values } from '../../model';

type Snapshot<Plan> = { owner?: symbol; plan?: Plan };

function createEntry<Plan>() {
  let snapshot: Snapshot<Plan> = {};
  const subscribers = new Map<symbol, () => void>();
  const notify = () => subscribers.forEach(listener => listener());
  return {
    getSnapshot: () => snapshot,
    subscribe(owner: symbol, listener: () => void) {
      subscribers.set(owner, listener);
      if (!snapshot.owner) {
        snapshot = { ...snapshot, owner };
        notify();
      }
      return () => {
        subscribers.delete(owner);
        if (snapshot.owner === owner) {
          snapshot = { ...snapshot, owner: subscribers.keys().next().value };
          notify();
        }
      };
    },
    publish(owner: symbol, plan: Plan, equal: (a: Plan, b: Plan) => boolean) {
      if (snapshot.owner !== owner || (snapshot.plan && equal(snapshot.plan, plan))) return;
      snapshot = { owner, plan };
      notify();
    },
  };
}

export function createPagePlan<Plan>(equal: (a: Plan, b: Plan) => boolean) {
  // The card, drag overlay, and viewer all receive the same immutable saved values.
  const documents = new WeakMap<Values, Map<string, ReturnType<typeof createEntry<Plan>>>>();

  return function usePagePlan(values: Values, key: string, enabled = true) {
    let plans = documents.get(values);
    if (!plans) documents.set(values, plans = new Map());
    let entry = plans.get(key);
    if (!entry) plans.set(key, entry = createEntry<Plan>());

    const [owner] = useState(() => Symbol());
    const subscribe = useCallback((listener: () => void) =>
      enabled ? entry.subscribe(owner, listener) : () => {}, [enabled, entry, owner]);
    const { plan, owner: currentOwner } = useSyncExternalStore(subscribe, entry.getSnapshot);
    const publish = useCallback((plan: Plan) => entry.publish(owner, plan, equal), [entry, owner]);
    return { plan, publish, measuring: enabled && currentOwner === owner };
  };
}

export function createRowPagePlan() {
  return createPagePlan<number[]>((a, b) => a.join() === b.join());
}
