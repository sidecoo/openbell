/**
 * Exact TypeScript mirror of src/Policy.sol, src/OpeningBook.sol::phase(),
 * and src/SealedOpenTradeModule.sol::evaluate().
 */

export const ALL_PHASES = [
  'UNREGISTERED',
  'PREPARING',
  'OPEN',
  'CLEARING',
  'DECRYPTING',
  'PRICED',
  'UNWRAP_REQUESTED',
  'UNWRAPPED',
  'EXECUTING',
  'EXECUTED',
  'ABORTING',
  'REFUNDING',
] as const;

export type AuctionPhase = (typeof ALL_PHASES)[number];

export type CallerRole =
  | 'OPENING_BOOK'
  | 'CREATOR'
  | 'EXTERNAL_TRADER'
  | 'WRONG_TOKEN'
  | 'AUCTION_VIEW_FAULT';

export interface GateEvalInput {
  readonly phase: AuctionPhase;
  readonly callerRole: CallerRole;
  readonly isBuy: boolean;
  readonly pastStrictDeadline: boolean; // block.timestamp > closeAt + 1800
}

export interface GateEvalOutput {
  readonly effectivePhase: AuctionPhase | 'STATICCALL_FAULT';
  readonly allowed: boolean;
  readonly minAmount: string;
  readonly maxAmount: string;
  readonly feeTiersCount: 0;
  readonly revertSelector: string | null;
  readonly reason: string;
}

export const PHASE_DESCRIPTIONS: Record<AuctionPhase, string> = {
  UNREGISTERED: 'Token not registered on OpeningAuction yet. Fail-closed.',
  PREPARING: 'Pre-window preparation (30–3,600s). Users pre-wrap BNB → cWBNB; direct curve closed.',
  OPEN: 'Sealed order window (30–3,600s). Only encrypted submitBuy() accepted; direct curve closed.',
  CLEARING: 'Bounded 6-step FHE clearing in progress. Direct curve remains closed.',
  DECRYPTING: 'Awaiting Zama KMS public decryption proof for 6-field batch tuple. Direct curve closed.',
  PRICED: 'Clearing tuple verified on-chain via FHE.checkSignatures(). Awaiting requestUnwrap().',
  UNWRAP_REQUESTED: 'cWBNB ceiling unwrap pending Zama decryption proof. Direct curve closed unless expired.',
  UNWRAPPED: 'WBNB ceiling held in OpeningBook ready for single exact-output execute(). Direct curve closed.',
  EXECUTING: 'Single-tx OpeningBook.execute() active. ONLY auction.book(token) BUY is permitted.',
  EXECUTED: 'Opening buy settled, tokens wrapped in LotWrapper, leftover rewrapped. Normal two-way trading open.',
  ABORTING: 'Rewrap recovery in progress prior to REFUNDING. Direct curve remains closed until REFUNDING or strict expiry.',
  REFUNDING: 'Auction cancelled or expired (> closeAt + 1800s). Escrow principal refundable; normal two-way trading open.',
};

/**
 * Computes effective phase applying OpeningBook.phase()'s single strict deadline rule:
 * if state is neither UNREGISTERED nor EXECUTED and block.timestamp > closeAt + deadline => REFUNDING.
 */
export function resolveEffectivePhase(
  phase: AuctionPhase,
  pastStrictDeadline: boolean,
): AuctionPhase {
  if (phase === 'UNREGISTERED' || phase === 'EXECUTED' || phase === 'REFUNDING') {
    return phase;
  }
  return pastStrictDeadline ? 'REFUNDING' : phase;
}

/**
 * Exact mirror of SealedOpenTradeModule.evaluate(ctx).
 * Strictly view-only, zero fee tiers, ignores caller-supplied timestamp/proof, fails closed on any fault.
 */
export function evaluateTradeGate(input: GateEvalInput): GateEvalOutput {
  if (input.callerRole === 'WRONG_TOKEN') {
    return {
      effectivePhase: resolveEffectivePhase(input.phase, input.pastStrictDeadline),
      allowed: false,
      minAmount: '0',
      maxAmount: '0',
      feeTiersCount: 0,
      revertSelector: 'OpeningClosed(token)',
      reason: 'ctx.token != boundToken — fail-closed rejection with OpeningClosed(token).',
    };
  }

  if (input.callerRole === 'AUCTION_VIEW_FAULT') {
    return {
      effectivePhase: 'STATICCALL_FAULT',
      allowed: false,
      minAmount: '0',
      maxAmount: '0',
      feeTiersCount: 0,
      revertSelector: 'OpeningClosed(token)',
      reason: 'Raw-word staticcall to OpeningAuction.phase() reverted or returned != 32 bytes — fail-closed.',
    };
  }

  const effectivePhase = resolveEffectivePhase(input.phase, input.pastStrictDeadline);

  if (effectivePhase === 'EXECUTED' || effectivePhase === 'REFUNDING') {
    return {
      effectivePhase,
      allowed: true,
      minAmount: '0',
      maxAmount: 'type(uint256).max',
      feeTiersCount: 0,
      revertSelector: null,
      reason:
        effectivePhase === 'EXECUTED'
          ? 'Opening settled (EXECUTED). Normal two-way OpenFour curve trading open to all.'
          : input.pastStrictDeadline && input.phase !== 'REFUNDING'
            ? 'Strict expiry reached (block.timestamp > closeAt + 1800s). Phase resolves to REFUNDING and normal two-way trading opens.'
            : 'Auction in REFUNDING. Normal two-way OpenFour curve trading open to all.',
    };
  }

  if (effectivePhase === 'EXECUTING') {
    if (input.isBuy && input.callerRole === 'OPENING_BOOK') {
      return {
        effectivePhase,
        allowed: true,
        minAmount: '0',
        maxAmount: 'type(uint256).max',
        feeTiersCount: 0,
        revertSelector: null,
        reason: 'EXECUTING: auction.book(token) exact-amount BUY permitted for the single opening settlement tx.',
      };
    }
    return {
      effectivePhase,
      allowed: false,
      minAmount: '0',
      maxAmount: '0',
      feeTiersCount: 0,
      revertSelector: 'OpeningClosed(token)',
      reason: !input.isBuy
        ? 'EXECUTING: sells are blocked even for OpeningBook.'
        : 'EXECUTING: only auction.book(token) may buy; external and creator buys are blocked.',
    };
  }

  return {
    effectivePhase,
    allowed: false,
    minAmount: '0',
    maxAmount: '0',
    feeTiersCount: 0,
    revertSelector: 'OpeningClosed(token)',
    reason: `Blocked fail-closed during ${effectivePhase}. Caller-supplied ctx.timestamp / ctx.proof are ignored.`,
  };
}
