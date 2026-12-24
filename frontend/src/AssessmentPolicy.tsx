import { useState } from 'react';

const providers = ['human', 'coding-agent', 'tirion'];
const strategies = ['notification-key', 'constant-key', 'attempt-key', 'suppress-timeout', 'unchanged'];

export function AssessmentPolicy() {
  const [allow, setAllow] = useState(false);
  const [provider, setProvider] = useState(providers[0]);
  const [strategy, setStrategy] = useState(strategies[0]);
  const config = {
    policy: { simulate: allow, suggest: false, allowedProviders: [provider], maxRequests: 0 },
    intent: { objective: 'prevent-duplicates', preserve: ['timeout', 'distinct', 'retry-count', 'normal-delivery'] },
    proposals: [{ provider, strategy }],
  };
  const json = JSON.stringify(config, null, 2);
  return <details className="card">
    <summary>Offline assessment permissions</summary>
    <p>Choose one proposed strategy to test locally. The provider label identifies its declared origin. No provider is contacted.</p>
    <label>Declared origin <select value={provider} onChange={e => setProvider(e.target.value)}>
      {providers.map(value => <option key={value}>{value}</option>)}
    </select></label>
    <label>Strategy <select value={strategy} onChange={e => setStrategy(e.target.value)}>
      {strategies.map(value => <option key={value}>{value}</option>)}
    </select></label>
    <p><label><input type="checkbox" checked={allow} onChange={e => setAllow(e.target.checked)} /> Allow local simulation</label></p>
    <p aria-live="polite">{allow ? 'Simulation allowed' : 'Simulation denied'} · Zero model requests · No candidate writes</p>
    <p>Save the file in the checkout and run the command below. These settings apply only to this assessment.</p>
    <a href={'data:application/json;charset=utf-8,' + encodeURIComponent(json)} download="assessment.json">Download assessment.json</a>
    <pre>node --import tsx src/engine/assessment-cli.ts assessment.json</pre>
  </details>;
}
