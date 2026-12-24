import { useRef, useState } from 'react';

interface Measurement { model: string; before: number; after: number; semantics: boolean; passed: boolean }
interface Summary {
  measurements: Measurement[];
  hypotheses: { claim:string; verdict:string; experiment:string }[];
  mutations?: { detected:number; total:number; trials:number; failed:number };
  candidateId?: string;
  revision: string; fixture: string; seeds: number[]; faults: number; passed: boolean; checks: number; violations: string[];
}

export function ContractReceipt() {
  const request = useRef(0);
  const [record, setRecord] = useState<Summary>();
  const [message, setMessage] = useState('');
  async function load(file?: File) {
    const id = ++request.current;
    setRecord(undefined);
    setMessage('');
    if (!file) return;
    try {
      if (file.size > 128 * 1024) throw new Error();
      const receipt = JSON.parse(await file.text());
      const e = receipt?.evaluation;
      const candidate = e?.fixture === "candidate";
      const worlds = candidate ? e.challenges : [e?.challenge];
      if (receipt.receiptVersion !== 1 || typeof receipt.revision !== 'string' || !/^[a-f0-9]{40}$/.test(receipt.revision) ||
          !['corrected','defective','candidate'].includes(e?.fixture) || typeof e.passed !== 'boolean' ||
          !Array.isArray(e.checks) || !e.checks.length || !Array.isArray(worlds) || !worlds.length ||
          (candidate && (!Array.isArray(e.health) || !e.health.length)) ||
          !worlds.every((w: any) => Number.isInteger(w?.seed) && Array.isArray(w.violations) &&
          w.violations.every((v: unknown) => typeof v === 'string'))) throw new Error();
      const measurements: Measurement[] = (e.experiments ?? []).map((row: any) => {
        const control = e.controls.find((c: any) => c.model === row.model);
        const total = (values: unknown) => {
          if (!Array.isArray(values) || values.length !== 2 || !values.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1000)) throw new Error();
          return values[0] + values[1];
        };
        if (typeof row.model !== "string" || typeof row.semantics !== "boolean" || typeof row.passed !== "boolean") throw new Error();
        return { model: row.model, before: total(control.counts), after: total(row.counts), semantics: row.semantics, passed: row.passed };
      });
      const hypotheses = (e.hypotheses ?? []).map((h: any) => {
        if (typeof h.claim !== "string" || typeof h.experiment !== "string" ||
            !["SUPPORTED","REFUTED","INCONCLUSIVE"].includes(h.verdict)) throw new Error();
        return { claim:h.claim, verdict:h.verdict, experiment:h.experiment };
      });
      const strength = e.strengthening;
      if (strength && (!Array.isArray(strength.controls) || !Array.isArray(strength.trials) ||
        !strength.controls.every((m:any) => typeof m?.detected === "boolean") ||
        !strength.trials.every((t:any) => typeof t?.passed === "boolean"))) throw new Error();
      const mutations = strength ? { detected:strength.controls.filter((m:any) => m.detected).length,
        total:strength.controls.length, trials:strength.trials.length, failed:strength.trials.filter((t:any) => !t.passed).length } : undefined;
      if (request.current === id) setRecord({ measurements, hypotheses, mutations,
        candidateId: typeof e.candidateId === "string" ? e.candidateId : undefined, revision: receipt.revision, fixture: e.fixture, passed: e.passed,
        seeds: worlds.map((w: any) => w.seed), faults: candidate ? e.health.length : 0,
        checks: e.checks.length, violations: worlds.flatMap((w: any) => w.violations) });
    } catch {
      if (request.current === id) setMessage('Choose a version 1 rehearsal receipt under 128 KiB.');
    }
  }
  return <details className="card"><summary>Inspect a local contract receipt</summary>
    <label>Receipt JSON <input type="file" accept=".json" onChange={event => void load(event.target.files?.[0])} /></label>
    <div aria-live="polite">{message || (record && <><p>Recorded {record.passed ? 'PASS' : 'FAIL'} · {record.fixture} fixture · seeds {record.seeds.join(", ")} · {record.faults} offline fault cases · {record.checks} checks</p>
      <p>Revision <code>{record.revision}</code></p><p>Replay with the CLI to verify this file against your checkout.</p>
      {record.measurements.length > 0 && <section><h3>Reliability radar</h3>
        <p>{record.measurements.filter(m => m.passed).length} of {record.measurements.length} recorded worlds passed. Each world expects two acceptances.</p>
        <table><thead><tr><th>Failure model</th><th>Original</th><th>Candidate</th><th>Call and error behavior</th></tr></thead>
        <tbody>{record.measurements.map(m => <tr key={m.model}><th>{m.model}</th><td>{m.before}</td><td>{m.after}</td><td>{m.semantics ? "Preserved" : "Changed"}</td></tr>)}</tbody></table></section>}
      {record.mutations && <section><h3>Independent challenges</h3>
        <p>{record.mutations.detected} of {record.mutations.total} faulty controls detected · {record.mutations.trials} schedules · {record.mutations.failed} failed</p>
        <p>Candidate <code>{record.candidateId}</code></p>
        <p>Release eligibility requires separate build, regression, quality and review evidence.</p>
      </section>}
      {record.hypotheses.map((h,i) => <details key={i}><summary>{h.verdict} · {h.claim}</summary><p>{h.experiment}</p></details>)}
      {record.violations.map((reason, i) => <p key={i}>{reason}</p>)}</>)}</div>
  </details>;
}
