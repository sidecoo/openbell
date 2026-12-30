import { useState } from 'react';
import visibilityData from '../../../../visibility.json';

type CellStatus = 'VISIBLE' | 'GRANTED (ACL)' | 'HIDDEN (FHE)' | 'NOT VISIBLE';

interface VisibilityFact {
  readonly fact: string;
  readonly encrypted: boolean;
  readonly visible_to: readonly string[];
  readonly granted_to: readonly string[];
  readonly how: string;
}

const ACTOR_LABELS: Record<string, string> = {
  public: 'Public',
  bidder: 'Bidder',
  other_bidders: 'Other Bidders',
  creator: 'Creator',
  keeper: 'Keeper',
  authorized_viewer: 'Authorized Viewer',
  zama_kms_threshold: 'Zama KMS Threshold',
  rpc_and_relayer: 'RPC & Relayer',
};

export function resolveCellStatus(fact: VisibilityFact, actor: string): CellStatus {
  if (fact.visible_to.includes(actor)) return 'VISIBLE';
  if (fact.granted_to.includes(actor)) return 'GRANTED (ACL)';
  return fact.encrypted ? 'HIDDEN (FHE)' : 'NOT VISIBLE';
}

function statusPillClass(status: CellStatus): string {
  switch (status) {
    case 'VISIBLE':
      return 'pill pill-emerald';
    case 'GRANTED (ACL)':
      return 'pill pill-lime';
    case 'HIDDEN (FHE)':
      return 'pill pill-amber';
    case 'NOT VISIBLE':
      return 'pill pill-muted';
  }
}

export function VisibilityMatrix() {
  const [filterMode, setFilterMode] = useState<'all' | 'fhe' | 'public'>('all');
  const actors = visibilityData.actors;
  const facts = visibilityData.facts as readonly VisibilityFact[];

  const visibleFacts = facts.filter((f) => {
    if (filterMode === 'fhe') return f.encrypted;
    if (filterMode === 'public') return !f.encrypted;
    return true;
  });

  return (
    <div className="section-stack">
      {/* Three Verification Tiers required by Four.meme Rubric */}
      <section className="panel" aria-label="Three Verification Tiers">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Three-Tier Verification Architecture (Four.meme Privacy Rubric)</h2>
            <p className="panel-subtitle">
              Separates what anyone can verify directly on-chain, what each bidder or disclosed auditor verifies locally,
              and what explicitly rests on Zama fhEVM protocol assumptions.
            </p>
          </div>
          <span className="pill pill-lime">9 Facts × 8 Actors · Cell-for-Cell with THREAT-MODEL.md</span>
        </div>

        <div className="grid-3">
          <div className="callout emerald">
            <strong>1. Publicly Verifiable (Zero Operator Trust)</strong>
            <p style={{ margin: '6px 0 0' }}>
              Verify Zama KMS signatures checked by <code>settle()</code> over <code>handles(1)</code>; inspect{' '}
              <code>TradeExecuted</code> on OpenFour Core and <code>Bought(lots, weiPaid, quoteCharged, dustWei)</code>{' '}
              on <code>OpeningBook</code> to confirm <code>executedAmount == T × LOT</code>,{' '}
              <code>weiPaid == OpenFour.cost(T)</code>, and <code>N_0..N_31</code> optimality.
            </p>
          </div>
          <div className="callout lime">
            <strong>2. Participant Verifiable (Owner &amp; Disclosed Auditor)</strong>
            <p style={{ margin: '6px 0 0' }}>
              Decrypt your own <code>(q, L, escrow, fill, payment, refund)</code> handles—or authorize up to 3 auditors
              via <code>disclose(orderId, viewer)</code>—and check <code>fill &lt;= q</code>,{' '}
              <code>pay &lt;= fill × p_L</code>, <code>|pay × T − fill × charged| &lt; T</code>, and{' '}
              <code>refund == escrow − pay</code>.
            </p>
          </div>
          <div className="callout amber">
            <strong>3. Protocol Trust (Zama fhEVM Coprocessor &amp; KMS)</strong>
            <p style={{ margin: '6px 0 0' }}>
              Confirming that <code>k*</code> truly maximizes feasible clearing volume over <em>undisclosed</em>{' '}
              encrypted orders relies on correct FHE circuit evaluation by the Zama coprocessor and threshold KMS
              execution.
            </p>
          </div>
        </div>
      </section>

      {/* Selective Visibility Matrix driven from root visibility.json */}
      <section className="panel" aria-label="Selective Visibility Matrix">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">Selective Visibility Matrix (Loaded from root visibility.json)</h3>
            <p className="panel-subtitle">
              Explicitly distinguishes cryptographic confidentiality (<code>HIDDEN (FHE)</code>) from unencrypted
              network-layer visibility boundaries (<code>NOT VISIBLE</code>).
            </p>
          </div>
          <div className="segmented" role="group" aria-label="Filter facts">
            <button
              type="button"
              className={filterMode === 'all' ? 'active' : ''}
              onClick={() => setFilterMode('all')}
            >
              All ({facts.length})
            </button>
            <button
              type="button"
              className={filterMode === 'fhe' ? 'active' : ''}
              onClick={() => setFilterMode('fhe')}
            >
              FHE-Protected ({facts.filter((f) => f.encrypted).length})
            </button>
            <button
              type="button"
              className={filterMode === 'public' ? 'active' : ''}
              onClick={() => setFilterMode('public')}
            >
              Public / Transport ({facts.filter((f) => !f.encrypted).length})
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th style={{ minWidth: 240 }}>Fact / Data Element</th>
                {actors.map((actor) => (
                  <th key={actor}>{ACTOR_LABELS[actor] ?? actor}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleFacts.map((item) => (
                <tr key={item.fact}>
                  <td>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>{item.fact}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{item.how}</div>
                  </td>
                  {actors.map((actor) => {
                    const status = resolveCellStatus(item, actor);
                    return (
                      <td key={actor} style={{ whiteSpace: 'nowrap' }}>
                        <span className={statusPillClass(status)}>{status}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid-2" style={{ marginTop: 12 }}>
          <div className="callout">
            <strong>What Remains Public by Design:</strong> Participant wallet addresses, submission timestamps, total
            order count, <code>0.0001 BNB</code> keeper fee, <code>0.005 BNB</code> launch bond, <code>disclose()</code>{' '}
            viewer addresses, <code>cWBNB</code> wrap/unwrap amounts (wrap during <code>PREPARING</code> so window wraps
            do not expose budget ceilings), the verified supply table <code>N_0..N_31</code>, the 6-field batch tuple
            (masked to <code>0</code> on failure), and the single OpenFour Core buy <code>(T, gross, charged)</code>.
          </div>
          <div className="callout amber">
            <strong>Authorized Viewer Trust Boundary (OB-01):</strong> Calling <code>disclose(orderId, viewer)</code> grants
            permanent <code>FHE.allow</code> on that order&apos;s handles. Both <code>ConfidentialWBNB</code> and{' '}
            <code>LotWrapper</code> override <code>requestDiscloseEncryptedAmount()</code> to revert (
            <code>PublicDisclosureDisabled</code>), closing that ERC-7984 wrapper entrypoint. However, any authorized
            viewer holding persistent ACL can still invoke public decryption via <code>cWBNB.unwrap</code> or{' '}
            <code>ACL.allowForDecryption</code>, or publish decrypted values off-chain. Only disclose to trusted auditors.
          </div>
        </div>
      </section>
    </div>
  );
}
